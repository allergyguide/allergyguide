import { describe, expect, it } from "vitest";
import type { Card } from "../schema";
import { buildIndex, focusProducts, search, uncoveredBrand } from "../search";

const card = (
	ingredient: string,
	strength: string,
	covered: string[],
	notCovered: string[],
): Card => ({
	ingredient,
	rows: [
		{
			strength,
			form: "",
			products: covered.map((brand, i) => ({
				din: `1000000${i}`,
				brand,
				status: "covered",
				plans: ["I"],
			})),
			notCovered: Object.fromEntries(
				notCovered.map((brand, i) => [`2000000${i}`, brand]),
			),
		},
	],
});

const OMALIZUMAB = card("OMALIZUMAB", "150 MG/ML", ["Omlyclo"], ["Xolair"]);
const DUPILUMAB = card("DUPILUMAB", "300 MG/2ML", ["Dupixent"], []);
const FLUTICASONE = card(
	"FLUTICASONE PROPIONATE",
	"125 MCG",
	["Flovent Hfa", "Generic 125 Mcg"],
	["Flovent 100 Mcg Diskus", "Flovent"],
);
const TACROLIMUS = card("TACROLIMUS", "0.1 %", ["Protopic"], []);
const CETIRIZINE = card(
	"CETIRIZINE HCL",
	"10 MG",
	["Apo-Cetirizine"],
	["Ava-Cetirizine 10 Mg Tablet", "Cetirizine", "Zyrtec"],
);
const INDEX = buildIndex([
	OMALIZUMAB,
	DUPILUMAB,
	FLUTICASONE,
	TACROLIMUS,
	CETIRIZINE,
]);

describe("search", () => {
	it.each([
		["omalizumab 150mg", OMALIZUMAB],
		["omalizumab 150 mg/ml", OMALIZUMAB],
		["Dupixent 300mg", DUPILUMAB],
		["tacrolimus 0.1%", TACROLIMUS],
	])("finds a strength with or without a space (%s)", (query, expected) => {
		expect(search(INDEX, query)).toEqual([expected]);
	});
});

describe("uncoveredBrand", () => {
	it.each([
		[OMALIZUMAB, "xolair"],
		[OMALIZUMAB, "xolair 150mg"],
		[OMALIZUMAB, "xolair 150 mg"],
		[OMALIZUMAB, "xolar"],
	])("names the brand typed, despite a strength or typo (%#)", (c, query) => {
		expect(search(INDEX, query)).toEqual([c]);
		expect(uncoveredBrand(c, query)).toBe("Xolair");
	});

	it.each([
		[FLUTICASONE, "fluticasone 125 mcg"],
		[FLUTICASONE, "fluticasone diskus"],
		[CETIRIZINE, "cetirizine 10mg"],
		[CETIRIZINE, "cetirizine tablet"],
		// Typos closest to a covered brand or the ingredient
		[DUPILUMAB, "dupixnt"],
		[OMALIZUMAB, "omalizmab"],
		[CETIRIZINE, "cetirzine"],
		// An uncovered product is closest, but another with that name is covered
		[FLUTICASONE, "flovnt"],
	])("names no brand when none was typed (%#)", (c, query) => {
		expect(search(INDEX, query)).toEqual([c]);
		expect(uncoveredBrand(c, query)).toBeNull();
	});
});

it("doesn't narrow the status to brands with a unit in their name", () => {
	expect(focusProducts(FLUTICASONE, "fluticasone 125 mcg")).toHaveLength(2);
});
