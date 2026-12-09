import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { panelSlug } from "../compare";
import { SnapshotSchema } from "../schema";

// The committed snapshot is what the frontend reads: it must match the schema.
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

describe("genetic_panels.json", () => {
	it.each(
		snapshot.panels.map((p) => [p.name, p]),
	)("%s has no duplicate HGNC IDs", (_, panel) => {
		const ids = panel.genes.flatMap((g) => (g.hgnc_id ? [g.hgnc_id] : []));
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("maps every old name/alias to a symbol listed on a panel", () => {
		const listed = new Set(
			snapshot.panels.flatMap((p) => p.genes.map((g) => g.symbol)),
		);
		const targets = Object.values(snapshot.symbols.aliases);
		expect(targets.filter((s) => !listed.has(s))).toEqual([]);
	});

	it("has unique panel slugs (used in share links)", () => {
		const slugs = snapshot.panels.map(panelSlug);
		expect(new Set(slugs).size).toBe(slugs.length);
	});

	it("has unique panel URLs", () => {
		const urls = snapshot.panels.map((p) => p.url);
		expect(new Set(urls).size).toBe(urls.length);
	});
});
