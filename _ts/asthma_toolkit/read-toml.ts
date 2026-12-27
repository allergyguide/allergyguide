import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error fast-toml ships no types
import toml from "fast-toml";

/** Merges the TOML files in `dir`. For the build and the tests, not the browser. */
export function readTomlDir(dir: string): Record<string, unknown> {
	const merged: Record<string, unknown> = {};
	for (const file of readdirSync(dir).filter((f) => f.endsWith(".toml"))) {
		const parsed = toml.parse(readFileSync(join(dir, file), "utf-8"));
		for (const [key, value] of Object.entries(parsed)) {
			if (key in merged)
				throw new Error(`${file}: "${key}" is already in another file.`);
			merged[key] = value;
		}
	}
	return merged;
}
