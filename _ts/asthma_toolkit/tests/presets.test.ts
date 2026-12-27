import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { buildPdf } from "../pdf";
import { buildView, planFromPreset, planWarnings } from "../plan";
import { siteData } from "./load";

// Holds for any preset in regimens.toml. Don't name one here: they change.
describe.each(siteData.presets)("preset $id", (preset) => {
	const plan = planFromPreset(siteData, preset);
	const view = buildView(siteData, plan);

	it("opens with no warnings", () => {
		expect(planWarnings(siteData, plan)).toEqual([]);
	});

	it("fills all three zones", () => {
		for (const zone of [view.green, view.yellow, view.red]) {
			expect(zone.symptoms.length).toBeGreaterThan(0);
			expect(zone.instructions).not.toBe("");
		}
	});

	it("fits on the handout", () => {
		expect(() =>
			buildPdf(jsPDF, view, siteData.handout, { date: "", footer: "" }),
		).not.toThrow();
	});
});
