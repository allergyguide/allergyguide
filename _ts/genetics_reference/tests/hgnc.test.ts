import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildSymbolMap,
	checkMatcher,
	loadHgnc,
	parseHgnc,
	resolvePanelGenes,
	resolveSymbol,
} from "../hgnc";
import type { Snapshot } from "../schema";

// Real rows from the HGNC complete set (2026-11-23): ABL2, MRE11, RERE, SKIC2, BTK, TCF3, TCF7L1, CYBC1, TAFAZZIN, WWTR1.
const tsv = readFileSync(
	resolve(__dirname, "fixtures", "hgnc_excerpt.tsv"),
	"utf-8",
);
const index = parseHgnc(tsv);

describe("parseHgnc", () => {
	it("indexes approved genes", () => {
		expect(index.approved.size).toBe(10);
	});

	it("throws if two approved symbols differ only by case", () => {
		const header = "hgnc_id\tsymbol\tstatus\tprev_symbol\talias_symbol";
		expect(() =>
			parseHgnc(
				`${header}\nHGNC:1\tC1orf1\tApproved\t\t\nHGNC:2\tC1ORF1\tApproved\t\t`,
			),
		).toThrow(/differ only by case/);
	});

	it("throws if a required column is missing", () => {
		expect(() => parseHgnc("hgnc_id\tsymbol\nHGNC:1\tA")).toThrow(
			/missing column "status"/,
		);
	});
});

describe("resolveSymbol", () => {
	it("keeps approved symbols", () => {
		expect(resolveSymbol(index, "BTK")).toEqual({
			via: "approved",
			gene: { hgnc_id: "HGNC:1133", symbol: "BTK" },
		});
	});

	it.each([
		["MRE11A", "MRE11"],
		["SKIV2L", "SKIC2"], // second value of a quoted multi-value cell
		["C17orf62", "CYBC1"],
		["C17ORF62", "CYBC1"], // Blueprint uppercases "orf"
	])("maps previous symbol %s to %s", (vendor, current) => {
		const r = resolveSymbol(index, vendor);
		expect(r.via).toBe("previous");
		expect(r.gene?.symbol).toBe(current);
	});

	it("maps a unique alias", () => {
		expect(resolveSymbol(index, "XLA").gene?.symbol).toBe("BTK");
	});

	it("approved symbol wins over another gene's previous symbol, flagged", () => {
		// TCF3 is approved, and also TCF7L1's previous symbol
		expect(resolveSymbol(index, "TCF3")).toEqual({
			via: "approved",
			gene: { hgnc_id: "HGNC:11633", symbol: "TCF3" },
			conflict: { as: "previous", symbols: ["TCF7L1"] },
		});
	});

	it("previous symbol wins over another gene's alias, flagged", () => {
		// TAZ is TAFAZZIN's previous symbol (Barth syndrome), and an alias of WWTR1
		expect(resolveSymbol(index, "TAZ")).toEqual({
			via: "previous",
			gene: { hgnc_id: "HGNC:11577", symbol: "TAFAZZIN" },
			conflict: { as: "alias", symbols: ["WWTR1"] },
		});
	});

	it("does not flag a symbol that only names one gene", () => {
		for (const s of ["MRE11A", "BTK", "XLA"]) {
			const r = resolveSymbol(index, s);
			expect(r.gene && r.conflict).toBeUndefined();
		}
	});

	it("does not guess an ambiguous alias", () => {
		expect(resolveSymbol(index, "ARG")).toEqual({
			via: "ambiguous",
			gene: null,
			candidates: ["ABL2", "RERE"],
		});
	});

	it("reports unknown symbols", () => {
		expect(resolveSymbol(index, "NOTAGENE1")).toEqual({
			via: "unknown",
			gene: null,
		});
	});
});

describe("resolvePanelGenes", () => {
	it("resolves, keeps unresolved genes, and reports issues", () => {
		const { genes, issues } = resolvePanelGenes(index, [
			"BTK",
			"MRE11A",
			"ARG",
			"NOTAGENE1",
			"XLA", // same gene as BTK
			"TAZ",
		]);
		expect(genes).toEqual([
			{ hgnc_id: "HGNC:1133", symbol: "BTK", vendorSymbol: "BTK" },
			{ hgnc_id: "HGNC:7230", symbol: "MRE11", vendorSymbol: "MRE11A" },
			{ hgnc_id: null, symbol: "ARG", vendorSymbol: "ARG" },
			{ hgnc_id: null, symbol: "NOTAGENE1", vendorSymbol: "NOTAGENE1" },
			{ hgnc_id: "HGNC:11577", symbol: "TAFAZZIN", vendorSymbol: "TAZ" },
		]);
		expect(issues).toEqual([
			{ kind: "ambiguous", vendorSymbol: "ARG", candidates: ["ABL2", "RERE"] },
			{ kind: "unknown", vendorSymbol: "NOTAGENE1" },
			{ kind: "duplicate", vendorSymbol: "XLA", symbol: "BTK" },
			{
				kind: "conflict",
				vendorSymbol: "TAZ",
				symbol: "TAFAZZIN",
				conflict: { as: "alias", symbols: ["WWTR1"] },
			},
		]);
	});
});

describe("resolvePanelGenes coverage notes", () => {
	it("keeps a renamed gene's note (notes are keyed by vendor symbol)", () => {
		const { genes } = resolvePanelGenes(index, ["MRE11A", "BTK"], {
			MRE11A: "Exons 2-3 not analyzed.",
		});
		expect(genes).toEqual([
			{
				hgnc_id: "HGNC:7230",
				symbol: "MRE11",
				vendorSymbol: "MRE11A",
				coverageNote: "Exons 2-3 not analyzed.",
			},
			{ hgnc_id: "HGNC:1133", symbol: "BTK", vendorSymbol: "BTK" },
		]);
	});

	it("keeps a dropped duplicate's note on the kept gene", () => {
		const { genes } = resolvePanelGenes(index, ["BTK", "XLA"], {
			XLA: "Suboptimal coverage.",
		});
		expect(genes).toEqual([
			{
				hgnc_id: "HGNC:1133",
				symbol: "BTK",
				vendorSymbol: "BTK",
				coverageNote: "Suboptimal coverage.",
			},
		]);
	});

	it("ignores Object.prototype keys", () => {
		const { genes } = resolvePanelGenes(index, ["constructor"]);
		expect(genes[0]).not.toHaveProperty("coverageNote");
	});
});

describe("loadHgnc", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("refuses a file whose checksum does not match", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(tsv)),
		);
		await expect(
			loadHgnc("https://example.com/h.txt", "0".repeat(64)),
		).rejects.toThrow(/checksum mismatch/);
	});
});

describe("buildSymbolMap", () => {
	// On the panels: BTK, MRE11, TAFAZZIN, TCF7L1, ABL2. Not: TCF3, WWTR1, CYBC1, RERE, SKIC2.
	const panelIds = new Set([
		"HGNC:1133",
		"HGNC:7230",
		"HGNC:11577",
		"HGNC:11640",
		"HGNC:77",
	]);
	const map = buildSymbolMap(index, panelIds);

	it("maps old names and unique aliases of panel genes", () => {
		expect(map.aliases).toMatchObject({
			MRE11A: "MRE11",
			XLA: "BTK",
			TAZ: "TAFAZZIN",
		});
	});

	it("leaves out names of genes on no panel", () => {
		expect(map.aliases).not.toHaveProperty("C17ORF62"); // CYBC1
		expect(map.aliases).not.toHaveProperty("SKIV2L"); // SKIC2
	});

	it("never maps another gene's approved symbol to a panel gene", () => {
		// TCF3 is TCF7L1's old name, but TCF3 is its own (approved) gene, not on a panel
		expect(map.aliases).not.toHaveProperty("TCF3");
		expect(map.aliases).not.toHaveProperty("BTK"); // approved symbols are matched directly
	});

	it("records clashes and ambiguous names", () => {
		expect(map.clashes).toEqual({
			TAZ: { as: "alias", symbols: ["WWTR1"] },
		});
		expect(map.ambiguous).toEqual({ ARG: ["ABL2", "RERE"] });
	});

	it("agrees with resolveSymbol for every HGNC symbol", () => {
		const gene = (hgnc_id: string, symbol: string) => ({
			hgnc_id,
			symbol,
			vendorSymbol: symbol,
		});
		const snapshot: Snapshot = {
			hgncRelease: "2026-11-23",
			panels: [
				{
					name: "P",
					shortName: "Test · P",
					url: "https://example.com",
					source: "BLUEPRINT",
					verifiedOn: "2026-11-23T00:00:00.000Z",
					genes: [
						gene("HGNC:1133", "BTK"),
						gene("HGNC:7230", "MRE11"),
						gene("HGNC:11577", "TAFAZZIN"),
						gene("HGNC:11640", "TCF7L1"),
						gene("HGNC:77", "ABL2"),
					],
				},
			],
			symbols: map,
		};
		expect(checkMatcher(index, snapshot)).toEqual([]);

		// A wrong map entry is caught
		const broken = {
			...snapshot,
			symbols: { ...map, aliases: { ...map.aliases, TCF3: "TCF7L1" } },
		};
		expect(checkMatcher(index, broken)).toEqual([
			"TCF3: expected unmatched, got panel TCF7L1",
		]);
	});
});
