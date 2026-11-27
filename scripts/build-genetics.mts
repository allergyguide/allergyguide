import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import {
	checkGeneDrop,
	checkUnresolved,
	getPanelGenes,
} from "../_ts/genetics_reference/genetics_fetcher.mjs";
import {
	buildSymbolMap,
	checkMatcher,
	loadHgnc,
	resolvePanelGenes,
} from "../_ts/genetics_reference/hgnc.ts";
import {
	PanelsConfigSchema,
	type Snapshot,
	SnapshotSchema,
} from "../_ts/genetics_reference/schema.ts";

const CONFIG_PATH = resolve("_ts/genetics_reference/panels_config.json");
const OUTPUT_DIR = resolve("static/tool_assets/genetics_reference");
const OUTPUT_FILE = resolve(OUTPUT_DIR, "genetic_panels.json");

// Pinned HGNC complete set
// To update: upload a new dated, to R2, then change all three.
const HGNC_RELEASE = "2026-11-23";
const HGNC_URL = `https://assets.allergyguide.ca/genetics/${HGNC_RELEASE}_hgnc_complete_set.txt`;
const HGNC_SHA256 =
	"46b83736ec351f15e22331575dce2f08416c5233765b26a08c65e6b42e56b651";

/** Just what the drop guard reads, so a snapshot from before a schema change still counts. */
const PreviousCountsSchema = z.object({
	panels: z.array(z.object({ url: z.string(), genes: z.array(z.unknown()) })),
});

/** Gene counts per panel URL from the previous snapshot, for the drop guard. */
function readPreviousCounts(): Map<string, number> {
	if (!existsSync(OUTPUT_FILE)) return new Map();
	// Throws rather than skipping the guard: an unreadable previous snapshot needs a person to look
	const previous = PreviousCountsSchema.parse(
		JSON.parse(readFileSync(OUTPUT_FILE, "utf-8")),
	);
	return new Map(previous.panels.map((p) => [p.url, p.genes.length]));
}

/**
 * Refreshes the genetics panel snapshot from the vendor sites, resolving every gene to HGNC.
 * Not part of the deploy build: a vendor outage or redesign must not block deploys.
 * Fails fast, so a partial snapshot is never written (the committed one stays as-is).
 */
export async function buildGenetics() {
	console.log("Starting genetics panel fetcher...");

	const config = PanelsConfigSchema.parse(
		JSON.parse(readFileSync(CONFIG_PATH, "utf-8")),
	);
	const previousCounts = readPreviousCounts();
	const allowDrop = process.env.ALLOW_GENE_DROP === "1";
	const allowUnresolved = process.env.ALLOW_UNRESOLVED === "1";

	console.log(`Loading HGNC ${HGNC_RELEASE}...`);
	const hgnc = await loadHgnc(HGNC_URL, HGNC_SHA256);

	const panels: Snapshot["panels"] = [];
	let issueCount = 0;
	// Symbol clashes are a property of HGNC, not the panel: print each once, after all panels
	const conflicts = new Map<string, { line: string; panels: string[] }>();

	for (const panel of config) {
		console.log(`Fetching ${panel.name} (${panel.source})...`);
		const parsed = await getPanelGenes(panel);
		const { genes, issues } = resolvePanelGenes(
			hgnc,
			parsed.genes,
			parsed.coverageNotes,
		);
		const previousCount = previousCounts.get(panel.url);
		if (previousCounts.size > 0 && previousCount === undefined) {
			// Keyed by URL: a new panel, or an edited URL, has no previous count to compare
			console.warn(
				`  ! ${panel.name}: no previous count for its URL, drop guard skipped`,
			);
		}
		checkGeneDrop(panel.name, genes.length, previousCount, allowDrop);
		checkUnresolved(panel.name, genes, allowUnresolved);

		panels.push({
			...panel,
			verifiedOn: new Date().toISOString(),
			genes,
		});

		const renamed = genes.filter(
			(g) => g.hgnc_id && g.symbol !== g.vendorSymbol,
		).length;
		console.log(
			`  ${genes.length} genes (${renamed} renamed to current HGNC symbols)`,
		);
		for (const issue of issues) {
			if (issue.kind === "conflict") {
				const as =
					issue.conflict.as === "previous" ? "a previous symbol" : "an alias";
				const entry = conflicts.get(issue.vendorSymbol) ?? {
					line: `${issue.vendorSymbol} -> ${issue.symbol} (also ${as} of ${issue.conflict.symbols.join(", ")})`,
					panels: [],
				};
				entry.panels.push(panel.name);
				conflicts.set(issue.vendorSymbol, entry);
				continue;
			}
			issueCount++;
			if (issue.kind === "unknown") {
				console.warn(
					`  ! ${issue.vendorSymbol}: not found in HGNC, kept as-is`,
				);
			} else if (issue.kind === "ambiguous") {
				console.warn(
					`  ! ${issue.vendorSymbol}: ambiguous (${issue.candidates.join(", ")}), kept as-is`,
				);
			} else {
				console.warn(
					`  ! ${issue.vendorSymbol}: duplicate of ${issue.symbol}, skipped`,
				);
			}
		}

		// 1 s between requests
		await new Promise((r) => setTimeout(r, 1000));
	}

	if (conflicts.size > 0) {
		console.warn(
			"Symbol clashes (resolved, check the mapping is what the vendor means):",
		);
		for (const { line, panels } of conflicts.values()) {
			console.warn(`  ! ${line}: in ${panels.length} panel(s)`);
		}
		issueCount += conflicts.size;
	}

	const panelIds = new Set(
		panels.flatMap((p) => p.genes.flatMap((g) => g.hgnc_id ?? [])),
	);
	// Validate exactly what the frontend will read
	const output = SnapshotSchema.parse({
		hgncRelease: HGNC_RELEASE,
		panels,
		symbols: buildSymbolMap(hgnc, panelIds),
	});
	const mismatches = checkMatcher(hgnc, output);
	if (mismatches.length > 0) {
		throw new Error(
			`Browser matcher disagrees with HGNC resolution for ${mismatches.length} symbols:\n${mismatches.slice(0, 10).join("\n")}`,
		);
	}
	const { aliases, ambiguous } = output.symbols;
	console.log(
		`Symbol map: ${Object.keys(aliases).length} old names/aliases, ${Object.keys(ambiguous).length} ambiguous names`,
	);
	mkdirSync(OUTPUT_DIR, { recursive: true });
	// `npm run refresh:genetics` then runs Biome on it, so the committed file stays Biome-formatted
	writeFileSync(OUTPUT_FILE, `${JSON.stringify(output, null, "\t")}\n`);
	console.log(
		`Genetics panel data saved to ${OUTPUT_FILE}${issueCount ? ` (${issueCount} issues to review above)` : ""}`,
	);
}

// `npm run refresh:genetics`
if (import.meta.url.endsWith(process.argv[1])) {
	buildGenetics().catch((err) => {
		console.error(err);
		process.exitCode = 1;
	});
}
