import { describe, expect, it } from "vitest";
import {
	checkDrop,
	compile,
	diffFormulary,
	matchSaLinks,
	parseAsOf,
	parseExemptions,
	parseLca,
	parsePddf,
	parseRdp,
	parseSaList,
	splitGeneric,
} from "../compile.mjs";
import { FormularySchema, NonBenefitSchema } from "../schema";

const HEADER =
	"DIN/PIN,Plan,Rec Eff Date,Rec End Date,Ben Grp List,LCA Ind,Brand Nm,Generic Nm,Dosage Form,Max Price,LCA Price,RDP Price,RDP Excl Plans";
const AS_OF = "2026-12-15";

interface Drug {
	plans: string[];
	brand: string;
	generic: string;
	form: string;
	max?: string;
	lca?: string;
	lcaInd?: string;
	rdp?: string;
	excl?: string;
}

function lines(din: string, d: Drug): string[] {
	return d.plans.map((plan) => {
		const end = ["SA", "NB"].includes(plan) ? "40001230" : "20261231";
		return `"${din}","${plan}",20260101,${end},"B ,C ","${d.lcaInd ?? ""}","${d.brand}","${d.generic}","${d.form}", ${d.max ?? "0000.0000"}, ${d.lca ?? "0000.0000"}, ${d.rdp ?? "0000.0000"},"${d.excl ?? ""}"`;
	});
}

const DRUGS: Record<string, Drug> = {
	"02459795": {
		plans: ["NB"],
		brand: "Xolair",
		generic: "OMALIZUMAB 150 MG/ML HQ",
		form: "SYRINGE",
	},
	"02553813": {
		plans: ["SA"],
		brand: "Omlyclo",
		generic: "OMALIZUMAB 150 MG/ML HQ",
		form: "SYRINGE",
		max: "0404.2080",
	},
	"02260565": {
		plans: ["NB"],
		brand: "Xolair",
		generic: "OMALIZUMAB 150 MG HS",
		form: "VIAL",
	},
	"02298074": {
		plans: ["P", "SA"],
		brand: "Taro-Rabeprazole",
		generic: "RABEPRAZOLE SODIUM 10 MG TE",
		form: "TABLET DR",
		max: "0000.0723",
	},
	"02213419": {
		plans: ["C", "I", "SA"],
		brand: "Ventolin Nebules",
		generic: "SALBUTAMOL SULPHATE 2.5MG/2.5 AL",
		form: "AMPUL-NEB",
		max: "0000.7090",
	},
	"02231603": {
		plans: ["W"],
		brand: "Apo-Cetirizine",
		generic: "CETIRIZINE HCL 10 MG TA",
		form: "TABLET",
		max: "0000.2401",
	},
	"02238465": {
		plans: ["SA"],
		brand: "Nasonex",
		generic: "MOMETASONE FUROATE 50 MCG BN",
		form: "SPRAY/PUMP",
		max: "0000.2511",
		lca: "0000.0801",
		lcaInd: "P",
	},
	"02403587": {
		plans: ["SA"],
		brand: "Apo-Mometasone",
		generic: "MOMETASONE FUROATE 50 MCG BN",
		form: "SPRAY/PUMP",
		max: "0000.0801",
	},
	"00000100": {
		plans: ["I"],
		brand: "Lonely",
		generic: "LONELY HCL 5 MG CA",
		form: "CAPSULE",
		// LCA price above the maximum, and no full-benefit sibling
		max: "0001.0000",
		lca: "0002.0000",
		lcaInd: "P",
	},
	"02236876": {
		plans: ["I"],
		brand: "Alphagan",
		generic: "BRIMONIDINE TARTRATE 0.2 % DR",
		form: "DROPS",
		// Capped, but with a blank LCA indicator
		max: "0004.1008",
		lca: "0001.2474",
	},
	"00000101": {
		plans: ["G", "I"],
		brand: "Nonref",
		generic: "ESOPRAZOLE 40 MG TE",
		form: "TABLET",
		max: "0002.0000",
		rdp: "0000.4354",
		excl: "D ,G ,N ,S",
	},
	"02495155": {
		plans: ["SA"],
		brand: "Rinvoq",
		generic: "UPADACITINIB 15 MG TI",
		form: "TAB ER 24H",
		max: "0054.2650",
		rdp: "0054.2650",
	},
	"00509558": {
		plans: ["I"],
		brand: "Epipen",
		generic: "EPINEPHRINE 0.3MG/0.3 IT",
		form: "AUTO INJCT",
		max: "0097.7490",
	},
	"00282286": {
		plans: ["I"],
		brand: "Bronkaid Mistometer",
		generic: "EPINEPHRINE 5 MG/ML AJ",
		form: "AER W/ADAP",
	},
	"00000102": {
		plans: ["NB"],
		brand: "Blexten",
		generic: "BILASTINE 20 MG TA",
		form: "TABLET",
	},
	"00000103": {
		plans: ["I"],
		brand: "Allergy Serums",
		generic: "Unknown Generic Drug",
		form: "",
	},
	"00000104": {
		plans: ["NB"],
		brand: "Some Study Drug",
		generic: "Unknown Generic Drug",
		form: "",
	},
};

const LCA = parseLca([
	["LCA (Low Cost Alternative) Master Spreadsheet"],
	["LCA Category No.", "DIN", "Drug Name", "Full / Partial LCA Benefit"],
	[900, 2238465, "NASONEX", "P"],
	[null, null, null, null],
	[900, 2403587, "APO-MOMETASONE", "F"],
	[901, 100, "LONELY", "P"],
]);
const RDP = parseRdp([
	["RDP Category", "DIN", "Generic Name", "RDP"],
	["Full (REF): ", "Product is a fully covered reference product", "", ""],
	["RDP Category: Proton Pump Inhibitors", "", "", "Reference Comparator"],
	["PPIs", 101, "ESOPRAZOLE", "Partial (NONREF)"],
	["PPIs", 2298074, "RABEPRAZOLE", "Full (REF)"],
]);
const SA = parseSaList(`<table><tr><th>Generic drug name</th><th>Brand</th></tr>
	<tr><td><a href="/a">omalizumab for severe allergic asthma</a></td><td>Omlyclo&trade;</td></tr>
	<tr><td><a href="/b">omalizumab for chronic idiopathic urticaria</a></td><td>Omlyclo&trade;</td></tr>
	<tr><td><a href="/c">mometasone nasal spray</a></td><td>Nasonex<sup>&reg;</sup></td></tr>
	<tr><td><a href="/d">hydroxyzine</a> (Plan G)</td><td></td></tr>
	<tr><td><a href="/e">budesonide-formoterol</a></td><td>Symbicort&reg;</td></tr>
	<tr><td><a href="/f">irbesartan with/without HCTZ</a></td><td>Avapro&reg;, Avalide&reg;</td></tr>
	<tr><td>insulin glargine is a regular benefit under <a href="/g">Plan NP</a></td><td></td></tr>
</table>`);

const csv = (drugs = DRUGS) =>
	[HEADER, ...Object.entries(drugs).flatMap(([d, x]) => lines(d, x)), ""].join(
		"\n",
	);

function build(drugs = DRUGS) {
	return compile({
		asOf: AS_OF,
		pddf: parsePddf(csv(drugs), AS_OF),
		lca: LCA,
		rdp: RDP,
		sa: SA,
		priority: {
			ingredients: ["OMALIZUMAB", "TYPO"],
			packs: { "00509558": { label: "auto-injector", units: "1" } },
		},
	});
}

const { formulary, nonBenefit, review } = build();

function card(ingredient: string) {
	const found = formulary.cards.find((c) => c.ingredient === ingredient);
	if (!found) throw new Error(`No card for ${ingredient}`);
	return found;
}
function product(din: string) {
	const found = formulary.cards
		.flatMap((c) => c.rows.flatMap((r) => r.products))
		.find((p) => p.din === din);
	if (!found) throw new Error(`No product ${din}`);
	return found;
}

describe("parsing", () => {
	it("reads the date from the filename", () => {
		expect(parseAsOf("pddf_2026_12_15.csv")).toBe(AS_OF);
		expect(() => parseAsOf("pddf.csv")).toThrow();
	});

	it("filters by the file's date, so Dec 31 end dates still count", () => {
		expect(parsePddf(csv(), "2026-12-31").has("00509558")).toBe(true);
		expect(parsePddf(csv(), "2027-01-01").has("00509558")).toBe(false);
		expect(parsePddf(csv(), "2025-12-31").size).toBe(0);
	});

	it("rejects a changed layout", () => {
		expect(() => parsePddf("a,b\n1,2", AS_OF)).toThrow(/DIN\/PIN/);
		expect(() => parsePddf(`${HEADER}\n1,2`, AS_OF)).toThrow(/line 2/);
		expect(() => parseLca([["DIN"], [1]])).toThrow(/columns not found/);
	});

	it("pads spreadsheet DINs and skips legend and banner rows", () => {
		expect([...LCA.keys()]).toEqual(["02238465", "02403587", "00000100"]);
		expect([...RDP.keys()]).toEqual(["00000101", "02298074"]);
	});

	it("skips SA list notes that are not criteria pages", () => {
		expect(SA).toHaveLength(6);
		expect(SA[0]).toEqual({
			label: "omalizumab for severe allergic asthma",
			url: "https://www2.gov.bc.ca/a",
			brands: ["omlyclo"],
		});
	});

	it("notes whether a criteria page lists practitioner exemptions", () => {
		const page = (body: string) =>
			`<h2>Special Authority criteria</h2><p>x</p><h2>Practitioner  exemptions</h2>${body}<h2>Special notes</h2><p>y</p>`;
		expect(
			parseExemptions(page("<p>Exempt:</p><ul><li>Pediatrics</li></ul>")),
		).toBe(true);
		for (const none of ["None", "No practitioner exemptions."]) {
			expect(parseExemptions(page(`<p>${none}</p>`))).toBe(false);
		}
		expect(parseExemptions(page(""))).toBeUndefined();
		expect(parseExemptions("<h2>Other</h2><p>None</p>")).toBeUndefined();
	});

	it("splits ingredient from strength", () => {
		expect(splitGeneric("BUDESONIDE/FORMOTEROL FUMARATE 200-6 MCG AY")).toEqual(
			{ ingredient: "BUDESONIDE/FORMOTEROL FUMARATE", strength: "200-6 MCG" },
		);
		expect(splitGeneric("OMEGA-3/NIA/VIT B6  CA").ingredient).toBe(
			"OMEGA-3/NIA/VIT B6",
		);
		expect(splitGeneric("0.9 % SODIUM CHLORIDE 0.9 % HV").ingredient).toBe("");
	});
});

describe("cards", () => {
	it("matches the published schemas", () => {
		expect(() => FormularySchema.parse(formulary)).not.toThrow();
		expect(() => NonBenefitSchema.parse(nonBenefit)).not.toThrow();
	});

	it("puts covered Omlyclo and non-benefit Xolair on one card, covered row first", () => {
		const { rows, allergy } = card("OMALIZUMAB");
		expect(allergy).toBe(true);
		expect(rows.map((r) => r.form)).toEqual(["SYRINGE", "VIAL"]);
		expect(rows[0].products.map((p) => p.brand)).toEqual(["Omlyclo"]);
		expect(rows[0].notCovered).toEqual({ "02459795": "Xolair" });
		expect(rows[1].products).toEqual([]);
	});

	it("keeps ingredients with no benefit product in the second file", () => {
		expect(nonBenefit.cards.map((c) => c.ingredient)).toEqual(["BILASTINE"]);
	});

	it("names unnamed benefits by brand and drops unnamed non-benefits", () => {
		expect(card("Allergy Serums").rows).toHaveLength(1);
		expect(JSON.stringify([formulary, nonBenefit])).not.toContain("Study");
	});

	it("puts verified packs first", () => {
		expect(card("EPINEPHRINE").rows[0].products[0].brand).toBe("Epipen");
	});

	it("reports allergy list entries that don't exist", () => {
		expect(review.unknownPriority).toEqual(["TYPO"]);
	});
});

describe("status", () => {
	it.each([
		["02553813", "sa", []],
		["02298074", "sa", ["P"]],
		["02213419", "sa_some", ["C", "I"]],
		["02231603", "limited", ["W"]],
		["00509558", "covered", ["I"]],
	])("%s is %s", (din, status, plans) => {
		expect(product(din)).toMatchObject({ status, plans });
	});

	it("lists full-benefit alternatives, whose own SA status is kept", () => {
		expect(product("02238465")).toMatchObject({
			partial: "lca",
			alternatives: ["02403587"],
		});
		expect(product("02403587").status).toBe("sa");
		expect(product("02403587").partial).toBeUndefined();
	});

	it("gives an empty list when there is no full-benefit alternative", () => {
		expect(product("00000100").alternatives).toEqual([]);
	});

	it("is partial when the ceiling is below the price, even with a blank indicator", () => {
		expect(product("02236876")).toMatchObject({
			status: "covered",
			partial: "lca",
			ceiling: "1.2474",
		});
	});

	it("applies the RDP cap only to non-reference drugs, with plan exemptions", () => {
		expect(product("00000101")).toMatchObject({
			partial: "rdp",
			rdpCategory: "PPIs",
			rdpDailyCap: "0.4354",
			rdpExemptPlans: ["G"],
		});
		expect(product("02495155").rdpDailyCap).toBeUndefined();
		expect(formulary.rdpReferences).toEqual({
			PPIs: [{ ingredient: "RABEPRAZOLE SODIUM", sa: true }],
		});
	});
});

describe("prices", () => {
	it("keeps the ceiling only when it is below the price", () => {
		expect(product("02238465")).toMatchObject({
			price: "0.2511",
			ceiling: "0.0801",
		});
		expect(product("00000100").price).toBe("1");
		expect(product("00000100").ceiling).toBeUndefined();
	});

	it("omits a zero price", () => {
		expect(product("00282286").price).toBeUndefined();
	});

	it("names units only for tablets and capsules, and packs only when verified", () => {
		expect(product("02231603").unit).toBe("tablet");
		expect(product("00000100").unit).toBe("capsule");
		expect(product("02553813").unit).toBeUndefined();
		expect(product("02553813").pack).toBeUndefined();
		expect(product("00509558").pack).toEqual({
			label: "auto-injector",
			price: "97.75",
		});
	});
});

describe("matchSaLinks", () => {
	const labels = (ingredient: string, form: string, brand = "Generic") =>
		matchSaLinks(SA, ingredient, form, [brand]).map((l) => l.label);

	it("returns one link per indication", () => {
		expect(labels("OMALIZUMAB", "SYRINGE")).toHaveLength(2);
	});

	it("matches generics by ingredient, but only in the right form", () => {
		expect(labels("MOMETASONE FUROATE", "SPRAY/PUMP")).toEqual([
			"mometasone nasal spray",
		]);
		expect(labels("MOMETASONE FUROATE", "CREAM (G)")).toEqual([]);
	});

	it("never links a similarly named drug or a combination's component", () => {
		expect(labels("HYDROXYUREA", "CAPSULE")).toEqual([]);
		expect(labels("BUDESONIDE", "AMPUL-NEB")).toEqual([]);
		expect(labels("BUDESONIDE/FORMOTEROL FUMARATE", "AER POW BA")).toEqual([
			"budesonide-formoterol",
		]);
	});

	it("handles with/without HCTZ and brand matches", () => {
		expect(labels("IRBESARTAN", "TABLET")).toHaveLength(1);
		expect(labels("IRBESARTAN/HYDROCHLOROTHIAZIDE", "TABLET")).toHaveLength(1);
		expect(labels("UNRELATED", "TABLET", "Avapro 75mg")).toHaveLength(1);
	});

	it("reports SA rows with no link", () => {
		expect(review.saWithoutLinks).toContain("UPADACITINIB 15 MG (TAB ER 24H)");
	});
});

describe("refresh checks", () => {
	it("stops on a drop over 10% unless allowed", () => {
		expect(() => checkDrop(100, 90, false)).not.toThrow();
		expect(() => checkDrop(100, 89, false)).toThrow(/ALLOW_DROP/);
		expect(() => checkDrop(100, 89, true)).not.toThrow();
	});

	it("lists coverage changes", () => {
		const { "02231603": cetirizine, ...rest } = DRUGS;
		const after = build({
			...rest,
			"00509558": { ...DRUGS["00509558"], plans: ["SA"], max: "0100.0000" },
			"00000200": { ...cetirizine, brand: "New" },
		}).formulary;
		const diff = diffFormulary(formulary, after);
		expect(diff.added).toEqual([
			"00000200 New (CETIRIZINE HCL 10 MG): limited [W]",
		]);
		expect(diff.removed).toEqual([
			"02231603 Apo-Cetirizine (CETIRIZINE HCL 10 MG)",
		]);
		expect(diff.changed).toEqual([
			"00509558 Epipen (EPINEPHRINE 0.3MG/0.3): covered [I] -> sa []",
		]);
		expect(diff.priceChanges).toBe(1);
		expect(diff.exemptionChanges).toEqual([]);
	});
});
