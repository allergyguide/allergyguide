// Builds the permission-gated pages (/members/<page>/). Runs LAST, after the public site is built.
//
// They get their own Zola build so that the public one never sees them: no content reaches the feed, sitemap, search index, tag pages or service worker cache.
// The result goes to Netlify's deploy-specific blob store (uploaded with the deploy, no public URL), and only netlify/edge-functions/members.ts serves it.

import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import toml from "fast-toml";
import { ENV_VARS } from "./build-config.mjs";
import { fetchFromGithubBinary, getPathsUsingGitTree } from "./build-utils.mjs";

const REMOTE_DIR = "private-tools/pages/";
const CONTENT_DIR = "content/members";
const BLOBS_DIR = ".netlify/blobs/deploy";

console.log("\n-----BUILD MEMBERS PAGES-----");

if (existsSync(CONTENT_DIR) || existsSync("public/members")) {
	console.error(
		`${CONTENT_DIR} existed during the public build, so gated pages may be in public/. Stop members:dev, delete ${CONTENT_DIR} and public/, then rebuild.`,
	);
	process.exit(1);
}

const { GITHUB_TOKEN, GITHUB_REPO } = ENV_VARS;
const files = await getPathsUsingGitTree(
	GITHUB_TOKEN,
	GITHUB_REPO,
	"main",
	REMOTE_DIR,
	"",
);
console.log(`Found ${files.length} files in ${REMOTE_DIR}`);

const outDir = mkdtempSync(path.join(tmpdir(), "members-"));
rmSync(BLOBS_DIR, { recursive: true, force: true });
try {
	await Promise.all(
		files.map(async (file) => {
			const dest = path.join(CONTENT_DIR, file.slice(REMOTE_DIR.length));
			const content = await fetchFromGithubBinary(
				GITHUB_TOKEN,
				GITHUB_REPO,
				file,
			);
			mkdirSync(path.dirname(dest), { recursive: true });
			writeFileSync(dest, content);
		}),
	);

	execFileSync("zola", ["build", "--force", "-o", outDir], {
		stdio: "inherit",
	});

	mkdirSync(BLOBS_DIR, { recursive: true });
	// Missing when there are no pages, or only drafts
	if (existsSync(`${outDir}/members`)) {
		cpSync(`${outDir}/members`, `${BLOBS_DIR}/members`, { recursive: true });
	}

	// Netlify doesn't apply netlify.toml headers to edge function responses, so members.ts sets them (CSP etc.) from this copy
	const siteHeaders = toml
		.parse(readFileSync("netlify.toml", "utf8"))
		.headers.find((h: { for: string }) => h.for === "/*").values;
	writeFileSync(`${BLOBS_DIR}/site-headers.json`, JSON.stringify(siteHeaders));
} finally {
	rmSync(CONTENT_DIR, { recursive: true, force: true });
	rmSync(outDir, { recursive: true, force: true });
}
console.log("---------------------------\n");
