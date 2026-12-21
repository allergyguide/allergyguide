// _ts/core/tests/setup-account.test.ts
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
	SETUP_ALREADY_COMPLETE_MESSAGE,
	SETUP_DATA_PROTECTED_MESSAGE,
	setupAccount,
} from "../auth/setup-account";
import { deriveAuthHash, deriveKEK } from "../crypto/derivation";
import { unwrapDEK } from "../crypto/encryption";

const USER_ID = "11111111-2222-3333-4444-555555555555";
const PASSWORD = "Correct-Horse-9";
const OTHER_PASSWORD = "Different-Pony-7";
const HEX32 = /^[0-9a-f]{32}$/;

type Row = {
	id: string;
	auth_salt: string;
	kek_salt: string;
	encrypted_dek: string;
	dek_iv: string;
	setup_complete: boolean;
};
type Err = { message: string } | null;

/**
 * Per-call outcomes for the writes:
 * - "ok": normal behaviour
 * - "fail": error, nothing written
 * - "lost": written on the server, but the client gets an error (response lost)
 */
type Outcome = "ok" | "fail" | "lost";

interface FakeOptions {
	documents?: number;
	upsert?: Outcome[];
	updateUser?: Outcome[];
	complete?: Outcome[];
}

/**
 * Stateful stand-in for Supabase with one user's `authorized_users` row, a document count and the live password
 * Writes to `authorized_users` follow the RLS policies: the row can't be changed once `setup_complete` is true
 */
function fakeDb(opts: FakeOptions = {}) {
	const state = {
		row: null as Row | null,
		documents: opts.documents ?? 0,
		password: null as string | null,
		upserts: [] as Row[],
		calls: [] as string[],
	};
	const queues = {
		upsert: [...(opts.upsert ?? [])],
		updateUser: [...(opts.updateUser ?? [])],
		complete: [...(opts.complete ?? [])],
	};
	const next = (q: Outcome[]): Outcome => q.shift() ?? "ok";
	const rls = { message: "new row violates row-level security policy" };

	const authorizedUsers = {
		select: () => ({
			eq: (_col: string, id: string) => ({
				maybeSingle: async () => {
					state.calls.push("read");
					const row =
						state.row && state.row.id === id ? { ...state.row } : null;
					return { data: row, error: null as Err };
				},
			}),
		}),
		upsert: async (row: Row) => {
			state.calls.push("upsert");
			const outcome = next(queues.upsert);
			if (outcome === "fail") return { error: { message: "network down" } };
			if (state.row?.setup_complete) return { error: rls };
			state.row = { ...row };
			state.upserts.push({ ...row });
			return { error: outcome === "lost" ? { message: "timeout" } : null };
		},
		update: (patch: Partial<Row>) => {
			const filters: [keyof Row, unknown][] = [];
			const builder = {
				eq(col: keyof Row, value: unknown) {
					filters.push([col, value]);
					return builder;
				},
				async select() {
					state.calls.push("complete");
					const outcome = next(queues.complete);
					if (outcome === "fail") {
						return { data: null, error: { message: "blip" } as Err };
					}
					const row = state.row;
					const matches =
						row !== null &&
						!row.setup_complete && // RLS: USING setup_complete = false
						filters.every(([col, value]) => row[col] === value);
					if (matches && row) Object.assign(row, patch);
					if (outcome === "lost") {
						return { data: null, error: { message: "timeout" } as Err };
					}
					return {
						data: matches ? [{ id: USER_ID }] : [],
						error: null as Err,
					};
				},
			};
			return builder;
		},
	};

	const userDocuments = {
		select: () => ({
			eq: async () => {
				state.calls.push("countDocs");
				return { count: state.documents, error: null as Err };
			},
		}),
	};

	const client = {
		from: (table: string) =>
			table === "authorized_users" ? authorizedUsers : userDocuments,
		auth: {
			updateUser: async ({ password }: { password: string }) => {
				state.calls.push("updateUser");
				const outcome = next(queues.updateUser);
				if (outcome === "fail") return { error: { message: "timeout" } };
				// Like Supabase: an identical password is rejected
				if (password === state.password) {
					return {
						error: {
							code: "same_password",
							message:
								"New password should be different from the old password.",
						},
					};
				}
				state.password = password;
				return { error: outcome === "lost" ? { message: "timeout" } : null };
			},
		},
	} as unknown as SupabaseClient;

	return { client, state };
}

const fast = { retryDelayMs: 0 };

/** The live password is the auth hash of the stored salt, and the stored DEK opens with the KEK of the stored salt */
async function expectLoginAndUnlockWork(
	state: ReturnType<typeof fakeDb>["state"],
	password = PASSWORD,
) {
	const row = state.row;
	expect(row).not.toBeNull();
	if (!row) return;
	expect(state.password).toBe(await deriveAuthHash(password, row.auth_salt));
	const dek = await unwrapDEK(
		row.encrypted_dek,
		row.dek_iv,
		await deriveKEK(password, row.kek_salt),
	);
	expect(dek.algorithm).toMatchObject({ name: "AES-GCM" });
}

describe("setupAccount", () => {
	it("saves the salts before setting the password, then marks setup complete", async () => {
		const { client, state } = fakeDb();
		await setupAccount(client, USER_ID, PASSWORD, fast);

		expect(state.calls).toEqual(["read", "upsert", "updateUser", "complete"]);
		expect(state.upserts[0]).toMatchObject({
			id: USER_ID,
			setup_complete: false,
		});
		expect(state.upserts[0].auth_salt).toMatch(HEX32);
		expect(state.upserts[0].kek_salt).toMatch(HEX32);
		expect(state.upserts[0].auth_salt).not.toBe(state.upserts[0].kek_salt);
		expect(state.row?.setup_complete).toBe(true);
	});

	it("stores values that let the user log in and unlock later", async () => {
		const { client, state } = fakeDb();
		await setupAccount(client, USER_ID, PASSWORD, fast);
		expect(state.password).not.toBe(PASSWORD);
		await expectLoginAndUnlockWork(state);
	});

	it("does not set the password if saving the salts fails", async () => {
		const { client, state } = fakeDb({ upsert: ["fail"] });
		await expect(setupAccount(client, USER_ID, PASSWORD, fast)).rejects.toThrow(
			"Database Error: network down",
		);
		expect(state.password).toBeNull();
	});

	it("retrying with the same password after the password step fails reuses the saved vault", async () => {
		const { client, state } = fakeDb({ updateUser: ["fail"] });
		await expect(setupAccount(client, USER_ID, PASSWORD, fast)).rejects.toThrow(
			"Auth Error: timeout",
		);
		const firstDek = state.row?.encrypted_dek;

		await setupAccount(client, USER_ID, PASSWORD, fast);
		expect(state.upserts).toHaveLength(1); // no second upsert: salts and DEK reused
		expect(state.row?.encrypted_dek).toBe(firstDek);
		expect(state.row?.setup_complete).toBe(true);
		await expectLoginAndUnlockWork(state);
	});

	it("resuming after only the final step failed keeps the DEK that protects saved data", async () => {
		const { client, state } = fakeDb({ complete: ["fail", "fail", "fail"] });
		await expect(setupAccount(client, USER_ID, PASSWORD, fast)).rejects.toThrow(
			/password was set, but setup could not be finalized/,
		);
		// The user can log in (password and salts match) and saves documents with this DEK
		await expectLoginAndUnlockWork(state);
		state.documents = 2;
		const dekBefore = state.row?.encrypted_dek;

		// Later they reopen /signup with the same password
		await setupAccount(client, USER_ID, PASSWORD, fast);
		expect(state.row?.encrypted_dek).toBe(dekBefore);
		expect(state.row?.setup_complete).toBe(true);
		expect(state.upserts).toHaveLength(1);
	});

	it("refuses a different password when saved data exists, changing nothing", async () => {
		const { client, state } = fakeDb({ complete: ["fail", "fail", "fail"] });
		await expect(
			setupAccount(client, USER_ID, PASSWORD, fast),
		).rejects.toThrow();
		state.documents = 1;
		const rowBefore = { ...state.row };
		const passwordBefore = state.password;

		await expect(
			setupAccount(client, USER_ID, OTHER_PASSWORD, fast),
		).rejects.toThrow(SETUP_DATA_PROTECTED_MESSAGE);
		expect(state.row).toEqual(rowBefore);
		expect(state.password).toBe(passwordBefore);
		await expectLoginAndUnlockWork(state); // the original password still works
	});

	it("a different password with no saved data starts over with fresh salts", async () => {
		const { client, state } = fakeDb({ updateUser: ["fail"] });
		await expect(
			setupAccount(client, USER_ID, PASSWORD, fast),
		).rejects.toThrow();

		await setupAccount(client, USER_ID, OTHER_PASSWORD, fast);
		expect(state.calls).toContain("countDocs");
		expect(state.upserts).toHaveLength(2);
		expect(state.upserts[1].auth_salt).not.toBe(state.upserts[0].auth_salt);
		await expectLoginAndUnlockWork(state, OTHER_PASSWORD);
	});

	it("retries marking setup complete after a transient failure", async () => {
		const { client, state } = fakeDb({ complete: ["fail"] });
		await setupAccount(client, USER_ID, PASSWORD, fast);
		expect(state.calls.filter((c) => c === "complete")).toHaveLength(2);
		expect(state.row?.setup_complete).toBe(true);
	});

	it("treats a lost response for a completed write as success", async () => {
		const { client, state } = fakeDb({ complete: ["lost"] });
		await setupAccount(client, USER_ID, PASSWORD, fast);
		expect(state.calls.filter((c) => c === "complete")).toHaveLength(1);
		expect(state.row?.setup_complete).toBe(true);
	});

	it("fails with a clear message if setup can never be marked complete", async () => {
		const { client, state } = fakeDb({ complete: ["fail", "fail", "fail"] });
		await expect(setupAccount(client, USER_ID, PASSWORD, fast)).rejects.toThrow(
			/password was set, but setup could not be finalized/,
		);
		expect(state.calls.filter((c) => c === "complete")).toHaveLength(3);
		expect(state.row?.setup_complete).toBe(false);
	});

	it("won't mark complete a row whose salts were replaced by another attempt", async () => {
		const { client, state } = fakeDb();
		// Simulate the race inside one attempt: another tab rewrites the salts right after this attempt sets the password
		const realUpdateUser = client.auth.updateUser.bind(client.auth);
		(client.auth as { updateUser: typeof realUpdateUser }).updateUser = async (
			attrs,
		) => {
			const result = await realUpdateUser(attrs);
			if (state.row) state.row.auth_salt = "0".repeat(32);
			return result;
		};

		await expect(setupAccount(client, USER_ID, PASSWORD, fast)).rejects.toThrow(
			/could not be finalized/,
		);
		expect(state.row?.setup_complete).toBe(false);
	});

	it("does nothing if setup is already complete", async () => {
		const { client, state } = fakeDb();
		await setupAccount(client, USER_ID, PASSWORD, fast);
		const done = { ...state.row };

		await expect(setupAccount(client, USER_ID, PASSWORD, fast)).rejects.toThrow(
			SETUP_ALREADY_COMPLETE_MESSAGE,
		);
		expect(state.row).toEqual(done);
	});

	it("runs attempts for the same user one at a time when Web Locks are available", async () => {
		const held: string[] = [];
		let active = 0;
		let maxActive = 0;
		let queue: Promise<unknown> = Promise.resolve();
		const locks = {
			request(name: string, fn: () => Promise<unknown>) {
				held.push(name);
				const run = queue.then(async () => {
					active++;
					maxActive = Math.max(maxActive, active);
					try {
						return await fn();
					} finally {
						active--;
					}
				});
				queue = run.catch(() => undefined);
				return run;
			},
		};
		Object.defineProperty(navigator, "locks", {
			value: locks,
			configurable: true,
		});
		try {
			const { client, state } = fakeDb();
			const results = await Promise.allSettled([
				setupAccount(client, USER_ID, PASSWORD, fast),
				setupAccount(client, USER_ID, OTHER_PASSWORD, fast),
			]);
			expect(held).toEqual([
				`allergyguide-account-setup:${USER_ID}`,
				`allergyguide-account-setup:${USER_ID}`,
			]);
			expect(maxActive).toBe(1);
			// The second attempt finds setup already complete and changes nothing
			expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
			await expectLoginAndUnlockWork(state);
		} finally {
			Reflect.deleteProperty(navigator, "locks");
		}
	});
});
