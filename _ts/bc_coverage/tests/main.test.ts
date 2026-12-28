import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card, Formulary, NonBenefit, Product } from "../schema";

const product = (
	din: string,
	brand: string,
	more: Partial<Product> = {},
): Product => ({
	din,
	brand,
	status: "covered",
	plans: ["C", "I", "W"],
	price: "0.7151",
	...more,
});

const link = (label: string) => ({
	label,
	url: `https://www2.gov.bc.ca/${encodeURIComponent(label)}`,
});

const CARDS: Card[] = [
	{
		ingredient: "OMALIZUMAB",
		allergy: true,
		rows: [
			{
				strength: "150 MG/ML",
				form: "SYRINGE",
				products: [
					product("02553813", "Omlyclo", {
						status: "sa",
						plans: [],
						price: "404.208",
					}),
				],
				notCovered: { "02459795": "Xolair" },
				saLinks: [
					{
						...link("omalizumab for severe allergic asthma"),
						exemptions: true,
					},
					link("omalizumab for chronic idiopathic urticaria"),
				],
			},
			{
				strength: "150 MG",
				form: "VIAL",
				products: [],
				notCovered: { "02260565": "Xolair" },
			},
		],
	},
	{
		ingredient: "MOMETASONE FUROATE",
		allergy: true,
		rows: [
			{
				strength: "0.1 %",
				form: "CREAM (G)",
				products: [
					product("00851744", "Elocom", {
						partial: "lca",
						price: "0.7984",
						ceiling: "0.7151",
						alternatives: ["02367157"],
					}),
					product("02367157", "Taro-Mometasone"),
				],
				notCovered: {},
			},
			{
				strength: "50 MCG",
				form: "SPRAY/PUMP",
				products: [
					product("02238465", "Nasonex", {
						status: "sa",
						plans: [],
						partial: "lca",
						alternatives: [],
					}),
				],
				notCovered: {},
				saLinks: [],
			},
		],
	},
	{
		ingredient: "CETIRIZINE HCL",
		rows: [
			{
				strength: "10 MG",
				form: "TABLET",
				products: [
					product("02231603", "Apo-Cetirizine", {
						status: "limited",
						plans: ["W"],
						unit: "tablet",
						price: "0.2401",
					}),
				],
				notCovered: {},
			},
		],
	},
	{
		ingredient: "ESOPRAZOLE",
		rows: [
			{
				strength: "40 MG",
				form: "TABLET",
				products: [
					product("00000101", "Nonref", {
						partial: "rdp",
						rdpCategory: "PPIs",
						rdpDailyCap: "0.4354",
					}),
				],
				notCovered: {},
			},
		],
	},
	{
		ingredient: "OTHERS",
		rows: [
			{
				strength: "1 MG",
				form: "TABLET",
				products: [product("00000102", "Natl", { plans: ["B", "C", "NP"] })],
				notCovered: {},
			},
			{
				strength: "100 MCG",
				form: "BLST W/DEV",
				products: [
					product("00000103", "Packed", {
						partial: "lca",
						price: "1.7798",
						ceiling: "0.7633",
						alternatives: [],
						pack: { label: "60-dose inhaler", price: "106.79" },
					}),
				],
				notCovered: {},
			},
		],
	},
];

const today = () => new Date().toISOString().slice(0, 10);
const formulary = (asOf = today()): Formulary => ({
	asOf,
	rdpReferences: { PPIs: [{ ingredient: "RABEPRAZOLE SODIUM", sa: true }] },
	cards: CARDS,
});
const NON_BENEFIT: NonBenefit = {
	asOf: today(),
	cards: [
		{
			ingredient: "BILASTINE",
			rows: [
				{
					strength: "20 MG",
					form: "TABLET",
					products: [],
					notCovered: { "02454130": "Blexten" },
				},
			],
		},
	],
};

async function mount(
	search = "",
	{
		main = new Response(JSON.stringify(formulary())),
		nonBenefit = Promise.resolve(new Response(JSON.stringify(NON_BENEFIT))),
	}: { main?: Response; nonBenefit?: Promise<Response> } = {},
) {
	vi.resetModules();
	document.body.innerHTML =
		'<div id="bc-coverage-mount"><p role="status">Loading</p></div>';
	history.replaceState(null, "", `/tools/bc-coverage/${search}`);
	vi.stubGlobal(
		"fetch",
		vi.fn((url: string) =>
			url.endsWith("/formulary.json") ? Promise.resolve(main) : nonBenefit,
		),
	);
	const controller = new AbortController();
	const add = document.addEventListener.bind(document);
	vi.spyOn(document, "addEventListener").mockImplementation((type, fn) =>
		add(type, fn as EventListener, { signal: controller.signal }),
	);
	await import("../main");
	vi.mocked(document.addEventListener).mockRestore();
	document.dispatchEvent(new Event("DOMContentLoaded"));
	controller.abort();
	const el = document.getElementById("bc-coverage-mount") as HTMLElement;
	await vi.waitFor(() =>
		expect(el.querySelector("#bcc-q, [role=alert]")).not.toBeNull(),
	);
	// Let the background file settle
	await vi.advanceTimersByTimeAsync(20);
	return el;
}

function type(el: HTMLElement, query: string) {
	const input = el.querySelector("#bcc-q") as HTMLInputElement;
	input.value = query;
	input.dispatchEvent(new Event("input"));
}
const text = (node: Element | null | undefined) =>
	(node?.textContent ?? "").replace(/\s+/g, " ").trim();
const cards = (el: HTMLElement) => [...el.querySelectorAll(".bcc-card")];
/** The closed first card's status */
const verdict = (el: HTMLElement) => {
	const button = el.querySelector<HTMLButtonElement>(".bcc-title button");
	if (button?.getAttribute("aria-expanded") === "true") button.click();
	return text(el.querySelector(".bcc-head .bcc-tag"));
};
const rows = (el: HTMLElement) =>
	[...el.querySelectorAll(".bcc-body > .bcc-rows > .bcc-row")].map((r) =>
		text(r),
	);

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("coverage page", () => {
	it("shows only the search box until something is typed", async () => {
		const el = await mount();
		expect(cards(el)).toHaveLength(0);
		expect(text(el)).toContain(`Data as of ${today()}`);
	});

	it("shows each covered row's status, DIN and price, with criteria and exemptions", async () => {
		const el = await mount("?q=omalizumab");
		expect(el.querySelector(".bcc-head .bcc-tag")).toBeNull();
		expect(text(el.querySelector(".bcc-sa"))).toMatch(
			/^Special Authority criteria: severe allergic asthma .*chronic idiopathic urticaria/,
		);
		expect(text(el.querySelector(".bcc-exempt"))).toBe(
			"Some specialties may be exempt from the request form (severe allergic asthma): see the criteria page.",
		);
		expect(cards(el)[0].getAttribute("data-allergy")).toBe("true");
		expect(rows(el)).toHaveLength(1);
		expect(rows(el)[0]).toMatch(
			/^150 mg\/mL syringe Special Authority Omlyclo 02553813 \$404\.21 per billing unit See options not covered \(1\) Xolair 02459795$/,
		);
		// The vial has no covered brand
		const group = el.querySelector<HTMLDetailsElement>(".bcc-uncovered");
		expect(group?.open).toBe(false);
		expect(text(group)).toMatch(
			/^Not covered: 1 other strength or form 150 mg vial Not covered/,
		);
		expect(el.querySelector(".bcc-missing")).toBeNull();
		expect(verdict(el)).toMatch(/^Special Authority/);
	});

	it.each([
		"xolair",
		"02459795",
		"2459795",
	])("says Xolair is not covered and names the option (%s)", async (q) => {
		const el = await mount(`?q=${q}`);
		expect(text(el.querySelector(".bcc-missing"))).toBe(
			"Xolair is not covered. Options with the same ingredient: Omlyclo (Special Authority)",
		);
		// Closed, the status is the best option's
		expect(verdict(el)).toMatch(/^Special Authority/);
	});

	it("shows the status of the brand searched for, not its generic", async () => {
		const el = await mount("?q=elocom");
		expect(text(el)).toContain(
			"PharmaCare pays up to $0.7151 (90%) per billing unit.",
		);
		expect(verdict(el)).toMatch(/^Fair PharmaCare \(partial\)/);
		type(el, "taro-mometasone");
		expect(verdict(el)).toMatch(/^Fair PharmaCare ↗/);
		type(el, "nasonex");
		// No criteria page matched, so the main list
		expect(text(el.querySelector(".bcc-sa"))).toMatch(
			/^Special Authority criteria: Special Authority drug list/,
		);
		expect(text(el)).toContain("No fully covered equivalent listed.");
		expect(verdict(el)).toMatch(/^Special Authority \(partial\)/);
	});

	it("shows a partial pack in the price's unit", async () => {
		const el = await mount("?q=packed");
		expect(text(el)).toContain("$106.79 per 60-dose inhaler");
		expect(text(el)).toContain(
			"PharmaCare pays up to $45.80 (43%) per 60-dose inhaler.",
		);
	});

	it("never calls a Plan W only drug plainly covered", async () => {
		const el = await mount("?q=cetirizine");
		expect(rows(el)[0]).toContain("Select plans");
		expect(rows(el)[0]).toContain("$0.2401 per tablet Plan W only");
		expect(verdict(el)).toMatch(/^Select plans/);
	});

	it("doesn't call coverage outside Fair PharmaCare by its name", async () => {
		const el = await mount("?q=natl");
		expect(rows(el)[0]).toContain("National Pharmacare");
		expect(rows(el)[0]).not.toContain("Fair PharmaCare");
	});

	it("explains the reference drug cap and flags alternatives that need SA", async () => {
		const el = await mount("?q=nonref");
		expect(text(el)).toContain("PharmaCare pays up to $0.4354 per day.");
		expect(text(el)).toContain("Rabeprazole sodium (needs Special Authority)");
	});

	it("opens the first result only, and toggles", async () => {
		const el = await mount("?q=e");
		const buttons = [
			...el.querySelectorAll<HTMLButtonElement>(".bcc-title button"),
		];
		expect(buttons.length).toBeGreaterThan(1);
		const expanded = () => buttons.map((b) => b.getAttribute("aria-expanded"));
		expect(expanded().filter((x) => x === "true")).toHaveLength(1);
		buttons[1].click();
		expect(expanded()[1]).toBe("true");
		buttons[1].click();
		expect(expanded()[1]).toBe("false");
	});

	it("finds drugs that are not covered, and tolerates a missing letter", async () => {
		const el = await mount("?q=blexten");
		expect(text(el.querySelector(".bcc-missing"))).toBe(
			"Not covered by BC PharmaCare.",
		);
		expect(el.querySelector<HTMLDetailsElement>(".bcc-uncovered")?.open).toBe(
			true,
		);
		expect(verdict(el)).toMatch(/^Not covered/);
		type(el, "omalizmab");
		expect(text(cards(el)[0])).toContain("Omalizumab");
	});

	it("never presents an empty search as not covered", async () => {
		const el = await mount("?q=zzzz");
		expect(text(el.querySelector("[role=status]"))).toContain(
			"does not mean the drug is not covered",
		);
		const loading = await mount("?q=blexten", {
			nonBenefit: new Promise(() => {}),
		});
		expect(text(loading.querySelector("[role=status]"))).toContain(
			"Still loading",
		);
	});

	it("warns when either file fails or the data is old", async () => {
		const failed = () => new Response("", { status: 500 });
		const noList = await mount("?q=omalizumab", {
			nonBenefit: Promise.resolve(failed()),
		});
		expect(text(noList.querySelector("[role=alert]"))).toContain(
			"missing from this search",
		);
		expect(cards(noList)).toHaveLength(1);
		const noData = await mount("", { main: failed() });
		expect(text(noData.querySelector("[role=alert]"))).toContain(
			"could not be loaded",
		);
		const old = await mount("", {
			main: new Response(JSON.stringify(formulary("2020-01-01"))),
		});
		expect(text(old.querySelector("[role=alert]"))).toContain("120 days old");
	});

	it("keeps the search in the URL", async () => {
		const el = await mount();
		type(el, "omalizumab");
		vi.advanceTimersByTime(300);
		expect(location.search).toBe("?q=omalizumab");
		type(el, "");
		vi.advanceTimersByTime(300);
		expect(location.search).toBe("");
	});

	it("moves with the arrow keys and returns with Escape", async () => {
		await mount("?q=omalizumab");
		const press = (key: string) =>
			document.activeElement?.dispatchEvent(
				new KeyboardEvent("keydown", { key, bubbles: true }),
			);
		expect(document.activeElement?.id).toBe("bcc-q");
		press("ArrowDown");
		expect(text(document.activeElement)).toBe("Omalizumab");
		press("Escape");
		expect(document.activeElement?.id).toBe("bcc-q");
	});
});
