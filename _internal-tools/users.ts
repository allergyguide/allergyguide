// _internal-tools/users.ts
//
// Admin CLI for allergyguide accounts
//
//   npx tsx _internal-tools/users.ts list
//   npx tsx _internal-tools/users.ts invite <email>   invite, or re-send if they never finished signup
//   npx tsx _internal-tools/users.ts reset  <email>   lost password: wipe their vault, send a fresh invite
//   npx tsx _internal-tools/users.ts revoke <email>   delete the account and its config
//
// Flags:
//   --local            Target the local Docker stack (`supabase start`). Configs go to supabase/.temp/user_configs
//                      (gitignored), git is skipped, and the invite email lands in Mailpit (http://127.0.0.1:54324)
//                      when the stack runs with SUPABASE_AUTH_SMTP_ENABLED=false.
//   --config-dir=PATH  Override the user_configs directory
//   --redirect=URL     Override where the invite link lands
//   --confirm=EMAIL    Confirm reset/revoke without a prompt
//   --no-git           Don't commit config changes (production)
//   --git              With --local, commit config changes too (point --config-dir at a scratch git repo)
//
// Every command checks the current state first.
// Production config changes are committed to the private repo but must manually be pushed.

import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import {
	createClient,
	type SupabaseClient,
	type User,
} from "@supabase/supabase-js";

const REPO_ROOT = resolve(__dirname, "..");
const PRIVATE_CONFIG_DIR = resolve(
	REPO_ROOT,
	"../allergyguide-private/private-tools/user_configs",
);
const CONFIG_SUFFIX = "_config.json";

// ---------------------------------------------------------------------------------------------
// Arguments and target
// ---------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const flagValue = (name: string) =>
	args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const positional = args.filter((a) => !a.startsWith("--"));
const [command, rawEmail] = positional;

interface Target {
	label: string;
	url: string;
	secretKey: string;
	redirect: string;
	configDir: string;
	useGit: boolean;
}

async function resolveTarget(): Promise<Target> {
	if (flag("local")) {
		let status: { API_URL?: string; SECRET_KEY?: string };
		try {
			const out = execFileSync("supabase", ["status", "-o", "json"], {
				cwd: REPO_ROOT,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
				// The CLI must resolve every env() in config.jsonc just to parse it. These placeholders are
				// only for reading status; they don't change the running stack
				env: {
					...process.env,
					SUPABASE_AUTH_SMTP_ENABLED:
						process.env.SUPABASE_AUTH_SMTP_ENABLED ?? "false",
					SUPABASE_AUTH_SMTP_PASS:
						process.env.SUPABASE_AUTH_SMTP_PASS ?? "local-placeholder",
					SUPABASE_AUTH_CAPTCHA_SECRET:
						process.env.SUPABASE_AUTH_CAPTCHA_SECRET ?? "local-placeholder",
				},
			});
			status = JSON.parse(out.slice(out.indexOf("{")));
		} catch (err) {
			const detail = (err as { stderr?: string }).stderr?.trim();
			throw new Error(
				`Could not read the local stack's status (is it running? \`supabase start\`)${detail ? `:\n  ${detail}` : ""}`,
			);
		}
		if (!status.API_URL || !status.SECRET_KEY)
			throw new Error(
				"Could not read API_URL / SECRET_KEY from `supabase status`.",
			);
		return {
			label: "LOCAL",
			url: status.API_URL,
			secretKey: status.SECRET_KEY,
			redirect: flagValue("redirect") ?? "http://localhost:8888/signup",
			configDir:
				flagValue("config-dir") ??
				resolve(REPO_ROOT, "supabase/.temp/user_configs"),
			useGit: flag("git"), // --git: exercise the commit step against a scratch repo via --config-dir
		};
	}

	// Production: loaded lazily so --local never reads .env
	const { ENV_VARS } = await import("../scripts/build-config.mjs");
	return {
		label: "PRODUCTION",
		url: ENV_VARS.SUPABASE_URL,
		secretKey: ENV_VARS.SUPABASE_SECRET_KEY,
		redirect: flagValue("redirect") ?? "https://allergyguide.ca/signup",
		configDir: flagValue("config-dir") ?? PRIVATE_CONFIG_DIR,
		useGit: !flag("no-git"),
	};
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function isValidEmail(email: string): boolean {
	if (!email || email.length > 254) return false;
	const parts = email.split("@");
	if (parts.length !== 2 || parts[0].length > 64) return false;
	return /^(?!\.)(?!.*\.\.)[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/.test(
		email,
	);
}

function defaultConfig(email: string, uuid: string) {
	return {
		name: email.split("@")[0],
		uuid,
		tools: {
			oit_calculator: {
				provisioned_foods: ["shared-tool-assets/brand_foods.json"],
				provisioned_protocols: [],
				handouts: [
					"protocol",
					"oit_calculator/_master_oit_patient_resource.pdf",
				],
			},
			ofc_index: {
				provisioned_foods: ["shared-tool-assets/brand_foods.json"],
			},
		},
	};
}

async function listAllUsers(admin: SupabaseClient): Promise<User[]> {
	const users: User[] = [];
	for (let page = 1; ; page++) {
		const { data, error } = await admin.auth.admin.listUsers({
			page,
			perPage: 1000,
		});
		if (error) throw new Error(`listUsers: ${error.message}`);
		users.push(...data.users);
		if (data.users.length < 1000) return users;
	}
}

async function findUser(
	admin: SupabaseClient,
	email: string,
): Promise<User | undefined> {
	const users = await listAllUsers(admin);
	return users.find((u) => u.email?.toLowerCase() === email);
}

interface VaultRow {
	id: string;
	setup_complete: boolean;
}

// PostgREST caps every response at api.max_rows (1000), so read in pages
const PAGE_SIZE = 1000;

async function getVaultRows(
	admin: SupabaseClient,
): Promise<Map<string, VaultRow>> {
	const rows = new Map<string, VaultRow>();
	for (let from = 0; ; from += PAGE_SIZE) {
		const { data, error } = await admin
			.from("authorized_users")
			.select("id, setup_complete")
			.order("id")
			.range(from, from + PAGE_SIZE - 1);
		if (error) throw new Error(`authorized_users: ${error.message}`);
		for (const r of (data ?? []) as VaultRow[]) rows.set(r.id, r);
		if (!data || data.length < PAGE_SIZE) return rows;
	}
}

/** One user's vault row; decisions about a single account never depend on a (possibly truncated) full-table read */
async function getVaultRow(
	admin: SupabaseClient,
	userId: string,
): Promise<VaultRow | undefined> {
	const { data, error } = await admin
		.from("authorized_users")
		.select("id, setup_complete")
		.eq("id", userId)
		.maybeSingle();
	if (error) throw new Error(`authorized_users: ${error.message}`);
	return (data as VaultRow | null) ?? undefined;
}

async function countDocuments(
	admin: SupabaseClient,
	userId: string,
): Promise<number> {
	const { count, error } = await admin
		.from("user_documents")
		.select("id", { count: "exact", head: true })
		.eq("user_id", userId);
	if (error) throw new Error(`user_documents: ${error.message}`);
	return count ?? 0;
}

type Status =
	| "active"
	| "setup incomplete"
	| "link opened, no password"
	| "invited, link not opened";

function statusOf(user: User, row: VaultRow | undefined): Status {
	if (row?.setup_complete) return "active";
	if (row) return "setup incomplete";
	return user.email_confirmed_at
		? "link opened, no password"
		: "invited, link not opened";
}

class ConfigStore {
	constructor(
		private dir: string,
		private useGit: boolean,
	) {}

	path(uuid: string) {
		return resolve(this.dir, `${uuid}${CONFIG_SUFFIX}`);
	}

	exists(uuid: string) {
		return existsSync(this.path(uuid));
	}

	read(uuid: string): Record<string, unknown> | null {
		return this.exists(uuid)
			? JSON.parse(readFileSync(this.path(uuid), "utf8"))
			: null;
	}

	write(uuid: string, config: Record<string, unknown>) {
		mkdirSync(this.dir, { recursive: true });
		writeFileSync(this.path(uuid), `${JSON.stringify(config, null, 2)}\n`);
	}

	remove(uuid: string) {
		if (this.exists(uuid)) unlinkSync(this.path(uuid));
	}

	listUuids(): string[] {
		if (!existsSync(this.dir)) return [];
		return readdirSync(this.dir)
			.filter((f) => f.endsWith(CONFIG_SUFFIX))
			.map((f) => f.slice(0, -CONFIG_SUFFIX.length));
	}

	/** Commits only the given configs (added, changed or deleted). Never pushes */
	commit(uuids: string[], message: string) {
		if (!this.useGit) return;
		const git = (...a: string[]) =>
			execFileSync("git", a, { cwd: this.dir, encoding: "utf8" });
		const files = uuids
			.map((u) => `${u}${CONFIG_SUFFIX}`)
			.filter((f) => {
				if (existsSync(resolve(this.dir, f))) return true;
				try {
					git("ls-files", "--error-unmatch", f); // deleted but tracked
					return true;
				} catch {
					return false;
				}
			});
		if (files.length === 0) return;
		try {
			git("add", "-A", "--", ...files);
			git("commit", "-m", message, "--", ...files);
			console.log(`  ✓ committed to ${dirname(this.dir)} (not pushed)`);
		} catch (err) {
			console.error(
				"  ✗ git commit failed; commit these files by hand:",
				files,
				err,
			);
		}
	}
}

async function confirmDestructive(
	action: string,
	email: string,
): Promise<void> {
	const given = flagValue("confirm");
	if (given !== undefined) {
		if (given.toLowerCase() !== email)
			throw new Error("--confirm does not match the email. Nothing changed.");
		return;
	}
	if (!process.stdin.isTTY)
		throw new Error(`Refusing to ${action} without --confirm=${email}`);
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const answer = await rl.question(`Type the email to ${action} ${email}: `);
	rl.close();
	if (answer.trim().toLowerCase() !== email)
		throw new Error("Confirmation did not match. Nothing changed.");
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

interface Ctx {
	admin: SupabaseClient;
	target: Target;
	configs: ConfigStore;
}

async function sendInvite(ctx: Ctx, email: string): Promise<string> {
	const { data, error } = await ctx.admin.auth.admin.inviteUserByEmail(email, {
		redirectTo: ctx.target.redirect,
	});
	if (error || !data.user)
		throw new Error(`Invite failed: ${error?.message ?? "no user returned"}`);
	return data.user.id;
}

/**
 * Deletes the auth user (their vault rows cascade) and invites the same email again.
 * The user gets a new UUID, so their config moves to the new filename with its contents kept
 */
async function recreate(ctx: Ctx, user: User, email: string, reason: string) {
	const oldConfig = ctx.configs.read(user.id);

	const { error } = await ctx.admin.auth.admin.deleteUser(user.id);
	if (error)
		throw new Error(`Delete failed: ${error.message}. Nothing changed.`);
	console.log(`  ✓ deleted account ${user.id} (vault rows removed)`);

	let newId: string;
	try {
		newId = await sendInvite(ctx, email);
	} catch (err) {
		throw new Error(
			`${(err as Error).message}\n` +
				`  The old account is gone, but its config is untouched at ${ctx.configs.path(user.id)}.\n` +
				`  Run \`invite ${email}\` again, then copy that config's settings to the new UUID's file.`,
		);
	}
	console.log(`  ✓ invite sent → ${ctx.target.redirect} (new UUID ${newId})`);

	ctx.configs.write(newId, {
		...(oldConfig ?? defaultConfig(email, newId)),
		uuid: newId,
	});
	ctx.configs.remove(user.id);
	console.log(
		`  ✓ config ${oldConfig ? "moved" : "created"}: ${ctx.configs.path(newId)}`,
	);
	ctx.configs.commit([user.id, newId], `${reason} for ${email}`);
}

async function cmdInvite(ctx: Ctx, email: string) {
	const existing = await findUser(ctx.admin, email);

	if (!existing) {
		const id = await sendInvite(ctx, email);
		console.log(`  ✓ invite sent → ${ctx.target.redirect} (UUID ${id})`);
		if (!ctx.configs.exists(id))
			ctx.configs.write(id, defaultConfig(email, id));
		console.log(`  ✓ config: ${ctx.configs.path(id)}`);
		ctx.configs.commit([id], `Provision config for ${email}`);
		return;
	}

	const row = await getVaultRow(ctx.admin, existing.id);
	const status = statusOf(existing, row);
	console.log(`  existing account: ${status}`);

	if (status === "active")
		throw new Error(
			"Already set up. For a lost password use `reset`. Nothing changed.",
		);

	if (status === "invited, link not opened") {
		// Supabase re-sends the invite for invitees who haven't confirmed yet; the UUID stays the same
		await sendInvite(ctx, email);
		console.log(`  ✓ invite re-sent → ${ctx.target.redirect}`);
		if (!ctx.configs.exists(existing.id)) {
			ctx.configs.write(existing.id, defaultConfig(email, existing.id));
			console.log(
				`  ✓ config was missing, created: ${ctx.configs.path(existing.id)}`,
			);
			ctx.configs.commit([existing.id], `Provision config for ${email}`);
		}
		return;
	}

	// The link was used (email confirmed), so Supabase won't send another invite. Recreating is the only way to send a fresh link. It's only automatic when there's nothing to lose
	if ((await countDocuments(ctx.admin, existing.id)) > 0)
		throw new Error(
			"Setup is incomplete but saved data exists. Ask whether they can still log in; if not, use `reset`. Nothing changed.",
		);
	await recreate(ctx, existing, email, "Re-invite (signup never finished)");
}

async function cmdReset(ctx: Ctx, email: string) {
	const user = await findUser(ctx.admin, email);
	if (!user) throw new Error("No account with that email. Nothing changed.");
	const docs = await countDocuments(ctx.admin, user.id);
	console.log(
		`  This permanently deletes ${docs} saved document(s) and sends a fresh invite. Tool permissions are kept.`,
	);
	await confirmDestructive("reset", email);
	await recreate(ctx, user, email, "Reset account");
}

async function cmdRevoke(ctx: Ctx, email: string) {
	const user = await findUser(ctx.admin, email);
	if (!user) {
		console.log("  no account with that email");
		return;
	}
	await confirmDestructive("revoke", email);
	const { error } = await ctx.admin.auth.admin.deleteUser(user.id);
	if (error)
		throw new Error(`Delete failed: ${error.message}. Nothing changed.`);
	console.log(`  ✓ deleted account ${user.id} (vault rows removed)`);
	ctx.configs.remove(user.id);
	console.log("  ✓ config removed");
	ctx.configs.commit([user.id], `Revoke access for ${email}`);
}

async function cmdList(ctx: Ctx) {
	const [users, rows] = await Promise.all([
		listAllUsers(ctx.admin),
		getVaultRows(ctx.admin),
	]);
	const known = new Set(users.map((u) => u.id));

	const table = users
		.sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""))
		.map((u) => ({
			email: u.email ?? "(none)",
			status: statusOf(u, rows.get(u.id)),
			config: ctx.configs.exists(u.id) ? "✓" : "MISSING",
			last_sign_in: u.last_sign_in_at?.slice(0, 10) ?? "-",
			uuid: u.id,
		}));
	if (table.length) console.table(table);
	else console.log("  no accounts");

	const orphans = ctx.configs.listUuids().filter((id) => !known.has(id));
	if (orphans.length)
		console.log(
			"  Configs with no matching account (safe to delete):\n" +
				orphans.map((id) => `    ${ctx.configs.path(id)}`).join("\n"),
		);
}

// ---------------------------------------------------------------------------------------------

async function main() {
	const commands: Record<
		string,
		((ctx: Ctx, email: string) => Promise<void>) | undefined
	> = {
		invite: cmdInvite,
		reset: cmdReset,
		revoke: cmdRevoke,
		list: (ctx) => cmdList(ctx),
	};
	const run = commands[command ?? ""];
	if (!run) {
		console.error(
			"Usage: npx tsx _internal-tools/users.ts <list|invite|reset|revoke> [email] [--local] [--confirm=EMAIL] [--config-dir=PATH] [--redirect=URL] [--no-git]",
		);
		process.exit(2);
	}

	const email = (rawEmail ?? "").trim().toLowerCase();
	if (command !== "list" && !isValidEmail(email)) {
		console.error("Provide a valid email address.");
		process.exit(2);
	}

	const target = await resolveTarget();
	console.log(
		`Target: ${target.label} (${new URL(target.url).host}) · configs: ${target.configDir}${target.useGit ? "" : " · no git"}`,
	);
	// The config dir must exist before touching any account, with or without git. Only the default local
	// scratch dir (supabase/.temp/user_configs) is created on demand
	const createdOnDemand = flag("local") && !flagValue("config-dir");
	if (command !== "list" && !createdOnDemand && !existsSync(target.configDir))
		throw new Error(
			`Config directory not found: ${target.configDir}. Nothing changed.`,
		);

	const admin = createClient(target.url, target.secretKey, {
		auth: { autoRefreshToken: false, persistSession: false },
	});
	await run(
		{
			admin,
			target,
			configs: new ConfigStore(target.configDir, target.useGit),
		},
		email,
	);
}

main().catch((err) => {
	console.error(`✗ ${(err as Error).message}`);
	process.exit(1);
});
