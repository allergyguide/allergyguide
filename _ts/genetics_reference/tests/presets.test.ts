import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createMatcher } from "../match";
import presetsJson from "../presets.json";
import { PresetSchema, PresetsSchema, SnapshotSchema } from "../schema";

const snapshot = SnapshotSchema.parse(
	JSON.parse(
		readFileSync(
			resolve(
				__dirname,
				"../../../static/tool_assets/genetics_reference/genetic_panels.json",
			),
			"utf-8",
		),
	),
);
const match = createMatcher(snapshot);
const presets = PresetsSchema.parse(presetsJson);

describe("presets.json", () => {
	it.each(
		presets.map((p) => [p.id, p] as const),
	)("%s: every gene is a current symbol on a panel, or listed in notOnAnyPanel", (_, preset) => {
		const offPanel = new Set(preset.notOnAnyPanel ?? []);
		const problems = preset.genes.flatMap((g) => {
			const m = match(g);
			if (m.kind === "unmatched")
				return offPanel.has(g) ? [] : [`${g}: not on any panel`];
			if (offPanel.has(g))
				return [
					`${g}: in notOnAnyPanel but on a panel as ${m.kind === "panel" ? m.symbol : "?"}`,
				];
			if (m.kind === "ambiguous")
				return [`${g}: ambiguous (${m.candidates.join(", ")})`];
			// A rename by HGNC: store the current symbol so users see what the vendor lists
			if (m.renamed) return [`${g}: old name, use ${m.symbol}`];
			return [];
		});
		expect(problems).toEqual([]);
	});
});

describe("PresetSchema", () => {
	const preset = (
		genes: string[] | undefined,
		...lists: (string[] | undefined)[]
	) =>
		PresetSchema.safeParse({
			id: "x",
			name: "X",
			genes,
			sources: lists.map((l) => ({ citation: "Paper", genes: l })),
		});

	it("combines the sources' genes, each once", () => {
		expect(
			preset(undefined, ["ADA", "BTK"], ["BTK", "CYBB"]).data?.genes,
		).toEqual(["ADA", "BTK", "CYBB"]);
	});

	it("accepts a merged list not yet separated by source", () => {
		expect(preset(["ADA"], undefined, undefined).data?.genes).toEqual(["ADA"]);
	});

	it.each([
		["genes on both the preset and a source", preset(["ADA"], ["ADA"])],
		[
			"a source without genes beside one with",
			preset(undefined, ["ADA"], undefined),
		],
		["no genes anywhere", preset(undefined, undefined)],
		["a gene repeated within a source", preset(undefined, ["ADA", "ada"])],
		[
			"a gene spelled differently by two sources",
			preset(undefined, ["ADA"], ["ada"]),
		],
	])("rejects %s", (_, result) => {
		expect(result.success).toBe(false);
	});
});
