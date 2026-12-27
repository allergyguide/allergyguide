import Decimal from "decimal.js";
import {
	type Age,
	type AsthmaData,
	type Freq,
	type Increase,
	icsRange,
	OFF_LABEL_FROM,
	type OralSteroid,
	type Preset,
	type Product,
} from "./schema";

/** How long a yellow zone change lasts */
export const DURATIONS = [
	"7-14 days",
	"7 days",
	"14 days",
	"until better",
] as const;
export type Duration = (typeof DURATIONS)[number];

export interface Item {
	id: string;
	/** Key in inhalers.toml, or CUSTOM */
	product: string;
	/** Typed name of a custom inhaler */
	name?: string;
	/** [0, 0] is a yellow zone dose still to be typed: it prints as a blank */
	puffs: [number, number];
	freq: Freq;
	spacer: boolean;
	/** Yellow zone only */
	until?: Duration;
}

export type EditableZone = "green" | "yellow";

type Dose = Pick<Item, "puffs" | "freq">;
export type Step = Dose & { product: string; until: Duration };

/** What changes in the yellow zone. Null leaves things as in green. */
export interface Yellow {
	/** Replaces the daily steroid inhaler's dose, or makes an as-needed one regular */
	increase: Step | null;
	add: Step | null;
	/** "off": the increased SMART dose uses up the day's maximum */
	reliever: Dose | "off" | null;
}
const UNCHANGED: Yellow = { increase: null, add: null, reliever: null };

/** Row ids of inhalers that are only on the yellow zone */
const ADDED = "yellow-added";
const REGULAR = "yellow-regular";

export interface Plan {
	age: Age;
	items: Item[];
	/** Clinician's own version of a zone's `editable` text. Green names the inhalers, so it is dropped when they change. */
	instructions: Partial<Record<EditableZone, string>>;
	yellow: Yellow;
	/** Prescribed to keep at home. Patient wording, edited by the clinician. */
	oralSteroid: { label: string; dose: string; start: string } | null;
}

export interface Row {
	itemId: string;
	name: string;
	/** One ingredient per line */
	generic: string;
	howMuch: string;
	when: string;
	spacer: boolean;
}

export type Section = "maintenance" | "reliever";

export interface Group {
	section: Section;
	title: string;
	rows: Row[];
}

export interface Zone {
	title: string;
	subtitle: string;
	symptoms: string[];
	/** Medications under a maintenance and a reliever header. Empty sections are left out. */
	groups: Group[];
	/** One per line. Numbered steps in the red zone. */
	instructions: string;
	/** The part of `instructions` that comes from the chosen doses */
	locked: string;
	/** The rest, which the clinician can reword */
	editable: string;
	/** Printed below the steps, for once the emergency is over */
	after?: string;
}

export interface PlanView {
	labels: {
		title: string;
		feel: string;
		take: string;
		do: string;
		spacer: string;
	};
	green: Zone;
	yellow: Zone;
	red: Zone;
}

/** Product id of an inhaler typed in by the clinician */
export const CUSTOM = "custom";

/** An item's inhaler. For a custom one only the name is known: no class, strength, range or maximum. */
export function productOf(data: AsthmaData, item: Item): Product {
	if (item.product !== CUSTOM) return data.products[item.product];
	const name = item.name || "____________"; // room to write it in by hand
	return {
		brand: name,
		name,
		generic: "",
		drug: `custom ${item.id}`,
		classes: [],
		device: "DPI",
		mcg: 1,
		smart: false,
		rare: false,
		default: { puffs: [1, 1], freq: "OD" },
		max_puffs_day: {},
		ics_placeholder: false,
	};
}

export function newItem(
	data: AsthmaData,
	product: string,
	dose: { puffs: [number, number]; freq: Freq } = data.products[product]
		.default,
): Item {
	return {
		id: crypto.randomUUID(),
		product,
		puffs: [...dose.puffs],
		freq: dose.freq,
		spacer: data.products[product]?.device === "pMDI",
	};
}

export const emptyPlan = (age: Age): Plan => ({
	age,
	items: [],
	instructions: {},
	yellow: UNCHANGED,
	oralSteroid: null,
});

/** Keeps the inhalers and doses. Custom wording and yellow zone choices go: their limits and doses depend on age. */
export const setAge = (plan: Plan, age: Age): Plan => ({
	...emptyPlan(age),
	items: plan.items,
});

const keepYellow = (plan: Plan) => ({ yellow: plan.instructions.yellow });

export function planFromPreset(data: AsthmaData, preset: Preset): Plan {
	return {
		...emptyPlan(preset.age),
		items: preset.items.map((i) => newItem(data, i.product, i)),
	};
}

/** Whether the green zone holds exactly the preset's inhalers and doses, in any order */
export function matchesPreset(plan: Plan, preset: Preset): boolean {
	const doses = (items: Pick<Item, "product" | "puffs" | "freq">[]) =>
		items
			.map((i) => `${i.product} ${i.puffs} ${i.freq}`)
			.sort()
			.join();
	return doses(plan.items) === doses(preset.items);
}

export function updateItem(
	data: AsthmaData,
	plan: Plan,
	id: string,
	change: Partial<Pick<Item, "product" | "name" | "puffs" | "freq">>,
): Plan {
	const next = {
		...plan,
		instructions: keepYellow(plan),
		items: plan.items.map((item) => {
			if (item.id !== id) return item;
			const next = { ...item, ...change };
			if (change.product) {
				next.spacer = data.products[change.product].device === "pMDI";
				next.name = undefined;
			}
			return next;
		}),
	};
	// The reliever was the same inhaler: it follows the new one if that can be SMART, otherwise it is Ventolin
	return change.product &&
		isSmart(data, plan) &&
		smartCandidate(data, plan)?.id === id
		? setSmart(data, next, true)
		: next;
}

export function addItem(plan: Plan, item: Item): Plan {
	return {
		...plan,
		instructions: keepYellow(plan),
		items: [...plan.items, item],
	};
}

export function removeItem(plan: Plan, id: string): Plan {
	return {
		...plan,
		instructions: keepYellow(plan),
		items: plan.items.filter((i) => i.id !== id),
	};
}

const SCHEDULED: Partial<Record<Freq, number>> = { OD: 1, BID: 2, QID: 4 };
export const sectionOf = (i: Item): Section =>
	SCHEDULED[i.freq] ? "maintenance" : "reliever";

const isReliever = (i: Item) => i.freq.endsWith("PRN");

/** The as-needed inhaler the red zone tells the patient to take. */
export const relieverOf = (plan: Plan) => plan.items.find(isReliever);

/** Starting dose when an inhaler is chosen for a section. An ICS-only inhaler as a reliever is taken with the reliever. */
export function defaultDose(
	data: AsthmaData,
	product: string,
	section: Section,
	age: Age,
): Pick<Item, "puffs" | "freq"> {
	if (product === CUSTOM)
		return section === "maintenance"
			? { puffs: [1, 1], freq: "OD" }
			: { puffs: [1, 2], freq: "PRN" };
	const p = data.products[product];
	if (section === "maintenance" || p.classes.includes("SABA"))
		return (
			{
				"12plus": undefined,
				"6to11": p.default_6to11,
				under6: p.default_under6,
			}[age] ?? p.default
		);
	return p.smart
		? { puffs: [1, 2], freq: "PRN" }
		: { puffs: [1, 1], freq: "WITH RELIEVER" };
}

/** The maintenance inhaler that could also be the reliever, if there is one. */
export const smartCandidate = (data: AsthmaData, plan: Plan) =>
	plan.items.find(
		(i) => sectionOf(i) === "maintenance" && productOf(data, i).smart,
	);

export const isSmart = (data: AsthmaData, plan: Plan) => {
	const reliever = relieverOf(plan)?.product;
	return (
		reliever !== undefined && smartCandidate(data, plan)?.product === reliever
	);
};

/** Adds a maintenance inhaler, with Ventolin as the reliever if the plan has none yet. */
export function addMaintenance(data: AsthmaData, plan: Plan, item: Item): Plan {
	const next = addItem(plan, item);
	return next.items.some((i) => sectionOf(i) === "reliever")
		? next
		: addItem(
				next,
				newItem(
					data,
					"ventolin",
					defaultDose(data, "ventolin", "reliever", plan.age),
				),
			);
}

/** Listed first in the menus: used often, and approved for some of the age group. */
export const isUsual = (p: Product, age: Age) =>
	!p.rare && (p.min_age ?? 0) < OFF_LABEL_FROM[age];

/** Spiriva is offered on top of a maintenance inhaler that has no LAMA. Once added, it stays listed so it can be taken off. */
export function offersSpiriva(data: AsthmaData, plan: Plan): boolean {
	if (plan.items.some((i) => i.product === "spiriva")) return true;
	if (plan.age !== "12plus") return false; // in the maintenance menu instead
	const maintenance = plan.items.filter((i) => sectionOf(i) === "maintenance");
	return (
		maintenance.length > 0 &&
		!maintenance.some((i) => productOf(data, i).classes.includes("LAMA"))
	);
}

/** Replaces the whole reliever section: the maintenance inhaler when SMART, otherwise Ventolin. */
export function setSmart(data: AsthmaData, plan: Plan, on: boolean): Plan {
	const candidate = smartCandidate(data, plan);
	const product = on && candidate ? candidate.product : "ventolin";
	return {
		...plan,
		instructions: keepYellow(plan),
		items: [
			...plan.items.filter((i) => sectionOf(i) === "maintenance"),
			newItem(data, product, defaultDose(data, product, "reliever", plan.age)),
		],
	};
}

/** Reliever is a SABA with no ICS alongside. Any ICS-containing reliever is already the step up. */
const sabaOnly = (data: AsthmaData, plan: Plan) => {
	const reliever = relieverOf(plan);
	return (
		!!reliever &&
		productOf(data, reliever).classes.includes("SABA") &&
		!plan.items.some((i) => i.freq === "WITH RELIEVER")
	);
};

/** The listed yellow zone increase for this exact regimen, and the inhaler it applies to. None under 12, or with two maintenance steroids. */
export function increaseFor(
	data: AsthmaData,
	plan: Plan,
): { item: Item; increase: Increase } | null {
	const smart = isSmart(data, plan);
	if (plan.age !== "12plus" || !(smart || sabaOnly(data, plan))) return null;
	const steroids = plan.items.filter(
		(i) =>
			sectionOf(i) === "maintenance" &&
			(i.product === CUSTOM || productOf(data, i).classes.includes("ICS")),
	);
	const [item] = steroids;
	if (steroids.length !== 1) return null;
	const increase = data.yellow_increases.find(
		(y) =>
			y.product === item.product &&
			y.freq === item.freq &&
			y.smart === smart &&
			item.puffs.every((n) => n === y.puffs),
	);
	return increase ? { item, increase } : null;
}

/** The ICS to take with a SABA: the patient's own ICS puffer if they have one, so there is nothing new to fill. */
export function pairedIcs(data: AsthmaData, plan: Plan): string {
	const drugs = plan.items.map((i) => productOf(data, i));
	const own = plan.items.find((i) => {
		const p = productOf(data, i);
		return p.device === "pMDI" && p.classes.every((c) => c === "ICS");
	});
	if (own) return own.product;
	if (plan.age === "under6") return "flovent_50"; // Alvesco is approved from 6
	return drugs.some((p) => p.drug === data.products.flovent_125.drug)
		? "flovent_125"
		: "alvesco_200";
}

/** The inhaler the "increase" line changes: the daily steroid, or Symbicort when it is only taken as needed. */
export function increaseTarget(data: AsthmaData, plan: Plan): Item | undefined {
	const daily = plan.items.filter((i) => sectionOf(i) === "maintenance");
	// shortcut: only the first of two daily steroids, add a choice if such plans turn out to be common
	if (daily.length)
		return daily.find(
			(i) => i.product === CUSTOM || productOf(data, i).classes.includes("ICS"),
		);
	const reliever = relieverOf(plan);
	return reliever && productOf(data, reliever).smart ? reliever : undefined;
}

/** The published change for this regimen, and the line it belongs on */
export function listedStep(data: AsthmaData, plan: Plan) {
	const found = increaseFor(data, plan);
	if (!found) return null;
	const { to, add, off_label } = found.increase;
	const step: Step = {
		product: to.product,
		puffs: [to.puffs, to.puffs],
		freq: to.freq,
		until: "7-14 days",
	};
	return {
		line: add ? ("add" as const) : ("increase" as const),
		step,
		off_label,
	};
}

/** Starting dose for the "increase" line. Blank when no source gives one. */
export function suggestIncrease(data: AsthmaData, plan: Plan): Step | null {
	const target = increaseTarget(data, plan);
	if (!target) return null;
	const listed = listedStep(data, plan);
	if (listed?.line === "increase") return listed.step;
	const regular = sectionOf(target) === "reliever";
	const max = regular && plan.age === "12plus" ? target.puffs[1] : 0;
	return {
		product: target.product,
		puffs: [max, max],
		freq: regular ? "BID" : target.freq,
		until: "7-14 days",
	};
}

export const isIcsOnly = (p: Product) => p.classes.every((c) => c === "ICS");

/** An ICS can be taken with each puff of a SABA, unless the plan already does that. */
export const canPair = (data: AsthmaData, plan: Plan, product: string) =>
	sabaOnly(data, plan) && isIcsOnly(data.products[product]);

/** Starting dose when `product` is chosen on the "add" line */
export const addStep = (data: AsthmaData, plan: Plan, product: string): Step =>
	canPair(data, plan, product)
		? { product, puffs: [1, 1], freq: "WITH RELIEVER", until: "until better" }
		: {
				product,
				...defaultDose(data, product, "maintenance", plan.age),
				until: "7-14 days",
			};

export function suggestAdd(data: AsthmaData, plan: Plan): Step {
	const listed = listedStep(data, plan);
	return listed?.line === "add"
		? listed.step
		: addStep(data, plan, pairedIcs(data, plan));
}

export const setYellow = (plan: Plan, change: Partial<Yellow>): Plan => ({
	...plan,
	yellow: { ...plan.yellow, ...change },
});

/** As-needed puffs can only be stopped when the increased daily inhaler is also the reliever. */
export function canStopReliever(data: AsthmaData, plan: Plan): boolean {
	const reliever = relieverOf(plan)?.product;
	return (
		reliever !== undefined &&
		data.products[reliever]?.smart === true &&
		plan.yellow.increase?.product === reliever &&
		increaseTarget(data, plan)?.product === reliever
	);
}

/** Ticks or unticks the "increase" line. With SMART it takes the place of the as-needed puffs. */
export function toggleIncrease(data: AsthmaData, plan: Plan): Plan {
	if (plan.yellow.increase) return setYellow(plan, { increase: null });
	const next = setYellow(plan, { increase: suggestIncrease(data, plan) });
	return isSmart(data, plan) && canStopReliever(data, next)
		? setYellow(next, { reliever: "off" })
		: next;
}

/** Clears each yellow zone line whose green zone inhaler or dose has changed since `before`. */
export function settle(data: AsthmaData, before: Plan, plan: Plan): Plan {
	const dose = (i: Item | undefined) => [i?.product, i?.puffs, i?.freq];
	const changed = (key: (p: Plan) => unknown) =>
		JSON.stringify(key(before)) !== JSON.stringify(key(plan));
	const next = { ...plan.yellow };
	// SMART decides whether as-needed puffs go with the increase, so switching it starts over
	if (
		changed((p) => [
			dose(increaseTarget(data, p)),
			suggestIncrease(data, p),
			isSmart(data, p),
		])
	)
		next.increase = null;
	if (changed((p) => suggestAdd(data, p))) next.add = null;
	if (next.reliever === "off") {
		if (!canStopReliever(data, { ...plan, yellow: next })) next.reliever = null;
	} else if (changed((p) => dose(relieverOf(p)))) next.reliever = null;
	return { ...plan, yellow: next };
}

export const setOralSteroid = (
	plan: Plan,
	steroid: OralSteroid | null,
): Plan => ({
	...plan,
	oralSteroid: steroid && {
		label: steroid.label,
		dose: steroid.dose,
		start:
			plan.oralSteroid?.start ??
			(plan.age === "under6"
				? "If your child is not better in 2 to 3 days"
				: "If you are not better in 2 to 3 days"),
	},
});

/** The usual reliever dose in the yellow zone: a green zone "up to twice a day" no longer applies. */
export const relieverDose = (reliever: Item): Dose => ({
	puffs: reliever.puffs,
	freq:
		reliever.freq === "OD PRN" || reliever.freq === "BID PRN"
			? "PRN"
			: reliever.freq,
});

/** The plan as taken in the yellow zone. */
export function yellowPlan(data: AsthmaData, plan: Plan): Plan {
	const { increase, add, reliever } = plan.yellow;
	const target = increase && increaseTarget(data, plan);
	const current = relieverOf(plan);
	const items = plan.items.flatMap((i): Item[] => {
		if (i === current) {
			const asNeeded =
				reliever === "off" ? [] : [{ ...i, ...(reliever ?? relieverDose(i)) }];
			return i === target
				? [{ ...i, ...increase, id: REGULAR }, ...asNeeded]
				: asNeeded;
		}
		return [i === target ? { ...i, ...increase } : i];
	});
	if (add)
		items.push({
			...newItem(data, add.product, add),
			until: add.until,
			id: ADDED,
		});
	return { ...plan, items };
}

const range = (min: number | string, max: number | string) =>
	String(min) === String(max) ? `${min}` : `${min}-${max}`;

/** The box holds two digits. Doses are the clinician's choice, so this is not a clinical limit. */
export const MAX_TYPED_PUFFS = 99;

/** Reads a typed puff count: "2", "1-2", "1 to 2", with or without "puffs". Null if it can't be read or is out of range. */
export function parsePuffs(text: string): [number, number] | null {
	const m = text
		.trim()
		.match(/^(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*(?:puffs?)?$/i);
	if (!m) return null;
	const a = Number(m[1]);
	const b = Number(m[2] ?? m[1]);
	const min = Math.min(a, b);
	const max = Math.max(a, b);
	return min >= 1 && max <= MAX_TYPED_PUFFS ? [min, max] : null;
}

export const puffsRange = ([min, max]: [number, number]) => range(min, max);

const puffsText = ([min, max]: [number, number]) =>
	max === 0
		? "____ puffs"
		: `${range(min, max)} ${max === 1 ? "puff" : "puffs"}`;

/** Puffs a day at the high end of the range, for a frequency that sets a number of times a day */
const dailyPuffs = (i: Dose) =>
	i.puffs[1] *
	(SCHEDULED[i.freq] ?? { "OD PRN": 1, "BID PRN": 2 }[i.freq as string] ?? 0);

/** Scheduled mcg/day for one drug across all its products, at the low (0) or high (1) end of the puff range. */
function scheduledMcg(
	data: AsthmaData,
	plan: Plan,
	drug: string,
	end: 0 | 1,
): Decimal {
	return plan.items.reduce((sum, i) => {
		const p = productOf(data, i);
		return p.drug === drug
			? sum.plus(
					new Decimal(p.mcg).times(i.puffs[end]).times(SCHEDULED[i.freq] ?? 0),
				)
			: sum;
	}, new Decimal(0));
}

/** Patient wording for how often to take an inhaler. */
function whenText(data: AsthmaData, plan: Plan, item: Item): string {
	const product = productOf(data, item);
	const total = product.max_puffs_day[plan.age];
	const alsoDaily = plan.items.some(
		(i) => SCHEDULED[i.freq] && productOf(data, i).brand === product.brand,
	);
	// The section header already says "every day" or "when you need it for symptoms"
	const cap =
		total === undefined
			? "As needed"
			: `Up to ${total} puffs ${alsoDaily ? `in one day, counting ${plan.age === "under6" ? "your child's" : "your"} daily puffs` : "in total in one day"}`;
	switch (item.freq) {
		case "OD":
			return "Once a day";
		case "BID":
			return "Twice a day (morning and evening)";
		case "QID":
			return "Four times a day";
		case "OD PRN":
			return "Up to once a day";
		case "BID PRN":
			return "Up to twice a day";
		case "PRN":
			return cap;
		case "Q4H PRN":
			return "Up to every 4 hours";
		case "Q4-6H PRN":
			return "Up to every 4 to 6 hours";
		case "PRE-EXERCISE":
			return "15 minutes before exercise";
		case "WITH RELIEVER": {
			const reliever = relieverOf(plan);
			const parent = plan.age === "under6";
			const name = reliever
				? productOf(data, reliever).brand
				: `${parent ? "your child's" : "your"} reliever`;
			const daily = plan.items
				.filter((i) => i.product === item.product)
				.reduce((sum, i) => sum + dailyPuffs(i), 0);
			const left = total && Math.max(total - daily, 0);
			return `Each time you ${parent ? "give" : "use"} ${name}${left ? `, up to ${left} of these puffs in one day` : ""}`;
		}
	}
}

const untilText = (until: Duration, parent: boolean) =>
	until === "until better"
		? `until ${parent ? "your child is" : "you are"} back in the green zone`
		: `for ${until.replace("-", " to ")}`;

/** Salbutamol puffer, from age 12: GINA 2026, Box 9-2 */
const SABA_PUFFS_DAY = 12;

export function buildView(data: AsthmaData, plan: Plan): PlanView {
	const child = plan.age !== "12plus";
	/** Under 6, the plan speaks to the parent */
	const parent = plan.age === "under6";
	const take = parent ? "Give" : "Take";
	const giving = parent ? "giving" : "taking";
	const your = parent ? "your child's" : "your";
	const need = parent ? "your child needs" : "you need";
	const iNeed = parent ? "My child needs" : "I need";
	const reliever = relieverOf(plan);
	const relieverProduct = reliever && productOf(data, reliever);
	const name = relieverProduct?.brand ?? `${your} reliever inhaler`;
	const dose = relieverProduct?.red_zone;
	// With Symbicort as needed, using it often is the treatment, so frequent use is not listed as a warning sign
	const isSaba = relieverProduct?.classes.includes("SABA") ?? false;
	const cap = relieverProduct?.max_puffs_day[plan.age];

	const yellow = yellowPlan(data, plan);

	const rows = (zone: EditableZone, section: Section): Row[] => {
		const zonePlan = zone === "yellow" ? yellow : plan;
		return zonePlan.items
			.filter((i) => sectionOf(i) === section)
			.map((item) => {
				const p = productOf(data, item);
				return {
					itemId: item.id,
					name: p.colour ? `${p.name} (${p.colour})` : p.name,
					generic: p.generic.replaceAll(" / ", "\n"),
					howMuch: puffsText(item.puffs),
					when: `${whenText(data, zonePlan, item)}${item.until && item.until !== "until better" ? `, ${untilText(item.until, parent)}` : ""}`,
					spacer: item.spacer,
				};
			});
	};

	const groups = (zone: EditableZone): Group[] =>
		[
			{
				section: "maintenance" as const,
				title: "Maintenance: every day",
				rows: rows(zone, "maintenance"),
			},
			{
				section: "reliever" as const,
				title: `Reliever / rescue: when ${need} it for symptoms`,
				rows: rows(zone, "reliever"),
			},
		].filter((g) => g.rows.length);

	const hasDaily = plan.items.some((i) => sectionOf(i) === "maintenance");
	const lines = (...l: (string | false | null | undefined)[]) =>
		l.filter(Boolean).join("\n");

	const text = (locked: string, editable: string) => ({
		locked,
		editable,
		instructions: lines(locked, editable),
	});

	const usual =
		hasDaily && `Keep ${giving} ${your} daily inhaler at the usual dose.`;
	const { increase, add } = plan.yellow;
	const target = increaseTarget(data, plan);
	const increaseLine = () => {
		if (!increase || !target) return usual;
		const from = productOf(data, target);
		const until = untilText(increase.until, parent);
		if (sectionOf(target) === "reliever")
			return `${take} ${from.brand} every day ${until}, then go back to using it only when ${need} it.`;
		return increase.product === target.product
			? `${take} the higher dose of ${from.brand} ${until}, then go back to ${your} green zone dose.`
			: `${take} ${data.products[increase.product].name} instead of ${from.name} ${until}, then go back to ${your} green zone inhaler.`;
	};
	const addLine = () => {
		if (!add) return null;
		const { brand, name: added } = data.products[add.product];
		const until = untilText(add.until, parent);
		if (add.freq === "WITH RELIEVER")
			return `${take} ${brand} with ${name} ${until}.`;
		// "Stop it" must not reach the patient's own daily inhaler
		return plan.items.some((i) => i.product === add.product)
			? `${take} the extra ${brand} ${until}, then go back to ${your} green zone dose.`
			: `Add ${added} ${until}, then stop it.`;
	};
	const relieverOff = plan.yellow.reliever === "off";
	const countsDaily =
		relieverProduct &&
		yellow.items.some(
			(i) =>
				SCHEDULED[i.freq] && productOf(data, i).brand === relieverProduct.brand,
		);
	const overuse =
		plan.age === "12plus" && relieverProduct?.device === "pMDI"
			? `more than ${SABA_PUFFS_DAY} puffs of ${name} in one day`
			: `${name} every 4 hours`;
	const oral = plan.oralSteroid;

	return {
		labels: {
			title: parent ? "My child's asthma action plan" : "My asthma action plan",
			feel: parent ? "How my child feels" : "How I feel",
			take: parent ? "What to give" : "What to take",
			do: "What to do",
			spacer: parent ? "Use with AeroChamber" : "Use with your AeroChamber",
		},
		green: {
			title: "GREEN ZONE",
			subtitle: parent
				? "My child's asthma is under control"
				: "My asthma is under control",
			symptoms: [
				...(parent
					? [
							"My child coughs or wheezes no more than twice a week",
							"My child sleeps through the night",
							"My child can run and play",
						]
					: child
						? [
								"I cough or wheeze no more than twice a week",
								"I sleep through the night",
								"I can run and play",
							]
						: [
								"Daytime symptoms no more than twice a week",
								"I sleep through the night",
								"I can exercise and do my usual activities",
							]),
				...(isSaba ? [`${iNeed} ${name} no more than twice a week`] : []),
			],
			groups: groups("green"),
			...text(
				"",
				plan.instructions.green ??
					lines(
						hasDaily &&
							`Keep ${giving} ${your} daily inhaler, even when ${parent ? "your child feels" : "you feel"} well.`,
						isSmart(data, plan) &&
							`${name} is both ${your} daily and ${parent ? "" : "your "}rescue inhaler.`,
						parent
							? `Keep ${name} with your child, at home and away.`
							: `Carry ${name} with you.`,
					),
			),
		},
		yellow: {
			title: "YELLOW ZONE",
			subtitle: parent
				? "My child's asthma is getting worse"
				: "My asthma is getting worse",
			symptoms: [
				...(parent
					? [
							"My child coughs, wheezes or has trouble breathing more than twice a week",
							"Asthma wakes my child up at night",
							"Asthma makes it hard for my child to run and play",
							"My child misses daycare or school because of asthma",
						]
					: child
						? [
								"I cough, wheeze, my chest hurts or it is hard to breathe more than twice a week",
								"Asthma wakes me up at night",
								"Asthma makes it hard to run and play",
								"I miss school because of asthma",
							]
						: [
								"Cough, wheeze, chest tightness or shortness of breath more than twice a week",
								"Asthma wakes me at night",
								"Asthma limits my exercise or usual activities",
							]),
				parent
					? "My child is getting a cold or flu"
					: "It feels like I am getting a cold or flu",
				...(isSaba ? [`${iNeed} ${name} more than twice a week`] : []),
			],
			groups: groups("yellow"),
			...text(
				lines(
					child &&
						!parent &&
						"Tell an adult that your asthma is getting worse.",
					increaseLine(),
					addLine(),
					relieverOff &&
						`Do not ${take.toLowerCase()} extra puffs of ${name} on top of this dose. If ${need} more relief, get medical care that day.`,
					!!cap &&
						!relieverOff &&
						`If ${need} more than ${cap} puffs of ${name} in one day${countsDaily ? `, counting ${your} daily puffs` : ""}, get medical care that day.`,
					isSaba && `If ${need} ${overuse}, get medical care that day.`,
					oral &&
						`${oral.start}, start ${oral.dose}, and call us when you start it.`,
				),
				plan.instructions.yellow ??
					(parent
						? "Call us if your child is not better in 24 hours, or sooner if they are getting worse."
						: "Call us if you are not better in 2 to 3 days, or sooner if you are getting worse."),
			),
		},
		red: {
			title: "RED ZONE",
			subtitle: "Emergency: get help now",
			symptoms: [
				// Under 12 includes signs a caregiver can see
				...(parent
					? [
							"My child is working very hard to breathe, even at rest",
							"My child is too breathless to talk, eat or play",
							"The skin pulls in at my child's ribs or neck with each breath",
							"My child is very tired or limp",
						]
					: child
						? [
								"It is very hard to breathe, even when I rest",
								"I am too breathless to talk, eat or play",
								"The skin pulls in at my ribs or neck when I breathe",
							]
						: [
								"I am very short of breath, even at rest",
								"It is hard to speak in full sentences",
							]),
				parent
					? "My child's lips or fingertips are blue or grey"
					: "My lips or fingertips are blue or grey",
				...(isSaba
					? [`${name} helps for less than ${parent ? 4 : 3} hours`]
					: []),
				`${relieverProduct?.brand ?? (parent ? "The reliever" : "My reliever")} is not helping, or ${parent ? "my child is" : "I am"} getting worse quickly`,
			],
			groups: [],
			...text(
				lines(
					child && !parent && "Tell an adult right away.",
					dose
						? `${take} ${puffsText(dose.puffs)} of ${name} now.`
						: `${take} ${name} now.`,
					"Call 911 or go to the nearest emergency department.",
					dose
						? dose.every &&
								`While you wait for help, ${take.toLowerCase()} ${puffsText(dose.puffs)} of ${name} every ${dose.every} if ${need} it.`
						: `Keep ${parent ? "giving" : "using"} ${name} while you wait for help.`,
					parent
						? "Keep your child sitting upright, and try to stay calm."
						: "Sit upright and try to stay calm.",
				),
				"",
			),
			after: `Once ${parent ? "your child is" : "you are"} better, book a visit with us.`,
		},
	};
}

/** Clinician shorthand for one inhaler */
function shorthand(data: AsthmaData, plan: Plan, i: Item): string {
	const reliever = relieverOf(plan);
	const freq =
		i.freq === "WITH RELIEVER"
			? `with each ${reliever ? productOf(data, reliever).brand : "reliever"} use`
			: i.freq;
	const until = i.until
		? ` ${i.until === "until better" ? "" : "x "}${i.until}`
		: "";
	return `${productOf(data, i).name}, ${puffsText(i.puffs)} ${freq}${until}`;
}

/** What the yellow zone comes to, in shorthand. `changed` marks what differs from the green zone. */
export function yellowSummary(data: AsthmaData, plan: Plan) {
	const reliever = relieverOf(plan);
	const lines = yellowPlan(data, plan).items.map((i) => {
		const usual = plan.items.find((g) => g.id === i.id);
		const text = shorthand(data, plan, i);
		return {
			text,
			changed: !usual || shorthand(data, plan, usual) !== text,
		};
	});
	if (reliever && plan.yellow.reliever === "off")
		lines.push({
			text: `No extra ${productOf(data, reliever).brand} PRN`,
			changed: true,
		});
	return lines;
}

/** Whether any patient wording was typed over */
export const hasCustomWording = (plan: Plan) =>
	Object.values(plan.instructions).some((text) => text !== undefined);

/** Clinician shorthand for the chart, one inhaler per line. */
export function chartText(data: AsthmaData, plan: Plan): string {
	const { oralSteroid } = plan;
	return [
		...plan.items.map(
			(i) =>
				`${sectionOf(i) === "maintenance" ? "Maintenance" : "Reliever"}: ${shorthand(data, plan, i)}`,
		),
		...yellowSummary(data, plan)
			.filter((y) => y.changed)
			.map((y) => `Yellow zone: ${y.text}`),
		...(oralSteroid
			? [
					`Oral steroid at home: ${oralSteroid.dose}. Start: ${oralSteroid.start}`,
				]
			: []),
		...(["green", "yellow"] as const)
			.filter((zone) => plan.instructions[zone])
			.map(
				(zone) =>
					`Handout wording (${zone} zone): ${plan.instructions[zone]?.replaceAll("\n", " ")}`,
			),
	].join("\n");
}

/** Shorthand for a yellow zone line that isn't ticked yet */
export const stepText = (data: AsthmaData, plan: Plan, step: Step) =>
	step.puffs[1] === 0
		? "No listed dose: type your own"
		: shorthand(data, plan, { ...step, id: ADDED, spacer: false });

export interface IcsLevel {
	drug: string;
	/** "low", "medium", "high", or a span such as "low-medium" for a 1-2 puff range */
	level: string;
	plusPrn: boolean;
	placeholder: boolean;
}

/** ICS dose level from scheduled puffs only. As-needed-only steroids get no level. */
export function icsLevels(data: AsthmaData, plan: Plan): IcsLevel[] {
	const levels = new Map<string, IcsLevel>();
	for (const item of plan.items) {
		const product = productOf(data, item);
		const r = icsRange(data, product, plan.age);
		if (
			!r ||
			!SCHEDULED[item.freq] ||
			!item.puffs[1] ||
			levels.has(product.drug)
		)
			continue;
		const at = (end: 0 | 1) => {
			const mcg = scheduledMcg(data, plan, product.drug, end);
			if (mcg.gt(r.medium_max)) return "high";
			if (r.low_max === undefined) return "low to medium";
			return mcg.lte(r.low_max) ? "low" : "medium";
		};
		levels.set(product.drug, {
			drug: product.drug,
			level: range(at(0), at(1)),
			plusPrn: plan.items.some(
				(i) => productOf(data, i).drug === product.drug && !SCHEDULED[i.freq],
			),
			placeholder: product.ics_placeholder,
		});
	}
	return [...levels.values()];
}

const productsOn = (data: AsthmaData, plan: Plan) =>
	[...new Set(plan.items.map((i) => i.product))]
		.filter((id) => id !== CUSTOM)
		.map((id) => data.products[id]);

/** Inhalers over their daily puff limit, or with no room left for as-needed puffs. Strengths of one brand count together. */
function limitWarnings(
	data: AsthmaData,
	plan: Plan,
	skipBrand?: string,
): string[] {
	const out: string[] = [];
	const known = plan.items.filter((i) => i.product !== CUSTOM);
	for (const brand of new Set(known.map((i) => productOf(data, i).brand))) {
		if (brand === skipBrand) continue;
		const items = known.filter((i) => productOf(data, i).brand === brand);
		const max = Math.min(
			...items.map(
				(i) => productOf(data, i).max_puffs_day[plan.age] ?? Infinity,
			),
		);
		const names = new Set(items.map((i) => productOf(data, i).name));
		const name = names.size === 1 ? [...names][0] : brand;
		const daily = items.reduce((sum, i) => sum + dailyPuffs(i), 0);
		const asNeeded = items.find((i) => i.puffs[1] && !dailyPuffs(i));
		if (daily > max)
			out.push(`${name}: ${daily} puffs a day is over the limit of ${max}.`);
		else if (asNeeded && daily + asNeeded.puffs[1] > max)
			out.push(
				`${name}: the daily dose leaves no room for as-needed puffs under the limit of ${max} a day.`,
			);
	}
	return out;
}

/** The top of the red zone dose (4-6 puffs) */
const SABA_PUFFS_AT_ONCE = 6;
const highSaba = (data: AsthmaData, plan: Plan) =>
	plan.items.flatMap((i) => {
		const p = productOf(data, i);
		return p.classes.includes("SABA") && i.puffs[1] > SABA_PUFFS_AT_ONCE
			? [
					`${p.name}: ${i.puffs[1]} puffs at a time is more than the red zone dose (4-6).`,
				]
			: [];
	});

/** Whether a ticked line still holds the published dose */
export const isListed = (data: AsthmaData, plan: Plan, step: Step | null) =>
	JSON.stringify(step) === JSON.stringify(listedStep(data, plan)?.step);

/** The largest published increase: quadrupling the steroid (every row of `yellow_increases`) */
export const MAX_INCREASE = 4;

/** Steroids that go up by more than any published increase. One that is new in the yellow zone is compared with its usual dose. */
function steepIncreases(data: AsthmaData, plan: Plan, yellow: Plan): string[] {
	const seen = new Set<string>();
	return yellow.items.flatMap((item) => {
		const p = productOf(data, item);
		const custom = item.product === CUSTOM;
		if (seen.has(p.drug) || !(custom || p.classes.includes("ICS"))) return [];
		seen.add(p.drug);
		const dose = scheduledMcg(data, yellow, p.drug, 1);
		const usual = scheduledMcg(data, plan, p.drug, 1);
		const base = usual.gt(0)
			? usual
			: new Decimal(p.mcg).times(
					dailyPuffs({
						...item,
						...defaultDose(data, item.product, "maintenance", plan.age),
					}),
				);
		const times = dose.div(base);
		return times.gt(MAX_INCREASE)
			? [
					`${p.brand}: ${custom ? "this" : `${dose} mcg/day`} is ${times.toDecimalPlaces(1)} times the usual daily dose. Published increases go up to ${MAX_INCREASE} times.`,
				]
			: [];
	});
}

function yellowWarnings(data: AsthmaData, plan: Plan): string[] {
	const { increase, add } = plan.yellow;
	const yellow = yellowPlan(data, plan);
	const target = increaseTarget(data, plan);
	// A published dose goes over some limits on purpose, and is tagged instead. Not once more of that inhaler is added to it.
	const listed = [increase, add].find((s) => s && isListed(data, plan, s));
	const brand = listed ? data.products[listed.product].brand : undefined;
	const alone =
		yellow.items.filter((i) => productOf(data, i).brand === brand).length === 1;
	const out = [
		...limitWarnings(data, yellow, alone ? brand : undefined),
		...highSaba(data, yellow),
		...steepIncreases(data, plan, yellow),
	];

	if (increase && target) {
		if (increase.puffs[1] === 0)
			out.push("type the increased dose, or write it on the printout.");
		else if (
			increase.product === target.product &&
			(SCHEDULED[increase.freq] ?? 0) * increase.puffs[1] <=
				(SCHEDULED[target.freq] ?? 0) * target.puffs[1]
		)
			out.push("the increased dose is not higher than the usual dose.");
	}
	const reliever = relieverOf(plan);
	if (plan.yellow.reliever === "off" && reliever && increase?.puffs[1]) {
		const { brand, max_puffs_day } = productOf(data, reliever);
		const max = max_puffs_day[plan.age];
		const daily = dailyPuffs(increase);
		if (max === undefined || daily < max)
			out.push(
				`no reliever. As-needed ${brand} is off at ${daily} puffs a day${max ? `, under the limit of ${max}` : ""}.`,
			);
	}
	return out;
}

/** Inhalers named in edited wording that are no longer on the plan */
function staleWording(data: AsthmaData, plan: Plan): string[] {
	const text = Object.values(plan.instructions).join("\n");
	const current = [...plan.items, ...yellowPlan(data, plan).items].map(
		(i) => productOf(data, i).brand,
	);
	return [...new Set(Object.values(data.products).map((p) => p.brand))]
		.filter(
			(brand) =>
				new RegExp(`\\b${brand}\\b`, "i").test(text) &&
				!current.some((c) => c.toLowerCase().includes(brand.toLowerCase())),
		)
		.map(
			(brand) =>
				`The edited wording names ${brand}, which is not on this plan.`,
		);
}

/** Things to double-check. Shown beside the plan; never blocks printing. */
export function planWarnings(data: AsthmaData, plan: Plan): string[] {
	const out = [
		...limitWarnings(data, plan),
		...highSaba(data, plan),
		...staleWording(data, plan),
	];
	const custom = plan.items.filter((i) => i.product === CUSTOM);
	const products = productsOn(data, plan);
	for (const w of yellowWarnings(data, plan))
		if (!out.includes(w)) out.push(`Yellow zone: ${w}`);
	const oralDose = plan.oralSteroid?.dose ?? "";
	if (/(\/|per)\s*kg/i.test(oralDose))
		out.push(
			"Oral steroid: work out the dose for this patient's weight. The handout still says mg/kg.",
		);
	else if (oralDose.includes("__"))
		out.push("Type the oral steroid dose, or write it on the printout.");

	const reliever = relieverOf(plan);

	for (const p of products)
		if (p.min_age && p.min_age >= OFF_LABEL_FROM[plan.age])
			out.push(`${p.name}: approved for asthma from ${p.min_age}.`);

	const names = (group: Product[], key: "name" | "brand") =>
		group.map((x) => x[key]).join(" and ");
	const duplicates = (p: Plan) => {
		const on = productsOn(data, p);
		const strengths = [...new Set(on.map((x) => x.generic))]
			.map((generic) => on.filter((x) => x.generic === generic))
			.filter((same) => new Set(same.map((x) => x.mcg)).size > 1)
			.map((same) => `Two strengths of the same drug: ${names(same, "name")}.`);
		const classes = (["LABA", "LAMA"] as const).flatMap((cls) => {
			const dup = on.filter((x) => x.classes.includes(cls));
			// Two strengths of one drug are already listed above
			return new Set(dup.map((x) => x.generic)).size > 1
				? [`Two ${cls}s: ${names(dup, "brand")}.`]
				: [];
		});
		return [...strengths, ...classes];
	};
	const usual = duplicates(plan);
	out.push(...usual);
	for (const w of duplicates(yellowPlan(data, plan)))
		if (!usual.includes(w)) out.push(`Yellow zone: ${w}`);
	if (!reliever) out.push("No reliever on this plan.");
	if (!custom.length && !products.some((p) => p.classes.includes("ICS")))
		out.push("No inhaled steroid on this plan.");
	if (custom.some((i) => !i.name))
		out.push(
			"Type a name for the custom inhaler, or write it on the printout.",
		);
	return out;
}
