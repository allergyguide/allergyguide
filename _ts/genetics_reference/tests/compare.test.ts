import { describe, expect, it } from "vitest";
import {
	buildRegions,
	buildRows,
	isPresetLoaded,
	matchList,
	panelSlug,
	parseGeneList,
	replaceToken,
	sourceNumbers,
	togglePreset,
} from "../compare";
import { createMatcher } from "../match";
import type { PanelSnapshot, Snapshot } from "../schema";

// Same symbol = same HGNC ID across panels; symbols not listed here are unresolved (hgnc_id null)
const ids: Record<string, string> = {
	BTK: "HGNC:1133",
	ADA: "HGNC:186",
	CYBB: "HGNC:2578",
	MRE11: "HGNC:7230",
};
const p = (name: string, symbols: string[]): PanelSnapshot => ({
	name,
	shortName: `Test · ${name}`,
	url: "https://example.com",
	source: "BLUEPRINT",
	verifiedOn: "2026-11-23T00:00:00.000Z",
	genes: symbols.map((symbol) => ({
		hgnc_id: ids[symbol] ?? null,
		symbol,
		vendorSymbol: symbol,
	})),
});

const A = p("Panel A", ["BTK", "ADA", "CYBB"]);
const B = p("Panel B", ["BTK", "MRE11"]);
const C = p("Panel C", ["BTK", "ADA", "XNOVEL"]);

describe("buildRows", () => {
	it("makes one row per gene across panels, sorted, with a cell per panel", () => {
		const rows = buildRows([A, B]);
		expect(rows.map((r) => r.symbol)).toEqual(["ADA", "BTK", "CYBB", "MRE11"]);
		const btk = rows.find((r) => r.symbol === "BTK");
		expect(btk?.cells.map(Boolean)).toEqual([true, true]);
		const mre11 = rows.find((r) => r.symbol === "MRE11");
		expect(mre11?.cells.map(Boolean)).toEqual([false, true]);
	});

	it("keeps unresolved genes (hgnc_id null), keyed by symbol", () => {
		expect(buildRows([C]).map((r) => r.symbol)).toContain("XNOVEL");
	});
});

describe("buildRegions", () => {
	it("splits 3 panels into 7 regions, shared first, then singles, then pairs", () => {
		const regions = buildRegions(buildRows([A, B, C]), ["A", "B", "C"]);
		expect(regions.map((r) => [r.label, r.rows.map((x) => x.symbol)])).toEqual([
			["Shared by all", ["BTK"]],
			["Only A", ["CYBB"]],
			["Only B", ["MRE11"]],
			["Only C", ["XNOVEL"]],
			["A + B only", []],
			["A + C only", ["ADA"]],
			["B + C only", []],
		]);
	});

	it("covers every gene exactly once", () => {
		const rows = buildRows([A, B, C]);
		const total = buildRegions(rows, ["A", "B", "C"]).reduce(
			(n, r) => n + r.rows.length,
			0,
		);
		expect(total).toBe(rows.length);
	});

	it("labels 1 and 2 panels sensibly", () => {
		expect(buildRegions(buildRows([A]), ["A"]).map((r) => r.label)).toEqual([
			"All genes",
		]);
		expect(
			buildRegions(buildRows([A, B]), ["A", "B"]).map((r) => r.label),
		).toEqual(["Shared by both", "Only A", "Only B"]);
	});
});

describe("parseGeneList", () => {
	it("splits on commas, semicolons, spaces and newlines; drops repeats ignoring case", () => {
		expect(parseGeneList(" BTK, ada;CYBB\n\tbtk  MRE11A ")).toEqual([
			"BTK",
			"ada",
			"CYBB",
			"MRE11A",
		]);
		expect(parseGeneList("  ")).toEqual([]);
	});

	it("replaces one name", () => {
		expect(replaceToken("A20, BTK", "A20", "TNFAIP3")).toBe("TNFAIP3, BTK");
	});
});

describe("togglePreset", () => {
	const ibd = { genes: ["IL10", "XIAP", "WAS"] };
	const pad = { genes: ["WAS", "DOCK8"] };
	const presets = [ibd, pad];

	it("adds a preset's genes after the user's, without repeats", () => {
		const text = togglePreset("btk, was", ibd, presets);
		expect(text).toBe("btk, was, IL10, XIAP");
		expect(isPresetLoaded(text, ibd)).toBe(true);
	});

	it("removing a preset keeps genes another loaded preset needs, and the user's own", () => {
		const both = togglePreset(togglePreset("BTK", ibd, presets), pad, presets);
		expect(togglePreset(both, ibd, presets)).toBe("BTK, WAS, DOCK8");
	});

	it("removes a shared gene once no loaded preset needs it", () => {
		// PAD is not loaded (DOCK8 missing), so WAS goes with VEO-IBD
		expect(togglePreset("IL10, XIAP, WAS", ibd, presets)).toBe("");
	});
});

describe("sourceNumbers", () => {
	it("gives the number of every source listing the gene, ignoring case", () => {
		const sources = [{ genes: ["ADA", "BTK"] }, { genes: ["BTK", "CYBB"] }];
		expect(sourceNumbers("btk", sources)).toEqual([1, 2]);
		expect(sourceNumbers("CYBB", sources)).toEqual([2]);
		expect(sourceNumbers("MRE11", sources)).toEqual([]);
	});
});

describe("matchList", () => {
	const snapshot: Snapshot = {
		hgncRelease: "2026-11-23",
		panels: [A, B, C],
		symbols: {
			aliases: { MRE11A: "MRE11" },
			clashes: {},
			ambiguous: { A20: ["IGKV1-27", "TNFAIP3"] },
		},
	};
	const match = createMatcher(snapshot);

	it("gives one entry per row in pasted order, including genes on none of the selected panels", () => {
		const r = matchList(["cybb", "MRE11A", "A20", "MRE11", "BRCA1"], match, [
			A,
			C,
		]);
		expect(
			r.map((e) =>
				e.kind === "gene"
					? [
							e.row.symbol,
							e.row.cells.map(Boolean),
							e.names.map((n) => n.input),
						]
					: [e.kind, e.input],
			),
		).toEqual([
			["CYBB", [true, false], ["cybb"]],
			// Two names for one gene: one row, both names kept
			["MRE11", [false, false], ["MRE11A", "MRE11"]],
			["ambiguous", "A20"],
			["unmatched", "BRCA1"],
		]);
	});
});

describe("panelSlug", () => {
	it("is the short name, lowercase and dash-separated", () => {
		expect(panelSlug(p("PID + PCD", ["BTK"]))).toBe("test-pid-pcd");
	});
});
