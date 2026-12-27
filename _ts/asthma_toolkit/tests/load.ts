import { resolve } from "node:path";
import { readTomlDir } from "../read-toml";
import { AsthmaDataSchema } from "../schema";
import { samples } from "./samples";

export const ROOT = resolve(__dirname, "../../..");

export const rawData = () => readTomlDir(resolve(ROOT, "static/toml/asthma"));

/** What the site uses */
export const siteData = AsthmaDataSchema.parse(rawData());

/** The same inhalers and doses, with the sample plans as presets */
export const data = { ...siteData, presets: samples };

export function preset(id: string) {
	const found = samples.find((p) => p.id === id);
	if (!found) throw new Error(`No sample ${id}`);
	return found;
}
