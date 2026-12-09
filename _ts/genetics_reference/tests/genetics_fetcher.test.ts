import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	blueprintCoverageNote,
	checkGeneDrop,
	checkUnresolved,
	getPanelGenes,
	invitaeCoverageNote,
	parseBlueprint,
	parseInvitae,
} from "../genetics_fetcher.mjs";
import { GeneSymbolSchema, PanelsConfigSchema } from "../schema";

// Minimal fixtures: the markup each parser reads plus factual data
// If a vendor redesigns, the fixture needs rebuilding to the new structure.
const fixture = (name: string) =>
	readFileSync(resolve(__dirname, "fixtures", name), "utf-8");
const isSymbol = (g: string) => GeneSymbolSchema.safeParse(g).success;

/** Minimal Invitae page: meta gene list plus matching Next.js assay data. */
const invitaeHtml = (
	genes: string,
	tests = genes
		.split(",")
		.map((g) => g.trim())
		.filter(Boolean)
		.map((name) => ({
			name,
			sequencingAnalysis: true,
			deldupAnalysis: true,
			assayNotes: "",
		})),
) =>
	`<html><head><meta name="genes" content="${genes}"></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { panelData: { panel: { geneTests: tests } } } } })}</script></body></html>`;

describe("GeneSymbolSchema", () => {
	it.each([
		"BTK",
		"MT-ND1",
		"C1orf112",
		"HOXA@",
		"GTF2H2C_2",
	])("accepts HGNC symbol %s", (g) => expect(isSymbol(g)).toBe(true));
	it.each([
		"ACTB*",
		"C5#",
		"btk",
		"BTK ",
		"",
		"BRCA1,BRCA2",
	])("rejects %j", (g) => expect(isSymbol(g)).toBe(false));
});

describe("parseBlueprint", () => {
	const { genes, coverageNotes } = parseBlueprint(
		fixture("blueprint_primary_immunodeficiency.html"),
		"bp",
	);

	it("extracts the full Primary Immunodeficiency panel", () => {
		expect(genes).toHaveLength(336);
		expect(new Set(genes).size).toBe(336);
		expect(genes).toEqual(expect.arrayContaining(["BTK", "ADA", "RAG1"]));
	});

	it("reads only the Panel Content table, not other Gene tables", () => {
		expect(genes).not.toContain("DECOY1");
	});

	it("strips footnote markers so symbols compare across vendors", () => {
		expect(genes).toEqual(
			expect.arrayContaining(["ACTB", "C5", "CORO1A", "XIAP"]),
		);
		expect(genes.filter((g) => !isSymbol(g))).toEqual([]);
	});

	it("turns footnote markers into coverage notes", () => {
		expect(Object.keys(coverageNotes ?? {})).toHaveLength(36);
		expect(coverageNotes?.ACTB).toMatch(
			/^Some, or all, of the gene is duplicated/,
		);
		expect(coverageNotes?.C5).toMatch(/^Suboptimal coverage/);
		expect(coverageNotes?.CORO1A).toMatch(/Suboptimal coverage.*duplicated/);
		expect(coverageNotes?.BTK).toBeUndefined();
	});

	it("refuses markers when the page's footnote legend has changed", () => {
		const html = fixture("blueprint_primary_immunodeficiency.html").replace(
			"The gene has suboptimal coverage",
			"The gene was reviewed",
		);
		expect(() => parseBlueprint(html, "bp")).toThrow(/legend changed/);
	});

	it("throws when the page structure changes", () => {
		expect(() => parseBlueprint("<html><body></body></html>", "bp")).toThrow(
			/Panel Content/,
		);
	});

	it("throws when the table has no Gene header, instead of skipping the first gene", () => {
		const html = `<button data-bs-target="#c">Panel Content</button><div id="c"><table><tr><td>BTK</td></tr><tr><td>CD40LG</td></tr></table></div>`;
		expect(() => parseBlueprint(html, "bp")).toThrow(/"Gene" column header/);
	});
});

describe("parseInvitae", () => {
	it("extracts genes from the meta tag", () => {
		const { genes } = parseInvitae(fixture("invitae_cvid_08112.html"), "inv");
		expect(genes).toHaveLength(36);
		expect(genes).toEqual(expect.arrayContaining(["TNFRSF13B", "NFKB2"]));
		expect(genes.filter((g) => !isSymbol(g))).toEqual([]);
	});

	it("throws when the meta tag is missing", () => {
		expect(() => parseInvitae("<html><head></head></html>", "inv")).toThrow(
			/meta tag/,
		);
	});

	it("reads per-gene coverage notes from the page data", () => {
		const { coverageNotes } = parseInvitae(
			fixture("invitae_cvid_08112.html"),
			"inv",
		);
		expect(coverageNotes).toEqual({
			KDM6A: "Sequencing analysis for exons 18 includes only cds +/- 10 bp.",
		});
	});

	it("throws when the per-gene assay data is missing", () => {
		expect(() =>
			parseInvitae(
				'<html><head><meta name="genes" content="BTK"></head></html>',
				"inv",
			),
		).toThrow(/per-gene assay data/);
	});

	it("throws when the gene list and assay data disagree", () => {
		const html = invitaeHtml("BTK, ADA", [
			{
				name: "BTK",
				sequencingAnalysis: true,
				deldupAnalysis: true,
				assayNotes: "",
			},
		]);
		expect(() => parseInvitae(html, "inv")).toThrow(/disagree/);
	});

	it("throws when an assay flag is renamed instead of reading it as not offered", () => {
		const html = invitaeHtml("BTK", [
			{
				name: "BTK",
				sequencingAnalysis: true,
				delDupAnalysis: true,
				assayNotes: "",
			},
		] as never);
		expect(() => parseInvitae(html, "inv")).toThrow(/per-gene assay data/);
	});
});

describe("PanelsConfigSchema", () => {
	it("accepts the committed panels_config.json", () => {
		const config = JSON.parse(
			readFileSync(resolve(__dirname, "../panels_config.json"), "utf-8"),
		);
		expect(() => PanelsConfigSchema.parse(config)).not.toThrow();
	});

	it("rejects unknown sources", () => {
		const result = PanelsConfigSchema.safeParse([
			{ name: "X", url: "https://example.com", source: "LABCORP" },
		]);
		expect(result.success).toBe(false);
	});
});

describe("getPanelGenes (scraped)", () => {
	afterEach(() => vi.unstubAllGlobals());

	const invitaePanel = (genes: string) => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(invitaeHtml(genes))),
		);
		return PanelsConfigSchema.parse([
			{
				name: "Test panel",
				shortName: "Invitae · Test",
				url: "https://example.com",
				source: "INVITAE",
			},
		])[0];
	};

	it("returns valid scraped symbols", async () => {
		await expect(getPanelGenes(invitaePanel("BTK, C1orf112"))).resolves.toEqual(
			{ genes: ["BTK", "C1orf112"], coverageNotes: {} },
		);
	});

	it("rejects a panel with no genes", async () => {
		await expect(getPanelGenes(invitaePanel(" , "))).rejects.toThrow(
			/Test panel: no genes found/,
		);
	});

	it("rejects scraped entries that are not gene symbols", async () => {
		await expect(
			getPanelGenes(invitaePanel("BTK, See full list below")),
		).rejects.toThrow(/Test panel: 1 scraped entries are not gene symbols/);
	});
});

describe("checkGeneDrop", () => {
	it("allows growth, small drops, and first runs", () => {
		expect(() => checkGeneDrop("P", 400, 336)).not.toThrow();
		expect(() => checkGeneDrop("P", 270, 336)).not.toThrow(); // 19.6%
		expect(() => checkGeneDrop("P", 10, undefined)).not.toThrow();
	});

	it("refuses a drop over 20% unless allowed", () => {
		expect(() => checkGeneDrop("P", 268, 336)).toThrow(
			/P: gene count dropped 20% \(336 -> 268\)/,
		);
		expect(() => checkGeneDrop("P", 0, 336)).toThrow(/ALLOW_GENE_DROP=1/);
		expect(() => checkGeneDrop("P", 0, 336, true)).not.toThrow();
	});
});

describe("checkUnresolved", () => {
	const genes = (resolved: number, unresolved: number) => [
		...Array.from({ length: resolved }, (_, i) => ({
			hgnc_id: `HGNC:${i + 1}`,
			symbol: `G${i}`,
			vendorSymbol: `G${i}`,
		})),
		...Array.from({ length: unresolved }, (_, i) => ({
			hgnc_id: null,
			symbol: `${300300 + i}`,
			vendorSymbol: `${300300 + i}`,
		})),
	];

	it("allows a fully resolved panel", () => {
		expect(() => checkUnresolved("P", genes(100, 0))).not.toThrow();
	});

	it("refuses any unresolved gene, or a panel read from the wrong column, unless allowed", () => {
		expect(() => checkUnresolved("P", genes(0, 336))).toThrow(
			/P: 336 of 336 genes are not in HGNC.*\(300300, 300301/,
		);
		expect(() => checkUnresolved("P", genes(99, 1))).toThrow(
			/ALLOW_UNRESOLVED=1/,
		);
		expect(() => checkUnresolved("P", genes(99, 1), true)).not.toThrow();
		expect(() => checkUnresolved("P", genes(0, 336), true)).not.toThrow();
	});
});

describe("blueprintCoverageNote", () => {
	it.each([
		["", undefined],
		["#", /^Suboptimal coverage.*may be limited\.$/],
		["*", /^Some, or all.*may be limited\.$/],
		["*#", /^Suboptimal coverage.*duplicated in the genome\. Sensitivity/],
	])("markers %j", (markers, expected) => {
		const note = blueprintCoverageNote(markers);
		if (expected === undefined) expect(note).toBeUndefined();
		else expect(note).toMatch(expected);
	});
});

describe("invitaeCoverageNote", () => {
	const test = (over: Partial<Parameters<typeof invitaeCoverageNote>[0]>) => ({
		name: "GENE1",
		sequencingAnalysis: true,
		deldupAnalysis: true,
		assayNotes: "",
		...over,
	});

	it("has no note for a fully analyzed gene", () => {
		expect(invitaeCoverageNote(test({}))).toBeUndefined();
	});

	it("strips the gene-name prefix from the vendor note", () => {
		expect(
			invitaeCoverageNote(
				test({
					sequencingAnalysis: false,
					assayNotes:
						"GENE1: Sequencing analysis is not offered for this gene.",
				}),
			),
		).toBe("Sequencing analysis is not offered for this gene.");
	});

	it("adds what the flags say when the note does not (GP1BA case)", () => {
		expect(
			invitaeCoverageNote(
				test({
					deldupAnalysis: false,
					assayNotes: "GENE1: c.104delA variants only.",
				}),
			),
		).toBe(
			"c.104delA variants only. Deletion/duplication analysis is not offered for this gene.",
		);
	});
});
