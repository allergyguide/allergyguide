import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readSheet } from "read-excel-file/node";
import {
	checkDrop,
	compile,
	countProducts,
	diffFormulary,
	parseAsOf,
	parseExemptions,
	parseLca,
	parsePddf,
	parseRdp,
	parseSaList,
	type SaEntry,
} from "../_ts/bc_coverage/compile.mjs";
import {
	AllergyPrioritySchema,
	FormularySchema,
	NonBenefitSchema,
} from "../_ts/bc_coverage/schema.ts";

const PDDF_URL = "https://www.health.gov.bc.ca/pharmacare/outgoing/pddf.zip";
const PHARMACARE =
	"https://www2.gov.bc.ca/gov/content/health/practitioner-professional-resources/pharmacare";
const SHEETS_URL = `${PHARMACARE}/pharmacies/low-cost-alternative-lca-and-reference-drug-program-rdp-data-files`;
const SA_URL = `${PHARMACARE}/programs/special-authority/sa-drug-list`;
const PRIORITY_PATH = resolve("_ts/bc_coverage/data/allergy_priority.json");

async function download(url: string): Promise<Buffer> {
	// The formulary server can refuse the default user agent
	const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
	if (!res.ok) throw new Error(`${url} returned ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}

/** Marks the criteria pages that list practitioner exemptions.  */
async function addExemptions(entries: SaEntry[]) {
	const urls = [...new Set(entries.map((e) => e.url))];
	console.log(`Fetching ${urls.length} criteria pages`);
	const found = new Map<string, boolean | undefined>();
	const queue = [...urls];
	const worker = async () => {
		for (let url = queue.shift(); url; url = queue.shift()) {
			// One retry, so a single dropped request doesn't fail the whole refresh
			const page = await download(url).catch(() => download(url as string));
			found.set(url, parseExemptions(page.toString("utf-8")));
		}
	};
	await Promise.all(Array.from({ length: 8 }, worker));
	const missing = urls.filter((u) => found.get(u) === undefined);
	if (missing.length > urls.length * 0.1) {
		throw new Error(
			`${missing.length} of ${urls.length} criteria pages have no exemptions section; their layout may have changed`,
		);
	}
	printList("Criteria pages with no exemptions section", missing);
	for (const entry of entries) {
		if (found.get(entry.url)) entry.exemptions = true;
	}
}

/** Saves the four sources under the names readSources() expects */
async function downloadSources(dir: string) {
	console.log("Fetching the formulary, SA list and LCA/RDP sheets");
	writeFileSync(join(dir, "pddf.zip"), await download(PDDF_URL));
	writeFileSync(join(dir, "sa-drug-list.html"), await download(SA_URL));
	const index = (await download(SHEETS_URL)).toString("utf-8");
	for (const name of ["lca", "rdp"]) {
		// Filenames change monthly, e.g. lca_current_dec_3_2026_rev_120426.xlsx
		const links = new Set(
			Array.from(
				index.matchAll(
					new RegExp(`href="([^"]*/${name}_current_[^"/]*\\.xlsx)"`, "g"),
				),
				(m) => m[1],
			),
		);
		if (links.size !== 1) {
			throw new Error(`Expected one ${name} link, found ${links.size}`);
		}
		const [link] = links;
		writeFileSync(
			join(dir, `${name}.xlsx`),
			await download(new URL(link, SHEETS_URL).href),
		);
	}
}

function findFile(dir: string, pattern: RegExp): string {
	const matches = readdirSync(dir).filter((f) => pattern.test(f));
	if (matches.length !== 1) {
		throw new Error(
			`Expected one file matching ${pattern} in ${dir}, found ${matches.length}`,
		);
	}
	const file = join(dir, matches[0]);
	// ZIP and XLSX both start with PK; a maintenance page would be HTML
	if (
		!file.endsWith(".html") &&
		readFileSync(file).toString("latin1", 0, 2) !== "PK"
	) {
		throw new Error(`${file} is not a ZIP/XLSX file`);
	}
	return file;
}

async function readSources(dir: string) {
	const zip = findFile(dir, /^(pddf|pharmacare).*\.zip$/);
	const entries = execFileSync("unzip", ["-Z1", zip], { encoding: "utf-8" })
		.split("\n")
		.filter((f) => f.endsWith(".csv"));
	if (entries.length !== 1) throw new Error(`Expected one CSV in ${zip}`);
	const asOf = parseAsOf(entries[0]);
	const csv = execFileSync("unzip", ["-p", zip, entries[0]], {
		encoding: "utf-8",
		maxBuffer: 512 * 1024 * 1024,
	});
	const sa = parseSaList(
		readFileSync(findFile(dir, /^sa-drug-list.*\.html$/), "utf-8"),
	);
	if (sa.length < 100) {
		throw new Error(
			`Only ${sa.length} SA list entries; the page may have changed`,
		);
	}
	return {
		asOf,
		pddf: parsePddf(csv, asOf),
		lca: parseLca(await readSheet(findFile(dir, /^lca.*\.xlsx$/))),
		rdp: parseRdp(await readSheet(findFile(dir, /^rdp.*\.xlsx$/))),
		sa,
	};
}

function printList(title: string, items: string[]) {
	console.log(`\n${title}: ${items.length}`);
	for (const item of items) console.log(`  ${item}`);
}

/**
 * Compiles BC PharmaCare data into formulary.json and non_benefit.json. Run by hand, not in the
 * build. Never commit the output to this public repo; it belongs in the private one.
 */
async function main() {
	const [outArg, sourceArg] = process.argv.slice(2);
	if (!outArg) {
		throw new Error(
			"Usage: npm run refresh:bc_coverage -- <private repo>/private-tools/bc_coverage [folder of downloaded sources]",
		);
	}
	const outDir = resolve(outArg);
	const formularyPath = join(outDir, "formulary.json");
	const allowDrop = process.env.ALLOW_DROP === "1";
	if (!existsSync(formularyPath) && !allowDrop) {
		throw new Error(
			`No previous snapshot at ${formularyPath}, so changes can't be checked. Set ALLOW_DROP=1 on the first run.`,
		);
	}

	const tempDir = sourceArg ? null : mkdtempSync(join(tmpdir(), "pharmacare-"));
	try {
		if (tempDir) await downloadSources(tempDir);
		const sources = await readSources(tempDir ?? resolve(sourceArg));
		if (tempDir) await addExemptions(sources.sa);
		else console.warn("! Local sources: practitioner exemptions left out");
		const { formulary, nonBenefit, review } = compile({
			...sources,
			priority: AllergyPrioritySchema.parse(
				JSON.parse(readFileSync(PRIORITY_PATH, "utf-8")),
			),
		});
		// Validate exactly what the frontend will read
		FormularySchema.parse(formulary);
		NonBenefitSchema.parse(nonBenefit);

		printList("SA rows with no criteria link", review.saWithoutLinks);
		printList("Ingredient names cut short", review.shortenedIngredients);
		printList("Allergy list entries not found", review.unknownPriority);
		if (existsSync(formularyPath)) {
			const previous = FormularySchema.parse(
				JSON.parse(readFileSync(formularyPath, "utf-8")),
			);
			if (previous.asOf > formulary.asOf) {
				throw new Error(
					`Sources (${formulary.asOf}) are older than the snapshot (${previous.asOf})`,
				);
			}
			checkDrop(countProducts(previous), countProducts(formulary), allowDrop);
			const diff = diffFormulary(previous, formulary);
			printList("Added", diff.added);
			printList("No longer covered", diff.removed);
			printList("Coverage changed", diff.changed);
			printList("Practitioner exemptions changed", diff.exemptionChanges);
			console.log(`\nPrice changes: ${diff.priceChanges}`);
		}

		// Write both before replacing either, so a failed write can't leave a mismatched pair
		mkdirSync(outDir, { recursive: true });
		const nonBenefitPath = join(outDir, "non_benefit.json");
		writeFileSync(`${formularyPath}.tmp`, JSON.stringify(formulary));
		writeFileSync(`${nonBenefitPath}.tmp`, JSON.stringify(nonBenefit));
		renameSync(`${formularyPath}.tmp`, formularyPath);
		renameSync(`${nonBenefitPath}.tmp`, nonBenefitPath);
		console.log(
			`\nWrote ${countProducts(formulary)} covered products (${formulary.cards.length} cards) and ${nonBenefit.cards.length} non-benefit cards, as of ${formulary.asOf}, to ${outDir}`,
		);
	} finally {
		if (tempDir) rmSync(tempDir, { recursive: true, force: true });
	}
}

await main();
