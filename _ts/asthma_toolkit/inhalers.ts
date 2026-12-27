import { html, nothing, type TemplateResult } from "lit-html";
import { puffsRange } from "./plan";
import {
	AGES,
	type Age,
	type AsthmaData,
	type IcsRange,
	icsRange,
	type Product,
} from "./schema";

/** Table sections by drug class, in this order. A class mix not listed here comes last, under its own name. */
const TITLES: Record<string, string> = {
	SABA: "Relievers (SABA)",
	ICS: "Inhaled steroids (ICS)",
	"ICS/LABA": "ICS/LABA",
	"ICS/LABA/LAMA": "Triple therapy (ICS/LAMA/LABA)",
	LAMA: "LAMA",
};
const typeOf = (p: Product) => [...p.classes].sort().join("/");

type Entry = [id: string, product: Product];

/** Products matching every word typed, grouped by class, then by brand with its strengths together. */
export function inhalerGroups(data: AsthmaData, query: string) {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const groups = new Map<string, Map<string, Entry[]>>(
		Object.keys(TITLES).map((type) => [type, new Map()]),
	);
	for (const entry of Object.entries(data.products)) {
		const p = entry[1];
		const type = typeOf(p);
		const text =
			`${p.name} ${p.generic} ${p.device} ${TITLES[type] ?? type}`.toLowerCase();
		if (!words.every((w) => text.includes(w))) continue;
		const brands = groups.get(type) ?? new Map<string, Entry[]>();
		groups.set(type, brands);
		brands.set(p.brand, [...(brands.get(p.brand) ?? []), entry]);
	}
	return [...groups]
		.filter(([, brands]) => brands.size)
		.map(([type, brands]) => ({
			title: TITLES[type] ?? type,
			brands: [...brands.values()].map((entries) =>
				entries.sort(([, a], [, b]) => a.mcg - b.mcg),
			),
		}));
}

/** "low / medium / high" in mcg/day */
function rangeText(r: IcsRange): string {
	const { low_min, low_max, medium_max = 0, text } = r;
	if (text) return text;
	if (low_max === undefined)
		return `${low_min}-${medium_max} low to medium, >${medium_max} high`;
	const low =
		low_min === undefined
			? `≤${low_max}`
			: low_min === low_max
				? low_max
				: `${low_min}-${low_max}`;
	return `${low} / ${low_max + 1}-${medium_max} / >${medium_max}`;
}

/** CTS and GINA side by side, from the same numbers the tool uses */
function comparison(data: AsthmaData): TemplateResult {
	const cell = (r?: IcsRange) => html`<td>
		${r ? rangeText(r) : "–"}
		${r?.note ? html`<span class="at-meta">${r.note}</span>` : nothing}
	</td>`;
	const section = (title: string, age: Age) => html`<tbody>
			<tr class="at-table-group"><th colspan="3" scope="colgroup">${title}</th></tr>
		</tbody>
		<tbody>
			${Object.entries(data.ics_doses).map(([name, ages]) => {
				const { cts, gina } = ages[age] ?? {};
				if (!cts && !gina) return nothing;
				const brands = new Set(
					Object.values(data.products)
						.filter(
							(p) =>
								(p.ics_dose ?? p.drug) === name &&
								p.classes.includes("ICS") &&
								!p.ics_placeholder,
						)
						.map((p) => p.brand),
				);
				return html`<tr>
					<th scope="row">
						${name.replace(/ \(.*/, "")}
						<span class="at-meta">${[...brands].join(", ")}</span>
					</th>
					${cell(cts)}${cell(gina)}
				</tr>`;
			})}
		</tbody>`;
	return html`<details class="at-compare">
		<summary>Compare ICS dose ranges: CTS and GINA</summary>
		<p class="at-meta">
			Low / medium / high, in mcg/day. This tool uses CTS, or GINA where CTS gives no range. Atectura, Enerzair and Trelegy are in neither table, so they use other sources and are not listed here. Approved doses are for the steroid-only inhaler, not combinations such as Symbicort. Sources:
			<a href="https://doi.org/10.1080/24745332.2021.1945887" target="_blank" rel="noopener noreferrer">CTS 2021 guideline update</a>, Table 8;
			<a href="https://ginasthma.org/reports/" target="_blank" rel="noopener noreferrer">GINA 2026</a>, Box 4-2 (ages 6 and over) and Box 11-3 (5 and younger).
		</p>
		<div class="at-table" role="region" aria-label="ICS dose ranges" tabindex="0">
			<table>
				<thead>
					<tr>
						<th scope="col">Inhaled steroid</th>
						<th scope="col">CTS 2021</th>
						<th scope="col">GINA 2026</th>
					</tr>
				</thead>
				${section("12 and over", "12plus")}${section("Ages 6-11", "6to11")}${section("Ages 1-5", "under6")}
			</table>
		</div>
	</details>`;
}

export function inhalersTemplate(
	data: AsthmaData,
	{
		query,
		onQuery,
	}: {
		query: string;
		onQuery: (query: string) => void;
	},
): TemplateResult {
	/** One cell for neighbouring strengths that share a value; nothing where the cell above covers this row */
	const merged = (
		brand: Entry[],
		i: number,
		value: (p: Product) => string,
		cell: (p: Product) => unknown = value,
	) => {
		const values = brand.map(([, p]) => value(p));
		if (i > 0 && values[i] === values[i - 1]) return nothing;
		const end = values.findIndex((v, n) => n > i && v !== values[i]);
		return html`<td rowspan=${(end < 0 ? values.length : end) - i}>${cell(brand[i][1])}</td>`;
	};

	const cutoffs = (p: Product, age: Age) => {
		const r = icsRange(data, p, age);
		return r && rangeText(r);
	};
	const cutoffCell = (p: Product) => {
		const [adult, child, preschool] = AGES.map((age) => cutoffs(p, age));
		return html`${adult ?? "–"}
		${child && child !== adult ? html`<span class="at-meta">6 to 11: ${child}</span>` : nothing}
		${preschool ? html`<span class="at-meta">Under 6: ${preschool}</span>` : nothing}`;
	};

	const row = ([, p]: Entry, i: number, brand: Entry[]) => html`<tr>
		${
			i === 0
				? html`<th scope="rowgroup" rowspan=${brand.length}>
						${p.brand}
						<span class="at-meta">${p.generic}</span>
					</th>`
				: nothing
		}
		${merged(brand, i, (p) => p.device)}
		<td>${p.name.replace(p.brand, "").trim()}</td>
		<td>
			${puffsRange(p.default.puffs)} ${p.default.freq}
			${p.default_6to11 ? html`<span class="at-meta">6 to 11: ${puffsRange(p.default_6to11.puffs)} ${p.default_6to11.freq}</span>` : nothing}
			${p.default_under6 ? html`<span class="at-meta">Under 6: ${puffsRange(p.default_under6.puffs)} ${p.default_under6.freq}</span>` : nothing}
		</td>
		${merged(brand, i, (p) => AGES.map((age) => cutoffs(p, age)).join("|"), cutoffCell)}
		${merged(brand, i, (p) => (p.min_age ? `${p.min_age}+` : "Any"))}
	</tr>`;

	const groups = inhalerGroups(data, query);
	const unconfirmed = new Set(
		Object.values(data.products)
			.filter((p) => p.ics_placeholder)
			.map((p) => p.brand),
	);
	return html`<div class="at-inhalers">
		<input
			type="search"
			class="core-input"
			placeholder="Search by name, drug, class or device"
			aria-label="Search inhalers"
			.value=${query}
			@input=${(e: Event) => onQuery((e.target as HTMLInputElement).value)}
		/>
		<p class="at-meta">
			${unconfirmed.size ? html`ICS cut-offs for ${[...unconfirmed].join(", ")} are <strong>placeholders</strong>.` : nothing}
			Low, medium and high ICS doses vary by country and guideline, and are not equivalent between steroids.
			For coverage and cost, see
			<a href="https://www.inhalerguide.ca/" target="_blank" rel="noopener noreferrer">Inhaler Guide</a>.
		</p>
		${comparison(data)}
		${
			groups.length
				? html`<div class="at-table" role="region" aria-label="Inhalers" tabindex="0">
						<table>
							<thead>
								<tr>
									<th scope="col">Inhaler</th>
									<th scope="col">Device</th>
									<th scope="col">Strength (mcg)</th>
									<th scope="col">Default dose</th>
									<th scope="col">ICS low / medium / high (mcg/day)</th>
									<th scope="col">Approved age</th>
								</tr>
							</thead>
							${groups.map(
								(g) => html`<tbody>
										<tr class="at-table-group"><th colspan="6" scope="colgroup">${g.title}</th></tr>
									</tbody>
									${g.brands.map((b) => html`<tbody>${b.map(row)}</tbody>`)}`,
							)}
						</table>
					</div>`
				: html`<p role="status">No inhaler matches "${query}".</p>`
		}
	</div>`;
}
