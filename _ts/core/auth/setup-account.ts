// _ts/core/auth/setup-account.ts
import type { SupabaseClient } from "@supabase/supabase-js";
import { deriveAuthHash, deriveKEK } from "../crypto/derivation";
import { bufferToHex } from "../crypto/encoding";
import { generateDEK, unwrapDEK, wrapDEK } from "../crypto/encryption";

export interface SetupAccountOptions {
	/** Attempts for the final "mark setup complete" write (default 3) */
	completeAttempts?: number;
	/** Delay between those attempts in ms (default 500) */
	retryDelayMs?: number;
}

interface VaultRow {
	auth_salt: string;
	kek_salt: string;
	encrypted_dek: string;
	dek_iv: string;
	setup_complete: boolean;
}

export const SETUP_ALREADY_COMPLETE_MESSAGE =
	"Your account is already set up. Log in with your password.";
export const SETUP_DATA_PROTECTED_MESSAGE =
	"This account already has saved data protected by a different password. Log in with the password you set before, or contact support to reset your account.";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Creates (or finishes creating) the zero-knowledge vault for an invited user and sets their permanent password
 *
 * Invariant: the stored salts always match a live password, and a wrapped DEK that may protect saved data is never replaced
 *
 * 0. Read the user's `authorized_users` row, if any
 *    - Already complete: stop (nothing to do)
 *    - Exists and this password unwraps its DEK: **resume**, reusing the stored salts and DEK (e.g. a retry after any failure)
 *    - Exists, password doesn't match, and the user has saved documents: refuse, since a new DEK would make them unreadable
 *    - Otherwise: **fresh** salts and DEK
 * 1. Fresh only: upsert the row with `setup_complete: false` (before the password, so a live password is never without its salts)
 * 2. Set the Supabase password to the auth hash derived from the row's salts
 * 3. Mark the row complete, conditional on it still holding this attempt's salts. If the write errors or matches no row, read the row back: a lost response for a write that did commit counts as success
 *
 * Attempts for the same user are serialized across tabs with the Web Locks API, so two tabs can't interleave their writes
 *
 * @param supabase - Client holding the invitee's session
 * @param userId - The invitee's auth UUID
 * @param password - Plaintext password (never leaves the browser; only its derived auth hash is sent)
 * @throws {Error} With a user-presentable message if setup can't be completed
 */
export async function setupAccount(
	supabase: SupabaseClient,
	userId: string,
	password: string,
	options: SetupAccountOptions = {},
): Promise<void> {
	const run = () => runSetup(supabase, userId, password, options);
	const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
	if (locks) {
		await locks.request(`allergyguide-account-setup:${userId}`, run);
	} else {
		await run();
	}
}

async function runSetup(
	supabase: SupabaseClient,
	userId: string,
	password: string,
	{ completeAttempts = 3, retryDelayMs = 500 }: SetupAccountOptions,
): Promise<void> {
	const existing = await readRow(supabase, userId);
	if (existing?.setup_complete) throw new Error(SETUP_ALREADY_COMPLETE_MESSAGE);

	let authSaltHex: string;

	if (existing && (await passwordOpensVault(password, existing))) {
		// Resume: the row already holds salts and a DEK for this password
		authSaltHex = existing.auth_salt;
	} else {
		if (existing && (await countDocuments(supabase, userId)) > 0) {
			throw new Error(SETUP_DATA_PROTECTED_MESSAGE);
		}

		// Fresh 16-byte salts and a new DEK
		authSaltHex = bufferToHex(
			window.crypto.getRandomValues(new Uint8Array(16)),
		);
		const kekSaltHex = bufferToHex(
			window.crypto.getRandomValues(new Uint8Array(16)),
		);
		const kek = await deriveKEK(password, kekSaltHex);
		const { encryptedDekBase64, ivBase64 } = await wrapDEK(
			await generateDEK(),
			kek,
		);

		// 1. Persist the salts first, so a live password is never without its salts
		const { error: rowError } = await supabase.from("authorized_users").upsert({
			id: userId,
			auth_salt: authSaltHex,
			kek_salt: kekSaltHex,
			encrypted_dek: encryptedDekBase64,
			dek_iv: ivBase64,
			setup_complete: false,
		});
		if (rowError) throw new Error(`Database Error: ${rowError.message}`);
	}

	// 2. Set the permanent password (the derived auth hash)
	const { error: authError } = await supabase.auth.updateUser({
		password: await deriveAuthHash(password, authSaltHex),
	});
	// When resuming, the password may already be this hash: Supabase rejects an identical password with `same_password`
	if (authError && authError.code !== "same_password") {
		throw new Error(`Auth Error: ${authError.message}`);
	}

	// 3. Mark complete, only if the row still holds this attempt's salts. RLS filters rather than errors, so require exactly one row
	let lastProblem = "";
	for (let attempt = 1; attempt <= completeAttempts; attempt++) {
		const { data, error } = await supabase
			.from("authorized_users")
			.update({ setup_complete: true })
			.eq("id", userId)
			.eq("auth_salt", authSaltHex)
			.select("id");
		if (!error && data?.length === 1) return;
		lastProblem = error?.message ?? "no row updated";

		// The write may have committed even though the response was lost (or an earlier attempt already committed it)
		const current = await readRow(supabase, userId).catch(() => null);
		if (current?.setup_complete && current.auth_salt === authSaltHex) return;

		if (attempt < completeAttempts) await sleep(retryDelayMs);
	}
	throw new Error(
		`Your password was set, but setup could not be finalized (${lastProblem}). Please try again.`,
	);
}

async function readRow(
	supabase: SupabaseClient,
	userId: string,
): Promise<VaultRow | null> {
	const { data, error } = await supabase
		.from("authorized_users")
		.select("auth_salt, kek_salt, encrypted_dek, dek_iv, setup_complete")
		.eq("id", userId)
		.maybeSingle();
	if (error) throw new Error(`Database Error: ${error.message}`);
	return (data as VaultRow | null) ?? null;
}

/** True if `password` unwraps the row's stored DEK (AES-GCM fails to unwrap with the wrong KEK) */
async function passwordOpensVault(
	password: string,
	row: VaultRow,
): Promise<boolean> {
	try {
		const kek = await deriveKEK(password, row.kek_salt);
		await unwrapDEK(row.encrypted_dek, row.dek_iv, kek);
		return true;
	} catch {
		return false;
	}
}

async function countDocuments(
	supabase: SupabaseClient,
	userId: string,
): Promise<number> {
	const { count, error } = await supabase
		.from("user_documents")
		.select("id", { count: "exact", head: true })
		.eq("user_id", userId);
	// If we can't tell, don't risk overwriting a DEK that protects data
	if (error || count === null) {
		throw new Error(
			`Database Error: could not check for saved data (${error?.message ?? "no count"}). Please try again.`,
		);
	}
	return count;
}
