import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createMatcher } from "../match";
import presetsJson from "../presets.json";
import { PresetsSchema, SnapshotSchema } from "../schema";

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
