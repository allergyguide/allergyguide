import { writeFileSync } from "node:fs";
import { z } from "zod";
import { readTomlDir } from "../_ts/asthma_toolkit/read-toml";
import { AsthmaDataSchema } from "../_ts/asthma_toolkit/schema";

/** Merges and validates static/toml/asthma/*.toml, and writes the parsed output as JSON. The browser trusts that file as is. */
export function buildAsthma() {
	const parsed = AsthmaDataSchema.safeParse(
		readTomlDir("./static/toml/asthma"),
	);
	if (!parsed.success) {
		console.error(
			`Invalid data in static/toml/asthma/:\n${z.prettifyError(parsed.error)}`,
		);
		process.exit(1);
	}
	writeFileSync(
		"./static/toml/asthma.json",
		JSON.stringify(parsed.data, null, 2),
	);
	console.log("Successfully compiled asthma TOML files into asthma.json");
}
