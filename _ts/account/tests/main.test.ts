import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "../../core/api/supabase";
import { renderAuthUI } from "../../core/ui/auth-modals";
import { init, nextPath, pageTitle } from "../main";

vi.mock("../../core/api/supabase", () => ({
	supabase: { auth: { getSession: vi.fn() } },
}));
vi.mock("../../core/auth/login-client", () => ({ lockAndSignOut: vi.fn() }));
vi.mock("../../core/ui/auth-modals", () => ({ renderAuthUI: vi.fn() }));

const setSession = (email: string | null) =>
	vi.mocked(supabase.auth.getSession).mockResolvedValue({
		data: { session: email ? { user: { email } } : null },
	} as never);

const mount = () => document.getElementById("account-mount") as HTMLElement;
const links = () =>
	[...mount().querySelectorAll(".account-links a")].map((a) =>
		a.getAttribute("href"),
	);

describe("nextPath", () => {
	it("returns to the gated page", () => {
		expect(nextPath("?next=%2Fmembers%2Fdemo%2F")).toBe("/members/demo/");
	});

	it.each([
		"",
		"?next=https://evil.test/members/",
		"?next=//evil.test/members/",
		"?next=javascript:alert(1)",
		"?next=/tools/",
	])("ignores %s", (search) => {
		expect(nextPath(search)).toBeNull();
	});
});

it("makes a title from the folder name", () => {
	expect(pageTitle("vancouver-practice")).toBe("Vancouver practice");
});

describe("account page", () => {
	beforeEach(() => {
		document.body.innerHTML = '<div id="account-mount"></div>';
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					pages: ["demo-page"],
					tools: { oit_calculator: {}, unknown_tool: {} },
				}),
			),
		);
	});

	it("shows the user's email, pages and known tools", async () => {
		setSession("a@b.c");
		await init();
		await vi.waitFor(() =>
			expect(links()).toEqual(["/members/demo-page/", "/oit/"]),
		);
		expect(mount().querySelector("h1")?.textContent).toBe("a@b.c");
		expect(renderAuthUI).not.toHaveBeenCalled();
	});

	it.each([
		["no pages", async () => Response.json({ tools: {} }), "No pages"],
		["an error", async () => new Response("", { status: 500 }), "Could not"],
	])("handles %s", async (_, response, message) => {
		vi.mocked(fetch).mockImplementation(response);
		setSession("a@b.c");
		await init();
		await vi.waitFor(() => expect(mount().textContent).toContain(message));
		// Account management stays usable either way
		expect(mount().textContent).toContain("Delete account");
	});

	it("asks logged-out visitors to log in, then shows their pages", async () => {
		setSession(null);
		await init();
		expect(fetch).not.toHaveBeenCalled();
		const onSuccess = vi.mocked(renderAuthUI).mock.calls[0][1];

		setSession("a@b.c");
		await onSuccess?.();
		await vi.waitFor(() => expect(links()).toContain("/members/demo-page/"));
	});
});
