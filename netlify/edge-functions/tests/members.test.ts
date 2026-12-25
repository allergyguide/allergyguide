import { getDeployStore } from "@netlify/blobs";
import type { Context } from "@netlify/edge-functions";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateUser } from "../_lib/auth.ts";
import { getBlobStore } from "../_lib/store.ts";
import { HttpError } from "../_lib/utils.ts";
import members from "../members.ts";

vi.mock("@netlify/blobs", () => ({ getDeployStore: vi.fn() }));
vi.mock("../_lib/auth.ts", () => ({ authenticateUser: vi.fn() }));
vi.mock("../_lib/store.ts", () => ({ getBlobStore: vi.fn() }));

const FILES: Record<string, unknown> = {
	"members/demo/index.html": "<p>secret</p>",
	"members/demo/map.png": "png",
	"members/other/index.html": "<p>other</p>",
	"site-headers.json": { "Content-Security-Policy": "default-src 'none'" },
};

const run = (path: string) =>
	members(new Request(`https://x.test${path}`), {} as Context);

const setConfig = (config: unknown) =>
	vi.mocked(getBlobStore).mockReturnValue({
		get: async (key: string) =>
			key === "user_configs/u1_config.json" ? config : null,
	} as never);

describe("members", () => {
	beforeEach(() => {
		vi.mocked(authenticateUser).mockResolvedValue({ uuid: "u1", email: "" });
		setConfig({ pages: ["demo"] });
		vi.mocked(getDeployStore).mockReturnValue({
			get: async (key: string) => FILES[key] ?? null,
		} as never);
	});

	it("serves a permitted page, uncacheable and with the site's headers", async () => {
		const res = await run("/members/demo/");
		expect(res?.status).toBe(200);
		expect(await res?.text()).toContain("secret");
		expect(res?.headers.get("Content-Type")).toContain("text/html");
		expect(res?.headers.get("Cache-Control")).toBe("private, no-store");
		expect(res?.headers.get("Content-Security-Policy")).toBe(
			"default-src 'none'",
		);
	});

	it("serves files beside a permitted page", async () => {
		const res = await run("/members/demo/map.png");
		expect(res?.headers.get("Content-Type")).toBe("image/png");
	});

	it("adds the trailing slash", async () => {
		const res = await run("/members/demo");
		expect(res?.headers.get("Location")).toBe("/members/demo/");
	});

	it.each([
		"/members/other/",
		"/members/other/index.html",
		"/members/dem/",
		"/members/",
		"/members//demo/",
		"/members/demo/missing.png",
		"/members/demo/%2e%2e%2fother/index.html",
		"/members/demo%2f..%2fother/",
	])("falls through to the 404 for %s", async (path) => {
		expect(await run(path)).toBeUndefined();
	});

	it.each([
		["no config", null],
		["no pages", { tools: {} }],
		["pages as a string", { pages: "demo-page" }],
	])("denies a user with %s", async (_, config) => {
		setConfig(config);
		expect(await run("/members/demo/")).toBeUndefined();
	});

	it("sends logged-out visitors to log in, whether or not the page exists", async () => {
		vi.mocked(authenticateUser).mockRejectedValue(new HttpError("no", 401));
		for (const page of ["demo", "nope"]) {
			const res = await run(`/members/${page}/`);
			expect(res?.status).toBe(302);
			expect(res?.headers.get("Location")).toBe(
				`/account/?next=%2Fmembers%2F${page}%2F`,
			);
		}
	});

	it("shows an error, not the page, when a check fails", async () => {
		vi.mocked(authenticateUser).mockRejectedValueOnce(
			new HttpError("down", 503),
		);
		expect((await run("/members/demo/"))?.status).toBe(503);

		vi.mocked(getBlobStore).mockReturnValue({
			get: async () => {
				throw new Error("blobs down");
			},
		} as never);
		const res = await run("/members/demo/");
		expect(res?.status).toBe(500);
		expect(await res?.text()).not.toContain("secret");
	});
});
