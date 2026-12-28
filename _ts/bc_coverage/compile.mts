import Decimal from "decimal.js";
import { JSDOM } from "jsdom";
import type {
	AllergyPriority,
	Card,
	Formulary,
	NonBenefit,
	Product,
	Row,
	SaLink,
	Status,
} from "./schema";

// Pure parsing and coverage rules for the refresh script.

const PDDF_COLUMNS = [
	"DIN/PIN",
	"Plan",
	"Rec Eff Date",
	"Rec End Date",
	"Ben Grp List",
	"LCA Ind",
	"Brand Nm",
	"Generic Nm",
	"Dosage Form",
	"Max Price",
	"LCA Price",
	"RDP Price",
	"RDP Excl Plans",
] as const;
type PddfRow = Record<(typeof PDDF_COLUMNS)[number], string>;

const UNKNOWN_GENERIC = "Unknown Generic Drug";
/** Plans open to the general public. All others need the patient to be in a specific group */
const OPEN_PLANS = ["I", "NP", "Z"];
const GOV_BC = "https://www2.gov.bc.ca";

/** "pddf_2026_12_15.csv" -> "2026-12-15" */
export function parseAsOf(filename: string): string {
	const m = filename.match(/pddf_(\d{4})_(\d{2})_(\d{2})\.csv$/);
	if (!m) throw new Error(`No date in PDDF filename "${filename}"`);
	return `${m[1]}-${m[2]}-${m[3]}`;
}

function splitCsvLine(line: string): string[] {
	return Array.from(
		line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g),
		(m) => (m[1]?.replaceAll('""', '"') ?? m[2] ?? "").trim(),
	);
}

/**
 * Rows active on the file's own date, by DIN. Never use today's date: regular plans end every
 * Dec 31, so an older file read in January would lose all its benefits.
 */
export function parsePddf(csv: string, asOf: string): Map<string, PddfRow[]> {
	const lines = csv.split(/\r?\n/);
	const header = splitCsvLine(lines[0]);
	const index = PDDF_COLUMNS.map((name) => {
		const i = header.indexOf(name);
		if (i === -1) throw new Error(`PDDF column "${name}" is missing`);
		return [name, i] as const;
	});
	const date = asOf.replaceAll("-", "");
	const byDin = new Map<string, PddfRow[]>();
	for (const [n, line] of lines.entries()) {
		if (n === 0 || line === "") continue;
		const cells = splitCsvLine(line);
		if (cells.length !== header.length) {
			throw new Error(
				`PDDF line ${n + 1} has ${cells.length} columns, expected ${header.length}`,
			);
		}
		const row = Object.fromEntries(
			index.map(([name, i]) => [name, cells[i]]),
		) as PddfRow;
		if (row["Rec Eff Date"] > date || row["Rec End Date"] < date) continue;
		const din = row["DIN/PIN"];
		const rows = byDin.get(din);
		if (rows) rows.push(row);
		else byDin.set(din, [row]);
	}
	return byDin;
}

/** Data rows of an LCA/RDP sheet, keyed by header. Skips the title, legend, banner and blank rows */
function sheetRecords(
	sheet: unknown[][],
	columns: string[],
): Record<string, string>[] {
	const headerAt = sheet.findIndex((row) =>
		columns.every((c) => row.some((cell) => String(cell ?? "").trim() === c)),
	);
	if (headerAt === -1) {
		throw new Error(`Spreadsheet columns not found: ${columns.join(", ")}`);
	}
	const header = sheet[headerAt].map((cell) => String(cell ?? "").trim());
	return sheet
		.slice(headerAt + 1)
		.map((row) =>
			Object.fromEntries(
				columns.map((c) => [c, String(row[header.indexOf(c)] ?? "").trim()]),
			),
		)
		.filter((r) => /^\d+$/.test(r.DIN))
		.map((r) => ({ ...r, DIN: r.DIN.padStart(8, "0") }));
}

export interface LcaEntry {
	category: string;
	full: boolean;
}

export function parseLca(sheet: unknown[][]): Map<string, LcaEntry> {
	const status = "Full / Partial LCA Benefit";
	return new Map(
		sheetRecords(sheet, ["LCA Category No.", "DIN", status]).map((r) => {
			if (!["F", "P", "P*"].includes(r[status])) {
				throw new Error(`Unknown LCA status "${r[status]}" for ${r.DIN}`);
			}
			return [
				r.DIN,
				{ category: r["LCA Category No."], full: r[status] === "F" },
			];
		}),
	);
}

export interface RdpEntry {
	category: string;
	reference: boolean;
}

export function parseRdp(sheet: unknown[][]): Map<string, RdpEntry> {
	return new Map(
		sheetRecords(sheet, ["RDP Category", "DIN", "RDP"]).map((r) => {
			if (!["Full (REF)", "Partial (NONREF)"].includes(r.RDP)) {
				throw new Error(`Unknown RDP status "${r.RDP}" for ${r.DIN}`);
			}
			return [
				r.DIN,
				{ category: r["RDP Category"], reference: r.RDP === "Full (REF)" },
			];
		}),
	);
}

export interface SaEntry extends SaLink {
	brands: string[];
}

const collapse = (s: string | null | undefined) =>
	(s ?? "").replace(/\s+/g, " ").trim();

/** The Special Authority drug list page: one table row per drug and indication */
export function parseSaList(html: string): SaEntry[] {
	const document = new JSDOM(html).window.document;
	const entries: SaEntry[] = [];
	for (const tr of document.querySelectorAll("tr")) {
		const [drug, brands] = tr.querySelectorAll("td");
		const link = drug?.querySelector("a[href]");
		if (!link || !brands) continue;
		// Notes such as "insulin glargine is a regular benefit under Plan NP" are not criteria pages
		if (/regular benefit/i.test(drug.textContent ?? "")) continue;
		entries.push({
			label: collapse(link.textContent),
			url: new URL(link.getAttribute("href") ?? "", GOV_BC).href,
			brands: collapse(brands.textContent)
				.split(",")
				.map(normalize)
				.filter(Boolean),
		});
	}
	return entries;
}

/**
 * Whether a criteria page lists practitioner exemptions. Its text is BC's copyright, so it isn't
 * kept. undefined = no such section.
 */
export function parseExemptions(html: string): boolean | undefined {
	const document = new JSDOM(html).window.document;
	const heading = [...document.querySelectorAll("h2")].find((h) =>
		/^practitioner exemptions?:?$/i.test(collapse(h.textContent)),
	);
	if (!heading) return undefined;
	let text = "";
	let el = heading.nextElementSibling;
	for (; el && !/^H[12]$/.test(el.tagName); el = el.nextElementSibling) {
		text += ` ${el.textContent}`;
	}
	text = collapse(text.replace(/\u200b/g, ""));
	if (text === "") return undefined;
	return !/^(none|(there are )?no practitioner exemptions)\.?$/i.test(text);
}

function normalize(s: string): string {
	return collapse(s.toLowerCase().replace(/[^a-z0-9]+/g, " "));
}

/** "DUPILUMAB 300 MG/2ML HQ" -> ingredient "DUPILUMAB", strength "300 MG/2ML" */
export function splitGeneric(generic: string): {
	ingredient: string;
	strength: string;
} {
	// Every name ends in a two-character form code
	const name = generic.replace(/\s+[A-Z0-9]{2}$/, "").trim();
	const at = name.search(/(?<=^|\s)\.?\d/);
	if (at === -1) return { ingredient: name, strength: "" };
	return {
		ingredient: name.slice(0, at).trim(),
		strength: name.slice(at).trim(),
	};
}

/** Words in a criteria page title that limit it to some dosage forms */
const FORM_HINTS: [RegExp, RegExp][] = [
	[/\bnasal\b/, /SPRAY/],
	[/\bointment\b/, /OINT/],
	[/\bcream\b/, /CREAM/],
	[/\bnebules?\b/, /NEB|SOLUTION|VIAL/],
	[/\bcapsules?\b/, /^CAP/],
	[/\btablets?\b/, /^TA?B/],
	[/\benema\b/, /ENEMA/],
	[/\bpatch(es)?\b/, /PATCH/],
	[/\bsyringes?\b/, /SYRINGE|PEN/],
];

/** Names whose first word covers several different drugs */
const TWO_WORD_NAMES =
	/^(ferric|insulin|interferon|iron|tenofovir|testosterone)$/;

/**
 * Order-independent key from the start of each ingredient's name. Both sources truncate names and
 * vary the salts; 8 letters still separates e.g. hydroxyurea from hydroxyzine.
 */
function ingredientKey(parts: string[]): string {
	return parts
		.map((part) => {
			const [first, second = ""] = normalize(part).split(" ");
			return TWO_WORD_NAMES.test(first)
				? `${first} ${second.slice(0, 5)}`
				: first.slice(0, 8);
		})
		.filter((k) => k !== "" && k !== "pf")
		.sort()
		.join("+");
}

export function matchSaLinks(
	entries: SaEntry[],
	ingredient: string,
	form: string,
	brands: string[],
): SaLink[] {
	const components = ingredient.split("/");
	const key = ingredientKey(components);
	const keyWithoutHctz = ingredientKey(
		components.filter((c) => !c.startsWith("HYDROCHLOROTHIAZ")),
	);
	const names = brands.map((b) => `${normalize(b)} `);
	return entries
		.filter((e) => {
			const drug = e.label.toLowerCase().split(/ for |\(/)[0];
			const hints = FORM_HINTS.filter(([word]) => word.test(drug));
			if (hints.length > 0 && !hints.some(([, f]) => f.test(form))) {
				return false;
			}
			const label = ingredientKey(
				drug
					.replace("pre-filled", "prefilled")
					.replace(/ with(out)?\b.*hctz.*/, "")
					.split(/\s*[-–](?=\s*[a-z])\s*|\/|,|\+| in combination with | and /),
			);
			return (
				label === (drug.includes("hctz") ? keyWithoutHctz : key) ||
				e.brands.some((b) => names.some((n) => n.startsWith(`${b} `)))
			);
		})
		.map(({ brands: _, ...link }) => link);
}

const list = (s: string) =>
	s
		.split(",")
		.map((x) => x.trim())
		.filter(Boolean);

function getStatus(plans: string[]): Status {
	const open = plans.some((p) => OPEN_PLANS.includes(p));
	if (plans.includes("SA")) return open ? "sa_some" : "sa";
	return open ? "covered" : "limited";
}

function getUnit(form: string): Product["unit"] {
	// Dose packs ("TAB DS PK") may be priced per pack
	if (/\bPK\b/.test(form)) return undefined;
	if (/^(TAB|TBMP|TB )/.test(form)) return "tablet";
	return form.startsWith("CAP") ? "capsule" : undefined;
}

export function buildProduct(
	rows: PddfRow[],
	rdp: Map<string, RdpEntry>,
	packs: AllergyPriority["packs"],
): Product {
	const row = rows[0];
	const din = row["DIN/PIN"];
	const allPlans = rows.map((r) => r.Plan).sort();
	const plans = allPlans.filter((p) => p !== "SA");
	const product: Product = {
		din,
		brand: row["Brand Nm"],
		status: getStatus(allPlans),
		plans,
	};

	const max = new Decimal(row["Max Price"] || 0);
	const lcaPrice = new Decimal(row["LCA Price"] || 0);
	const price = max.gt(0) ? max : lcaPrice;
	if (price.gt(0)) {
		product.price = price.toString();
		if (lcaPrice.gt(0) && lcaPrice.lt(price)) {
			product.ceiling = lcaPrice.toString();
		}
		product.unit = getUnit(row["Dosage Form"]);
		const pack = packs[din];
		if (pack) {
			product.pack = {
				label: pack.label,
				price: price.times(pack.units).toFixed(2),
			};
		}
	}

	const reference = rdp.get(din);
	if (reference && !reference.reference) {
		product.partial = "rdp";
		product.rdpCategory = reference.category;
		// RDP Price is also filled in for drugs outside the program, so only read it here
		const cap = new Decimal(row["RDP Price"] || 0);
		if (cap.gt(0)) product.rdpDailyCap = cap.toString();
		const exempt = list(row["RDP Excl Plans"]).filter((p) => plans.includes(p));
		if (exempt.length > 0) product.rdpExemptPlans = exempt;
	} else if (
		// The indicator is blank on some products that do have a lower LCA price (e.g. Alphagan)
		product.ceiling ||
		rows.some((r) => r["LCA Ind"].startsWith("P"))
	) {
		product.partial = "lca";
	}

	return product;
}

const isBenefit = (rows: PddfRow[]) => rows.some((r) => r.Plan !== "NB");
const byText = (a: string, b: string) => a.localeCompare(b, "en");
const STATUS_ORDER: Status[] = ["covered", "sa_some", "sa", "limited"];

function rowRank(row: Row): number {
	// The file has long-gone products (e.g. Bronkaid) that would otherwise sit above EpiPen
	if (row.products.some((p) => p.pack)) return -1;
	const ranks = row.products.map(
		(p) => STATUS_ORDER.indexOf(p.status) + (p.partial ? 0.5 : 0),
	);
	return Math.min(...ranks, STATUS_ORDER.length);
}

export interface Sources {
	asOf: string;
	pddf: Map<string, PddfRow[]>;
	lca: Map<string, LcaEntry>;
	rdp: Map<string, RdpEntry>;
	sa: SaEntry[];
	priority: AllergyPriority;
}

export interface Compiled {
	formulary: Formulary;
	nonBenefit: NonBenefit;
	/** For a person to check */
	review: {
		saWithoutLinks: string[];
		shortenedIngredients: string[];
		unknownPriority: string[];
	};
}

export function compile(sources: Sources): Compiled {
	const { asOf, pddf, lca, rdp, sa, priority } = sources;

	const lcaFull = new Map<string, string[]>();
	for (const [din, entry] of lca) {
		if (!entry.full || !isBenefit(pddf.get(din) ?? [])) continue;
		const dins = lcaFull.get(entry.category) ?? [];
		dins.push(din);
		lcaFull.set(entry.category, dins);
	}

	const cards = new Map<string, Map<string, Row>>();
	const references = new Map<string, Map<string, boolean>>();
	const shortened = new Set<string>();
	for (const [din, rows] of pddf) {
		const { "Generic Nm": generic, "Dosage Form": form } = rows[0];
		const brand = rows[0]["Brand Nm"];
		const benefit = isBenefit(rows);
		let { ingredient, strength } = splitGeneric(generic);
		if (generic === UNKNOWN_GENERIC || generic === "") {
			// Unnamed non-benefit entries are mostly study and discontinued products
			if (!benefit) continue;
			[ingredient, strength] = [brand, ""];
		} else if (ingredient === "") {
			[ingredient, strength] = [generic, ""];
		} else if (benefit && /\d\S*[/ ][A-Z]{6,}/.test(strength)) {
			shortened.add(`${generic} -> ${ingredient}`);
		}

		const cardRows = cards.get(ingredient) ?? new Map<string, Row>();
		cards.set(ingredient, cardRows);
		const key = `${generic}|${form}`;
		const row = cardRows.get(key) ?? {
			strength,
			form,
			products: [],
			notCovered: {},
		};
		cardRows.set(key, row);
		if (!benefit) {
			row.notCovered[din] = brand;
			continue;
		}

		const product = buildProduct(rows, rdp, priority.packs);
		const entry = lca.get(din);
		if (product.partial === "lca" || (entry && !entry.full)) {
			product.alternatives = (
				(entry && lcaFull.get(entry.category)) ??
				[]
			).filter((d) => d !== din);
		}
		row.products.push(product);

		const ref = rdp.get(din);
		if (ref?.reference && !product.partial) {
			const drugs = references.get(ref.category) ?? new Map<string, boolean>();
			const needsSa = product.status === "sa";
			drugs.set(ingredient, (drugs.get(ingredient) ?? true) && needsSa);
			references.set(ref.category, drugs);
		}
	}

	const saWithoutLinks: string[] = [];
	const formularyCards: Card[] = [];
	const nonBenefitCards: Card[] = [];
	for (const [ingredient, cardRows] of [...cards].sort(([a], [b]) =>
		byText(a, b),
	)) {
		const rows = [...cardRows.values()];
		for (const row of rows) {
			row.products.sort((a, b) => byText(a.brand, b.brand));
			const needSa = row.products.filter((p) => p.status.startsWith("sa"));
			if (needSa.length === 0) continue;
			row.saLinks = matchSaLinks(
				sa,
				ingredient,
				row.form,
				needSa.map((p) => p.brand),
			);
			if (row.saLinks.length === 0) {
				saWithoutLinks.push(`${ingredient} ${row.strength} (${row.form})`);
			}
		}
		rows.sort(
			(a, b) =>
				rowRank(a) - rowRank(b) ||
				byText(a.form, b.form) ||
				a.strength.localeCompare(b.strength, "en", { numeric: true }),
		);
		const card: Card = { ingredient, rows };
		if (priority.ingredients.includes(ingredient)) card.allergy = true;
		(rows.some((r) => r.products.length > 0)
			? formularyCards
			: nonBenefitCards
		).push(card);
	}

	return {
		formulary: {
			asOf,
			rdpReferences: Object.fromEntries(
				[...references].map(([category, drugs]) => [
					category,
					[...drugs]
						.map(([ingredient, needsSa]) => ({ ingredient, sa: needsSa }))
						.sort((a, b) => byText(a.ingredient, b.ingredient)),
				]),
			),
			cards: formularyCards,
		},
		nonBenefit: { asOf, cards: nonBenefitCards },
		review: {
			saWithoutLinks,
			shortenedIngredients: [...shortened].sort(byText),
			unknownPriority: [
				...priority.ingredients.filter((i) => !cards.has(i)),
				...Object.keys(priority.packs).filter(
					(d) => !isBenefit(pddf.get(d) ?? []),
				),
			],
		},
	};
}

/** Throws if benefit products fell more than 10%: more likely a changed file than a real cut */
export function checkDrop(previous: number, current: number, allow: boolean) {
	if (current >= previous * 0.9) return;
	const message = `Benefit products fell from ${previous} to ${current}`;
	if (!allow) throw new Error(`${message}. Set ALLOW_DROP=1 if this is real.`);
	console.warn(`! ${message} (allowed)`);
}

function productsByDin(formulary: Formulary): Map<string, [string, Product]> {
	return new Map(
		formulary.cards.flatMap((c) =>
			c.rows.flatMap((r) =>
				r.products.map((p): [string, [string, Product]] => [
					p.din,
					[`${p.din} ${p.brand} (${c.ingredient} ${r.strength})`, p],
				]),
			),
		),
	);
}

const describe = (p: Product) =>
	`${p.status}${p.partial ? ` partial-${p.partial}` : ""} [${p.plans.join(",")}]`;

/** Coverage changes for a person to read before committing */
export function diffFormulary(previous: Formulary, current: Formulary) {
	const before = productsByDin(previous);
	const after = productsByDin(current);
	const added: string[] = [];
	const changed: string[] = [];
	let priceChanges = 0;
	for (const [din, [name, product]] of after) {
		const old = before.get(din)?.[1];
		if (!old) {
			added.push(`${name}: ${describe(product)}`);
			continue;
		}
		if (describe(old) !== describe(product)) {
			changed.push(`${name}: ${describe(old)} -> ${describe(product)}`);
		}
		if (old.price !== product.price || old.ceiling !== product.ceiling) {
			priceChanges++;
		}
	}
	const removed = [...before]
		.filter(([din]) => !after.has(din))
		.map(([, [name]]) => name);
	const exemptions = (f: Formulary) =>
		new Map(
			f.cards
				.flatMap((c) => c.rows.flatMap((r) => r.saLinks ?? []))
				.map((l) => [l.label, l.exemptions ?? false]),
		);
	const oldExemptions = exemptions(previous);
	const exemptionChanges = [...exemptions(current)]
		.filter(([label, listed]) => (oldExemptions.get(label) ?? false) !== listed)
		.map(
			([label, listed]) =>
				`${label}: ${listed ? "now listed" : "no longer listed"}`,
		);
	return { added, removed, changed, priceChanges, exemptionChanges };
}

export function countProducts(formulary: Formulary): number {
	return productsByDin(formulary).size;
}
