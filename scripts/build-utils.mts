import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
	FormularySchema,
	NonBenefitSchema,
} from "../_ts/bc_coverage/schema.ts";
import { ENV_VARS } from "./build-config.mjs";

interface GitHubTreeItem {
	path: string;
	type: string;
}

/**
 * Copies static/legacy JavaScript files from the root `_legacy_js/` folder to `static/js/`.
 * This allows keeping source JS files separate from build artifacts.
 * Cleans destination first to ensure exact mirroring.
 */
export function copyLegacyJS() {
	const src = resolve("_legacy_js");
	const dest = resolve("static/js");

	if (!existsSync(src)) {
		console.warn("Warning: _legacy_js/ directory not found. Failing build");
		process.exit(1);
	}

	try {
		// Clean destination first to prevent stale files
		if (existsSync(dest)) {
			rmSync(dest, { recursive: true, force: true });
		}

		// Create fresh destination
		mkdirSync(dest, { recursive: true });

		cpSync(src, dest, { recursive: true, force: true });
		console.log(`Successfully synced _legacy_js to static/js`);
	} catch (error) {
		console.error("Failed to copy legacy JS files:", error);
		process.exit(1);
	}
}

/**
 * Validates the BC coverage snapshot from `secure_assets/` and copies it to `static/`, where the
 * public tool reads it. Throws (failing the build) if a file is missing, invalid or mismatched.
 */
export function copyBcCoverage() {
	const src = resolve("secure_assets/bc_coverage");
	const read = (file: string) =>
		JSON.parse(readFileSync(resolve(src, file), "utf-8"));
	const formulary = FormularySchema.parse(read("formulary.json"));
	const nonBenefit = NonBenefitSchema.parse(read("non_benefit.json"));
	if (formulary.asOf !== nonBenefit.asOf) {
		throw new Error(
			`BC coverage files are from different dates: ${formulary.asOf} and ${nonBenefit.asOf}`,
		);
	}
	cpSync(src, resolve("static/tool_assets/bc_coverage"), { recursive: true });
	console.log(`Copied BC coverage data as of ${formulary.asOf}`);
}

/**
 * Fetches a raw file from a private GitHub repository as a binary buffer
 * Uses the custom `application/vnd.github.raw` header to avoid base64 overhead
 * @param token - PAT with read-only scope ideally
 * @param repo - the repository string in "owner/repo" format
 * @param filepath - the full path to the file within the repository
 * @returns a promise resolving to a buffer containing the file's raw content
 * @throws {Error} If the fetch fails or the response is not OK
 */
export async function fetchFromGithubBinary(
	token: string,
	repo: string,
	filePath: string,
) {
	const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;

	// To fetch raw binary from GitHub API efficiently without base64 wrapper overhead, use the "Raw" media type header:
	const response = await fetch(url, {
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github.raw", // Request raw content
			"User-Agent": "Netlify-Function",
		},
	});

	if (!response.ok) {
		throw new Error(
			`Failed to fetch ${filePath}: ${response.status} ${response.statusText}`,
		);
	}

	// Get as ArrayBuffer and convert to Buffer for fs.writeFileSync
	const arrayBuffer = await response.arrayBuffer();
	return Buffer.from(arrayBuffer);
}

/**
 * Fetches all filesnames with a specific extension using the Git Tree API
 *
 * @param {string} token - GitHub PAT
 * @param {string} repo - "user/repo"
 * @param {string} branch - The branch to scan (e.g., "main")
 * @param {string} dirPath - Filter results to this directory (optional) e.g. "tools"
 * @param {string} extension - The file ending (e.g., ".json"), or "" for every file
 * @returns A Promise resolving to an array of file path strings
 * @throws {Error} If the Git Tree API request fails

 Example output with dirPath "tools" looking for jsons:
 [
  'tools/alice_foods.json',
  'tools/alice_protocols.json',
  'tools/user_configs/alice_config.json'
]
 */
export async function getPathsUsingGitTree(
	token: string,
	repo: string,
	branch: string,
	dirPath: string,
	extension: string,
): Promise<string[]> {
	// ?recursive=1 fetches the entire file tree in one go
	const url = `https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`;
	const ext =
		!extension || extension.startsWith(".") ? extension : `.${extension}`;

	const response = await fetch(url, {
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github.v3+json",
		},
	});

	if (!response.ok) {
		throw new Error(
			`GitHub API Error for tree fetch: ${response.status} ${response.statusText}`,
		);
	}

	const data = await response.json();

	// The API returns a flat array of all files in the repo
	return (data.tree as GitHubTreeItem[])
		.filter(
			(item) =>
				item.type === "blob" && // explicit check for file (blob)
				item.path.startsWith(dirPath) && // inside target dir
				item.path.endsWith(ext), // matches extension
		)
		.map((item) => item.path);
}

/**
 * Verifies that every non-admin user in Supabase `authorized_users` has an associated config file in secure_assets.
 * If the security config is invalid, the build terminates.
 */
export async function verifyUsersData() {
	console.log("Verifying Users Configuration...");

	const supabaseAdmin = createClient(
		ENV_VARS.SUPABASE_URL,
		ENV_VARS.SUPABASE_SECRET_KEY,
	);

	async function getAllUserIds(): Promise<string[]> {
		const { data, error } = await supabaseAdmin
			.from("authorized_users")
			.select("id"); // Select UUID

		if (error) {
			console.error("Could not get list of authorized users from db", error);
			process.exit(1);
		}
		return (data || []).map((row) => row.id);
	}

	const authUserIds = await getAllUserIds();

	// Check for File Existence
	const usersMissingConfig: string[] = [];

	// Resolve path relative to project root
	const configBaseDir = resolve("secure_assets/user_configs");

	authUserIds.forEach((uuid) => {
		const configPath = resolve(configBaseDir, `${uuid}_config.json`);

		if (!existsSync(configPath)) {
			usersMissingConfig.push(uuid);
		}
	});

	// Fail if any regular users are missing their config
	if (usersMissingConfig.length > 0) {
		console.error(
			"Build Failed: The following UUIDs are in authorized_users but missing a configuration file:",
		);
		console.error(JSON.stringify(usersMissingConfig, null, 2));
		console.error(
			`>> Expected file path on client: secure_assets/user_configs/{uuid}_config.json`,
		);
		process.exit(1);
	}

	console.log(`Security Config Verified: ${authUserIds.length} users checked.`);
}
