// _internal-tools/check-db-security.ts
//
// Checks row-level security and get_user_salts behaviour against a Supabase project.
// Creates two throwaway users, runs the checks, then deletes the users (their rows should cascade).
//
// Local stack:
//   supabase start
//   DB_TEST_URL=http://127.0.0.1:54321 \
//   DB_TEST_PUBLISHABLE_KEY=<publishable/anon key from `supabase status`> \
//   DB_TEST_SECRET_KEY=<secret/service_role key from `supabase status`> \
//   npx tsx _internal-tools/check-db-security.ts
//
// Hosted project: add --allow-remote.
//   Captcha: login needs a valid token. Locally, use Cloudflare's Turnstile test secret: (1x0000000000000000000000000000000AA).
//   On a hosted project with a real Turnstile secret, set DB_TEST_CAPTCHA_TOKEN to a real token

import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { setupAccount } from "../_ts/core/auth/setup-account";
import { deriveAuthHash, deriveKEK } from "../_ts/core/crypto/derivation";
import { unwrapDEK } from "../_ts/core/crypto/encryption";

// The browser crypto helpers use window.crypto; Node 22 provides the same WebCrypto on globalThis
(globalThis as { window?: unknown }).window ??= globalThis;

const url = process.env.DB_TEST_URL ?? "";
const publishableKey = process.env.DB_TEST_PUBLISHABLE_KEY ?? "";
const secretKey = process.env.DB_TEST_SECRET_KEY ?? "";
const captchaToken =
	process.env.DB_TEST_CAPTCHA_TOKEN ?? "XXXX.DUMMY.TOKEN.XXXX";
const allowRemote = process.argv.includes("--allow-remote");

if (!url || !publishableKey || !secretKey) {
	console.error(
		"Set DB_TEST_URL, DB_TEST_PUBLISHABLE_KEY and DB_TEST_SECRET_KEY (see header comment).",
	);
	process.exit(2);
}
const host = new URL(url).hostname;
if (!["127.0.0.1", "localhost"].includes(host) && !allowRemote) {
	console.error(
		`Refusing to run against ${host}: this creates and deletes users. Pass --allow-remote to confirm.`,
	);
	process.exit(2);
}

const clientOptions = {
	auth: { autoRefreshToken: false, persistSession: false },
};
const admin = createClient(url, secretKey, clientOptions);
const anon = createClient(url, publishableKey, clientOptions);

const HEX32 = /^[0-9a-f]{32}$/;
const hex16 = () => randomBytes(16).toString("hex");

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok) {
		failures++;
		if (detail !== undefined)
			console.log("      ", JSON.stringify(detail, null, 1));
	}
}

interface TestUser {
	id: string;
	email: string;
	client: SupabaseClient;
}

async function makeUser(label: string): Promise<TestUser> {
	const email = `db-security-test-${label}-${Date.now()}@example.com`;
	const password = `${randomBytes(24).toString("hex")}Aa1!`;
	const { data, error } = await admin.auth.admin.createUser({
		email,
		password,
		email_confirm: true,
	});
	if (error || !data.user)
		throw new Error(`createUser ${label}: ${error?.message}`);

	const client = createClient(url, publishableKey, clientOptions);
	const { error: signInError } = await client.auth.signInWithPassword({
		email,
		password,
		options: { captchaToken },
	});
	if (signInError) {
		await admin.auth.admin.deleteUser(data.user.id);
		throw new Error(`signIn ${label}: ${signInError.message}`);
	}
	return { id: data.user.id, email, client };
}

function metadataRow(id: string, setupComplete: boolean) {
	return {
		id,
		auth_salt: hex16(),
		kek_salt: hex16(),
		encrypted_dek: "dGVzdA==",
		dek_iv: "dGVzdA==",
		setup_complete: setupComplete,
	};
}

async function checkAuthorizedUsers(a: TestUser, b: TestUser) {
	const forged = await a.client
		.from("authorized_users")
		.insert(metadataRow(b.id, false));
	check("A cannot insert a metadata row for B", forged.error !== null, forged);

	const ownInsert = await a.client
		.from("authorized_users")
		.insert(metadataRow(a.id, false));
	check("A can insert own metadata row", ownInsert.error === null, ownInsert);

	const ownSelect = await a.client.from("authorized_users").select("id");
	check(
		"A sees only own metadata row",
		!ownSelect.error &&
			ownSelect.data?.length === 1 &&
			ownSelect.data[0].id === a.id,
		ownSelect,
	);

	// Signup retry flow: overwrite own row while setup is incomplete, then complete it.
	const retry = metadataRow(a.id, false);
	const upsert = await a.client
		.from("authorized_users")
		.upsert(retry)
		.select("auth_salt");
	check(
		"A can upsert own row while setup incomplete (signup retry)",
		!upsert.error && upsert.data?.[0]?.auth_salt === retry.auth_salt,
		upsert,
	);

	const complete = await a.client
		.from("authorized_users")
		.update({ setup_complete: true })
		.eq("id", a.id)
		.select("id");
	check(
		"A can mark own row setup_complete",
		!complete.error && complete.data?.length === 1,
		complete,
	);

	// Once complete, the row is locked for the user.
	const lockedUpdate = await a.client
		.from("authorized_users")
		.update({ auth_salt: hex16() })
		.eq("id", a.id)
		.select("id");
	check(
		"A cannot update own row after setup_complete",
		!lockedUpdate.error && lockedUpdate.data?.length === 0,
		lockedUpdate,
	);

	const lockedUpsert = await a.client
		.from("authorized_users")
		.upsert(metadataRow(a.id, true));
	check(
		"A cannot upsert over own completed row",
		lockedUpsert.error !== null,
		lockedUpsert,
	);

	const ownDelete = await a.client
		.from("authorized_users")
		.delete()
		.eq("id", a.id)
		.select("id");
	check(
		"A cannot delete own metadata row",
		!ownDelete.error && ownDelete.data?.length === 0,
		ownDelete,
	);

	const bRow = metadataRow(b.id, true);
	const bInsert = await b.client.from("authorized_users").insert(bRow);
	check(
		"B can insert own completed metadata row",
		bInsert.error === null,
		bInsert,
	);

	const crossUpdate = await a.client
		.from("authorized_users")
		.update({ auth_salt: hex16() })
		.eq("id", b.id)
		.select("id");
	check(
		"A cannot update B's row",
		!crossUpdate.error && crossUpdate.data?.length === 0,
		crossUpdate,
	);

	const stored = await admin
		.from("authorized_users")
		.select("auth_salt, setup_complete")
		.eq("id", a.id)
		.single();
	check(
		"A's stored row is unchanged after the blocked writes",
		stored.data?.auth_salt === retry.auth_salt &&
			stored.data?.setup_complete === true,
		stored,
	);

	return bRow;
}

async function checkUserDocuments(a: TestUser, b: TestUser) {
	const doc = await a.client
		.from("user_documents")
		.insert({ doc_type: "test", encrypted_blob: "eA==", iv: "eA==" })
		.select("id, user_id")
		.single();
	check(
		"A can insert own document (user_id defaults to A)",
		!doc.error && doc.data?.user_id === a.id,
		doc,
	);
	const docId: string = doc.data?.id ?? "";

	const bSelect = await b.client.from("user_documents").select("id");
	check(
		"B cannot see A's documents",
		!bSelect.error && bSelect.data?.length === 0,
		bSelect,
	);

	const bUpdate = await b.client
		.from("user_documents")
		.update({ encrypted_blob: "eQ==" })
		.eq("id", docId)
		.select("id");
	check(
		"B cannot update A's document",
		!bUpdate.error && bUpdate.data?.length === 0,
		bUpdate,
	);

	const bDelete = await b.client
		.from("user_documents")
		.delete()
		.eq("id", docId)
		.select("id");
	check(
		"B cannot delete A's document",
		!bDelete.error && bDelete.data?.length === 0,
		bDelete,
	);

	const bForge = await b.client.from("user_documents").insert({
		user_id: a.id,
		doc_type: "test",
		encrypted_blob: "eA==",
		iv: "eA==",
	});
	check("B cannot insert a document owned by A", bForge.error !== null, bForge);

	const reassign = await a.client
		.from("user_documents")
		.update({ user_id: b.id })
		.eq("id", docId)
		.select("id");
	check(
		"A cannot reassign own document to B",
		reassign.error !== null,
		reassign,
	);
}

async function checkAnonymous() {
	for (const table of ["authorized_users", "user_documents"]) {
		const res = await anon.from(table).select("id");
		check(
			`Anonymous cannot read ${table}`,
			res.error !== null || res.data?.length === 0,
			res,
		);
	}
}

async function checkSalts(
	knownEmail: string,
	knownRow: { auth_salt: string; kek_salt: string },
) {
	const known = await anon.rpc("get_user_salts", {
		user_email: knownEmail.toUpperCase(),
	});
	check(
		"get_user_salts returns the stored salts for a known email (case-insensitive)",
		!known.error &&
			known.data?.auth_salt === knownRow.auth_salt &&
			known.data?.kek_salt === knownRow.kek_salt,
		known,
	);

	const unknownEmail = `nobody-${Date.now()}@example.com`;
	const first = await anon.rpc("get_user_salts", { user_email: unknownEmail });
	const second = await anon.rpc("get_user_salts", { user_email: unknownEmail });
	const other = await anon.rpc("get_user_salts", {
		user_email: `other-${unknownEmail}`,
	});

	check(
		"Fake salts for an unknown email are 32 hex chars, the same format as real salts",
		!first.error &&
			HEX32.test(first.data?.auth_salt ?? "") &&
			HEX32.test(first.data?.kek_salt ?? ""),
		first,
	);
	check(
		"Fake salts are stable for the same email",
		JSON.stringify(first.data) === JSON.stringify(second.data),
		[first.data, second.data],
	);
	check(
		"Fake salts differ between emails, and auth_salt differs from kek_salt",
		!other.error &&
			first.data?.auth_salt !== other.data?.auth_salt &&
			first.data?.auth_salt !== first.data?.kek_salt,
		[first.data, other.data],
	);
}

/**
 * End-to-end signup: runs the real setupAccount() against the database, then logs in and
 * unlocks the same way login-client.ts does (get_user_salts -> auth hash sign-in -> unwrap the DEK)
 */
async function checkSignupFlow(c: TestUser) {
	const vaultPassword = "Correct-Horse-9!";

	try {
		await setupAccount(c.client, c.id, vaultPassword, { retryDelayMs: 0 });
		check("setupAccount completes against the real database", true);
	} catch (err) {
		check(
			"setupAccount completes against the real database",
			false,
			String(err),
		);
		return;
	}

	const stored = await admin
		.from("authorized_users")
		.select("setup_complete")
		.eq("id", c.id)
		.single();
	check(
		"setupAccount leaves the row marked setup_complete",
		stored.data?.setup_complete === true,
		stored,
	);

	// Fresh client, as on the login page
	const loginClient = createClient(url, publishableKey, clientOptions);
	const salts = await loginClient.rpc("get_user_salts", {
		user_email: c.email,
	});
	const authHash = await deriveAuthHash(
		vaultPassword,
		salts.data?.auth_salt ?? "",
	);
	const signIn = await loginClient.auth.signInWithPassword({
		email: c.email,
		password: authHash,
		options: { captchaToken },
	});
	check(
		"After signup, the user can sign in with the derived auth hash",
		!signIn.error && !!signIn.data.session,
		signIn.error,
	);

	const row = await loginClient
		.from("authorized_users")
		.select("encrypted_dek, dek_iv")
		.eq("id", c.id)
		.single();
	let unlocked = false;
	try {
		const kek = await deriveKEK(vaultPassword, salts.data?.kek_salt ?? "");
		await unwrapDEK(row.data?.encrypted_dek ?? "", row.data?.dek_iv ?? "", kek);
		unlocked = true;
	} catch {
		unlocked = false;
	}
	check(
		"After signup, the user can unlock their vault (unwrap the DEK)",
		unlocked,
		row,
	);

	// Running setup again once complete must not be able to replace the vault
	let rerunBlocked = false;
	try {
		await setupAccount(loginClient, c.id, "Another-Pass-1!", {
			retryDelayMs: 0,
		});
	} catch {
		rerunBlocked = true;
	}
	check("setupAccount cannot overwrite a completed vault", rerunBlocked);
}

/**
 * A setup whose last step ("mark complete") failed leaves a working password and an incomplete row.
 * If the user then saves data, re-running setup must never replace the DEK that protects it
 */
async function checkPartialSetupRecovery(d: TestUser) {
	const vaultPassword = "Correct-Horse-9!";
	await setupAccount(d.client, d.id, vaultPassword, { retryDelayMs: 0 });
	// Simulate the final step never landing
	await admin
		.from("authorized_users")
		.update({ setup_complete: false })
		.eq("id", d.id);
	const insertDoc = await d.client.from("user_documents").insert({
		doc_type: "test",
		encrypted_blob: "dGVzdA==",
		iv: "dGVzdA==",
	});
	check(
		"Partial setup: the user can save a document",
		!insertDoc.error,
		insertDoc.error,
	);

	const before = await admin
		.from("authorized_users")
		.select("auth_salt, kek_salt, encrypted_dek, dek_iv")
		.eq("id", d.id)
		.single();

	let refusal = "";
	try {
		await setupAccount(d.client, d.id, "Another-Pass-1!", { retryDelayMs: 0 });
	} catch (err) {
		refusal = String(err);
	}
	const afterRefusal = await admin
		.from("authorized_users")
		.select("auth_salt, kek_salt, encrypted_dek, dek_iv, setup_complete")
		.eq("id", d.id)
		.single();
	check(
		"Partial setup + saved data: a different password is refused and nothing changes",
		refusal.includes("different password") &&
			JSON.stringify({ ...afterRefusal.data, setup_complete: undefined }) ===
				JSON.stringify({ ...before.data, setup_complete: undefined }),
		{ refusal, before: before.data, after: afterRefusal.data },
	);

	let resumeError = "";
	try {
		await setupAccount(d.client, d.id, vaultPassword, { retryDelayMs: 0 });
	} catch (err) {
		resumeError = String(err);
	}
	const afterResume = await admin
		.from("authorized_users")
		.select("encrypted_dek, setup_complete")
		.eq("id", d.id)
		.single();
	check(
		"Partial setup: the same password resumes, keeps the DEK and completes setup",
		resumeError === "" &&
			afterResume.data?.setup_complete === true &&
			afterResume.data?.encrypted_dek === before.data?.encrypted_dek,
		{ resumeError, after: afterResume.data },
	);
}

async function main() {
	const users: TestUser[] = [];
	try {
		const a = await makeUser("a");
		users.push(a);
		const b = await makeUser("b");
		users.push(b);

		const bRow = await checkAuthorizedUsers(a, b);
		await checkUserDocuments(a, b);
		await checkAnonymous();
		await checkSalts(b.email, bRow);

		const c = await makeUser("c");
		users.push(c);
		await checkSignupFlow(c);

		const d = await makeUser("d");
		users.push(d);
		await checkPartialSetupRecovery(d);
	} finally {
		for (const user of users) {
			const { error } = await admin.auth.admin.deleteUser(user.id);
			if (error)
				console.error(
					`Cleanup: could not delete ${user.email}: ${error.message}`,
				);
		}
	}

	console.log(
		failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`,
	);
	process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
