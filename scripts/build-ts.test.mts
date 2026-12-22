// @vitest-environment node
import type { Metafile } from "esbuild";
import { describe, expect, it } from "vitest";
import { staticChunks } from "./build-ts.mts";

const out = (imports: { path: string; kind: string }[]) =>
	({ imports }) as unknown as Metafile["outputs"][string];

describe("staticChunks", () => {
	it("follows static imports transitively, skips dynamic ones, dedupes", () => {
		const metafile = {
			inputs: {},
			outputs: {
				"static/js/tool.js": out([
					{ path: "static/js/chunks/a.js", kind: "import-statement" },
					{ path: "static/js/chunks/pdf.js", kind: "dynamic-import" },
				]),
				"static/js/chunks/a.js": out([
					{ path: "static/js/chunks/b.js", kind: "import-statement" },
				]),
				"static/js/chunks/b.js": out([
					{ path: "static/js/chunks/a.js", kind: "import-statement" },
				]),
				"static/js/chunks/pdf.js": out([
					{ path: "static/js/chunks/c.js", kind: "import-statement" },
				]),
			},
		} as Metafile;

		expect(staticChunks(metafile, "static/js/tool.js")).toEqual([
			"chunks/a.js",
			"chunks/b.js",
		]);
	});
});
