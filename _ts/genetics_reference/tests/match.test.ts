import { describe, expect, it } from "vitest";
import { createMatcher } from "../match";
import type { Snapshot } from "../schema";

const gene = (hgnc_id: string | null, symbol: string) => ({
	hgnc_id,
	symbol,
	vendorSymbol: symbol,
});

const match = createMatcher({
	hgncRelease: "2026-11-23",
	panels: [
		{
			name: "P",
			shortName: "Test · P",
			url: "https://example.com",
			source: "BLUEPRINT",
			verifiedOn: "2026-11-23T00:00:00.000Z",
			genes: [
				gene("HGNC:7230", "MRE11"),
				gene("HGNC:11577", "TAFAZZIN"),
				gene("HGNC:28672", "CYBC1"),
				gene(null, "NOTAGENE1"),
			],
		},
	],
	symbols: {
		aliases: { MRE11A: "MRE11", TAZ: "TAFAZZIN" },
		clashes: { TAZ: { as: "alias", symbols: ["WWTR1"] } },
		ambiguous: { FCGR3: ["FCGR3A", "FCGR3B"] },
	},
} satisfies Snapshot);

describe("createMatcher", () => {
	it("matches listed symbols, ignoring case and spaces", () => {
		expect(match(" cybc1 ")).toEqual({
			kind: "panel",
			input: "cybc1",
			symbol: "CYBC1",
			renamed: false,
		});
		expect(match("NOTAGENE1")).toMatchObject({ kind: "panel", renamed: false });
	});

	it("matches an old name and says it was renamed", () => {
		expect(match("mre11a")).toEqual({
			kind: "panel",
			input: "mre11a",
			symbol: "MRE11",
			renamed: true,
		});
	});

	it("keeps the match but reports other genes the name refers to", () => {
		expect(match("TAZ")).toEqual({
			kind: "panel",
			input: "TAZ",
			symbol: "TAFAZZIN",
			renamed: true,
			clash: { as: "alias", symbols: ["WWTR1"] },
		});
	});

	it("never picks a gene for an ambiguous name", () => {
		expect(match("FCGR3")).toEqual({
			kind: "ambiguous",
			input: "FCGR3",
			candidates: ["FCGR3A", "FCGR3B"],
		});
	});

	it.each([
		"BRCA1",
		"constructor",
		"__proto__",
		"",
	])("reports %j as unmatched", (input) => {
		expect(match(input).kind).toBe("unmatched");
	});
});
