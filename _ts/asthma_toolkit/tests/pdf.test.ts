import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { buildPdf, printable } from "../pdf";
import { addItem, buildView, newItem, planFromPreset } from "../plan";
import { data, preset } from "./load";

const meta = { date: "2026-12-25", footer: "test" };

describe("action plan PDF", () => {
	it("fits on one page, plus general information", () => {
		const view = buildView(data, planFromPreset(data, preset("enerzair")));
		expect(buildPdf(jsPDF, view, data.handout, meta).getNumberOfPages()).toBe(
			2,
		);
	});

	it("still fits SMART plus Spiriva", () => {
		const plan = addItem(
			planFromPreset(data, preset("symbicort-smart-2")),
			newItem(data, "spiriva"),
		);
		expect(() =>
			buildPdf(jsPDF, buildView(data, plan), data.handout, meta),
		).not.toThrow();
	});

	it("still fits Enerzair with Ventolin + ICS", () => {
		const plan = addItem(
			planFromPreset(data, preset("enerzair")),
			newItem(data, "alvesco_200", { puffs: [1, 1], freq: "WITH RELIEVER" }),
		);
		expect(() =>
			buildPdf(jsPDF, buildView(data, plan), data.handout, meta),
		).not.toThrow();
	});

	it("refuses to cut off instructions that don't fit", () => {
		const plan = planFromPreset(data, preset("enerzair"));
		plan.instructions.yellow = "A long line of instructions.\n".repeat(60);
		expect(() =>
			buildPdf(jsPDF, buildView(data, plan), data.handout, meta),
		).toThrow("doesn't fit");
	});

	it("refuses to cut off page 2", () => {
		const [first] = data.handout;
		const long = [{ ...first, points: Array(80).fill("A point") }];
		const view = buildView(data, planFromPreset(data, preset("enerzair")));
		expect(() => buildPdf(jsPDF, view, long, meta)).toThrow("page 2");
	});

	it("swaps common symbols and refuses ones the font would garble", () => {
		expect(printable("≥2 – “café”")).toBe('>=2 - "café"');
		expect(() => printable("два")).toThrow("д");
	});
});
