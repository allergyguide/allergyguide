import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Runs the page-load handler against a page with the index skeleton and one popup card */
function load(response: Promise<unknown>) {
	vi.stubGlobal(
		"fetch",
		vi.fn(() => response),
	);
	document.dispatchEvent(new Event("DOMContentLoaded"));
}

const index = () => document.getElementById("med-index-mount") as HTMLElement;
const card = () => document.querySelector(".med-card-mount") as HTMLElement;

describe("medications page load", () => {
	beforeAll(async () => {
		await import("../main");
	});

	beforeEach(() => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		document.body.innerHTML = `
			<div id="med-index-mount"><div class="med-skeleton"></div></div>
			<div class="med-card-mount" data-drug-id="placeholder"></div>`;
	});

	it("shows loading states until the data arrives, then replaces them", async () => {
		let resolve: (res: unknown) => void = () => {};
		load(
			new Promise((r) => {
				resolve = r;
			}),
		);
		expect(index().querySelector(".med-skeleton")).not.toBeNull();
		expect(card().textContent).toContain("Loading medication");

		resolve({ ok: true, json: async () => ({}) });
		await vi.waitFor(() =>
			expect(index().querySelector(".med-search-input")).not.toBeNull(),
		);
		expect(index().querySelector(".med-skeleton")).toBeNull();
		expect(card().textContent).toContain("coming soon");
		expect(card().textContent).not.toContain("Loading");
	});

	it.each([
		["a server error", () => Promise.resolve({ ok: false, status: 500 })],
		["a network failure", () => Promise.reject(new Error("offline"))],
	])("replaces every loading state with an error after %s", async (_, res) => {
		load(res());
		await vi.waitFor(() =>
			expect(document.querySelectorAll('[role="alert"]')).toHaveLength(2),
		);
		expect(index().querySelector(".med-skeleton")).toBeNull();
		expect(card().textContent).not.toContain("Loading");
	});
});
