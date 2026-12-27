import { html, nothing, render } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { repeat } from "lit-html/directives/repeat.js";
import { page2Template } from "./handout";
import { inhalersTemplate } from "./inhalers";
import { buildPdf } from "./pdf";
import {
	addItem,
	addMaintenance,
	addStep,
	buildView,
	CUSTOM,
	canPair,
	canStopReliever,
	chartText,
	DURATIONS,
	type Duration,
	defaultDose,
	emptyPlan,
	hasCustomWording,
	type Item,
	icsLevels,
	increaseTarget,
	isIcsOnly,
	isListed,
	isSmart,
	isUsual,
	listedStep,
	MAX_TYPED_PUFFS,
	matchesPreset,
	newItem,
	offersSpiriva,
	type Plan,
	type PlanView,
	pairedIcs,
	parsePuffs,
	planFromPreset,
	planWarnings,
	productOf,
	puffsRange,
	relieverDose,
	relieverOf,
	removeItem,
	type Section,
	type Step,
	sectionOf,
	setAge,
	setOralSteroid,
	setSmart,
	settle,
	setYellow,
	smartCandidate,
	stepText,
	suggestAdd,
	suggestIncrease,
	toggleIncrease,
	updateItem,
	yellowSummary,
	type Zone,
} from "./plan";
import { resourcesTemplate } from "./resources";
import {
	type Age,
	type AsthmaData,
	FREQS,
	type Freq,
	type Preset,
} from "./schema";

declare const __VERSION_ASTHMA_TOOLKIT__: string;
declare const __COMMIT_HASH__: string;

const AGE_LABELS: Record<Age, string> = {
	"12plus": "12 and over",
	"6to11": "6 to 11",
	under6: "Under 6",
};
const TABS = [
	{ id: "plan", label: "Action plan" },
	{ id: "inhalers", label: "Inhalers" },
	{ id: "resources", label: "Resources" },
] as const;
type Tab = (typeof TABS)[number]["id"];
const LOWEST_AGE: Record<Age, number> = {
	"12plus": 12,
	"6to11": 6,
	under6: 1,
};

function mountApp(data: AsthmaData, mount: HTMLElement) {
	let tab: Tab = "plan";
	let query = "";
	let plan = emptyPlan("12plus");
	const past: Plan[] = [];
	const future: Plan[] = [];
	let message: { text: string; error?: boolean } | null = null;

	/** Why the current plan can't be printed, if it can't */
	let pdfProblem = "";
	const checkPdf = async () => {
		const checked = plan;
		let problem = "";
		if (checked.items.length) {
			// If the library can't load, Print says so
			const lib = await import("jspdf").catch(() => null);
			if (!lib || checked !== plan) return;
			try {
				buildPdf(lib.jsPDF, buildView(data, checked), data.handout, {
					date: "",
					footer: "",
				});
			} catch (e) {
				problem = e instanceof Error ? e.message : String(e);
			}
		}
		if (problem === pdfProblem) return;
		pdfProblem = problem;
		update();
	};

	const show = (text: string, error = false) => {
		message = { text, error };
		update();
	};
	const setPlan = (next: Plan) => {
		past.push(plan);
		future.length = 0;
		plan = settle(data, plan, next);
		message = null;
		update();
		checkPdf();
	};
	const step = (from: Plan[], to: Plan[]) => {
		const next = from.pop();
		if (!next) return;
		to.push(plan);
		plan = next;
		message = null;
		update();
		checkPdf();
	};
	const undo = () => step(past, future);
	const redo = () => step(future, past);

	// Text typed but not yet saved to the plan keeps the browser's own undo
	let typing = false;
	mount.addEventListener("input", (e) => {
		typing =
			e.target instanceof HTMLTextAreaElement ||
			(e.target instanceof HTMLInputElement && e.target.type === "text");
	});
	mount.addEventListener("change", () => {
		typing = false;
	});
	mount.addEventListener("focusout", () => {
		typing = false;
	});
	document.addEventListener("keydown", (e) => {
		if (tab !== "plan" || typing) return;
		if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
		if (e.key.toLowerCase() !== "z") return;
		e.preventDefault();
		if (e.shiftKey) redo();
		else undo();
	});

	const printPdf = async (plan: Plan) => {
		try {
			const { jsPDF } = await import("jspdf");
			const doc = buildPdf(jsPDF, buildView(data, plan), data.handout, {
				// en-CA gives the local date as YYYY-MM-DD
				date: new Date().toLocaleDateString("en-CA"),
				footer: `allergyguide.ca asthma toolkit v${__VERSION_ASTHMA_TOOLKIT__}-${__COMMIT_HASH__}. Review with your health care provider at every visit.`,
			});
			const url = URL.createObjectURL(doc.output("blob"));
			// Phones and popup blockers refuse the new tab: download instead
			if (!window.open(url, "_blank")) doc.save("asthma-action-plan.pdf");
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
		} catch (e) {
			console.error("Asthma action plan PDF failed", e);
			show(
				e instanceof Error ? e.message : "The PDF could not be created.",
				true,
			);
		}
	};

	const copyChart = async (plan: Plan) => {
		try {
			await navigator.clipboard.writeText(chartText(data, plan));
			show("Copied for chart.");
		} catch (e) {
			console.error("Copy for chart failed", e);
			show("Couldn't copy. Check the browser's clipboard permission.", true);
		}
	};

	/** "18+" when the labelled age is above the group's lowest age */
	const ageTag = (productIds: string[]) => {
		const min = Math.max(
			...productIds.map((id) => data.products[id]?.min_age ?? 0),
		);
		return min > LOWEST_AGE[plan.age]
			? html`<span class="at-age-tag" title="Approved for asthma from age ${min}">${min}+</span>`
			: nothing;
	};

	const presetButton = (preset: Preset) => html`<button
		type="button"
		class="at-preset"
		aria-pressed=${matchesPreset(plan, preset)}
		@click=${() => setPlan(planFromPreset(data, preset))}
	>
		<span class="at-preset-name">${preset.label} ${ageTag(preset.items.map((i) => i.product))}</span>
		<span class="at-meta">${preset.detail}</span>
	</button>`;

	/** The usual inhalers for the age group, then the rest under a dividing header. `selected` always stays listed. */
	const productOptions = (
		selected: string | null,
		only: (id: string) => boolean,
	) => {
		const listed = Object.entries(data.products).filter(
			([id]) => id === selected || only(id),
		);
		const rest = listed.filter(([, p]) => !isUsual(p, plan.age));
		const option = ([id, p]: (typeof listed)[number]) =>
			html`<option value=${id} ?selected=${id === selected}>${p.name} (${p.device})</option>`;
		return html`${listed.filter((entry) => !rest.includes(entry)).map(option)}
		${
			rest.length
				? html`<optgroup label=${plan.age !== "12plus" ? "Off-label or less common" : "Less common"}>
						${rest.map(option)}
					</optgroup>`
				: nothing
		}`;
	};

	/** Maintenance: anything with an ICS or LABA (Spiriva has its own checkbox from age 12). Reliever: SABA or a SMART inhaler, or a common ICS taken with it. */
	const fits = (id: string, section: Section) => {
		const p = data.products[id];
		return section === "maintenance"
			? p.classes.some((c) => c === "ICS" || c === "LABA") ||
					(plan.age !== "12plus" && p.classes.includes("LAMA"))
			: p.classes.includes("SABA") || p.smart || (isIcsOnly(p) && !p.rare);
	};

	/** A new inhaler starts at its own usual dose, except when swapping one paired ICS for another */
	const changeProduct = (plan: Plan, item: Item, product: string) =>
		updateItem(data, plan, item.id, {
			product,
			...(item.freq === "WITH RELIEVER"
				? {}
				: defaultDose(data, product, sectionOf(item), plan.age)),
		});

	type Dose = Pick<Item, "puffs" | "freq">;
	const doseBoxes = (
		name: string,
		dose: Dose,
		freqs: readonly Freq[],
		set: (change: Partial<Dose>) => void,
	) => {
		const current = dose.puffs[1] ? puffsRange(dose.puffs) : "";
		const setPuffs = (text: string) => {
			const puffs = parsePuffs(text);
			// The re-render puts the old dose back
			if (!puffs)
				return show(
					`Couldn't read "${text}" as puffs. Type 2 or 1-2 (up to ${MAX_TYPED_PUFFS}).`,
					true,
				);
			if (puffsRange(puffs) === current) return update();
			set({ puffs });
		};
		return html`<span class="at-dose">
			<input
				type="text"
				class="core-input at-puffs"
				autocomplete="off"
				aria-label="${name}: puffs, such as 2 or 1-2"
				.value=${live(current)}
				@focus=${(e: Event) => (e.target as HTMLInputElement).select()}
				@change=${(e: Event) => setPuffs((e.target as HTMLInputElement).value)}
			/>
			puffs
			<select
				class="core-input at-freq"
				aria-label="${name}: how often"
				.value=${live(dose.freq)}
				@change=${(e: Event) =>
					set({ freq: (e.target as HTMLSelectElement).value as Freq })}
			>
				${freqs.map(
					(f) =>
						html`<option value=${f} ?selected=${f === dose.freq}>${f}</option>`,
				)}
			</select>
		</span>`;
	};

	const itemRow = (plan: Plan, item: Item) => {
		const section = sectionOf(item);
		const product = productOf(data, item);
		const custom = item.product === CUSTOM;
		const paired = item.freq === "WITH RELIEVER";
		return html`<li class="at-item">
			${
				custom
					? html`<input
							type="text"
							class="core-input at-product"
							autocomplete="off"
							placeholder="Name and strength"
							aria-label="Custom inhaler name and strength"
							data-name-for=${item.id}
							.value=${live(item.name ?? "")}
							@change=${(e: Event) =>
								setPlan(
									updateItem(data, plan, item.id, {
										name: (e.target as HTMLInputElement).value.trim(),
									}),
								)}
						/>`
					: html`<select
				class="core-input at-product"
				aria-label="Inhaler"
				.value=${live(item.product)}
				@change=${(e: Event) =>
					setPlan(
						changeProduct(plan, item, (e.target as HTMLSelectElement).value),
					)}
			>
				${productOptions(item.product, (id) =>
					paired
						? isIcsOnly(data.products[id])
						: fits(id, section) &&
							(section === "maintenance" || !isIcsOnly(data.products[id])),
				)}
			</select>`
			}
			${doseBoxes(
				product.name,
				item,
				FREQS.filter(
					(f) =>
						f !== "QID" &&
						(paired && !custom
							? f === "WITH RELIEVER"
							: (custom || f !== "WITH RELIEVER") &&
								sectionOf({ ...item, freq: f }) === section),
				),
				(change) => setPlan(updateItem(data, plan, item.id, change)),
			)}
			${
				custom || product.device === "pMDI"
					? html`<label class="at-check"
							><input
								type="checkbox"
								.checked=${live(item.spacer)}
								@change=${() =>
									setPlan({
										...plan,
										items: plan.items.map((i) =>
											i.id === item.id ? { ...i, spacer: !i.spacer } : i,
										),
									})}
							/>
							AeroChamber</label
						>`
					: nothing
			}
			${ageTag([item.product])}
			<button
				type="button"
				class="at-remove"
				aria-label="Remove ${product.name}"
				@click=${() => setPlan(removeItem(plan, item.id))}
			>
				×
			</button>
		</li>`;
	};

	/** Checkbox that adds an inhaler to the plan, or takes it off again */
	const addOn = (
		plan: Plan,
		label: unknown,
		current: Item | undefined,
		make: () => Item,
	) => html`<label class="at-check"
		><input
			type="checkbox"
			.checked=${live(current !== undefined)}
			@change=${() => setPlan(current ? removeItem(plan, current.id) : addItem(plan, make()))}
		/>
		${label}</label
	>`;

	const addMenu = (plan: Plan, section: Section, label: string) => html`<select
		class="core-input at-add"
		aria-label=${label}
		.value=${live("")}
		@change=${(e: Event) => {
			const id = (e.target as HTMLSelectElement).value;
			const item = newItem(data, id, defaultDose(data, id, section, plan.age));
			setPlan(
				section === "maintenance"
					? addMaintenance(data, plan, item)
					: addItem(plan, item),
			);
			mount.querySelector<HTMLElement>(`[data-name-for="${item.id}"]`)?.focus();
		}}
	>
		<option value="">+ ${label}</option>
		${productOptions(null, (id) => fits(id, section))}
		<option value=${CUSTOM}>Other…</option>
	</select>`;

	const icsLevel = (plan: Plan) =>
		icsLevels(data, plan).map(
			(l) => html`<p class="at-level">
					Daily ICS, ${l.drug}: <strong>${l.level} dose</strong>${l.plusPrn ? " + PRN" : nothing}
					${l.placeholder ? html`<span class="at-placeholder">placeholder range</span>` : nothing}
				</p>`,
		);

	const sectionBox = (
		plan: Plan,
		section: Section,
		title: string,
		addOns: unknown,
	) => {
		const items = plan.items.filter((i) => sectionOf(i) === section);
		return html`<div class="at-section" role="group" aria-label=${title}>
			<h3>${title}</h3>
			${items.length ? nothing : html`<p class="at-meta">None</p>`}
			<ul class="at-items">
				${repeat(
					items,
					(i) => i.id,
					(i) => itemRow(plan, i),
				)}
			</ul>
			${section === "maintenance" ? icsLevel(plan) : nothing}
			<div class="at-addons">${addOns}</div>
		</div>`;
	};

	const YELLOW_SOURCE =
		"https://assets.allergyguide.ca/papers/asthma-kouri-2026.pdf";

	/** One yellow zone line: a checkbox, then its boxes once ticked or the suggested dose until then */
	const yellowLine = (
		key: "increase" | "add" | "reliever",
		label: unknown,
		on: boolean,
		toggle: (() => void) | null,
		body: unknown,
	) => html`<div class="at-line" data-line=${key}>
		<label class="at-check"
			><input
				type="checkbox"
				.checked=${live(on)}
				?disabled=${!toggle}
				@change=${toggle}
			/>
			<strong>${label}</strong></label
		>
		${body}
	</div>`;

	const durationMenu = (
		name: string,
		step: Step,
		set: (until: Duration) => void,
	) =>
		html`<select
			class="core-input at-until"
			aria-label="${name}: for how long"
			.value=${live(step.until)}
			@change=${(e: Event) => set((e.target as HTMLSelectElement).value as Duration)}
		>
			${DURATIONS.map(
				(d) =>
					html`<option value=${d} ?selected=${d === step.until}>${d === "until better" ? d : `x ${d}`}</option>`,
			)}
		</select>`;

	const yellowLines = (plan: Plan) => {
		const { increase, add, reliever } = plan.yellow;
		const listed = listedStep(data, plan);
		const listedTag = (step: Step | null) =>
			step && isListed(data, plan, step)
				? html`<span class="at-age-tag" title="The source covers adults only">18+</span>
						${listed?.off_label ? html`<span class="at-meta">· off-label dose</span>` : nothing}`
				: nothing;
		const hint = (step: Step) => html`<p class="at-meta">
			${stepText(data, plan, step)} ${listedTag(step)}
		</p>`;

		const target = increaseTarget(data, plan);
		const suggested = suggestIncrease(data, plan);
		const increaseLine = () => {
			if (!target || !suggested) return nothing;
			const { name } = productOf(data, target);
			const to = increase ?? suggested;
			const set = (change: Partial<Step>) =>
				increase &&
				setPlan(setYellow(plan, { increase: { ...increase, ...change } }));
			return yellowLine(
				"increase",
				sectionOf(target) === "reliever"
					? `Take ${name} regularly`
					: to.product === target.product
						? `Increase ${name}`
						: `Switch ${name} to ${data.products[to.product].name}`,
				!!increase,
				() => {
					setPlan(toggleIncrease(data, plan));
					// Straight to the box when there is no dose to suggest
					if (!increase && !suggested.puffs[1])
						mount
							.querySelector<HTMLElement>('[data-line="increase"] .at-puffs')
							?.focus();
				},
				increase
					? html`<div class="at-line-body">
							${doseBoxes(`Increased ${name}`, increase, ["OD", "BID", "QID"], set)}
							${durationMenu(`Increased ${name}`, increase, (until) => set({ until }))}
							${listedTag(increase)}
						</div>`
					: hint(suggested),
			);
		};

		const suggestedAdd = suggestAdd(data, plan);
		const setAdd = (step: Step | null) =>
			setPlan(setYellow(plan, { add: step }));
		const addLine = () => {
			const shown = add ?? suggestedAdd;
			const { name } = data.products[shown.product];
			const isNew = !plan.items.some((i) => i.product === shown.product);
			// Reminder that it needs its own prescription
			const newTag = isNew
				? html`<span class="at-meta">· new inhaler</span>`
				: nothing;
			return yellowLine(
				"add",
				"Add a controller",
				!!add,
				() => setAdd(add ? null : suggestedAdd),
				add
					? html`<div class="at-line-body">
							<select
								class="core-input at-product"
								aria-label="Added inhaler"
								.value=${live(add.product)}
								@change=${(e: Event) =>
									setAdd(
										addStep(data, plan, (e.target as HTMLSelectElement).value),
									)}
							>
								${productOptions(add.product, (id) => !data.products[id].classes.includes("SABA"))}
							</select>
							${doseBoxes(
								`Added ${name}`,
								add,
								canPair(data, plan, add.product)
									? ["WITH RELIEVER", "OD", "BID"]
									: ["OD", "BID"],
								(change) => setAdd({ ...add, ...change }),
							)}
							${durationMenu(`Added ${name}`, add, (until) => setAdd({ ...add, until }))}
							${listedTag(add)} ${newTag}
						</div>`
					: html`<p class="at-meta">
							${stepText(data, plan, suggestedAdd)} ${listedTag(suggestedAdd)} ${newTag}
						</p>`,
			);
		};

		const current = relieverOf(plan);
		const relieverLine = () => {
			if (!current) return nothing;
			const { name } = productOf(data, current);
			const off = reliever === "off";
			const dose = reliever && !off ? reliever : relieverDose(current);
			return yellowLine(
				"reliever",
				`Reliever: ${name}`,
				!off,
				canStopReliever(data, plan)
					? () => setPlan(setYellow(plan, { reliever: off ? null : "off" }))
					: null,
				off
					? html`<p class="at-meta">No extra puffs on top of the increased dose</p>`
					: html`<div class="at-line-body">
							${doseBoxes(
								`Yellow zone ${name}`,
								dose,
								FREQS.filter((f) => f.endsWith("PRN")),
								(change) =>
									setPlan(
										setYellow(plan, { reliever: { ...dose, ...change } }),
									),
							)}
						</div>`,
			);
		};

		return html`<div class="at-section" role="group" aria-label="Inhalers in the yellow zone">
			<h3>Inhalers</h3>
			${increaseLine()} ${addLine()} ${relieverLine()}
			${
				listed
					? html`<p class="at-meta">
							18+ doses from
							<a href=${YELLOW_SOURCE} target="_blank" rel="noopener noreferrer">Kouri et al., CJRCCSM 2026</a>
							(CC BY-NC)
						</p>`
					: nothing
			}
		</div>`;
	};

	const oralBox = (plan: Plan) => {
		const oral = plan.oralSteroid;
		const oralInput = (key: "start" | "dose", label: string) =>
			html`<label class="at-oral"
				>${label}
				<input
					type="text"
					class="core-input"
					autocomplete="off"
					.value=${live(oral?.[key] ?? "")}
					@change=${(e: Event) => {
						// The handout adds the comma and full stop itself
						const text = (e.target as HTMLInputElement).value
							.trim()
							.replace(/[.,]+$/, "");
						// Left empty, the re-render puts the old wording back
						if (!oral || !text) return update();
						setPlan({
							...plan,
							oralSteroid: { ...oral, [key]: text },
						});
					}}
			/></label>`;
		return html`<div class="at-section" role="group" aria-label="Oral steroid at home">
			<h3>Oral steroid at home</h3>
			<div class="at-addons">
				<button
					type="button"
					class="at-preset"
					aria-pressed=${oral === null}
					@click=${() => oral && setPlan(setOralSteroid(plan, null))}
				>
					None
				</button>
				${data.oral_steroids
					.filter((s) => s.age === plan.age)
					.map(
						(s) => html`<button
							type="button"
							class="at-preset"
							aria-pressed=${oral?.label === s.label}
							@click=${() => oral?.label !== s.label && setPlan(setOralSteroid(plan, s))}
						>
							${s.label}
						</button>`,
					)}
			</div>
			${oral ? html`${oralInput("start", "When to start")}${oralInput("dose", "Start…")}` : nothing}
		</div>`;
	};

	const greenBox = (plan: Plan) => {
		const ics = pairedIcs(data, plan);
		const reliever = relieverOf(plan);
		const onVentolin =
			reliever && productOf(data, reliever).classes.includes("SABA");
		const paired = plan.items.find((i) => i.freq === "WITH RELIEVER");
		const candidate = smartCandidate(data, plan);
		const smart = isSmart(data, plan);
		const swapTo =
			paired && productOf(data, paired).brand === "Alvesco"
				? "flovent_125"
				: "alvesco_200";
		return html`<div class="at-presets" role="group" aria-label="Regimens">
				${data.presets.filter((p) => p.age === plan.age).map(presetButton)}
			</div>
			${sectionBox(
				plan,
				"maintenance",
				"Maintenance",
				html`${
					offersSpiriva(data, plan)
						? addOn(
								plan,
								html`Add Spiriva ${ageTag(["spiriva"])}`,
								plan.items.find((i) => i.product === "spiriva"),
								() => newItem(data, "spiriva"),
							)
						: nothing
				}
				${addMenu(plan, "maintenance", "Add maintenance")}`,
			)}
			${sectionBox(
				plan,
				"reliever",
				"Reliever / rescue",
				html`${
					candidate
						? html`<label class="at-check"
								><input
									type="checkbox"
									.checked=${live(smart)}
									@change=${() => setPlan(setSmart(data, plan, !smart))}
								/>
								SMART (${data.products[candidate.product].brand} as reliever)</label
							>`
						: nothing
				}
				${
					onVentolin || paired
						? addOn(plan, "Ventolin + ICS together", paired, () =>
								newItem(
									data,
									ics,
									defaultDose(data, ics, "reliever", plan.age),
								),
							)
						: nothing
				}
				${
					paired
						? html`<button
								type="button"
								class="core-btn core-btn-secondary at-small"
								@click=${() => setPlan(changeProduct(plan, paired, swapTo))}
							>
								Swap to ${data.products[swapTo].name}
							</button>`
						: nothing
				}
				${addMenu(plan, "reliever", "Add reliever")}`,
			)}`;
	};

	const column = (
		key: "green" | "yellow" | "red",
		title: string,
		subtitle: string,
		body: unknown,
	) => html`<section class="at-col at-col-${key}" aria-label=${title}>
		<div class="at-zone-title">
			<h2>${title}</h2>
			<p>${subtitle}</p>
		</div>
		<div class="at-col-body">${body}</div>
	</section>`;

	const yellowBox = (plan: Plan) => html`${yellowLines(plan)} ${oralBox(plan)}
		<div class="at-section">
			<h3>In the yellow zone</h3>
			<ul class="at-summary">
				${yellowSummary(data, plan).map(
					(y) =>
						html`<li>${y.changed ? html`<strong>${y.text}</strong>` : y.text}</li>`,
				)}
				${plan.oralSteroid ? html`<li><strong>${plan.oralSteroid.dose}</strong></li>` : nothing}
			</ul>
		</div>`;

	const redBox = (plan: Plan) => {
		const item = relieverOf(plan);
		const reliever = item && productOf(data, item);
		const dose = reliever?.red_zone;
		return html`<p>
				${reliever?.brand ?? "Reliever"}${dose ? ` ${puffsRange(dose.puffs)} puffs${dose.every ? ` every ${dose.every} PRN` : ""}` : ""}
			</p>
			<p>911 or emergency department</p>`;
	};

	const checks = (plan: Plan) => {
		const warnings = [pdfProblem, ...planWarnings(data, plan)].filter(Boolean);
		return warnings.length
			? html`<ul class="at-warnings" role="status">
					${warnings.map((w) => html`<li>${w}</li>`)}
				</ul>`
			: nothing;
	};

	/** One zone as printed. Doses follow the columns above; only the general wording can be edited. */
	const zoneCard = (
		key: "green" | "yellow" | "red",
		zone: Zone,
		labels: PlanView["labels"],
	) => {
		const locked = zone.locked.split("\n").filter(Boolean);
		return html`<section class="at-zone at-zone-${key}">
			<div class="at-zone-title">
				<h3>${zone.title}</h3>
				<p>${zone.subtitle}</p>
			</div>
			<div class="at-zone-body">
				<h4>${labels.feel}</h4>
				<ul>
					${zone.symptoms.map((s) => html`<li>${s}</li>`)}
				</ul>
				${
					zone.groups.length
						? html`<h4>${labels.take}</h4>
							<table>
								<thead>
									<tr>
										<th scope="col">Medication</th>
										<th scope="col">How much</th>
										<th scope="col">When</th>
									</tr>
								</thead>
								${zone.groups.map(
									(g) => html`<tbody>
										<tr class="at-group">
											<th colspan="3" scope="rowgroup">${g.title}</th>
										</tr>
										${g.rows.map(
											(r) => html`<tr>
												<td>
													<strong>${r.name}</strong>
													<em class="at-generic">${r.generic}</em>
													${r.spacer ? labels.spacer : nothing}
												</td>
												<td>${r.howMuch}</td>
												<td>${r.when}</td>
											</tr>`,
										)}
									</tbody>`,
								)}
							</table>`
						: nothing
				}
				<h4>${labels.do}</h4>
				${
					key === "red"
						? html`<ol>
									${locked.map((l) => html`<li>${l}</li>`)}
								</ol>
								<p><strong>${zone.after}</strong></p>`
						: html`<ul>
									${locked.map((l) => html`<li>${l}</li>`)}
								</ul>
								<textarea
									rows="3"
									aria-label="Wording you can edit (${key} zone)"
									.value=${live(zone.editable)}
									@change=${(e: Event) =>
										setPlan({
											...plan,
											instructions: {
												...plan.instructions,
												[key]: (e.target as HTMLTextAreaElement).value.trim(),
											},
										})}
								></textarea>`
				}
			</div>
		</section>`;
	};

	const printButton = (empty: boolean) => html`<button
		type="button"
		class="core-btn core-btn-primary"
		?disabled=${empty}
		@click=${() => printPdf(plan)}
	>
		Print PDF
	</button>`;

	const preview = (plan: Plan) => {
		const view = buildView(data, plan);
		return html`<section class="at-preview" aria-label="Handout preview">
			<h2>
				Handout preview
				${hasCustomWording(plan) ? html`<span class="at-age-tag">edited</span>` : nothing}
			</h2>
			<p class="at-meta">Click the dashed boxes to edit or add wording, one point per line. Doses follow your choices above.</p>
			<div class="at-sheet">
				<p class="at-sheet-title">${view.labels.title}</p>
				<div class="at-zones">
					${zoneCard("green", view.green, view.labels)} ${zoneCard("yellow", view.yellow, view.labels)}
					${zoneCard("red", view.red, view.labels)}
				</div>
			</div>
			${page2Template(data.handout)}
			<div class="at-actions">${printButton(false)}</div>
		</section>`;
	};

	/** WAI-ARIA tabs: arrow, Home and End keys move and activate, as in the OFC index */
	const select = (id: Tab, focus = false) => {
		tab = id;
		update();
		if (focus) document.getElementById(`at-tab-${id}`)?.focus();
	};
	const tabBar = () => {
		const onKeydown = (e: KeyboardEvent) => {
			const i = TABS.findIndex((t) => t.id === tab);
			const next = {
				ArrowRight: (i + 1) % TABS.length,
				ArrowLeft: (i - 1 + TABS.length) % TABS.length,
				Home: 0,
				End: TABS.length - 1,
			}[e.key];
			if (next === undefined) return;
			e.preventDefault();
			select(TABS[next].id, true);
		};
		return html`<div class="at-tabs" role="tablist" aria-label="Asthma toolkit sections" @keydown=${onKeydown}>
			${TABS.map(
				(t) => html`<button
					type="button"
					role="tab"
					id="at-tab-${t.id}"
					aria-selected=${t.id === tab}
					aria-controls="at-panel"
					tabindex=${t.id === tab ? "0" : "-1"}
					@click=${() => select(t.id)}
				>
					${t.label}
				</button>`,
			)}
		</div>`;
	};

	const ageSwitch =
		() => html`<div class="at-ages" role="group" aria-label="Patient age">
		${(Object.keys(AGE_LABELS) as Age[]).map(
			(a) => html`<button
				type="button"
				aria-pressed=${a === plan.age}
				@click=${() => a !== plan.age && setPlan(setAge(plan, a))}
			>
				${AGE_LABELS[a]}
			</button>`,
		)}
	</div>`;

	const inhalersTab = () =>
		inhalersTemplate(data, {
			query,
			onQuery: (q) => {
				query = q;
				update();
			},
		});

	const planTab = () => {
		const empty = plan.items.length === 0;
		const later = html`<p class="at-meta">Pick a regimen or add an inhaler first.</p>`;
		return html`<div class="at-topbar">
				${ageSwitch()}
				<div class="at-history">
					<button
						type="button"
						class="core-btn core-btn-ghost at-small"
						title="Undo (Ctrl/Cmd+Z)"
						?disabled=${past.length === 0}
						@click=${undo}
					>
						Undo
					</button>
					<button
						type="button"
						class="core-btn core-btn-ghost at-small"
						title="Redo (Ctrl/Cmd+Shift+Z)"
						?disabled=${future.length === 0}
						@click=${redo}
					>
						Redo
					</button>
					<button
						type="button"
						class="core-btn core-btn-ghost at-small"
						title="Clear the plan. Undo brings it back."
						?disabled=${JSON.stringify(plan) === JSON.stringify(emptyPlan(plan.age))}
						@click=${() => setPlan(emptyPlan(plan.age))}
					>
						Reset
					</button>
				</div>
			</div>

			<div class="at-cols">
				${column("green", "Green zone", "Usual treatment", greenBox(plan))}
				${column("yellow", "Yellow zone", "If worse", empty ? later : yellowBox(plan))}
				<div class="at-side">
					${column("red", "Red zone", "Emergency", empty ? later : redBox(plan))}
					${empty ? nothing : checks(plan)}
					<div class="at-actions">
						${printButton(empty)}
						<button type="button" class="core-btn core-btn-secondary" ?disabled=${empty} @click=${() => copyChart(plan)}>
							Copy for chart
						</button>
					</div>
					<p class=${message?.error ? "at-error" : "at-meta"} role="status">${message?.text}</p>
				</div>
			</div>
			${empty ? nothing : preview(plan)}`;
	};

	function update() {
		render(
			html`${tabBar()}
				<div id="at-panel" role="tabpanel" aria-labelledby="at-tab-${tab}">
					${tab === "plan" ? planTab() : tab === "inhalers" ? inhalersTab() : resourcesTemplate(data.resources)}
				</div>`,
			mount,
		);
	}
	update();
}

async function init() {
	const mount = document.getElementById("asthma-toolkit-mount");
	if (!mount) return;
	try {
		const res = await fetch("/toml/asthma.json");
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		// Validated by zod at build time (build-asthma.mts)
		const data: AsthmaData = await res.json();
		mount.replaceChildren();
		mountApp(data, mount);
	} catch (e) {
		console.error("Asthma toolkit failed to load", e);
		// Plain DOM: lit can't render into a mount it already owns once its nodes are cleared
		const error = document.createElement("p");
		error.setAttribute("role", "alert");
		error.textContent =
			"The asthma toolkit could not be loaded. Reload the page to try again.";
		mount.replaceChildren(error);
	}
}

document.addEventListener("DOMContentLoaded", init);
