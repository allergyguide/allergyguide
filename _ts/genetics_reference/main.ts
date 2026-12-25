import { html, nothing, render, type TemplateResult } from "lit-html";
import {
	buildRegions,
	buildRows,
	isPresetLoaded,
	type ListEntry,
	MAX_PANELS,
	matchList,
	panelSlug,
	parseGeneList,
	type Row,
	replaceToken,
	sourceNumbers,
	togglePreset,
} from "./compare";
import { createMatcher, type SymbolMatch } from "./match";
import presetsJson from "./presets.json";
import {
	type Gene,
	type PanelSnapshot,
	type Preset,
	type PresetSource,
	PresetsSchema,
	type Snapshot,
	SnapshotSchema,
} from "./schema";

const SNAPSHOT_URL = "/tool_assets/genetics_reference/genetic_panels.json";

const VENDORS: Record<PanelSnapshot["source"], string> = {
	BLUEPRINT: "Blueprint Genetics",
	INVITAE: "Invitae",
};

/** Presets are optional: an invalid file hides them and leaves the comparison working (the test catches it before deploy). */
const PRESETS: Preset[] = (() => {
	const parsed = PresetsSchema.safeParse(presetsJson);
	if (parsed.success) return parsed.data;
	console.error("Invalid presets.json", parsed.error);
	return [];
})();

const loadedPresets = (genesText: string) =>
	PRESETS.filter((p) => isPresetLoaded(genesText, p));

/**
 * Sources of the loaded presets that have their own gene list. Position + 1 is the reference number shown to users.
 * Empty for a lone source: the same [1] on every gene tells nothing apart.
 */
const numberedSources = (loaded: Preset[]) => {
	const sources = loaded.flatMap((p) => p.sources).filter((s) => s.genes);
	return sources.length > 1 ? sources : [];
};

interface State {
	selected: PanelSnapshot[];
	genesText: string;
	/** Panel index whose missing genes were just copied (or failed to copy), for the button label. */
	copied: { i: number; ok: boolean } | null;
	/** Announced to screen readers through the status region. */
	status: string;
	/** Browse mode filter: a region mask, or null for all genes. */
	region: number | null;
}

// Reader's local date (en-CA gives YYYY-MM-DD): a UTC slice shows the next day for an evening refresh in Canada
const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

const srOnly = (text: string) => html`<span class="gr-sr-only">${text}</span>`;

const warnIcon = html`<svg class="gr-icon" viewBox="0 0 16 16" aria-hidden="true">
	<path
		d="M8 1.5 15 14H1L8 1.5Z"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linejoin="round"
	/>
	<path d="M8 6v3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
	<circle cx="8" cy="11.75" r="0.9" fill="currentColor" />
</svg>`;

/** One matrix cell. Coverage notes are inline when `inlineNotes` (pasted list), else behind a disclosure. */
function cell(gene: Gene | undefined, inlineNotes: boolean): TemplateResult {
	if (!gene) {
		return html`<td class="gr-cell gr-absent">
			<span aria-hidden="true">—</span>${srOnly("not on panel")}
		</td>`;
	}
	const note = gene.coverageNote;
	return html`<td class="gr-cell gr-present">
		<span aria-hidden="true">✓</span>${srOnly("on panel")}
		${
			gene.vendorSymbol !== gene.symbol
				? html`<div class="gr-vendor-symbol">listed by vendor as ${gene.vendorSymbol}</div>`
				: nothing
		}
		${
			!note
				? nothing
				: inlineNotes
					? html`<div class="gr-note">${note}</div>`
					: html`<details class="gr-note">
							<summary>Vendor note</summary>
							${note}
						</details>`
		}
	</td>`;
}

/** Panels with a `note` get a superscript number in their header, and the note in a footnote under the table. */
const notedPanels = (panels: PanelSnapshot[]) => panels.filter((p) => p.note);

function header(
	panels: PanelSnapshot[],
	coverage?: {
		entries: ListEntry[];
		copied: State["copied"];
		onCopy: (i: number, genes: string[]) => void;
	},
): TemplateResult {
	const noted = notedPanels(panels);
	// Names on no panel in the tool are missing from every panel, and are often the add-ons that matter most (F12 for HAE).
	// Ambiguous names wait for the user's pick.
	const counted = coverage?.entries.filter((e) => e.kind !== "ambiguous");
	return html`<thead>
		<tr>
			<th scope="col">Gene</th>
			${panels.length ? nothing : html`<th scope="col">Coverage</th>`}
			${panels.map((p, i) => {
				const n = noted.indexOf(p) + 1;
				const missing = counted?.flatMap((e) =>
					e.kind === "gene"
						? e.row.cells[i]
							? []
							: [e.row.symbol]
						: [e.input],
				);
				return html`<th scope="col">
					<a
						class="gr-col-name"
						href=${p.url}
						target="_blank"
						rel="noopener noreferrer"
						title=${`${p.name} (${VENDORS[p.source]}), verified ${day(p.verifiedOn)}`}
						>${p.shortName}${srOnly(` (${p.name}, vendor page, opens in a new tab)`)}</a
					>${n ? html`<sup class="gr-footnote-ref">${n}</sup>` : nothing}
					<div class="gr-col-meta">
						${p.genes.length} genes${
							counted && missing
								? ` · has ${counted.length - missing.length} of ${counted.length}`
								: ""
						}
					</div>
					${
						coverage && missing?.length
							? html`<button
									type="button"
									class="core-btn core-btn-secondary gr-copy"
									@click=${() => coverage.onCopy(i, missing)}
								>
									${copyLabel(
										`Copy ${missing.length} missing`,
										coverage.copied?.i === i ? coverage.copied : null,
									)}
								</button>`
							: nothing
					}
				</th>`;
			})}
		</tr>
	</thead>`;
}

/** All labels share one grid cell, so the button keeps its width when it switches to "Copied". */
function copyLabel(label: string, copied: State["copied"]) {
	const shown = !copied ? label : copied.ok ? "Copied" : "Copy failed";
	return html`<span class="gr-swap">
		${[label, "Copied", "Copy failed"].map(
			(l) =>
				html`<span class=${l === shown ? "" : "gr-off"} aria-hidden=${l === shown ? "false" : "true"}>${l}</span>`,
		)}
	</span>`;
}

function footnotes(panels: PanelSnapshot[]): TemplateResult | typeof nothing {
	const noted = notedPanels(panels);
	return noted.length
		? html`<ol class="gr-footnotes">
				${noted.map((p) => html`<li><strong>${p.shortName}:</strong> ${p.note}</li>`)}
			</ol>`
		: nothing;
}

/** "[1,2]" after a gene. In brackets, so it can't be read as a panel footnote number. */
function sourceRefs(symbol: string, sources: PresetSource[]) {
	const nums = sourceNumbers(symbol, sources);
	if (!nums.length) return nothing;
	return html`<sup
		class="gr-refs"
		title=${nums.map((n) => `[${n}] ${sources[n - 1].citation}`).join("\n")}
		><span aria-hidden="true">[${nums.join(",")}]</span>${srOnly(
			` (${nums.length === 1 ? "source" : "sources"} ${nums.join(", ")})`,
		)}</sup
	>`;
}

const geneRow = (
	row: Row,
	inlineNotes: boolean,
	label: unknown = row.symbol,
	clashes: TemplateResult[] = [],
	refs: TemplateResult | typeof nothing = nothing,
) =>
	html`<tr>
		<th scope="row" class=${clashes.length ? "gr-has-clash" : ""}><span class="gr-symbol">${label}</span>${refs}${clashes}</th>
		${
			row.cells.length
				? row.cells.map((g) => cell(g, inlineNotes))
				: html`<td class="gr-cell gr-absent">Pick a panel to see coverage.</td>`
		}
	</tr>`;

function listRows(
	entries: ListEntry[],
	cols: number,
	sources: PresetSource[],
	onPick: (from: string, to: string) => void,
): TemplateResult[] {
	const span = Math.max(cols, 1);
	return entries.map((e) => {
		if (e.kind === "unmatched") {
			return html`<tr class="gr-unknown">
				<th scope="row">${e.input}${sourceRefs(e.input, sources)}</th>
				<td colspan=${span}>
					Not on any panel in this tool.
					<a
						href=${`https://www.genenames.org/tools/search/#!/?query=${encodeURIComponent(e.input)}`}
						target="_blank"
						rel="noopener noreferrer"
						>Check the symbol on HGNC<span aria-hidden="true"> ↗</span>${srOnly(
							" (opens in a new tab)",
						)}</a
					>
				</td>
			</tr>`;
		}
		if (e.kind === "ambiguous") {
			return html`<tr class="gr-unknown">
				<th scope="row">${e.input}</th>
				<td colspan=${span}>
					Names more than one gene:
					${e.candidates.map(
						(c) => html`<button
							type="button"
							class="core-btn core-btn-secondary gr-pick"
							@click=${() => onPick(e.input, c)}
						>
							${c}
						</button>`,
					)}
				</td>
			</tr>`;
		}
		const renamed = e.names.filter((n) => n.renamed).map((n) => n.input);
		const label = renamed.length
			? `${renamed.join(", ")} → ${e.row.symbol}`
			: e.row.symbol;
		const clashes = e.names.filter((n) => n.clash);
		return geneRow(
			e.row,
			true,
			label,
			clashes.map(
				(n) => html`<div class="gr-clash">
					${warnIcon}<span
						>${e.names.length > 1 ? `${n.input}: ` : ""}Also ${n.clash?.as === "previous" ? "a former symbol" : "an alias"}
						of ${n.clash?.symbols.join(", ")}</span
					>
				</div>`,
			),
			sourceRefs(e.row.symbol, sources),
		);
	});
}

function table(
	panels: PanelSnapshot[],
	caption: string,
	head: TemplateResult,
	body: TemplateResult[],
): TemplateResult {
	return html`<div class="gr-table-wrap">
			<table class="gr-matrix">
				<caption class="gr-sr-only">${caption}</caption>
				${head}
				<tbody>
					${body}
				</tbody>
			</table>
		</div>
		${footnotes(panels)}`;
}

function picker(
	snapshot: Snapshot,
	state: State,
	toggle: (p: PanelSnapshot) => void,
): TemplateResult {
	const full = state.selected.length >= MAX_PANELS;
	const vendors = [...new Set(snapshot.panels.map((p) => p.source))];
	return html`<fieldset class="gr-box">
		<legend>Panels to compare (up to ${MAX_PANELS})</legend>
		${vendors.map(
			(v) => html`<fieldset class="gr-vendor">
				<legend class="gr-vendor-name">${VENDORS[v]}</legend>
				${snapshot.panels
					.filter((p) => p.source === v)
					.map((p) => {
						const checked = state.selected.includes(p);
						return html`<label class="gr-option">
							<input
								type="checkbox"
								.checked=${checked}
								?disabled=${!checked && full}
								@change=${() => toggle(p)}
							/>
							<span>${p.name} <span class="gr-meta">(${p.genes.length})</span></span>
						</label>`;
					})}
			</fieldset>`,
		)}
	</fieldset>`;
}

function presetPicker(state: State, update: (next: Partial<State>) => void) {
	const loaded = loadedPresets(state.genesText);
	const numbered = numberedSources(loaded);
	const toggle = (p: Preset) =>
		update({ genesText: togglePreset(state.genesText, p, PRESETS) });
	return html`<div class="gr-presets">
		<div class="gr-chips" role="group" aria-label="Gene presets">
			${PRESETS.map(
				(p) => html`<button
					type="button"
					class="gr-chip"
					aria-pressed=${loaded.includes(p) ? "true" : "false"}
					@click=${() => toggle(p)}
				>
					${p.name} <span class="gr-chip-count">${p.genes.length}</span>
				</button>`,
			)}
		</div>
		${
			loaded.length
				? html`<details class="gr-preset-sources gr-meta">
						<summary>
							Sources for loaded presets
							(${loaded.reduce((n, p) => n + p.sources.length, 0)})
						</summary>
						<ul>
						${loaded.map(
							(p) => html`<li>
								<strong>${p.name}:</strong>
								${p.sources.map(
									(src) =>
										html`<div>
											${numbered.includes(src) ? `[${numbered.indexOf(src) + 1}] ` : nothing}${
												src.url
													? html`<a href=${src.url} target="_blank" rel="noopener noreferrer"
													>${src.citation}<span aria-hidden="true"> ↗</span>${srOnly(
														" (opens in a new tab)",
													)}</a
												>`
													: src.citation
											}${src.genes ? ` · ${src.genes.length} genes` : nothing}
										</div>`,
								)}
								${
									p.sources.some((s) => s.genes)
										? nothing
										: html`<div>Genes not yet separated by source.</div>`
								}
							</li>`,
						)}
						</ul>
					</details>`
				: nothing
		}
	</div>`;
}

function geneBox(state: State, update: (next: Partial<State>) => void) {
	return html`<fieldset class="gr-box gr-genes-col">
		<legend><label for="gr-genes">Genes to check (optional)</label></legend>
		<textarea
			id="gr-genes"
			class="core-input gr-genes"
			rows="6"
			placeholder=${"BTK\nCYBB, MRE11A"}
			spellcheck="false"
			autocapitalize="characters"
			aria-describedby="gr-genes-help"
			.value=${state.genesText}
			@input=${(e: Event) =>
				update({ genesText: (e.target as HTMLTextAreaElement).value })}
		></textarea>
		<p id="gr-genes-help" class="gr-meta">
			One per line or comma-separated. Old names and aliases are matched.
		</p>
		${presetPicker(state, update)}
	</fieldset>`;
}

function browse(
	panels: PanelSnapshot[],
	state: State,
	update: (next: Partial<State>) => void,
): TemplateResult {
	const rows = buildRows(panels);
	const regions = buildRegions(
		rows,
		panels.map((p) => p.shortName),
	);
	const active = regions.find((r) => r.mask === state.region);
	const chip = (label: string, count: number, mask: number | null) =>
		html`<button
			type="button"
			class="gr-chip"
			aria-pressed=${(active?.mask ?? null) === mask ? "true" : "false"}
			?disabled=${count === 0}
			@click=${() => update({ region: mask })}
		>
			${label} <span class="gr-chip-count">${count}</span>
		</button>`;
	return html`${
		panels.length > 1
			? html`<div class="gr-chips" role="group" aria-label="Show genes">
					${chip("All", rows.length, null)}
					${regions.map((r) => chip(r.label, r.rows.length, r.mask))}
				</div>`
			: nothing
	}
	${table(
		panels,
		"Genes on the selected panels",
		header(panels),
		(active?.rows ?? rows).map((r) => geneRow(r, false)),
	)}`;
}

function app(
	snapshot: Snapshot,
	match: (input: string) => SymbolMatch,
	state: State,
	update: (next: Partial<State>) => void,
): TemplateResult {
	const panels = state.selected;
	const toggle = (p: PanelSnapshot) =>
		update({
			region: null,
			selected: panels.includes(p)
				? panels.filter((x) => x !== p)
				: // Keep snapshot order so columns are stable
					snapshot.panels.filter((x) => x === p || panels.includes(x)),
		});
	const inputs = parseGeneList(state.genesText);
	const oldest = panels
		.map((p) => day(p.verifiedOn))
		.sort()
		.at(0);
	const onCopy = (i: number, genes: string[]) => {
		const name = panels[i].shortName;
		// The clipboard API is missing outside secure contexts: that throws inside then(), so it lands in catch
		Promise.resolve()
			.then(() => navigator.clipboard.writeText(genes.join(", ")))
			.then(() =>
				update({
					copied: { i, ok: true },
					status: `Copied ${genes.length} ${genes.length === 1 ? "gene" : "genes"} missing from ${name}`,
				}),
			)
			.catch((e) => {
				console.error("Copy failed", e);
				update({
					copied: { i, ok: false },
					status: `Could not copy. The genes missing from ${name} are the rows with a dash in its column, plus any not on a panel in this tool.`,
				});
			});
	};
	const onPick = (from: string, to: string) =>
		update({ genesText: replaceToken(state.genesText, from, to) });

	let results: TemplateResult | typeof nothing = nothing;
	if (inputs.length) {
		const entries = matchList(inputs, match, panels);
		results = table(
			panels,
			"Your genes on the selected panels",
			header(panels, { entries, copied: state.copied, onCopy }),
			listRows(
				entries,
				panels.length,
				numberedSources(loadedPresets(state.genesText)),
				onPick,
			),
		);
	} else if (panels.length) {
		results = browse(panels, state, update);
	}

	return html`
		<p class="gr-sr-only" role="status">${state.status}</p>
		<div class="gr-setup">
			${picker(snapshot, state, toggle)} ${geneBox(state, update)}
		</div>
		${
			panels.length
				? html`<p class="gr-disclaimer" role="note">
						Gene lists last checked on ${oldest}. Confirm with the vendor before
						ordering.
					</p>`
				: html`<p class="gr-meta">Pick at least one panel to compare.</p>`
		}
		${results}
	`;
}

/** Selected panels and pasted genes live in the URL, so a comparison can be shared. */
function readUrl(snapshot: Snapshot): Pick<State, "selected" | "genesText"> {
	const params = new URLSearchParams(location.search);
	const slugs = (params.get("panels") ?? "").split(",");
	return {
		selected: snapshot.panels
			.filter((p) => slugs.includes(panelSlug(p)))
			.slice(0, MAX_PANELS),
		genesText: parseGeneList(params.get("genes") ?? "").join(", "),
	};
}

function writeUrl(state: State) {
	const params = new URLSearchParams(location.search);
	const set = (key: string, value: string) =>
		value ? params.set(key, value) : params.delete(key);
	set("panels", state.selected.map(panelSlug).join(","));
	set("genes", parseGeneList(state.genesText).join(","));
	const query = params.toString().replace(/%2C/g, ",");
	history.replaceState(
		null,
		"",
		`${location.pathname}${query ? `?${query}` : ""}${location.hash}`,
	);
}

async function init() {
	const mount = document.getElementById("genetics-reference-mount");
	if (!mount) return;

	// Never show a partial or stale comparison: a missing or invalid snapshot shows an error only
	let snapshot: Snapshot;
	try {
		const res = await fetch(SNAPSHOT_URL);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const parsed = SnapshotSchema.safeParse(await res.json());
		if (!parsed.success) throw parsed.error;
		snapshot = parsed.data;
	} catch (e) {
		console.error("Failed to load genetic panel data", e);
		mount.querySelector(".gr-skeleton")?.remove();
		render(
			html`<p class="gr-error" role="alert">
				The panel data could not be loaded. Please try again later, or check the
				vendor sites directly.
			</p>`,
			mount,
		);
		return;
	}

	const match = createMatcher(snapshot);
	let state: State = {
		...readUrl(snapshot),
		copied: null,
		status: "",
		region: null,
	};
	let urlTimer: ReturnType<typeof setTimeout> | undefined;
	const update = (next: Partial<State>) => {
		state = { ...state, copied: null, status: "", ...next };
		render(app(snapshot, match, state, update), mount);
		// After rendering, and once per burst of typing: Safari throws after ~100 replaceState calls in a short window
		clearTimeout(urlTimer);
		urlTimer = setTimeout(() => writeUrl(state), 300);
	};
	// lit-html appends on first render, so the static skeleton from the Zola template has to go first
	mount.querySelector(".gr-skeleton")?.remove();
	update({});
}

document.addEventListener("DOMContentLoaded", init);
