import { html, nothing, render, type TemplateResult } from "lit-html";
import { supabase } from "../core/api/supabase";
import { lockAndSignOut } from "../core/auth/login-client";
import { renderAuthUI } from "../core/ui/auth-modals";

type Tab = "pages" | "account";
const TABS: { id: Tab; label: string }[] = [
	{ id: "pages", label: "Your pages" },
	{ id: "account", label: "Account" },
];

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

/** The pages listed in the user's own config */
async function fetchPages(): Promise<string[]> {
	const res = await fetch("/.netlify/functions/get-secure-asset?file=me.json");
	if (!res.ok) throw new Error(`Loading pages failed: ${res.status}`);
	const { pages } = await res.json();
	return Array.isArray(pages) ? pages : [];
}

function showAccount(mount: HTMLElement, email: string, next: string | null) {
	let activeTab: Tab = "pages";
	let pages: string[] | "loading" | "error" = "loading";

	const select = (tab: Tab) => {
		activeTab = tab;
		update();
	};
	const onKeydown = (e: KeyboardEvent) => {
		if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
		e.preventDefault();
		const step = e.key === "ArrowRight" ? 1 : TABS.length - 1;
		const i = TABS.findIndex((t) => t.id === activeTab);
		select(TABS[(i + step) % TABS.length].id);
		document.getElementById(`account-tab-${activeTab}`)?.focus();
	};

	const pagesPanel = (): TemplateResult => {
		if (pages === "loading") return html`<p>Loading…</p>`;
		if (pages === "error")
			return html`<p role="alert">Could not load your pages. Reload to try again, or log out and back in.</p>`;
		if (pages.length === 0)
			return html`<p>No pages have been shared with your account.</p>`;
		return html`
			<ul>
				${pages.map((page) => html`<li><a href="/members/${page}/">${pageTitle(page)}</a></li>`)}
			</ul>
		`;
	};
	const accountPanel = () => html`
		<p>Logged in as <strong>${email}</strong></p>
		<button type="button" class="core-btn core-btn-secondary" @click=${() => lockAndSignOut()}>Log out</button>
	`;

	const update = () =>
		render(
			html`
				<h1>Your account</h1>
				${
					// A link, not a redirect: if the server rejects this session, a redirect would loop
					next
						? html`<p><a href=${next}>Continue to the page you opened</a></p>`
						: nothing
				}
				<div class="account-tabs" role="tablist" aria-label="Account sections" @keydown=${onKeydown}>
					${TABS.map(
						({ id, label }) => html`
							<button
								type="button"
								role="tab"
								id="account-tab-${id}"
								aria-selected=${activeTab === id ? "true" : "false"}
								aria-controls="account-panel"
								tabindex=${activeTab === id ? "0" : "-1"}
								@click=${() => select(id)}
							>${label}</button>
						`,
					)}
				</div>
				<div role="tabpanel" id="account-panel" aria-labelledby="account-tab-${activeTab}">
					${activeTab === "pages" ? pagesPanel() : accountPanel()}
				</div>
			`,
			mount,
		);

	update();
	fetchPages()
		.then((result) => {
			pages = result;
		})
		.catch((err) => {
			console.error(err);
			pages = "error";
		})
		.then(update);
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
