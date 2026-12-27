import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readTomlDir } from "../read-toml";
import { AsthmaDataSchema } from "../schema";
import { data, ROOT, rawData } from "./load";

it("refuses a section defined in two files", () => {
	const dir = mkdtempSync(join(tmpdir(), "asthma-"));
	writeFileSync(join(dir, "a.toml"), "presets = []");
	expect(readTomlDir(dir)).toEqual({ presets: [] });
	writeFileSync(join(dir, "b.toml"), "presets = []");
	expect(() => readTomlDir(dir)).toThrow("already in another file");
	rmSync(dir, { recursive: true });
});

describe("asthma data", () => {
	it("keeps the page a draft while any ICS range is a placeholder", () => {
		const placeholders = Object.values(data.products).filter(
			(p) => p.ics_placeholder,
		);
		const page = readFileSync(
			resolve(ROOT, "content/tools/asthma_toolkit.md"),
			"utf-8",
		);
		if (placeholders.length) expect(page).toMatch(/^draft = true$/m);
	});

	it.each([
		[
			"an unknown product",
			(d: typeof data) => {
				d.presets[0].items[0].product = "nope";
			},
		],
		[
			"a reversed puff range",
			(d: typeof data) => {
				d.presets[0].items[0].puffs = [2, 1];
			},
		],
		[
			"a duplicate preset id",
			(d: typeof data) => {
				d.presets[1].id = d.presets[0].id;
			},
		],
		[
			"a resource link that isn't https",
			(d: typeof data) => {
				d.resources[1].links[0].url = "javascript:alert(1)";
			},
		],
		[
			"a yellow zone increase to an unknown product",
			(d: typeof data) => {
				d.yellow_increases[0].to.product = "nope";
			},
		],
		[
			"a steroid with no range",
			(d: typeof data) => {
				delete d.ics_doses.budesonide;
			},
		],
	])("rejects %s", (_, breakIt) => {
		const copy = structuredClone(rawData()) as typeof data;
		breakIt(copy);
		expect(AsthmaDataSchema.safeParse(copy).success).toBe(false);
	});
});
