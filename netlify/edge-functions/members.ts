import { getDeployStore } from "@netlify/blobs";
import type { Context } from "@netlify/edge-functions";
import { authenticateUser } from "./_lib/auth.ts";
import { getBlobStore } from "./_lib/store.ts";
import { HttpError } from "./_lib/utils.ts";

const CONTENT_TYPES: Record<string, string> = {
	html: "text/html; charset=utf-8",
	pdf: "application/pdf",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	svg: "image/svg+xml",
};

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Serves /members/<page>/ and the files beside it to users whose config lists <page> in `pages`
 *
 * The pages aren't in the static site (see scripts/build-members.mts), so falling through (returning nothing) gives the * site's normal 404
 * A missing page and a forbidden one look the same.
 */
export default async (req: Request, context: Context) => {
	const url = new URL(req.url);
	try {
		const { uuid } = await authenticateUser(req, context);

		const pathname = decodeURIComponent(url.pathname);
		if (pathname.includes("..") || pathname.includes("\\")) return;
		const page = pathname.split("/")[2];

		const config = await getBlobStore().get(
			`user_configs/${uuid}_config.json`,
			{ type: "json" },
		);
		// isArray: a plain string would also have .includes(), and match on substrings
		if (!Array.isArray(config?.pages) || !config.pages.includes(page)) return;

		let key = pathname.slice(1);
		if (key.endsWith("/")) {
			key += "index.html";
		} else if (!key.split("/").pop()?.includes(".")) {
			// Relative image links only resolve with the trailing slash
			return new Response(null, {
				status: 302,
				headers: { ...NO_STORE, Location: `${url.pathname}/` },
			});
		}

		const store = getDeployStore();
		const [file, siteHeaders] = await Promise.all([
			store.get(key, { type: "arrayBuffer" }),
			store.get("site-headers.json", { type: "json" }),
		]);
		if (!file) return;
		if (!siteHeaders) throw new Error("site-headers.json is missing");

		const ext = key.split(".").pop()?.toLowerCase() ?? "";
		return new Response(file, {
			headers: {
				...siteHeaders,
				...NO_STORE,
				"Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
			},
		});
	} catch (err) {
		if (err instanceof HttpError && err.statusCode === 401) {
			return new Response(null, {
				status: 302,
				headers: {
					...NO_STORE,
					Location: `/account/?next=${encodeURIComponent(url.pathname)}`,
				},
			});
		}
		console.error(`Error serving ${url.pathname}:`, err);
		return new Response("Could not load this page. Please try again.", {
			status: err instanceof HttpError ? err.statusCode : 500,
			headers: NO_STORE,
		});
	}
};
