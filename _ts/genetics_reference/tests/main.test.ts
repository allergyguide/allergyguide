import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const snapshotJson = readFileSync(
	resolve(
		__dirname,
		"../../../static/tool_assets/genetics_reference/genetic_panels.json",
	),
	"utf-8",
);

/** Loads main.ts fresh against a page URL and the given fetch body, then waits for the first render. */
async function mount(search: string, body = snapshotJson) {
	vi.resetModules();
	document.body.innerHTML =
		'<div id="genetics-reference-mount"><div class="gr-skeleton"></div></div>';
	history.replaceState(null, "", `/tools/genetics-reference/${search}`);
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(body)),
	);
	await import("../main");
	document.dispatchEvent(new Event("DOMContentLoaded"));
	await vi.waitFor(() => {
		const el = document.getElementById("genetics-reference-mount");
		expect(el?.children.length).toBeGreaterThan(0);
		expect(el?.querySelector(".gr-skeleton")).toBeNull();
	});
	return document.getElementById("genetics-reference-mount") as HTMLElement;
}

const PANEL_COUNT = JSON.parse(snapshotJson).panels.length;
const PID = "blueprint-pid";
const INVITAE_IEI = "invitae-iei-cytopenias";

// Fake timers: vi.waitFor advances them, and the pending 300 ms URL write is flushed after each test
// so it can't overwrite the next test's URL. shouldAdvanceTime keeps fetch and promises moving.
beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("genetics reference page", () => {
	it("shows an error and no matrix when the snapshot is invalid", async () => {
		const el = await mount("", '{"panels": []}');
		expect(el.querySelector('[role="alert"]')).not.toBeNull();
		expect(el.querySelector("table")).toBeNull();
	});

	it("asks for a panel when none is selected", async () => {
		const el = await mount("");
		expect(el.querySelectorAll('input[type="checkbox"]').length).toBe(
			PANEL_COUNT,
		);
		expect(el.textContent).toContain("Pick at least one panel");
	});

	// The timeouts here and below: rendering 3 full panels passes 5 s when the whole suite runs at once
	it("restores panels from the URL, heads columns with short names and filters by region", {
		timeout: 20_000,
	}, async () => {
		const el = await mount(`?panels=${PID},${INVITAE_IEI}`);
		const cols = [...el.querySelectorAll(".gr-col-name")].map((a) =>
			a.textContent?.split(" (")[0].trim(),
		);
		expect(cols).toEqual(["Blueprint · PID", "Invitae · IEI & Cytopenias"]);
		const chips = [
			...el.querySelectorAll<HTMLButtonElement>(
				'[aria-label="Show genes"] .gr-chip',
			),
		];
		expect(
			chips.map((c) => c.textContent?.trim().replace(/\s+\d+$/, "")),
		).toEqual([
			"All",
			"Shared by both",
			"Only Blueprint · PID",
			"Only Invitae · IEI & Cytopenias",
		]);
		const rowCount = () => el.querySelectorAll(".gr-matrix tbody tr").length;
		const all = rowCount();
		chips[1].click();
		expect(chips[1].getAttribute("aria-pressed")).toBe("true");
		expect(rowCount()).toBeLessThan(all);
		expect(rowCount()).toBe(
			Number(chips[1].textContent?.trim().match(/\d+$/)?.[0]),
		);
		expect(el.textContent).toContain("Confirm with the vendor before");
	});

	it("shows every pasted name as a row, in order, with renames, clashes, picks and unmatched names inline", async () => {
		const el = await mount(
			`?panels=${PID},${INVITAE_IEI}&genes=BTK,MRE11A,TAZ,EPCAM,A20,NOTAGENE`,
		);
		const text = el.textContent ?? "";
		const rows = [...el.querySelectorAll(".gr-matrix tbody th")].map(
			(th) => (th.querySelector(".gr-symbol") ?? th).textContent,
		);
		expect(rows).toEqual([
			"BTK",
			"MRE11A → MRE11",
			"TAZ → TAFAZZIN",
			"EPCAM",
			"A20",
			"NOTAGENE",
		]);
		// Clash warning sits in the gene's own cell
		expect(
			el
				.querySelector("th.gr-has-clash .gr-clash")
				?.textContent?.replace(/\s+/g, " ")
				.trim(),
		).toBe("Also an alias of WWTR1");
		expect(el.querySelectorAll(".gr-pick").length).toBeGreaterThan(1);
		expect(text).toContain("Not on any panel in this tool");
		expect(el.querySelector(".gr-unknown a")?.getAttribute("href")).toContain(
			"query=NOTAGENE",
		);
		// Pasted list: notes inline, not behind a disclosure
		expect(el.querySelector(".gr-matrix details")).toBeNull();
		expect(text).toContain("Sequencing analysis is not offered");
		// Blueprint still lists the old name
		expect(text).toContain("listed by vendor as MRE11A");
		// Coverage counts every name but the ambiguous one, which waits for a pick (5 of the 6)
		expect(el.querySelector("thead")?.textContent).toMatch(
			/has\s+\d\s+of\s+5\b/,
		);
	});

	it("resolves pasted names before any panel is picked", async () => {
		const el = await mount("?genes=MRE11A,NOTAGENE");
		expect(el.textContent).toContain("Pick at least one panel");
		const rows = [...el.querySelectorAll(".gr-matrix tbody th")].map(
			(th) => th.textContent,
		);
		expect(rows).toEqual(["MRE11A → MRE11", "NOTAGENE"]);
		// Every row is as wide as the header, so stripes run the full width
		const widths = [...el.querySelectorAll(".gr-matrix tr")].map((tr) =>
			[...tr.children].reduce(
				(n, c) => n + Number(c.getAttribute("colspan") ?? 1),
				0,
			),
		);
		expect(new Set(widths)).toEqual(new Set([2]));
		expect(el.textContent).toContain("Pick a panel to see coverage");
	});

	it("updates the results on every keystroke and the URL once typing pauses", async () => {
		const el = await mount(`?panels=${PID}&genes=BTK`);
		const box = el.querySelector("textarea") as HTMLTextAreaElement;
		for (const value of ["BTK, C", "BTK, CY", "BTK, CYB", "BTK, CYBB"]) {
			box.value = value;
			box.dispatchEvent(new Event("input"));
		}
		const rows = [...el.querySelectorAll(".gr-matrix tbody th")].map(
			(th) => th.textContent,
		);
		expect(rows).toEqual(["BTK", "CYBB"]);
		await vi.waitFor(() => {
			const params = new URLSearchParams(location.search);
			expect(params.get("panels")).toBe(PID);
			expect(params.get("genes")).toBe("BTK,CYBB");
		});
	});

	it("announces a copy, and says so when the clipboard is unavailable", async () => {
		const status = (el: HTMLElement) =>
			el.querySelector('[role="status"]')?.textContent?.trim();
		const shownLabel = (el: HTMLElement) =>
			el.querySelector('.gr-copy [aria-hidden="false"]')?.textContent;

		// jsdom has no navigator.clipboard, like an insecure context
		let el = await mount(`?panels=${PID}&genes=BTK,EPCAM`);
		el.querySelector<HTMLButtonElement>(".gr-copy")?.click();
		await vi.waitFor(() => expect(shownLabel(el)).toBe("Copy failed"));
		expect(status(el)).toContain("Could not copy");

		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		try {
			// A name on no panel in the tool is missing too, and is copied with the rest
			el = await mount(`?panels=${PID}&genes=BTK,EPCAM,NOTAGENE`);
			expect(el.querySelector("thead")?.textContent).toMatch(
				/has\s+1\s+of\s+3\b/,
			);
			el.querySelector<HTMLButtonElement>(".gr-copy")?.click();
			await vi.waitFor(() => expect(shownLabel(el)).toBe("Copied"));
			expect(writeText).toHaveBeenCalledWith("EPCAM, NOTAGENE");
			expect(status(el)).toBe("Copied 2 genes missing from Blueprint · PID");
		} finally {
			Reflect.deleteProperty(navigator, "clipboard");
		}
	});

	it("lists a loaded preset's sources in one closed disclosure", async () => {
		const el = await mount("");
		expect(el.querySelector(".gr-preset-sources")).toBeNull();
		el.querySelector<HTMLButtonElement>(
			'[aria-label="Gene presets"] .gr-chip',
		)?.click();
		const sources = el.querySelector<HTMLDetailsElement>(
			"details.gr-preset-sources",
		);
		expect(sources?.open).toBe(false);
		expect(sources?.querySelector("summary")?.textContent).toMatch(
			/Sources for loaded presets\s+\(\d+\)/,
		);
		expect(sources?.querySelectorAll("li").length).toBe(1);
	});

	it("numbers each gene by the preset sources that list it", async () => {
		vi.doMock("../presets.json", () => ({
			default: [
				{
					id: "merged",
					name: "Merged",
					genes: ["ADA"],
					sources: [{ citation: "Paper Z" }],
				},
				{
					id: "split",
					name: "Split",
					sources: [
						{ citation: "Paper A", genes: ["BTK", "NOTAGENE"] },
						{ citation: "Paper B", genes: ["BTK", "CYBB"] },
					],
				},
			],
		}));
		try {
			const el = await mount(
				`?panels=${PID}&genes=BTK,NOTAGENE,CYBB,ADA,MRE11`,
			);
			const refs = [...el.querySelectorAll(".gr-matrix tbody th")].map(
				(th) => th.querySelector(".gr-refs [aria-hidden]")?.textContent,
			);
			// ADA is in the merged preset only, MRE11 in none
			expect(refs).toEqual(["[1,2]", "[1]", "[2]", undefined, undefined]);
			expect(el.querySelector(".gr-refs")?.getAttribute("title")).toBe(
				"[1] Paper A\n[2] Paper B",
			);
			const sources = [...el.querySelectorAll(".gr-preset-sources li")].map(
				(li) => li.textContent?.replace(/\s+/g, " ").trim(),
			);
			expect(sources).toEqual([
				"Merged: Paper Z Genes not yet separated by source.",
				"Split: [1] Paper A · 2 genes [2] Paper B · 2 genes",
			]);
		} finally {
			vi.doUnmock("../presets.json");
		}
	});

	it("shows no source numbers when only one source has a gene list", async () => {
		vi.doMock("../presets.json", () => ({
			default: [
				{
					id: "single",
					name: "Single",
					sources: [{ citation: "Paper A", genes: ["BTK", "NOTAGENE"] }],
				},
			],
		}));
		try {
			const el = await mount(`?panels=${PID}&genes=BTK,NOTAGENE`);
			expect(el.querySelector(".gr-refs")).toBeNull();
			expect(
				el
					.querySelector(".gr-preset-sources li")
					?.textContent?.replace(/\s+/g, " ")
					.trim(),
			).toBe("Single: Paper A · 2 genes");
		} finally {
			vi.doUnmock("../presets.json");
		}
	});

	it("groups panel checkboxes by vendor", async () => {
		const el = await mount("");
		const legends = [...el.querySelectorAll("fieldset.gr-vendor > legend")];
		expect(legends.map((l) => l.textContent)).toEqual([
			"Blueprint Genetics",
			"Invitae",
		]);
	});

	it("disables more panels once 3 are selected", {
		timeout: 20_000,
	}, async () => {
		const el = await mount(`?panels=${PID},${INVITAE_IEI},invitae-cvid`);
		const boxes = [
			...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
		];
		expect(boxes.filter((b) => b.checked)).toHaveLength(3);
		expect(boxes.filter((b) => !b.checked).every((b) => b.disabled)).toBe(true);
	});
});
