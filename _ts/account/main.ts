import { html, nothing, render } from "lit-html";
import { supabase } from "../core/api/supabase";
import { lockAndSignOut } from "../core/auth/login-client";
import { renderAuthUI } from "../core/ui/auth-modals";

const CONTACT_EMAIL = "allergyguideca@gmail.com";

/** Tools in a user's config that have a page to link to */
const TOOLS: Record<string, { href: string; title: string }> = {
	oit_calculator: { href: "/oit/", title: "OIT calculator" },
	ofc_index: { href: "/tools/ofc-index/", title: "Oral food challenge index" },
};

interface Access {
	pages: string[];
	tools: string[];
}

/** Gated page to return to after login. Only gated pages, so a crafted link can't send users to another site. */
export function nextPath(search: string): string | null {
	const next = new URLSearchParams(search).get("next");
	return next?.startsWith("/members/") ? next : null;
}

/** "random-title" -> "Random title" */
export function pageTitle(page: string): string {
	const words = page.replaceAll("-", " ");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the user's own config gives them access to */
async function fetchAccess(): Promise<Access> {
	const res = await fetch("/.netlify/functions/get-secure-asset?file=me.json");
	if (!res.ok) throw new Error(`Loading access failed: ${res.status}`);
	const { pages, tools } = await res.json();
	return {
		pages: Array.isArray(pages) ? pages : [],
		tools: Object.keys(tools ?? {}).filter((tool) => tool in TOOLS),
	};
}

const linkList = (links: { href: string; title: string }[]) => html`
	<ul class="account-links">
		${links.map(
			({ href, title }) => html`
				<li>
					<a href=${href}>
						<span>${title}</span>
						<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>
					</a>
				</li>
			`,
		)}
	</ul>
`;

const accessTemplate = (access: Access | "loading" | "error") => {
	if (access === "error")
		return html`<p class="account-error" role="alert">Could not load your pages and tools. Reload to try again, or log out and back in.</p>`;
	const loading = access === "loading";
	return html`
		<section aria-labelledby="account-pages" aria-busy=${loading ? "true" : "false"}>
			<h2 id="account-pages">Your pages</h2>
			${
				loading
					? html`<div class="account-skeleton"><span class="sr-only">Loading your pages</span></div>`
					: access.pages.length > 0
						? linkList(
								access.pages.map((page) => ({
									href: `/members/${page}/`,
									title: pageTitle(page),
								})),
							)
						: html`<p>No pages have been shared with you yet. They'll appear here when they are.</p>`
			}
		</section>
		${
			!loading && access.tools.length > 0
				? html`
					<section aria-labelledby="account-tools">
						<h2 id="account-tools">Your tools</h2>
						${linkList(access.tools.map((tool) => TOOLS[tool]))}
					</section>
				`
				: nothing
		}
	`;
};

async function showAccount(
	mount: HTMLElement,
	email: string,
	next: string | null,
) {
	const update = (access: Access | "loading" | "error") =>
		render(
			html`
				<div class="account">
					<div class="account-header">
						<h1>${email}</h1>
						<button type="button" class="core-btn core-btn-secondary" @click=${() => lockAndSignOut()}>Log out</button>
					</div>
					${
						// A link, not a redirect: if the server rejects this session, a redirect would loop
						next
							? html`<p><a href=${next}>Continue to the page you opened</a></p>`
							: nothing
					}
					${accessTemplate(access)}
					<section aria-labelledby="account-manage">
						<h2 id="account-manage">Manage account</h2>
						<h3>Password</h3>
						<p>We don't store your password and can't recover it. If you lose it, you also lose your saved foods and protocols.</p>
						<h3>Delete account</h3>
						<p>
							Email <a href="mailto:${CONTACT_EMAIL}?subject=Delete%20my%20account">${CONTACT_EMAIL}</a>
							from this address. We'll delete your account along with your saved foods and protocols.
						</p>
					</section>
				</div>
			`,
			mount,
		);

	update("loading");
	try {
		update(await fetchAccess());
	} catch (err) {
		console.error(err);
		update("error");
	}
}

export async function init() {
	const mount = document.getElementById("account-mount");
	if (!mount) return;
	const next = nextPath(window.location.search);
	const getEmail = async () => {
		const { data } = await supabase.auth.getSession();
		return data.session ? (data.session.user.email ?? "") : null;
	};

	const email = await getEmail();
	if (email !== null) {
		showAccount(mount, email, next);
		return;
	}

	const openLogin = () =>
		renderAuthUI(
			"LOGIN",
			async () => {
				if (next) {
					window.location.replace(next);
					return;
				}
				renderAuthUI("HIDDEN");
				showAccount(mount, (await getEmail()) ?? "", null);
			},
			"",
			"Log in",
			html`<p class="login-instruction">${
				next
					? "This page is only available to certain accounts."
					: "Accounts are by invitation."
			}</p>`,
		);
	render(
		html`
			<h1>allergyguide.ca account</h1>
			<p>Log in to access your private tools and pages.</p>
			<p><button type="button" class="core-btn core-btn-primary" @click=${openLogin}>Log in</button></p>
		`,
		mount,
	);
	openLogin();
}

init();
