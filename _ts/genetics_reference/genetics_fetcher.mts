import { JSDOM } from "jsdom";
import { z } from "zod";
import { type Gene, GeneSymbolSchema, type PanelConfig } from "./schema";

/** What a vendor page gives */
export interface ParsedPanel {
	genes: string[];
	/** Vendor coverage limitations, keyed by vendor symbol (as in `genes`). */
	coverageNotes?: Record<string, string>;
}

/** Pure parser: page HTML in, gene symbols out. Throws if the page structure has changed. */
type Parser = (html: string, url: string) => ParsedPanel;

/**
 * Blueprint: the "Panel Content" button's `data-bs-target` points at the * collapse section holding the gene table.
 */
export function parseBlueprint(html: string, url: string): ParsedPanel {
	const document = new JSDOM(html).window.document;

	const panelContentButton = Array.from(
		document.querySelectorAll("button"),
	).find((button) => button.textContent?.trim() === "Panel Content");
	if (!panelContentButton) {
		throw new Error(
			`Could not find "Panel Content" button at ${url}. The website structure may have changed.`,
		);
	}

	const targetId = panelContentButton.getAttribute("data-bs-target");
	if (!targetId) {
		throw new Error(
			`Could not find "data-bs-target" on "Panel Content" button at ${url}.`,
		);
	}

	// data-bs-target is a CSS selector like "#id"
	const contentDiv = document.querySelector(targetId);
	if (!contentDiv) {
		throw new Error(
			`Could not find content div with ID "${targetId}" at ${url}.`,
		);
	}

	const table = contentDiv.querySelector("table");
	if (!table) {
		throw new Error(
			`Could not find table inside "Panel Content" section at ${url}.`,
		);
	}

	const rows = Array.from(table.querySelectorAll("tr"));

	// The first row must name the gene column; without it, row 0 could be a gene we would skip
	const headerCells = Array.from(rows[0]?.querySelectorAll("th, td") ?? []);
	const geneColumnIndex = headerCells.findIndex((cell) => {
		const text = cell.textContent?.trim().toLowerCase();
		return text === "gene" || text === "gene symbol";
	});
	if (geneColumnIndex === -1) {
		throw new Error(
			`Could not find a "Gene" column header in the "Panel Content" table at ${url}.`,
		);
	}

	const genes: string[] = [];
	const coverageNotes: Record<string, string> = {};
	for (const row of rows.slice(1)) {
		const cell = row
			.querySelectorAll("td")
			[geneColumnIndex]?.textContent?.trim();
		if (!cell || cell === "-") continue;
		// Footnote markers follow the symbol, e.g. "ACTB*", "C5#", "CORO1A#*"
		const [, geneName, markers = ""] = cell.match(/^(.*?)\s*([*#]*)$/) ?? [];
		if (!geneName) continue;
		genes.push(geneName);
		const note = blueprintCoverageNote(markers);
		if (note) coverageNotes[geneName] = note;
	}

	const pageText = document.body?.textContent ?? "";
	if (Object.keys(coverageNotes).length > 0) {
		// The notes below restate this legend: if it changed, the markers may mean something else now
		for (const legend of Object.values(BLUEPRINT_LEGEND)) {
			if (!pageText.includes(legend.match)) {
				throw new Error(
					`Blueprint footnote legend changed at ${url} (missing "${legend.match}"). Check what the * and # markers mean now.`,
				);
			}
		}
	}

	return { genes, coverageNotes };
}

/** Blueprint's footnote legend (checked on the page) and the note shown for each marker. */
const BLUEPRINT_LEGEND = {
	"#": {
		match: "The gene has suboptimal coverage",
		note: "Suboptimal coverage, and/or some exons are not included in the panel (see the vendor's test limitations).",
	},
	"*": {
		match: "Some, or all, of the gene is duplicated in the genome",
		note: "Some, or all, of the gene is duplicated in the genome.",
	},
} as const;

/** Builds the coverage note for a gene's footnote markers ("", "#", "*", "#*"). */
export function blueprintCoverageNote(markers: string): string | undefined {
	const parts = (["#", "*"] as const)
		.filter((m) => markers.includes(m))
		.map((m) => BLUEPRINT_LEGEND[m].note);
	if (parts.length === 0) return undefined;
	return `${parts.join(" ")} Sensitivity to detect variants may be limited.`;
}

/**
 * Per-gene entries in Invitae's page data (`__NEXT_DATA__` → props.pageProps.panelData.panel.geneTests).
 * Validated, not cast: a renamed flag would read as undefined and mark every gene "not offered".
 */
const InvitaeGeneTestsSchema = z.array(
	z.object({
		name: z.string(),
		sequencingAnalysis: z.boolean(),
		deldupAnalysis: z.boolean(),
		assayNotes: z.string(),
	}),
);
type InvitaeGeneTest = z.infer<typeof InvitaeGeneTestsSchema>[number];

/** Builds an Invitae coverage note from the gene's assay note and analysis flags. */
export function invitaeCoverageNote(test: InvitaeGeneTest): string | undefined {
	const prefix = `${test.name}:`;
	const note = (
		test.assayNotes.startsWith(prefix)
			? test.assayNotes.slice(prefix.length)
			: test.assayNotes
	).trim();
	const parts = note ? [note] : [];
	// The flags are authoritative: GP1BA's note lists variants but never says del/dup is not offered
	if (
		!test.sequencingAnalysis &&
		!/sequencing analysis is not offered for this gene/i.test(note)
	) {
		parts.push("Sequencing analysis is not offered for this gene.");
	}
	if (
		!test.deldupAnalysis &&
		!/deletion\/duplication analysis is not offered for this gene/i.test(note)
	) {
		parts.push("Deletion/duplication analysis is not offered for this gene.");
	}
	return parts.length > 0 ? parts.join(" ") : undefined;
}

/**
 * Invitae: genes are listed in `<meta name="genes" content="A,B,C">`
 * per-gene coverage limits come from the page's Next.js data. The two lists must match.
 */
export function parseInvitae(html: string, url: string): ParsedPanel {
	const document = new JSDOM(html).window.document;

	const metaGenes = document.querySelector('meta[name="genes"]');
	if (!metaGenes) {
		throw new Error(`Could not find meta tag with name="genes" at ${url}.`);
	}

	const content = metaGenes.getAttribute("content");
	if (!content) {
		throw new Error(
			`Meta tag name="genes" has no content attribute at ${url}.`,
		);
	}
	const genes = content
		.split(",")
		.map((g) => g.trim())
		.filter((g) => g.length > 0);

	// Coverage limits are clinically material (e.g. EPCAM: no sequencing), so missing data fails the refresh
	const nextData = document.getElementById("__NEXT_DATA__")?.textContent;
	const parsedTests = InvitaeGeneTestsSchema.safeParse(
		nextData
			? JSON.parse(nextData)?.props?.pageProps?.panelData?.panel?.geneTests
			: undefined,
	);
	if (!parsedTests.success) {
		throw new Error(
			`Could not find per-gene assay data (__NEXT_DATA__ geneTests) at ${url}. The page structure may have changed.`,
		);
	}
	const geneTests = parsedTests.data;
	const testNames = new Set(geneTests.map((t) => t.name));
	if (
		testNames.size !== new Set(genes).size ||
		genes.some((g) => !testNames.has(g))
	) {
		throw new Error(
			`Invitae gene list (${genes.length}) and assay data (${geneTests.length}) disagree at ${url}.`,
		);
	}

	const coverageNotes: Record<string, string> = {};
	for (const test of geneTests) {
		const note = invitaeCoverageNote(test);
		if (note) coverageNotes[test.name] = note;
	}

	return { genes, coverageNotes };
}

export const parsers: Record<PanelConfig["source"], Parser> = {
	BLUEPRINT: parseBlueprint,
	INVITAE: parseInvitae,
};

export async function fetchHtml(url: string): Promise<string> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Failed to fetch ${url}: ${response.statusText}`);
	}
	return response.text();
}

/**
 * Fetches and parses a panel's genes.
 * Throws if the panel is empty or a scraped entry is not a plausible gene symbol, which usually means the vendor page changed.
 */
export async function getPanelGenes(panel: PanelConfig): Promise<ParsedPanel> {
	const url = panel.url;
	const parsed = parsers[panel.source](await fetchHtml(url), url);
	if (parsed.genes.length === 0) {
		throw new Error(
			`${panel.name}: no genes found. The vendor page may have changed: ${panel.url}`,
		);
	}
	const invalid = parsed.genes.filter(
		(g) => !GeneSymbolSchema.safeParse(g).success,
	);
	if (invalid.length > 0) {
		throw new Error(
			`${panel.name}: ${invalid.length} scraped entries are not gene symbols (${invalid
				.slice(0, 5)
				.map((g) => JSON.stringify(g))
				.join(", ")}). The vendor page may have changed: ${panel.url}`,
		);
	}
	return parsed;
}

/** Largest allowed gene-count drop vs the previous snapshot before a refresh is refused. */
export const MAX_GENE_DROP = 0.2;

/**
 * Throws if a panel lost more than MAX_GENE_DROP of its genes since the previous snapshot.
 * A real vendor change that big should be checked by hand, then allowed with ALLOW_GENE_DROP=1.
 */
export function checkGeneDrop(
	name: string,
	newCount: number,
	previousCount: number | undefined,
	allowDrop = false,
): void {
	if (allowDrop || !previousCount) return;
	const drop = (previousCount - newCount) / previousCount;
	if (drop > MAX_GENE_DROP) {
		throw new Error(
			`${name}: gene count dropped ${Math.round(drop * 100)}% (${previousCount} -> ${newCount}). Check the vendor page; if the change is real, rerun with ALLOW_GENE_DROP=1.`,
		);
	}
}

/**
 * Throws if any of a panel's genes did not resolve to HGNC (unknown or ambiguous).
 * An unresolved name can't be matched by its current symbol, so the page would show "—" for a gene the panel has. It also catches a parser reading the wrong column (OMIM numbers pass the symbol check at the same count, so the drop guard cannot see it).
 * Real unresolved genes should be checked by hand, then allowed with ALLOW_UNRESOLVED=1.
 */
export function checkUnresolved(
	name: string,
	genes: Gene[],
	allow = false,
): void {
	const unresolved = genes.filter((g) => !g.hgnc_id).map((g) => g.vendorSymbol);
	if (allow || unresolved.length === 0) return;
	throw new Error(
		`${name}: ${unresolved.length} of ${genes.length} genes are not in HGNC or are ambiguous (${unresolved.slice(0, 5).join(", ")}). Check the vendor page; if they are real, rerun with ALLOW_UNRESOLVED=1.`,
	);
}
