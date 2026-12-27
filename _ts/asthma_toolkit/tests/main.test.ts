import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { data } from "./load";

let mount: HTMLElement;
let start: EventListener | undefined;

async function load(response = new Response(JSON.stringify(data))) {
	vi.resetModules();
	document.body.innerHTML =
		'<div id="asthma-toolkit-mount"><p>Loading</p></div>';
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => response),
	);
	// Run this import's own listener only: earlier imports stay registered on the shared document
	const listen = vi
		.spyOn(document, "addEventListener")
		.mockImplementation((type, fn) => {
			if (type === "DOMContentLoaded") start = fn as EventListener;
		});
	await import("../main");
	listen.mockRestore();
	start?.(new Event("DOMContentLoaded"));
	mount = document.getElementById("asthma-toolkit-mount") as HTMLElement;
	await vi.waitFor(() => expect(mount.textContent).not.toContain("Loading"));
}

const click = (text: string) => {
	const button = [...mount.querySelectorAll("button")].find((b) =>
		b.textContent?.replace(/\s+/g, " ").includes(text),
	);
	if (!button) throw new Error(`No button "${text}"`);
	button.click();
};
const change = (selector: string, value: string) => {
	const el = mount.querySelector(selector) as HTMLInputElement;
	el.value = value;
	el.dispatchEvent(new Event("change"));
	return el;
};

beforeEach(() => load());
afterEach(() => vi.unstubAllGlobals());

const labels = () =>
	[...mount.querySelectorAll("label")].map((l) => l.textContent).join();
const button = (text: string) =>
	[...mount.querySelectorAll("button")].find((b) =>
		b.textContent?.includes(text),
	);

it("opens with empty sections, and nothing to print or warn about", () => {
	expect(mount.querySelectorAll(".at-section")).toHaveLength(2);
	expect(mount.querySelector(".at-item, .at-zone, .at-warnings")).toBeNull();
	expect(labels()).not.toContain("Spiriva");
	expect(button("Print PDF")?.disabled).toBe(true);
	expect(button("Copy for chart")?.disabled).toBe(true);
});

it("fills the plan with one preset click", () => {
	click("1-2 puffs BID PRN");
	expect(mount.querySelectorAll(".at-zone")).toHaveLength(3);
	expect(green()).toContain("Up to twice a day");
});

it("builds a plan without a preset", () => {
	change(".at-add", "symbicort_200");
	expect(mount.querySelectorAll(".at-zone")).toHaveLength(3);
	expect(button("Print PDF")?.disabled).toBe(false);
	expect(labels()).toContain("Spiriva");
	expect(mount.querySelector(".at-zone-red")?.textContent).toContain(
		"Take 4-6 puffs of Ventolin now.",
	);
	click("Undo"); // both inhalers were one step
	expect(mount.querySelector(".at-item")).toBeNull();
});

it("keeps the reliever already chosen when maintenance is added", () => {
	click("1-2 puffs BID PRN");
	change(".at-add", "enerzair");
	expect(green()).not.toContain("Ventolin 100");
});

it("offers Spiriva only on a maintenance inhaler without a LAMA", () => {
	click("Enerzair");
	expect(labels()).not.toContain("Spiriva");
	click("Atectura 160/150");
	expect(labels()).toContain("Spiriva");
	click("1-2 puffs BID PRN");
	expect(labels()).not.toContain("Spiriva");
	const [maintenance] = mount.querySelectorAll<HTMLSelectElement>(".at-add");
	expect([...maintenance.options].map((o) => o.value)).not.toContain("spiriva");
});

it("keeps Spiriva listed once added, so it can be taken off", () => {
	click("Atectura 160/150");
	const box = () =>
		[...mount.querySelectorAll("label")]
			.find((l) => l.textContent?.includes("Spiriva"))
			?.querySelector("input");
	box()?.click();
	expect(box()?.checked).toBe(true);
	expect(green()).toContain("Spiriva");
	box()?.click();
	expect(green()).not.toContain("Spiriva");
});

it("restores the previous plan with undo", () => {
	click("Enerzair");
	click("Trelegy");
	click("Undo");
	expect(mount.querySelector(".at-zone-green")?.textContent).toContain(
		"Enerzair",
	);
});

it("switches presets with the age group, keeping the inhalers", () => {
	click("Enerzair");
	click("6 to 11");
	expect(green()).toContain("Enerzair");
	expect(green()).toContain("run and play");
	expect(mount.querySelector(".at-warnings")?.textContent).toContain(
		"approved for asthma from 18",
	);
	expect(button("Print PDF")?.disabled).toBe(false);
	expect(mount.querySelector(".at-presets")?.textContent).toContain(
		"Flovent 50",
	);
	expect(mount.querySelector(".at-presets")?.textContent).not.toContain(
		"Trelegy",
	);
});

it("reads a typed puff range, and puts the old one back if it can't", () => {
	click("1-2 puffs BID PRN");
	expect(change(".at-puffs", "2 to 3").value).toBe("2-3");
	expect(green()).toContain("2-3 puffs");
	expect(change(".at-puffs", "lots").value).toBe("2-3");
	expect(mount.querySelector(".at-error")?.textContent).toContain("lots");
	expect(change(".at-puffs", "1").value).toBe("1");
	expect(green()).toContain("1 puff");
});

it("adds a paired ICS to a Ventolin plan and swaps it to Flovent", () => {
	click("Enerzair");
	const pair = [...mount.querySelectorAll("label")].find((l) =>
		l.textContent?.includes("Ventolin + ICS"),
	);
	pair?.querySelector("input")?.click();
	expect(mount.querySelector(".at-zone-green")?.textContent).toContain(
		"Alvesco 200",
	);
	click("Swap to Flovent 125");
	expect(mount.querySelector(".at-zone-green")?.textContent).toContain(
		"Flovent 125",
	);
});

it("adds an inhaler and resets the menu", () => {
	click("Enerzair");
	expect(change(".at-add", "flovent_50").value).toBe("");
	expect(mount.querySelectorAll(".at-item")).toHaveLength(3);
});

it("copies the regimen for the chart", async () => {
	const writeText = vi.fn(async () => {});
	vi.stubGlobal("navigator", { clipboard: { writeText } });
	click("1-2 puffs BID PRN");
	click("Copy for chart");
	await vi.waitFor(() => expect(mount.textContent).toContain("Copied"));
	expect(writeText).toHaveBeenCalledWith(
		"Reliever: Symbicort 200, 1-2 puffs BID PRN\nYellow zone: Symbicort 200, 1-2 puffs PRN",
	);
});

it("shows an error when the data can't be loaded", async () => {
	await load(new Response("", { status: 500 }));
	expect(mount.querySelector('[role="alert"]')).not.toBeNull();
});

const key = (target: EventTarget, init: KeyboardEventInit) =>
	target.dispatchEvent(
		new KeyboardEvent("keydown", { key: "z", bubbles: true, ...init }),
	);
const green = () => mount.querySelector(".at-zone-green")?.textContent;

it("undoes with Ctrl/Cmd+Z and redoes with Shift", () => {
	click("Enerzair");
	click("Trelegy");
	key(document, { ctrlKey: true });
	expect(green()).toContain("Enerzair");
	key(document, { metaKey: true, shiftKey: true, key: "Z" });
	expect(green()).toContain("Trelegy");
});

it("leaves Ctrl+Z to the browser while text is being typed", () => {
	click("Enerzair");
	click("Trelegy");
	const box = mount.querySelector("textarea") as HTMLTextAreaElement;
	box.dispatchEvent(new Event("input", { bubbles: true }));
	key(box, { ctrlKey: true });
	expect(green()).toContain("Trelegy");
	box.dispatchEvent(new Event("focusout", { bubbles: true }));
	key(document, { ctrlKey: true });
	expect(green()).toContain("Enerzair");
});

it("gives a swapped maintenance inhaler its own usual dose", () => {
	click("Enerzair");
	change(".at-product", "symbicort_200");
	expect(mount.querySelector<HTMLSelectElement>(".at-freq")?.value).toBe("BID");
	expect(mount.textContent).toContain("SMART (Symbicort as reliever)");
});

it("offers only suitable inhalers in the reliever menu", () => {
	click("Enerzair");
	const menus = mount.querySelectorAll<HTMLSelectElement>(".at-add");
	const names = [...menus[1].options].map((o) => o.text);
	expect(names).toContain("Symbicort 200 (DPI)");
	expect(names).not.toContain("Enerzair 160/50/150 (DPI)");
	expect([...menus[0].options].map((o) => o.text)).not.toContain(
		"Ventolin 100 (pMDI)",
	);
	// For the clinician only
	expect(mount.querySelector(".at-preview")?.textContent).not.toMatch(
		/pMDI|DPI/,
	);
});

it("adds a custom inhaler, ready to type its name", () => {
	click("Enerzair");
	change(".at-add", "custom");
	const name = mount.querySelector("input.at-product") as HTMLInputElement;
	expect(document.activeElement).toBe(name);
	name.value = " Zenhale 200/5 ";
	name.dispatchEvent(new Event("change", { bubbles: true }));
	expect(green()).toContain("Zenhale 200/5");
	expect(mount.querySelector(".at-warnings")).toBeNull();
	click("Undo");
	expect(green()).not.toContain("Zenhale");
});

/** Inhalers in the maintenance menu, above and below the dividing header */
const menu = () => {
	const select = mount.querySelector(".at-add") as HTMLSelectElement;
	const values = (selector: string) =>
		[...select.querySelectorAll<HTMLOptionElement>(selector)].map(
			(o) => o.value,
		);
	return {
		header: select.querySelector("optgroup")?.label,
		usual: values(":scope > option"),
		rest: values("optgroup option"),
	};
};

it("lists off-label inhalers below a header under 12", () => {
	expect(menu().header).toBe("Less common");
	click("6 to 11");
	expect(menu()).toEqual({
		header: "Off-label or less common",
		usual: ["", "alvesco_200", "flovent_50", "flovent_125", "custom"],
		rest: expect.arrayContaining(["trelegy_200", "enerzair", "spiriva"]),
	});
	change(".at-add", "trelegy_200");
	expect(green()).toContain("Trelegy");
});

it("lists rare inhalers below the header, for any age", () => {
	expect(menu().usual).toContain("symbicort_200");
	expect(menu().usual).not.toContain("breo_100");
	expect(menu().rest).toContain("breo_100");
});

it("keeps rare steroids out of the reliever menu", () => {
	const reliever = mount.querySelectorAll<HTMLSelectElement>(".at-add")[1];
	const values = [...reliever.options].map((o) => o.value);
	expect(values).toEqual(expect.arrayContaining(["alvesco_200", "bricanyl"]));
	expect(values).not.toContain("pulmicort_200");
});

it("searches the inhaler table, with under-12 cut-offs only where they differ", () => {
	click("Inhalers");
	const search = (text: string) => {
		const box = mount.querySelector('[type="search"]') as HTMLInputElement;
		box.value = text;
		box.dispatchEvent(new Event("input", { bubbles: true }));
		return mount
			.querySelector(".at-inhalers > .at-table")
			?.textContent?.replace(/\s+/g, " ");
	};
	expect(search("flovent pmdi")).toContain(
		"≤250 / 251-500 / >500 6 to 11: ≤200 / 201-400 / >400 Under 6: <200 / 200-250 / –",
	);
	// One merged cell for the three strengths
	expect(
		mount.querySelectorAll(".at-inhalers > .at-table td[rowspan='3']"),
	).toHaveLength(3);
	// The cut-offs are per steroid, so they merge. Only the 100 strength has a lower approved age
	search("advair diskus");
	expect(
		[...mount.querySelectorAll(".at-inhalers > .at-table td[rowspan]")].map(
			(c) => c.getAttribute("rowspan"),
		),
	).toEqual(["3", "3", "1", "2"]);
	expect(search("flovent 50")).toContain("4 BID Under 6: 1 BID");
	const alvesco = search("alvesco");
	expect(alvesco).toContain("≤200 / 201-400 / >400");
	expect(alvesco).not.toContain("6 to 11: ≤");
	expect(alvesco).toContain("2 OD 6 to 11: 1 OD");
	expect(alvesco).not.toContain("Flovent");
	expect(search("nothing like this")).toBeUndefined();
	expect(mount.textContent).toContain("No inhaler matches");
});

it("shows resources in a second tab, and keeps the plan", () => {
	click("Enerzair");
	const [planTab, , resourcesTab] =
		mount.querySelectorAll<HTMLElement>('[role="tab"]');
	planTab.dispatchEvent(
		new KeyboardEvent("keydown", { key: "End", bubbles: true }),
	);
	expect(resourcesTab.getAttribute("aria-selected")).toBe("true");
	expect(document.activeElement).toBe(resourcesTab);
	expect(mount.querySelector(".at-zone")).toBeNull();
	const links = [...mount.querySelectorAll<HTMLAnchorElement>(".at-links a")];
	expect(links.length).toBeGreaterThan(0);
	expect(links.every((a) => a.rel === "noopener noreferrer")).toBe(true);
	// Undo must not change a plan that isn't on screen
	key(document, { ctrlKey: true });
	planTab.click();
	expect(green()).toContain("Enerzair");
});

const zone = (key: string) =>
	mount.querySelector(`.at-zone-${key}`)?.textContent?.replace(/\s+/g, " ");

const line = (key: string) =>
	mount.querySelector(`[data-line="${key}"]`) as HTMLElement;
const tick = (key: string) =>
	(line(key).querySelector('[type="checkbox"]') as HTMLInputElement).click();

it("has yellow zone lines to tick and edit, and an editable oral steroid", () => {
	expect(line("add")).toBeNull();
	click("Trelegy");
	expect(line("add").textContent).toContain("Arnuity 200");
	expect(line("add").textContent).toContain("new inhaler");
	expect(zone("yellow")).not.toContain("Arnuity");
	tick("add");
	expect(zone("yellow")).toContain("Once a day, for 7 to 14 days");
	change('[data-line="add"] .at-until', "7 days");
	expect(zone("yellow")).toContain("Add Arnuity 200 for 7 days");
	change('[data-line="add"] .at-product', "alvesco_200");
	expect(zone("yellow")).toContain("Take Alvesco with Ventolin until");

	// Nothing listed to suggest: straight to an empty box
	tick("increase");
	const box = line("increase").querySelector(".at-puffs") as HTMLInputElement;
	expect(box.value).toBe("");
	expect(document.activeElement).toBe(box);
	change('[data-line="increase"] .at-puffs', "2");
	expect(mount.querySelector(".at-warnings")?.textContent).toContain(
		"Yellow zone: Trelegy",
	);
	tick("increase");

	change('[data-line="reliever"] .at-puffs', "2-4");
	expect(zone("yellow")).toContain("2-4 puffs");
	expect(zone("green")).not.toContain("2-4 puffs");
	const box2 = line("reliever").querySelector('[type="checkbox"]');
	expect((box2 as HTMLInputElement).disabled).toBe(true);

	click("Pred 50");
	const pred50 = data.oral_steroids.find((o) => o.label === "Pred 50")?.dose;
	const [start, dose] =
		mount.querySelectorAll<HTMLInputElement>(".at-oral input");
	start.value = "If you are up two nights in a row,";
	start.dispatchEvent(new Event("change", { bubbles: true }));
	dose.value = "";
	dose.dispatchEvent(new Event("change", { bubbles: true }));
	expect(zone("yellow")).toContain(
		`If you are up two nights in a row, start ${pred50}, and call us`,
	);

	change(".at-product", "enerzair");
	expect(zone("yellow")).toContain(`start ${pred50}`);
});

it("previews the handout live, with doses locked and general wording editable", () => {
	const column = (key: string) =>
		mount.querySelector(`.at-col-${key}`)?.textContent?.replace(/\s+/g, " ");
	expect(column("yellow")).toContain("add an inhaler first");
	expect(mount.querySelector(".at-preview")).toBeNull();
	click("Atectura 160/150");
	tick("increase");
	expect(mount.querySelector(".at-summary strong")?.textContent).toBe(
		"Atectura 160/150, 4 puffs OD x 7-14 days",
	);
	expect(column("red")).toContain(
		"Ventolin 4-6 puffs every 20 to 30 minutes PRN",
	);
	// Doses are plain text: the boxes hold general wording only
	expect(zone("yellow")).toContain("Take the higher dose of Atectura");
	const boxes = () => [
		...mount.querySelectorAll<HTMLTextAreaElement>(".at-preview textarea"),
	];
	expect(boxes()).toHaveLength(2);
	expect(boxes().some((b) => /puff|dose/.test(b.value))).toBe(false);

	const tag = () => mount.querySelector(".at-preview h2 .at-age-tag");
	expect(tag()).toBeNull();
	change(".at-zone-yellow textarea", "Call us any time.");
	expect(tag()?.textContent).toBe("edited");
	tick("increase"); // yellow wording names no inhaler, so it stays
	expect(boxes()[1].value).toBe("Call us any time.");
	const pages = mount.querySelectorAll(".at-sheet");
	expect(pages).toHaveLength(2);
	expect(pages[1].textContent).toContain("Common triggers");
	expect(pages[1].querySelector(".at-qr path")?.getAttribute("d")).toMatch(
		/^M/,
	);
	// One print button beside the doses, one below the preview
	expect(
		[...mount.querySelectorAll("button")].filter((b) =>
			b.textContent?.includes("Print PDF"),
		),
	).toHaveLength(2);
});

it("resets the plan but keeps the age, and undo brings it back", () => {
	const reset = () => button("Reset") as HTMLButtonElement;
	click("6 to 11");
	expect(reset().disabled).toBe(true);
	click("Flovent 50");
	click("Dex");
	click("Reset");
	expect(mount.querySelector(".at-item, .at-zone")).toBeNull();
	expect(button("Flovent 50")).toBeDefined(); // still the under 12 regimens
	expect(reset().disabled).toBe(true);
	click("Undo");
	expect(zone("yellow")).toMatch(/dexamethasone/i);
});

it("shows the ICS level under the maintenance inhalers only", () => {
	click("Atectura 160/150");
	tick("increase");
	const levels = mount.querySelectorAll(".at-level");
	expect(levels).toHaveLength(1);
	expect(levels[0].closest('[aria-label="Maintenance"]')).not.toBeNull();
});

it("compares CTS and GINA, from the ranges the tool uses", () => {
	click("Inhalers");
	const table = mount.querySelector(".at-compare table")?.textContent;
	const text = table?.replace(/\s+/g, " ");
	expect(text).toContain(
		"fluticasone propionate Flovent, Flovent Diskus, Advair, Advair Diskus ≤200 / 201-400 / >400 Approved in Canada up to 400 50-100 / 101-200 / >200",
	);
	expect(text).toContain(
		"mometasone Zenhale – 200-400 low to medium, >400 high",
	);
	expect(text).not.toMatch(/Atectura|Enerzair|Trelegy/);
});

it("pairs Ventolin with an ICS approved for the age group", () => {
	const pair = () =>
		[...mount.querySelectorAll("label")]
			.find((l) => l.textContent?.includes("Ventolin + ICS together"))
			?.querySelector("input")
			?.click();
	click("Under 6");
	click("Flovent 50");
	pair();
	expect(green()).toContain("Each time you give Ventolin");
	expect(green()).not.toContain("Alvesco");
	click("6 to 11");
	click("Flovent 50");
	pair();
	expect(green()).toContain("Each time you use Ventolin");
	expect(green()).not.toContain("Alvesco"); // they already have Flovent 50
});

it("says beside the plan when the handout is too full to print", async () => {
	click("Enerzair");
	const warnings = () => mount.querySelector(".at-warnings")?.textContent ?? "";
	change(
		'[aria-label="Wording you can edit (yellow zone)"]',
		"A long line of instructions.\n".repeat(60),
	);
	await vi.waitFor(() => expect(warnings()).toContain("doesn't fit"), 5000);
	click("Undo");
	await vi.waitFor(() => expect(warnings()).not.toContain("doesn't fit"), 5000);
});

it("gives Ventolin as the reliever when SMART's daily inhaler is changed", () => {
	click("1 puff BID + 1-2 puffs PRN");
	change('[aria-label="Maintenance"] .at-product', "atectura_160");
	expect(green()).toContain("Ventolin 100");
	expect(green()).not.toContain("Symbicort");
	expect(mount.querySelector(".at-warnings")).toBeNull();
	click("Undo");
	expect(green()).toContain("Symbicort");
});

it("pairs Ventolin with the patient's own ICS puffer, in its own strength", () => {
	change(".at-add", "alvesco_100");
	[...mount.querySelectorAll("label")]
		.find((l) => l.textContent?.includes("Ventolin + ICS together"))
		?.querySelector("input")
		?.click();
	expect(green()).toContain("Each time you use Ventolin");
	expect(green()).not.toContain("Alvesco 200");
	expect(mount.querySelector(".at-warnings")).toBeNull();
});

it("highlights a preset only while the green zone matches it", () => {
	const selected = () =>
		mount.querySelectorAll('[aria-label="Regimens"] [aria-pressed="true"]')
			.length;
	expect(selected()).toBe(0);
	click("1 puff BID + 1-2 puffs PRN");
	expect(selected()).toBe(1);
	change('[aria-label="Maintenance"] .at-puffs', "3");
	expect(selected()).toBe(0);
	change('[aria-label="Maintenance"] .at-puffs', "1");
	expect(selected()).toBe(1);
	change('[aria-label="Maintenance"] .at-product', "atectura_160");
	click("Undo");
	expect(selected()).toBe(1);
	mount
		.querySelector<HTMLInputElement>('[data-line="increase"] input')
		?.click();
	expect(mount.querySelector(".at-zone-yellow")?.textContent).toContain(
		"higher dose",
	);
	expect(selected()).toBe(1); // yellow zone choices aren't part of a preset
});
