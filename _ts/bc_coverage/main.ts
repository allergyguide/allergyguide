import Decimal from "decimal.js";
import { html, nothing, render } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type {
	Card,
	Formulary,
	NonBenefit,
	Product,
	Row,
	SaLink,
} from "./schema";
import {
	buildIndex,
	focusProducts,
	type SearchIndex,
	search,
	splitRows,
	uncoveredBrand,
} from "./search";

const DATA_DIR = "/tool_assets/bc_coverage";
const OFFICIAL_URL = "https://pharmacareformularysearch.gov.bc.ca/";
const SA_LIST_URL =
	"https://www2.gov.bc.ca/gov/content/health/practitioner-professional-resources/pharmacare/programs/special-authority/sa-drug-list";
const STALE_DAYS = 120;
const VISIBLE_BRANDS = 3;

const PLAN_ORDER = ["NP", "Z", "I", "C", "G", "P", "W", "B", "F", "D"];

const FORM_NAMES: Record<string, string> = {
	"AER POW BA": "powder inhaler",
	"AER W/ADAP": "aerosol inhaler",
	"AMPUL-NEB": "nebule",
	"AUTO INJCT": "auto-injector",
	"BLST W/DEV": "blister inhaler",
	"CAP ER 24H": "extended-release capsule",
	"CAPSULE DR": "delayed-release capsule",
	"CREAM (G)": "cream",
	"DROPS SUSP": "drops",
	"GEL (GRAM)": "gel",
	"GRAN PACK": "granules",
	"HFA AER AD": "HFA inhaler",
	"INSULN PEN": "pen",
	"OINT. (G)": "ointment",
	"ORAL SUSP": "oral suspension",
	"PEN INJCTR": "pen",
	"SPRAY/PUMP": "spray",
	"SUSP RECON": "suspension",
	"TAB CHEW": "chewable tablet",
	"TAB ER 24H": "extended-release tablet",
	"TAB RAPDIS": "dissolving tablet",
	"TAB SUBL": "sublingual tablet",
	"TABLET DR": "delayed-release tablet",
	"TABLET ER": "extended-release tablet",
};

interface Verdict {
	text: string;
	tone: "good" | "sa" | "plans" | "none";
	/** Lower is better covered */
	rank: number;
}

const NOT_COVERED: Verdict = { text: "Not covered", tone: "none", rank: 9 };

const sortPlans = (plans: string[]) =>
	[...plans].sort((a, b) => PLAN_ORDER.indexOf(a) - PLAN_ORDER.indexOf(b));
const planList = (plans: string[]) =>
	`Plan${plans.length > 1 ? "s" : ""} ${sortPlans(plans).join(", ")}`;

function openPlan(plans: string[]): string {
	if (plans.includes("I")) return "Fair PharmaCare";
	return plans.includes("NP") ? "National Pharmacare" : "Plan Z";
}

export function productVerdict(p: Product): Verdict {
	const base: Record<Product["status"], Verdict> = {
		covered: { text: openPlan(p.plans), tone: "good", rank: 0 },
		sa_some: {
			text: "Special Authority for some patients",
			tone: "sa",
			rank: 1,
		},
		sa: { text: "Special Authority", tone: "sa", rank: 2 },
		limited: { text: "Select plans", tone: "plans", rank: 3 },
	};
	const verdict = base[p.status];
	return p.partial
		? {
				...verdict,
				text: `${verdict.text} (partial)`,
				rank: verdict.rank + 0.5,
			}
		: verdict;
}

const bestVerdict = (products: Product[]): Verdict =>
	products
		.map(productVerdict)
		.reduce((a, b) => (b.rank < a.rank ? b : a), NOT_COVERED);

/** "OMALIZUMAB" -> "Omalizumab". Names already in mixed case are brands, so left alone */
const displayName = (s: string) =>
	/[a-z]/.test(s) ? s : s[0] + s.slice(1).toLowerCase();

const rowName = (row: Row) =>
	[
		row.strength
			.toLowerCase()
			.replace(/\b(ml|l)\b|(?<=\d)ml/g, (m) => m.replace("l", "L")),
		FORM_NAMES[row.form] ?? row.form.toLowerCase(),
	]
		.filter(Boolean)
		.join(" ") || "Any strength";

/** Cents from $1 up; below that every digit matters ($0.0723) */
export function formatMoney(value: string): string {
	const d = new Decimal(value);
	return `$${d.gte(1) ? d.toFixed(2) : d.toFixed(Math.max(2, d.decimalPlaces()))}`;
}

const unitName = (p: Product) => p.pack?.label ?? p.unit ?? "billing unit";

const price = (p: Product) =>
	p.price
		? `${formatMoney(p.pack?.price ?? p.price)} per ${unitName(p)}`
		: "Price not listed";

/** The most PharmaCare pays, in the same unit as the price shown, and its share of that price */
function ceilingText(ceiling: string, p: Product): string {
	if (!p.price) return `${formatMoney(ceiling)} per ${unitName(p)}`;
	const share = new Decimal(ceiling).div(p.price);
	const amount = p.pack ? share.times(p.pack.price).toFixed(2) : ceiling;
	return `${formatMoney(amount)} (${share.times(100).toFixed(0)}%) per ${unitName(p)}`;
}

/** Which plans pay. Empty for a product that always needs Special Authority */
function plansText(p: Product): string {
	if (p.plans.length === 0) return "";
	if (p.status === "sa") {
		return `No Special Authority needed under ${planList(p.plans)}`;
	}
	return `${planList(p.plans)}${p.status === "limited" ? " only" : ""}`;
}

const external = (url: string, label: string) =>
	html`<a href=${url} target="_blank" rel="noopener noreferrer"
		>${label}<span aria-hidden="true"> ↗</span><span class="bcc-sr-only"> (opens in a new tab)</span></a
	>`;

function names(all: string[]): string {
	const unique = [...new Set(all)];
	const extra = unique.length - VISIBLE_BRANDS;
	return extra > 0
		? `${unique.slice(0, VISIBLE_BRANDS).join(", ")} +${extra} more`
		: unique.join(", ");
}

interface State {
	formulary: Formulary | null;
	index: SearchIndex;
	brandsByDin: Map<string, string>;
	nonBenefit: "loading" | "ready" | "error";
	query: string;
	open: Set<string>;
}

/** What to say about a partial benefit: what PharmaCare pays, and what is fully covered instead */
function partialNote(p: Product, row: Row, state: State) {
	const notes: string[] = [];
	if (p.ceiling) {
		notes.push(`PharmaCare pays up to ${ceilingText(p.ceiling, p)}.`);
	}
	if (p.partial === "rdp") {
		if (p.rdpDailyCap) {
			const exempt = p.rdpExemptPlans
				? ` (no cap under ${planList(p.rdpExemptPlans)})`
				: "";
			notes.push(
				`PharmaCare pays up to ${formatMoney(p.rdpDailyCap)} per day${exempt}.`,
			);
		}
		if (p.status !== "sa") {
			notes.push("Full coverage may be possible with Special Authority.");
		}
		const refs = state.formulary?.rdpReferences[p.rdpCategory ?? ""] ?? [];
		if (refs.length > 0) {
			notes.push(
				`Fully covered drugs in this class (${p.rdpCategory}): ${refs.map((r) => `${displayName(r.ingredient)}${r.sa ? " (needs Special Authority)" : ""}`).join(", ")}.`,
			);
		}
	}
	if (p.alternatives?.length === 0) {
		notes.push("No fully covered equivalent listed.");
	} else if (p.alternatives) {
		const here = new Set(row.products.map((x) => x.din));
		// Those in this row are already listed above it
		const elsewhere = p.alternatives.filter((d) => !here.has(d));
		if (elsewhere.length === p.alternatives.length) {
			notes.push(
				`Fully covered equivalents: ${names(elsewhere.map((d) => state.brandsByDin.get(d) ?? d))}.`,
			);
		}
	}
	return notes.length > 0
		? html`<div class="bcc-meta">${notes.join(" ")}</div>`
		: nothing;
}

/** Brands that share a verdict, price and note, best covered first */
function productGroups(row: Row): Product[][] {
	const groups = new Map<string, Product[]>();
	for (const p of row.products) {
		const key = JSON.stringify({ ...p, din: "", brand: "", alternatives: 0 });
		groups.set(key, [...(groups.get(key) ?? []), p]);
	}
	return [...groups.values()].sort(
		(a, b) => productVerdict(a[0]).rank - productVerdict(b[0]).rank,
	);
}

const tag = (v: Verdict) =>
	html`<span class="bcc-tag" data-tone=${v.tone}>${v.text}</span>`;

const dinItem = (din: string, brand: string) =>
	html`<li><strong>${brand}</strong> <code>${din}</code></li>`;

function rowTemplate(row: Row, state: State) {
	const verdict = bestVerdict(row.products);
	const uncovered = Object.entries(row.notCovered);
	const uncoveredList = html`<ul class="bcc-dins">
		${uncovered.map(([din, brand]) => dinItem(din, brand))}
	</ul>`;
	return html`<li class="bcc-row">
		<div><span class="bcc-row-name" data-tone=${verdict.tone}>${rowName(row)}</span></div>
		<div>${tag(verdict)}</div>
		<div class="bcc-row-products">
			${productGroups(row).map((group) => {
				const [p] = group;
				const own = productVerdict(p);
				const plans = plansText(p);
				return html`<div class="bcc-product">
					<ul>
						${group.map((x) => dinItem(x.din, x.brand))}
					</ul>
					<div>${price(p)} ${own.text === verdict.text ? nothing : tag(own)}</div>
					${plans ? html`<div class="bcc-meta">${plans}</div>` : nothing}
					${partialNote(p, row, state)}
				</div>`;
			})}
			${
				row.products.length === 0
					? uncoveredList
					: uncovered.length > 0
						? html`<details>
								<summary>See options not covered (${uncovered.length})</summary>
								${uncoveredList}
							</details>`
						: nothing
			}
		</div>
	</li>`;
}

/** Criteria pages for the card's Special Authority rows (one per indication), and if anyone is exempt */
function specialAuthority(rows: Row[]) {
	const saRows = rows.filter((r) => r.saLinks);
	if (saRows.length === 0) return nothing;
	const links = [
		...new Map(
			saRows.flatMap((r) => r.saLinks ?? []).map((l) => [l.url, l]),
		).values(),
	];
	const label = (l: SaLink) => l.label.replace(/^.*? for /, "");
	const exempt = links.filter((l) => l.exemptions);
	return html`<div class="bcc-sa">
		<strong>Special Authority criteria:</strong>
		${
			links.length > 0
				? html`<span class="bcc-links"
						>${links.map((l) => external(l.url, label(l)))}</span
					>`
				: external(SA_LIST_URL, "Special Authority drug list")
		}
		${
			exempt.length > 0
				? html`<div class="bcc-exempt">
						Some specialties may be exempt from the request
						form${links.length > 1 ? ` (${exempt.map(label).join(", ")})` : ""}: see the criteria
						page.
					</div>`
				: nothing
		}
	</div>`;
}

/** "Omlyclo (Special Authority)": covered brands grouped by status, best first */
function optionsText(products: Product[]): string {
	const groups = new Map<string, string[]>();
	for (const p of [...products].sort(
		(a, b) => productVerdict(a).rank - productVerdict(b).rank,
	)) {
		const { text } = productVerdict(p);
		groups.set(text, [...(groups.get(text) ?? []), p.brand]);
	}
	return [...groups]
		.map(([text, brands]) => `${names(brands)} (${text})`)
		.join("; ");
}

function cardBody(card: Card, missing: string | null, state: State) {
	const { matched, rest } = splitRows(card, state.query);
	const isCovered = (r: Row) => r.products.length > 0;
	const covered = [...matched, ...rest].filter(isCovered);
	const uncovered = [...matched, ...rest].filter((r) => !isCovered(r));
	// The strength searched for, if it has a covered brand
	const same = matched.filter(isCovered);
	const options = (same.length > 0 ? same : covered).flatMap((r) => r.products);
	return html`<div class="bcc-body">
		${
			missing
				? html`<p class="bcc-missing">
						<strong>${missing} is not covered.</strong> Options with the same ingredient:
						${optionsText(options)}
					</p>`
				: nothing
		}
		${
			covered.length === 0
				? html`<p class="bcc-missing"><strong>Not covered by BC PharmaCare.</strong></p>`
				: nothing
		}
		${specialAuthority(covered)}
		<ul class="bcc-rows">
			${covered.map((r) => rowTemplate(r, state))}
		</ul>
		${
			uncovered.length > 0
				? html`<details class="bcc-uncovered" ?open=${same.length === 0}>
						<summary>
							Not covered: ${uncovered.length}${covered.length > 0 ? " other" : ""}
							${uncovered.length === 1 ? "strength or form" : "strengths and forms"}
						</summary>
						<ul class="bcc-rows">
							${uncovered.map((r) => rowTemplate(r, state))}
						</ul>
					</details>`
				: nothing
		}
	</div>`;
}

function cardTemplate(card: Card, state: State, toggle: () => void) {
	const missing = uncoveredBrand(card, state.query);
	const isOpen = state.open.has(card.ingredient);
	// For an uncovered brand, the best option: "Not covered" would hide that there are any
	const verdict = bestVerdict(
		missing
			? card.rows.flatMap((r) => r.products)
			: focusProducts(card, state.query),
	);
	return html`<li class="bcc-card" data-allergy=${card.allergy ? "true" : nothing}>
		<div class="bcc-head">
			<h2 class="bcc-title">
				<button type="button" aria-expanded=${isOpen} @click=${toggle}>
					${displayName(card.ingredient)}
				</button>
			</h2>
			${
				// Open, each row shows its own status
				isOpen
					? nothing
					: html`<a
							class="bcc-tag"
							data-tone=${verdict.tone}
							href=${OFFICIAL_URL}
							target="_blank"
							rel="noopener noreferrer"
							>${verdict.text}<span aria-hidden="true"> ↗</span
							><span class="bcc-sr-only">: verify on the official BC PharmaCare search (opens in a new tab)</span></a
						>`
			}
		</div>
		${isOpen ? cardBody(card, missing, state) : nothing}
	</li>`;
}

function statusText(state: State, count: number): string {
	if (!state.query.trim()) return "";
	if (count > 0) return `${count} result${count === 1 ? "" : "s"}`;
	if (state.nonBenefit === "loading") return "Still loading. One moment…";
	return "No match. This does not mean the drug is not covered: check the spelling, or use the official search.";
}

function app(state: State, onQuery: (q: string) => void, update: () => void) {
	const asOf = state.formulary?.asOf ?? "";
	const age = (Date.now() - new Date(asOf).getTime()) / 86_400_000;
	const cards = search(state.index, state.query);
	return html`<div @keydown=${onKeydown}>
		<label class="bcc-label" for="bcc-q">Search by drug, brand or DIN</label>
		<input
			id="bcc-q"
			class="core-input"
			type="search"
			autocomplete="off"
			spellcheck="false"
			.value=${state.query}
			@input=${(e: Event) => onQuery((e.target as HTMLInputElement).value)}
		/>
		<p class="bcc-meta">
			Data as of ${asOf}. Unofficial: not affiliated with BC PharmaCare.
			${external(OFFICIAL_URL, "Verify coverage")} before relying on it.
		</p>
		${
			age > STALE_DAYS
				? html`<p class="bcc-warning" role="alert">
						This data is over ${STALE_DAYS} days old. Coverage may have changed.
					</p>`
				: nothing
		}
		${
			state.nonBenefit === "error"
				? html`<p class="bcc-warning" role="alert">
						The list of drugs that are not covered could not be loaded, so some drugs are
						missing from this search. Try reloading the page.
					</p>`
				: nothing
		}
		<p class="bcc-meta" role="status">${statusText(state, cards.length)}</p>
		<ul class="bcc-cards">
			${repeat(
				cards,
				// A new query starts each card fresh, so its <details> close again
				(c) => `${state.query}|${c.ingredient}`,
				(c) =>
					cardTemplate(c, state, () => {
						if (!state.open.delete(c.ingredient)) state.open.add(c.ingredient);
						update();
					}),
			)}
		</ul>
		${
			cards.length > 0
				? html`<p class="bcc-meta">
						Prices include markup but not the dispensing fee, and what a patient pays depends on
						their plan and deductible. A billing unit may be a mL, gram, dose or device, not a
						pack. Blue headers mark allergy drugs.
					</p>`
				: nothing
		}
	</div>`;
}

/** Up/down moves between the search box and the results; Escape goes back to the search box */
function onKeydown(e: KeyboardEvent) {
	const root = e.currentTarget as HTMLElement;
	const input = root.querySelector<HTMLInputElement>("#bcc-q");
	if (e.key === "Escape" && document.activeElement !== input) {
		input?.focus();
		return;
	}
	if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
	const stops = [
		...root.querySelectorAll<HTMLElement>("#bcc-q, .bcc-title button"),
	];
	const at = stops.indexOf(document.activeElement as HTMLElement);
	if (at === -1) return;
	e.preventDefault();
	stops[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
}

async function load<T>(file: string): Promise<T> {
	// Already validated at build time (copyBcCoverage), so no zod on the client
	const res = await fetch(`${DATA_DIR}/${file}`);
	if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
	return res.json();
}

async function init() {
	const mount = document.getElementById("bc-coverage-mount");
	if (!mount) return;

	const state: State = {
		formulary: null,
		index: [],
		brandsByDin: new Map(),
		nonBenefit: "loading",
		query: new URLSearchParams(location.search).get("q") ?? "",
		open: new Set(),
	};
	const openFirst = () => {
		const [first] = search(state.index, state.query);
		state.open = new Set(first ? [first.ingredient] : []);
	};
	let urlTimer: number | undefined;
	const update = () => render(app(state, onQuery, update), mount);
	const onQuery = (query: string) => {
		state.query = query;
		openFirst();
		update();
		// Debounced: Safari throws on rapid history writes
		clearTimeout(urlTimer);
		urlTimer = window.setTimeout(() => {
			const url = new URL(location.href);
			if (query.trim()) url.searchParams.set("q", query.trim());
			else url.searchParams.delete("q");
			history.replaceState(null, "", url);
		}, 300);
	};

	try {
		state.formulary = await load<Formulary>("formulary.json");
	} catch (e) {
		console.error("Failed to load the formulary", e);
		mount.replaceChildren();
		render(
			html`<p class="bcc-warning" role="alert">
				Coverage data could not be loaded. Try again later, or use the
				${external(OFFICIAL_URL, "official BC PharmaCare search")}.
			</p>`,
			mount,
		);
		return;
	}
	state.index = buildIndex(state.formulary.cards);
	state.brandsByDin = new Map(
		state.formulary.cards.flatMap((c) =>
			c.rows.flatMap((r) =>
				r.products.map((p): [string, string] => [p.din, p.brand]),
			),
		),
	);
	openFirst();
	// lit-html appends on first render, so the loading text from the Zola template has to go first
	mount.replaceChildren();
	update();
	mount.querySelector<HTMLInputElement>("#bcc-q")?.focus();

	try {
		const { cards } = await load<NonBenefit>("non_benefit.json");
		state.index = [...state.index, ...buildIndex(cards)];
		state.nonBenefit = "ready";
	} catch (e) {
		console.error("Failed to load the non-benefit list", e);
		state.nonBenefit = "error";
	}
	// Keep what the user has opened, unless this gave the first results
	if (state.open.size === 0) openFirst();
	update();
}

document.addEventListener("DOMContentLoaded", init);
