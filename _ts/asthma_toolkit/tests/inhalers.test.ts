import { expect, it } from "vitest";
import { inhalerGroups } from "../inhalers";
import { buildView, emptyPlan, newItem, planWarnings } from "../plan";
import { AGES } from "../schema";
import { data } from "./load";

const names = (query: string) =>
	inhalerGroups(data, query).flatMap((g) =>
		g.brands.flat().map(([, p]) => p.name),
	);

it("lists every inhaler once, with a brand's strengths in order", () => {
	expect(names("").sort()).toEqual(
		Object.values(data.products)
			.map((p) => p.name)
			.sort(),
	);
	expect(names("flovent pmdi")).toEqual([
		"Flovent 50",
		"Flovent 125",
		"Flovent 250",
	]);
});

it("searches by drug, class and device", () => {
	expect(names("formoterol pmdi")).toEqual(["Zenhale 100/5", "Zenhale 200/5"]);
	expect(names("triple")).toContain("Enerzair 160/50/150");
	expect(names("nothing like this")).toEqual([]);
});

it("keeps every usual dose within its puff limit", () => {
	const over = AGES.flatMap((age) =>
		Object.keys(data.products).filter((id) => {
			const plan = { ...emptyPlan(age), items: [newItem(data, id)] };
			expect(buildView(data, plan).green.groups).toHaveLength(1);
			return planWarnings(data, plan).some((w) => w.includes("over the limit"));
		}),
	);
	expect(over).toEqual([]);
});

it("has a puff limit for every inhaler with a LABA or LAMA, and no other", () => {
	for (const p of Object.values(data.products))
		expect([p.name, p.max_puffs_day["12plus"] !== undefined]).toEqual([
			p.name,
			p.classes.some((c) => c === "LABA" || c === "LAMA"),
		]);
});
