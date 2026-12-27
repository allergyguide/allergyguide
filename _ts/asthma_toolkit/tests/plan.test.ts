import { describe, expect, it } from "vitest";
import {
	addItem,
	addMaintenance,
	addStep,
	buildView,
	CUSTOM,
	canStopReliever,
	chartText,
	defaultDose,
	emptyPlan,
	icsLevels,
	increaseFor,
	listedStep,
	newItem,
	type Plan,
	pairedIcs,
	parsePuffs,
	planFromPreset,
	planWarnings,
	setAge,
	setOralSteroid,
	setSmart,
	settle,
	setYellow,
	suggestAdd,
	suggestIncrease,
	toggleIncrease,
	updateItem,
	type Yellow,
	type Zone,
} from "../plan";
import { type Age, type Freq, icsRange } from "../schema";
import { data, preset } from "./load";

/** Ticks "increase", optionally typing over the suggested dose */
const increase = (p: Plan, change: Partial<Yellow["increase"]> = {}) => {
	const next = toggleIncrease(data, p);
	if (!next.yellow.increase) throw new Error("Nothing to increase");
	return setYellow(next, { increase: { ...next.yellow.increase, ...change } });
};
const add = (p: Plan) => setYellow(p, { add: suggestAdd(data, p) });
const plan = (id: string) => planFromPreset(data, preset(id));
const rows = (zone: Zone) => zone.groups.flatMap((g) => g.rows);
const greenWhen = (id: string) =>
	rows(buildView(data, plan(id)).green).map((r) => `${r.howMuch}: ${r.when}`);

const DAILY = "1 puff: Once a day";
const VENTOLIN = "1-2 puffs: Up to every 4 hours";
const SMART_PRN =
	"1-2 puffs: Up to 8 puffs in one day, counting your daily puffs";

describe("patient wording", () => {
	const expected: Record<string, string[]> = {
		"symbicort-prn": ["1-2 puffs: Up to twice a day"],
		"symbicort-smart-1": [
			"1 puff: Twice a day (morning and evening)",
			SMART_PRN,
		],
		"symbicort-smart-2": [
			"2 puffs: Twice a day (morning and evening)",
			SMART_PRN,
		],
		"atectura-160": [DAILY, VENTOLIN],
		"atectura-320": [DAILY, VENTOLIN],
		enerzair: [DAILY, VENTOLIN],
		"trelegy-200": [DAILY, VENTOLIN],
		"ventolin-ics-12plus": [VENTOLIN, "1 puff: Each time you use Ventolin"],
		"alvesco-6to11": [DAILY, VENTOLIN],
		"flovent-6to11": ["4 puffs: Twice a day (morning and evening)", VENTOLIN],
		"ventolin-ics-6to11": [VENTOLIN, "1 puff: Each time you use Ventolin"],
		"flovent-low-under6": [
			"1 puff: Twice a day (morning and evening)",
			"2-4 puffs: Up to every 4 hours",
		],
		"flovent-medium-under6": [
			"2 puffs: Twice a day (morning and evening)",
			"2-4 puffs: Up to every 4 hours",
		],
	};

	it.each(Object.entries(expected))("%s", (id, lines) => {
		expect(greenWhen(id)).toEqual(lines);
	});

	it("lets as-needed Symbicort go up to 8 puffs in the yellow zone", () => {
		const { yellow } = buildView(data, plan("symbicort-prn"));
		expect(rows(yellow)[0].when).toBe("Up to 8 puffs in total in one day");
		expect(yellow.instructions).toContain("more than 8 puffs of Symbicort");
	});
});

describe("zones", () => {
	it.each(data.presets.map((p) => p.id))("%s fills all three", (id) => {
		const p = plan(id);
		const view = buildView(data, p);
		const reliever = id.startsWith("symbicort") ? "Symbicort" : "Ventolin";
		for (const zone of [view.green, view.yellow, view.red]) {
			expect(zone.symptoms.length).toBeGreaterThan(0);
			expect(zone.instructions).not.toBe("");
		}
		expect(rows(view.yellow)).toHaveLength(p.items.length);
		expect(view.yellow.instructions).toContain(
			p.age === "under6"
				? "not better in 24 hours"
				: "not better in 2 to 3 days",
		);
		expect(view.red.instructions).toContain(
			reliever === "Ventolin"
				? "e 4-6 puffs of Ventolin every 20 to 30 minutes if you"
				: "Take 2 puffs of Symbicort now.",
		);
		expect(view.red.instructions).toContain("911");
		// Frequent use is a warning sign for Ventolin only
		expect(
			view.yellow.symptoms.some((s) => /^(I need|My child needs)/.test(s)),
		).toBe(reliever === "Ventolin");
	});

	it("keeps dose lines out of the wording that can be edited", () => {
		const p = plan("enerzair");
		p.instructions = { green: "Custom green", yellow: "Custom\nyellow" };
		const { green, yellow } = buildView(data, p);
		expect(green.instructions).toBe("Custom green");
		expect(yellow.instructions).toBe(
			"Keep taking your daily inhaler at the usual dose.\nIf you need more than 12 puffs of Ventolin in one day, get medical care that day.\nCustom\nyellow",
		);
		expect(chartText(data, p)).toContain(
			"Handout wording (yellow zone): Custom yellow",
		);
		// Green wording names the inhalers, so a change drops it
		const changed = updateItem(data, p, p.items[0].id, { freq: "BID" });
		expect(changed.instructions).toEqual({ yellow: "Custom\nyellow" });
	});

	it("gives Symbicort one red zone dose, with no repeat", () => {
		const { red } = buildView(data, plan("symbicort-smart-1"));
		expect(red.instructions.match(/Symbicort/g)).toHaveLength(1);
	});
});

describe("ICS level", () => {
	it.each([
		["symbicort-prn", undefined],
		["symbicort-smart-1", "low"],
		["symbicort-smart-2", "medium"],
		["atectura-160", "medium"],
		["atectura-320", "high"],
		["enerzair", "high"],
		["trelegy-200", "high"],
		["alvesco-6to11", "low"],
		["flovent-6to11", "medium"],
		["flovent-low-under6", "low"],
		["flovent-medium-under6", "medium"],
		["ventolin-ics-12plus", undefined],
	])("%s: %s", (id, level) => {
		expect(icsLevels(data, plan(id))[0]?.level).toBe(level);
	});

	it("shows a span for a puff range, and marks SMART as + PRN", () => {
		const p = plan("symbicort-smart-1");
		expect(icsLevels(data, p)[0].plusPrn).toBe(true);
		const ranged = updateItem(data, p, p.items[0].id, { puffs: [1, 2] });
		expect(icsLevels(data, ranged)[0].level).toBe("low-medium");
	});
});

describe("warnings", () => {
	it.each(data.presets.map((p) => p.id))("%s has none", (id) => {
		expect(planWarnings(data, plan(id))).toEqual([]);
	});

	it("allows exactly 8 puffs of Symbicort a day, and flags more", () => {
		const p = plan("symbicort-prn");
		const four = updateItem(data, p, p.items[0].id, { puffs: [4, 4] });
		expect(planWarnings(data, four)).toEqual([]);
		const five = updateItem(data, p, p.items[0].id, { puffs: [5, 5] });
		expect(planWarnings(data, five)[0]).toContain("10 puffs a day is over");
	});

	it("leaves a high steroid dose to the level shown, not a warning", () => {
		const p = plan("flovent-6to11");
		const high = updateItem(data, p, p.items[0].id, { puffs: [8, 8] });
		expect(icsLevels(data, high)[0].level).toBe("high");
		expect(planWarnings(data, high)).toEqual([]);
	});

	it("still flags too much Symbicort beside another budesonide inhaler", () => {
		const p = plan("symbicort-prn");
		const five = updateItem(data, p, p.items[0].id, { puffs: [5, 5] });
		const both = addItem(five, newItem(data, "pulmicort_100"));
		expect(planWarnings(data, both)).toEqual([
			"Symbicort 200: 10 puffs a day is over the limit of 8.",
		]);
	});

	it("adds up two strengths of the same steroid", () => {
		const p = plan("flovent-6to11");
		const both = addItem(p, newItem(data, "flovent_125"));
		expect(icsLevels(data, both).map((l) => l.level)).toEqual(["high"]);
	});

	it("flags doubled LAMA, no reliever and no steroid", () => {
		const doubled = addItem(plan("enerzair"), newItem(data, "spiriva"));
		expect(planWarnings(data, doubled)).toEqual([
			"Two LAMAs: Enerzair and Spiriva.",
		]);
		const spirivaOnly = {
			...plan("enerzair"),
			items: [newItem(data, "spiriva")],
		};
		expect(planWarnings(data, spirivaOnly)).toEqual([
			"No reliever on this plan.",
			"No inhaled steroid on this plan.",
		]);
	});
});

it("writes chart text in shorthand", () => {
	expect(chartText(data, plan("symbicort-prn"))).toBe(
		"Reliever: Symbicort 200, 1-2 puffs BID PRN\nYellow zone: Symbicort 200, 1-2 puffs PRN",
	);
	expect(chartText(data, plan("ventolin-ics-12plus"))).toBe(
		"Reliever: Ventolin 100, 1-2 puffs Q4H PRN\nReliever: Alvesco 200, 1 puff with each Ventolin use",
	);
});

describe("maintenance and reliever sections", () => {
	const sections = (p: ReturnType<typeof plan>) =>
		buildView(data, p).green.groups.map((g) => [
			g.section,
			g.rows.map((r) => r.name),
		]);

	it("lists Symbicort under both for SMART, and says so", () => {
		const p = plan("symbicort-smart-2");
		expect(sections(p)).toEqual([
			["maintenance", ["Symbicort 200"]],
			["reliever", ["Symbicort 200"]],
		]);
		expect(buildView(data, p).green.instructions).toContain(
			"both your daily and your rescue inhaler",
		);
	});

	it("leaves out an empty section, and keeps a paired ICS with the reliever", () => {
		expect(sections(plan("ventolin-ics-12plus"))).toEqual([
			["reliever", ["Ventolin 100", "Alvesco 200"]],
		]);
	});

	it("switches SMART off to Ventolin and back on", () => {
		const p = plan("symbicort-smart-2");
		const off = setSmart(data, p, false);
		expect(sections(off)[1]).toEqual(["reliever", ["Ventolin 100"]]);
		expect(buildView(data, off).red.instructions).toContain(
			"Take 4-6 puffs of Ventolin",
		);
		expect(chartText(data, setSmart(data, off, true))).toBe(chartText(data, p));
	});
});

it.each([
	["2", [2, 2]],
	[" 1-2 ", [1, 2]],
	["1 to 2 puffs", [1, 2]],
	["1–2", [1, 2]],
	["2-1", [1, 2]],
	["", null],
	["0", null],
	["1.5", null],
	["13", [13, 13]],
	["100", null],
	["-2", null],
	["1-2 BID", null],
])("parsePuffs(%j)", (text, expected) => {
	expect(parsePuffs(text)).toEqual(expected);
});

describe("custom inhaler", () => {
	const add = (
		id: string,
		section: "maintenance" | "reliever",
		name?: string,
	) => {
		const item = newItem(
			data,
			CUSTOM,
			defaultDose(data, CUSTOM, section, "12plus"),
		);
		return addItem(plan(id), { ...item, name });
	};

	it("appears in its section, and says what isn't checked", () => {
		const p = add("enerzair", "maintenance", "Zenhale 200/5");
		const [maintenance] = buildView(data, p).green.groups;
		expect(maintenance.rows.map((r) => r.name)).toEqual([
			"Enerzair 160/50/150",
			"Zenhale 200/5",
		]);
		expect(chartText(data, p)).toContain(
			"Maintenance: Zenhale 200/5, 1 puff OD",
		);
		expect(planWarnings(data, p)).toEqual([]);
		expect(icsLevels(data, p).map((l) => l.drug)).toEqual([
			"mometasone (Enerzair)",
		]);
	});

	it("is named in the red zone when it is the only reliever", () => {
		const p = add("enerzair", "reliever", "Bricanyl 500");
		p.items = p.items.filter((i) => i.product !== "ventolin");
		expect(buildView(data, p).red.instructions).toContain(
			"Take Bricanyl 500 now.",
		);
		expect(planWarnings(data, p)).toEqual([]);
	});

	it("leaves a line to write on, and warns, when unnamed", () => {
		const p = add("enerzair", "maintenance");
		expect(rows(buildView(data, p).green)[1].name).toMatch(/^_+$/);
		expect(planWarnings(data, p)[0]).toContain("Type a name");
	});
});

it("puts each ingredient on its own line", () => {
	const [enerzair] = rows(buildView(data, plan("enerzair")).green);
	expect(enerzair.generic).toBe("mometasone\nglycopyrronium\nindacaterol");
});

describe("wording by age", () => {
	const text = (id: string) => {
		const { green, yellow, red } = buildView(data, plan(id));
		return [green, yellow, red].flatMap((z) => z.symptoms).join("\n");
	};

	it("uses child wording under 12 only", () => {
		for (const phrase of ["run and play", "miss school", "skin pulls in"]) {
			expect(text("flovent-6to11")).toContain(phrase);
			expect(text("enerzair")).not.toContain(phrase);
		}
	});

	it("starts the under-12 emergency steps with telling an adult", () => {
		const steps = (id: string) =>
			buildView(data, plan(id)).red.instructions.split("\n");
		expect(steps("flovent-6to11").slice(0, 3)).toEqual([
			"Tell an adult right away.",
			"Take 4-6 puffs of Ventolin now.",
			"Call 911 or go to the nearest emergency department.",
		]);
		expect(steps("enerzair")[0]).toBe("Take 4-6 puffs of Ventolin now.");
	});

	it("speaks to the parent under 6, whatever is on the plan", () => {
		const under6 = (id: string) => setAge(plan(id), "under6");
		const flovent = plan("flovent-low-under6");
		const dex = data.oral_steroids.find((o) => o.age === "under6") ?? null;
		const custom = {
			...emptyPlan("under6"),
			items: [{ ...newItem(data, "ventolin"), product: CUSTOM }],
		};
		for (const p of [
			...data.presets.map((x) => under6(x.id)),
			increase(flovent, { puffs: [2, 2] }),
			increase(under6("symbicort-prn"), { puffs: [2, 2] }),
			increase(under6("symbicort-smart-1"), { puffs: [4, 4] }),
			setOralSteroid(
				setYellow(flovent, { add: suggestAdd(data, flovent) }),
				dex,
			),
			custom,
		]) {
			const { labels, green, yellow, red } = buildView(data, p);
			const all = [
				...Object.values(labels),
				...[green, yellow, red].flatMap((z) => [
					z.subtitle,
					...z.symptoms,
					...z.groups.flatMap((g) => [g.title, ...g.rows.map((r) => r.when)]),
					z.instructions,
					z.after ?? "",
				]),
			].join("\n");
			expect(all).not.toMatch(
				/\bI\b|\bmy (?!child)|\btak(e|ing)\b|\byou (are|need|feel)\b|\byour (?!child)/i,
			);
		}
	});

	it("lists the 3-hour sign for Ventolin, not Symbicort", () => {
		expect(text("enerzair")).toContain("Ventolin helps for less than 3 hours");
		expect(text("symbicort-smart-1")).not.toContain("3 hours");
	});
});

it("prints an inhaler's colour after its name, once it has one", () => {
	const ventolin = { ...data.products.ventolin, colour: "blue" };
	const coloured = { ...data, products: { ...data.products, ventolin } };
	const names = rows(buildView(coloured, plan("enerzair")).green).map(
		(r) => r.name,
	);
	expect(names).toEqual(["Enerzair 160/50/150", "Ventolin 100 (blue)"]);
});

describe("switching age", () => {
	it.each([
		["symbicort_100", "6to11"],
		["symbicort_200", "6to11"],
		["symbicort_200", "under6"],
		["zenhale_100", "6to11"],
		["zenhale_200", "under6"],
	] as const)("keeps the 8-puff limit for %s at %s", (id, age) => {
		const p = {
			...emptyPlan(age),
			items: [
				newItem(data, id, { puffs: [4, 4], freq: "BID" }),
				newItem(data, id, { puffs: [1, 2], freq: "PRN" }),
			],
		};
		const { green, yellow } = buildView(data, p);
		expect(rows(green)[1].when).toContain("Up to 8 puffs in one day");
		expect(yellow.instructions).toContain("more than 8 puffs of");
		expect(planWarnings(data, p)[0]).toContain("under the limit of 8 a day");
	});

	it("keeps inhalers and doses, and drops wording that quotes old limits", () => {
		const p = plan("ventolin-ics-12plus");
		p.instructions.yellow = "Custom";
		const child = setAge(p, "6to11");
		expect(chartText(data, child)).toBe(
			chartText(data, plan("ventolin-ics-12plus")),
		);
		expect(rows(buildView(data, child).green)[1].when).toBe(
			"Each time you use Ventolin",
		);
		expect(child.instructions).toEqual({});
	});

	it("warns about each inhaler not approved under 12", () => {
		expect(planWarnings(data, setAge(plan("enerzair"), "6to11"))).toEqual([
			"Enerzair 160/50/150: approved for asthma from 18.",
		]);
	});

	it("starts at the under-6 doses", () => {
		expect(
			planWarnings(data, setAge(plan("alvesco-6to11"), "under6")).join("\n"),
		).toContain("Alvesco 200: approved for asthma from 6.");
		// Ventolin added by hand starts at the under-6 dose too
		const added = (age: Age) =>
			addMaintenance(data, emptyPlan(age), newItem(data, "flovent_50")).items[1]
				.puffs;
		expect(added("under6")).toEqual([2, 4]);
		expect(added("6to11")).toEqual([1, 2]);
		// A new ICS to go with Ventolin is one approved at this age
		const p = emptyPlan("under6");
		expect(pairedIcs(data, p)).toBe("flovent_50");
		expect(pairedIcs(data, setAge(p, "6to11"))).toBe("alvesco_200");
	});
});

it.each([
	"zenhale_100",
	"zenhale_200",
])("%s as SMART: 8 puffs a day in all", (id) => {
	const daily = addMaintenance(data, emptyPlan("12plus"), newItem(data, id));
	const p = setSmart(data, daily, true);
	const { green, red } = buildView(data, p);
	expect(rows(green)[1].when).toBe(
		"Up to 8 puffs in one day, counting your daily puffs",
	);
	expect(red.instructions).toContain("Take 2 puffs of Zenhale now.");
	expect(planWarnings(data, p)).toEqual([]);
	const high = updateItem(data, p, p.items[0].id, { puffs: [4, 4] });
	expect(planWarnings(data, high)[0]).toContain("no room");
});

describe("yellow zone", () => {
	const yellow = (p: Plan) => {
		const zone = buildView(data, p).yellow;
		return {
			rows: rows(zone).map((r) => `${r.name}: ${r.howMuch}, ${r.when}`),
			text: zone.instructions,
		};
	};
	const dose = (step: Yellow["add"]) =>
		step && `${step.product} ${step.puffs[1]} ${step.freq}`;

	it.each([
		["symbicort-prn", "symbicort_200 2 BID", "alvesco_200 2 OD"],
		["symbicort-smart-1", "symbicort_200 4 BID", "alvesco_200 2 OD"],
		["symbicort-smart-2", "symbicort_200 0 BID", "alvesco_200 2 OD"],
		["atectura-160", "atectura_160 4 OD", "alvesco_200 1 WITH RELIEVER"],
		["atectura-320", "atectura_320 0 OD", "alvesco_200 1 WITH RELIEVER"],
		["enerzair", "enerzair 0 OD", "alvesco_200 1 WITH RELIEVER"],
		["trelegy-200", "trelegy_200 0 OD", "arnuity_200 3 OD"],
		["ventolin-ics-12plus", null, "alvesco_200 2 OD"],
		["alvesco-6to11", "alvesco_200 0 OD", "alvesco_200 1 WITH RELIEVER"],
		["flovent-6to11", "flovent_50 0 BID", "flovent_50 1 WITH RELIEVER"],
	])("%s suggests increase %s, add %s", (id, up, extra) => {
		expect(dose(suggestIncrease(data, plan(id)))).toBe(up);
		expect(dose(suggestAdd(data, plan(id)))).toBe(extra);
	});

	it("keeps the usual doses when nothing is ticked", () => {
		const p = plan("atectura-160");
		expect(yellow(p).rows).toEqual([
			"Atectura 160/150: 1 puff, Once a day",
			"Ventolin 100: 1-2 puffs, Up to every 4 hours",
		]);
		expect(yellow(p).text).toContain("at the usual dose");
		expect(chartText(data, p)).not.toContain("Yellow zone");
	});

	it("replaces the daily dose, in the yellow zone only", () => {
		const p = increase(plan("atectura-160"));
		expect(yellow(p).rows).toEqual([
			"Atectura 160/150: 4 puffs, Once a day, for 7 to 14 days",
			"Ventolin 100: 1-2 puffs, Up to every 4 hours",
		]);
		expect(yellow(p).text).toContain("go back to your green zone dose");
		expect(yellow(p).text).not.toContain("usual dose");
		expect(rows(buildView(data, p).green)[0].howMuch).toBe("1 puff");
		expect(planWarnings(data, p)).toEqual([]);
		expect(chartText(data, p)).toContain(
			"Yellow zone: Atectura 160/150, 4 puffs OD x 7-14 days",
		);
	});

	it("leaves an unlisted increase blank, and says so", () => {
		const p = increase(plan("enerzair"));
		expect(yellow(p).rows[0]).toContain("____ puffs, Once a day");
		expect(planWarnings(data, p)).toEqual([
			"Yellow zone: type the increased dose, or write it on the printout.",
		]);
		expect(suggestIncrease(data, setAge(p, "6to11"))?.puffs).toEqual([0, 0]);
	});

	it("warns about unsafe or pointless increases", () => {
		const warnings = (p: Plan) => planWarnings(data, p).join("\n");
		expect(warnings(increase(plan("enerzair"), { puffs: [4, 4] }))).toMatch(
			/Yellow zone: Enerzair .*4 puffs a day is over the limit of 1/,
		);
		expect(
			warnings(increase(plan("atectura-160"), { puffs: [1, 1] })),
		).toContain("not higher than the usual dose");
		// Two LABAs in the yellow zone only
		const p = plan("atectura-160");
		const breo = setYellow(p, { add: addStep(data, p, "breo_200") });
		expect(warnings(breo)).toContain(
			"Yellow zone: Two LABAs: Atectura and Breo.",
		);
	});

	it("warns when the steroid goes up by more than any published increase", () => {
		const flovent = plan("flovent-low-under6");
		const to = (puffs: number, freq: Freq) =>
			increase(flovent, { puffs: [puffs, puffs], freq });
		expect(planWarnings(data, to(12, "QID"))).toEqual([
			"Yellow zone: Flovent: 2400 mcg/day is 24 times the usual daily dose. Published increases go up to 4 times.",
		]);
		expect(planWarnings(data, to(4, "BID"))).toEqual([]);
		// More of the same steroid from a second inhaler counts too
		const added = setYellow(to(4, "BID"), {
			add: {
				...addStep(data, flovent, "flovent_250"),
				puffs: [1, 1],
				freq: "BID",
			},
		});
		expect(planWarnings(data, added)[0]).toContain("900 mcg/day is 9 times");
		// A new steroid is compared with its own usual dose
		const p = plan("symbicort-smart-1");
		const alvesco = (puffs: number) =>
			setYellow(p, {
				add: {
					...addStep(data, p, "alvesco_200"),
					puffs: [puffs, puffs],
					freq: "BID",
				},
			});
		expect(planWarnings(data, alvesco(4))).toEqual([]);
		expect(planWarnings(data, alvesco(12))[0]).toContain(
			"Alvesco: 4800 mcg/day",
		);
	});

	it("never flags a published increase as too steep", () => {
		for (const { product, puffs, freq, smart } of data.yellow_increases) {
			const daily = addMaintenance(
				data,
				emptyPlan("12plus"),
				newItem(data, product, { puffs: [puffs, puffs], freq }),
			);
			const p = smart ? setSmart(data, daily, true) : daily;
			const step = listedStep(data, p);
			expect(step).toBeDefined();
			const ticked = setYellow(p, { [step?.line ?? "add"]: step?.step });
			expect(planWarnings(data, ticked).join()).not.toContain(
				"times the usual",
			);
		}
	});

	it("combines lines", () => {
		const p = setYellow(add(increase(plan("atectura-160"))), {
			reliever: { puffs: [2, 4], freq: "Q4H PRN" },
		});
		expect(yellow(p).rows).toEqual([
			"Atectura 160/150: 4 puffs, Once a day, for 7 to 14 days",
			"Ventolin 100: 2-4 puffs, Up to every 4 hours",
			"Alvesco 200: 1 puff, Each time you use Ventolin",
		]);
		expect(yellow(p).text).toContain(
			"Take Alvesco with Ventolin until you are back in the green zone.",
		);
		expect(rows(buildView(data, p).green)[1].howMuch).toBe("1-2 puffs");
		expect(chartText(data, p)).toContain(
			"Yellow zone: Ventolin 100, 2-4 puffs Q4H PRN",
		);
	});

	it("adds the listed second inhaler", () => {
		const p = add(plan("trelegy-200"));
		expect(yellow(p).rows).toContain(
			"Arnuity 200: 3 puffs, Once a day, for 7 to 14 days",
		);
		expect(yellow(p).text).toContain(
			"Add Arnuity 200 for 7 to 14 days, then stop it.",
		);
		expect(planWarnings(data, p)).toEqual([]);
	});

	it("never tells the patient to stop their own daily inhaler", () => {
		const p = plan("alvesco-6to11");
		const own = setYellow(p, {
			add: {
				product: "alvesco_200",
				puffs: [2, 2],
				freq: "OD",
				until: "7 days",
			},
		});
		expect(yellow(own).text).toContain(
			"Take the extra Alvesco for 7 days, then go back to your green zone dose.",
		);
		expect(yellow(own).text).not.toContain("stop");
	});

	it("stops as-needed Symbicort on top of an increased SMART dose, unless ticked again", () => {
		const p = increase(plan("symbicort-smart-1"));
		expect(yellow(p).rows).toEqual([
			"Symbicort 200: 4 puffs, Twice a day (morning and evening), for 7 to 14 days",
		]);
		expect(yellow(p).text).toContain("Do not take extra puffs of Symbicort");
		expect(yellow(p).text).not.toContain("more than 8 puffs");
		expect(planWarnings(data, p)).toEqual([]);
		expect(chartText(data, p)).toContain("Yellow zone: No extra Symbicort PRN");
		const both = setYellow(p, { reliever: null });
		expect(yellow(both).rows).toHaveLength(2);
		expect(planWarnings(data, both)[0]).toMatch(
			/^Yellow zone: Symbicort.*no room/,
		);
		// Without the increase, the as-needed puffs come back
		expect(settle(data, p, toggleIncrease(data, p)).yellow.reliever).toBeNull();
	});

	it("uses the patient's own ICS puffer with Ventolin", () => {
		const p = add(plan("flovent-6to11"));
		expect(yellow(p).rows.at(-1)).toMatch(/^Flovent 50: 1 puff, Each/);
		// Not once that puffer is off the plan
		const moved = updateItem(data, p, p.items[0].id, {
			product: "alvesco_200",
		});
		expect(settle(data, p, moved).yellow.add).toBeNull();
	});

	it("can make as-needed Symbicort regular for a while", () => {
		const p = increase(plan("symbicort-prn"));
		expect(yellow(p).rows).toEqual([
			"Symbicort 200: 2 puffs, Twice a day (morning and evening), for 7 to 14 days",
			"Symbicort 200: 1-2 puffs, Up to 8 puffs in one day, counting your daily puffs",
		]);
		expect(yellow(p).text).toContain("only when you need it");
		expect(rows(buildView(data, p).green)).toHaveLength(1);
		expect(planWarnings(data, p)).toEqual([]);
		expect(chartText(data, p)).toBe(
			"Reliever: Symbicort 200, 1-2 puffs BID PRN\nYellow zone: Symbicort 200, 2 puffs BID x 7-14 days\nYellow zone: Symbicort 200, 1-2 puffs PRN",
		);
	});

	it("keeps Spiriva when SMART is increased", () => {
		const p = addItem(plan("symbicort-smart-1"), newItem(data, "spiriva"));
		expect(yellow(increase(p)).rows.map((r) => r.split(":")[0])).toEqual([
			"Symbicort 200",
			"Spiriva Respimat 2.5",
		]);
	});

	it("lists an increase for the exact dose only, and never under 12", () => {
		const p = plan("atectura-160");
		const [{ id }] = p.items;
		expect(
			increaseFor(data, updateItem(data, p, id, { puffs: [1, 2] })),
		).toBeNull();
		expect(increaseFor(data, setAge(p, "6to11"))).toBeNull();
		const twoSteroids = addItem(p, newItem(data, "alvesco_200"));
		expect(increaseFor(data, twoSteroids)).toBeNull();
	});

	it("clears only the lines whose green zone inhaler changed", () => {
		const reliever = { puffs: [2, 4], freq: "Q4H PRN" } as Yellow["reliever"];
		const p = setYellow(add(increase(plan("atectura-160"))), { reliever });
		const [daily, ventolin] = p.items;
		const newDaily = updateItem(data, p, daily.id, { freq: "BID" });
		expect(settle(data, p, newDaily).yellow).toEqual({
			...p.yellow,
			increase: null,
		});
		const newVentolin = updateItem(data, p, ventolin.id, { puffs: [2, 2] });
		expect(settle(data, p, newVentolin).yellow).toEqual({
			...p.yellow,
			reliever: null,
		});
		const spiriva = addItem(p, newItem(data, "spiriva"));
		expect(settle(data, p, spiriva).yellow).toEqual(p.yellow);
	});

	it("prints the oral steroid, and drops it when the age changes", () => {
		const [pred] = data.oral_steroids;
		const p = setOralSteroid(plan("enerzair"), pred);
		expect(yellow(p).text).toContain(
			`If you are not better in 2 to 3 days, start ${pred.dose}, and call us when you start it.`,
		);
		expect(chartText(data, p)).toContain(`Oral steroid at home: ${pred.dose}`);
		expect(planWarnings(data, p)).toEqual([]);
		expect(setAge(p, "6to11").oralSteroid).toBeNull();
		const dex = data.oral_steroids.find((s) => s.age === "6to11");
		if (!dex) throw new Error("No under-12 steroid");
		const warnings = (dose: string) =>
			planWarnings(
				data,
				setOralSteroid(plan("flovent-6to11"), { ...dex, dose }),
			).join();
		expect(warnings(dex.dose)).toContain("still says mg/kg");
		expect(warnings("dexamethasone 0.6 mg/kg")).toContain("still says mg/kg");
		expect(warnings("dexamethasone 0.6 mg per kg")).toContain(
			"still says mg/kg",
		);
		expect(warnings("dexamethasone ____ mg")).toContain("Type the oral");
		expect(warnings("dexamethasone 8 mg once a day for 2 days")).toBe("");
	});
});

it.each([
	["OD PRN", "Up to once a day"],
	["Q4-6H PRN", "Up to every 4 to 6 hours"],
	["PRE-EXERCISE", "15 minutes before exercise"],
] as const)("words %s", (freq, when) => {
	const p = plan("enerzair");
	const changed = updateItem(data, p, p.items[1].id, { freq });
	const [, reliever] = buildView(data, changed).green.groups;
	expect(reliever.rows[0].when).toBe(when);
	// Before exercise is not a rescue inhaler
	expect(planWarnings(data, changed)).toEqual(
		freq === "PRE-EXERCISE" ? ["No reliever on this plan."] : [],
	);
});

it("reads ICS cut-offs from CTS, then GINA, then another source", () => {
	const range = (id: string, age: Age) =>
		icsRange(data, data.products[id], age);
	const { cts, gina } = data.ics_doses.budesonide["12plus"] ?? {};
	expect(gina).toBeDefined();
	expect(range("symbicort_200", "12plus")).toEqual(cts);
	expect(range("zenhale_100", "12plus")).toEqual(
		data.ics_doses["mometasone (Zenhale)"]["12plus"]?.gina,
	);
	expect(range("atectura_160", "12plus")?.source).toContain("Kouri 2026");
	// GINA lists only one dose for ages 6-11, which isn't enough for a level
	expect(range("breo_100", "6to11")).toBeUndefined();
	expect(range("ventolin", "12plus")).toBeUndefined();

	// GINA doesn't separate low from medium for Zenhale
	const zenhale = {
		...emptyPlan("12plus"),
		items: [newItem(data, "zenhale_100")],
	};
	expect(icsLevels(data, zenhale)[0].level).toBe("low to medium");
});

it.each([
	["atectura_80", "low"],
	["atectura_160", "medium"],
	["atectura_320", "high"],
	["enerzair", "high"],
	["trelegy_100", "medium"],
	["trelegy_200", "high"],
	["breo_100", "low"],
])("rates one daily puff of %s as %s", (id, level) => {
	const p = { ...emptyPlan("12plus"), items: [newItem(data, id)] };
	expect(icsLevels(data, p).map((l) => l.level)).toEqual([level]);
});

// Checked against Kouri 2026, Table 1 (Canada). Zenhale is left out on purpose.
it("holds the published yellow zone doses", () => {
	expect(
		data.yellow_increases.map(
			(y) =>
				`${y.product} ${y.puffs} ${y.freq}${y.smart ? " SMART" : ""} > ${y.add ? "+ " : ""}${y.to.product} ${y.to.puffs} ${y.to.freq}${y.off_label ? " off-label" : ""}`,
		),
	).toEqual([
		"flovent_125 1 BID > flovent_125 4 BID",
		"flovent_125 2 BID > flovent_125 4 QID",
		"flovent_250 1 BID > flovent_250 4 BID",
		"flovent_250 2 BID > flovent_250 4 BID",
		"flovent_diskus_100 1 BID > flovent_diskus_100 4 BID",
		"flovent_diskus_250 1 BID > flovent_diskus_250 4 BID",
		"flovent_diskus_500 1 BID > flovent_diskus_500 2 BID",
		"arnuity_100 1 OD > arnuity_100 4 OD off-label",
		"arnuity_200 1 OD > arnuity_200 4 OD off-label",
		"pulmicort_100 1 BID > pulmicort_100 4 BID",
		"pulmicort_200 1 BID > pulmicort_200 4 BID",
		"pulmicort_400 1 BID > pulmicort_400 3 BID",
		"qvar_50 1 BID > qvar_50 4 BID",
		"qvar_100 1 BID > qvar_100 4 BID",
		"alvesco_100 1 OD > alvesco_100 4 OD",
		"alvesco_200 1 OD > alvesco_200 4 OD",
		"alvesco_200 2 OD > alvesco_200 4 BID",
		"asmanex_200 1 OD > asmanex_200 4 OD",
		"asmanex_400 1 OD > asmanex_400 4 OD off-label",
		"advair_diskus_100 1 BID > + flovent_diskus_100 3 BID",
		"advair_diskus_250 1 BID > + flovent_diskus_250 3 BID",
		"advair_diskus_500 1 BID > + flovent_diskus_500 1 BID",
		"advair_125 2 BID > + flovent_250 3 BID",
		"advair_250 2 BID > + flovent_250 2 BID",
		"symbicort_100 1 BID > symbicort_100 4 BID",
		"symbicort_200 1 BID > symbicort_200 4 BID",
		"symbicort_200 2 BID > + pulmicort_400 2 BID",
		"symbicort_200 1 BID SMART > symbicort_200 4 BID",
		"breo_100 1 OD > + arnuity_100 3 OD off-label",
		"breo_200 1 OD > + arnuity_200 3 OD off-label",
		"atectura_80 1 OD > atectura_80 4 OD off-label",
		"atectura_160 1 OD > atectura_160 4 OD off-label",
		"trelegy_100 1 OD > + arnuity_100 3 OD off-label",
		"trelegy_200 1 OD > + arnuity_200 3 OD off-label",
	]);
});

describe("safety checks from the review", () => {
	const yellow = (p: Plan) => buildView(data, p).yellow.instructions;
	const warnings = (p: Plan) => planWarnings(data, p).join("\n");

	it("only stops as-needed puffs of the inhaler that was increased", () => {
		const p = addItem(plan("symbicort-prn"), newItem(data, "alvesco_200"));
		const up = increase(p, { puffs: [4, 4] });
		expect(up.yellow.increase?.product).toBe("alvesco_200");
		expect(canStopReliever(data, up)).toBe(false);
		expect(up.yellow.reliever).toBeNull();

		const smart = plan("symbicort-smart-1");
		expect(warnings(increase(smart, { puffs: [2, 2] }))).toContain(
			"no reliever. As-needed Symbicort is off at 4 puffs a day, under the limit of 8.",
		);
		expect(warnings(increase(smart))).not.toContain("no reliever");
	});

	it("clears the increase when SMART is switched on or off", () => {
		const smart = plan("symbicort-smart-1");
		const off = increase(setSmart(data, smart, false));
		expect(off.yellow.increase?.puffs).toEqual([4, 4]);
		const on = settle(data, off, setSmart(data, off, true));
		expect(on.yellow.increase).toBeNull();
		const up = increase(smart);
		expect(settle(data, up, setSmart(data, up, false)).yellow).toEqual(
			emptyPlan("12plus").yellow,
		);
	});

	it("says when Ventolin use is too high, by age", () => {
		expect(yellow(plan("enerzair"))).toContain(
			"If you need more than 12 puffs of Ventolin in one day",
		);
		expect(yellow(plan("flovent-6to11"))).toContain(
			"If you need Ventolin every 4 hours",
		);
		expect(yellow(plan("flovent-low-under6"))).toContain(
			"If your child needs Ventolin every 4 hours",
		);
		expect(yellow(plan("symbicort-smart-1"))).toContain(
			"more than 8 puffs of Symbicort in one day, counting your daily puffs,",
		);
		const p = plan("flovent-low-under6");
		const high = updateItem(data, p, p.items[1].id, { puffs: [12, 12] });
		expect(planWarnings(data, high)).toEqual([
			"Ventolin 100: 12 puffs at a time is more than the red zone dose (4-6).",
		]);
	});

	it("uses BC's red zone signs under 6", () => {
		const { symptoms } = buildView(data, plan("flovent-low-under6")).red;
		expect(symptoms).toContain("Ventolin helps for less than 4 hours");
		expect(symptoms).toContain("My child is very tired or limp");
	});

	it("adds up two strengths of one brand", () => {
		const p = {
			...emptyPlan("12plus"),
			items: [
				newItem(data, "symbicort_100", { puffs: [4, 4], freq: "BID" }),
				newItem(data, "symbicort_200", { puffs: [1, 2], freq: "PRN" }),
			],
		};
		expect(planWarnings(data, p)).toEqual([
			"Symbicort: the daily dose leaves no room for as-needed puffs under the limit of 8 a day.",
			"Two strengths of the same drug: Symbicort 100 and Symbicort 200.",
		]);
	});

	it("warns when edited wording names an inhaler that is gone", () => {
		const p = plan("atectura-160");
		p.instructions.yellow = "Take up to 8 puffs of Symbicort";
		expect(warnings(p)).toContain("names Symbicort, which is not on this plan");
		p.instructions.yellow = "Take your Ventolin";
		expect(planWarnings(data, p)).toEqual([]);
	});

	it("starts an inhaler at the dose listed for the age", () => {
		const { alvesco_200 } = data.products;
		const SEVEN = { puffs: [7, 7] as [number, number], freq: "OD" as const };
		const own = { ...alvesco_200, default_6to11: SEVEN };
		const changed = {
			...data,
			products: { ...data.products, alvesco_200: own },
		};
		const puffs = (age: Age) =>
			defaultDose(changed, "alvesco_200", "maintenance", age).puffs;
		expect(puffs("6to11")).toEqual([7, 7]);
		expect(puffs("12plus")).toEqual(alvesco_200.default.puffs);
	});

	it("moves the reliever along when SMART's daily inhaler is swapped", () => {
		const p = plan("symbicort-smart-1");
		const swap = (product: string) =>
			updateItem(data, p, p.items[0].id, { product }).items.map((i) => [
				i.product,
				i.freq,
			]);
		expect(swap("alvesco_200")).toEqual([
			["alvesco_200", "BID"],
			["ventolin", "Q4H PRN"],
		]);
		expect(swap("zenhale_100")).toEqual([
			["zenhale_100", "BID"],
			["zenhale_100", "PRN"],
		]);
		// Changing the reliever itself is left alone
		const own = updateItem(data, p, p.items[1].id, { product: "bricanyl" });
		expect(own.items.map((i) => i.product)).toEqual([
			"symbicort_200",
			"bricanyl",
		]);
	});
});

it("warns about two strengths of the same drug, in either zone", () => {
	const items = [
		newItem(data, "alvesco_200"),
		newItem(data, "ventolin"),
		newItem(data, "alvesco_100", { puffs: [1, 1], freq: "WITH RELIEVER" }),
	];
	const p = { ...emptyPlan("12plus"), items };
	const warning =
		"Two strengths of the same drug: Alvesco 200 and Alvesco 100.";
	expect(planWarnings(data, p)).toEqual([warning]);
	const green = { ...p, items: items.slice(0, 2) };
	expect(planWarnings(data, green)).toEqual([]);
	const step = addStep(data, green, "alvesco_100");
	expect(planWarnings(data, setYellow(green, { add: step }))).toEqual([
		`Yellow zone: ${warning}`,
	]);
});
