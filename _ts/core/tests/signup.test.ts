import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
	verifyOtp: vi.fn(),
	getSession: vi.fn(),
	onAuthStateChange: vi.fn(),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
	...(await importOriginal<typeof import("@supabase/supabase-js")>()),
	createClient: () => ({
		auth,
		from: () => ({
			select: () => ({
				eq: () => ({ maybeSingle: async () => ({ data: null }) }),
			}),
		}),
	}),
}));

const session = { user: { id: "uuid", email: "a@example.com" } };

async function openSignup(hash: string) {
	vi.resetModules();
	window.history.replaceState(null, "", `/signup/${hash}`);
	document.body.innerHTML = '<div id="signup-mount"></div>';
	await import("../../signup");
}
const text = () => document.body.textContent;
const clickContinue = () =>
	document.querySelector<HTMLButtonElement>("#btn-continue")!.click();

describe("signup invite link", () => {
	beforeEach(() => {
		auth.getSession.mockResolvedValue({ data: { session }, error: null });
	});

	it("spends the token only on Continue, then shows the password form", async () => {
		await openSignup("#token_hash=abc");
		expect(text()).toContain("Continue");
		expect(auth.verifyOtp).not.toHaveBeenCalled();

		auth.verifyOtp.mockResolvedValue({ data: { session }, error: null });
		clickContinue();
		await vi.waitFor(() => expect(text()).toContain("Set your password"));
		expect(auth.verifyOtp).toHaveBeenCalledExactlyOnceWith({
			token_hash: "abc",
			type: "invite",
		});
		expect(window.location.hash).toBe("");
	});

	it("shows an error for a spent token, even with another session open", async () => {
		await openSignup("#token_hash=abc");
		const { AuthApiError } = await import("@supabase/supabase-js");
		auth.verifyOtp.mockResolvedValue({
			data: { session: null },
			error: new AuthApiError("expired", 403, "otp_expired"),
		});
		clickContinue();
		await vi.waitFor(() => expect(text()).toContain("already used"));
		expect(auth.getSession).not.toHaveBeenCalled();
	});

	it("allows a retry after a network failure", async () => {
		await openSignup("#token_hash=abc");
		const { AuthRetryableFetchError } = await import("@supabase/supabase-js");
		auth.verifyOtp.mockResolvedValue({
			data: { session: null },
			error: new AuthRetryableFetchError("offline", 0),
		});
		clickContinue();
		await vi.waitFor(() => expect(text()).toContain("try again"));
		expect(document.querySelector("#btn-continue")).not.toBeNull();
		expect(window.location.hash).toBe("#token_hash=abc");
	});

	it("still resumes from a session when there is no token", async () => {
		await openSignup("");
		await vi.waitFor(() => expect(text()).toContain("Set your password"));
	});
});
