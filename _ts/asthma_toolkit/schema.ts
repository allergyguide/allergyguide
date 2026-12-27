import { z } from "zod";

export const AGES = ["12plus", "6to11", "under6"] as const;
export type Age = (typeof AGES)[number];
const AgeEnum = z.enum(AGES);

/** An inhaler approved only from this age or later is off-label for the whole group */
export const OFF_LABEL_FROM: Record<Age, number> = {
	"12plus": Number.POSITIVE_INFINITY,
	"6to11": 12,
	under6: 6,
};

/** Clinician shorthand, shown as is in the editor. "WITH RELIEVER" is an ICS taken each time the reliever is used. */
export const FREQS = [
	"OD",
	"BID",
	/** Yellow zone increases only: not offered in the editor */
	"QID",
	"OD PRN",
	"BID PRN",
	"PRN",
	"Q4H PRN",
	"Q4-6H PRN",
	"PRE-EXERCISE",
	"WITH RELIEVER",
] as const;
export type Freq = (typeof FREQS)[number];

export const MAX_PUFFS = 12;

const Puffs = z
	.tuple([
		z.number().int().min(1).max(MAX_PUFFS),
		z.number().int().min(1).max(MAX_PUFFS),
	])
	.refine(([min, max]) => min <= max, "First number must not be the larger");

const DoseSchema = z.strictObject({ puffs: Puffs, freq: z.enum(FREQS) });

/** One source's low / medium / high for a steroid, in mcg/day. Without `medium_max` it is display text only. */
const IcsRangeSchema = z
	.strictObject({
		low_min: z.number().positive().optional(),
		/** Left out when the source doesn't separate low from medium */
		low_max: z.number().positive().optional(),
		medium_max: z.number().positive().optional(),
		text: z.string().optional(),
		/** Shown under the numbers in the comparison, such as the highest approved dose */
		note: z.string().optional(),
		source: z.string().optional(),
	})
	.refine((r) => r.medium_max || r.text, "Needs medium_max or text")
	.refine(
		(r) =>
			r.low_max === undefined ||
			(r.medium_max !== undefined && r.low_max <= r.medium_max),
		"low_max needs a medium_max that isn't smaller",
	);
export type IcsRange = z.infer<typeof IcsRangeSchema>;

const IcsDoseSchema = z.partialRecord(
	AgeEnum,
	z.strictObject({
		cts: IcsRangeSchema.optional(),
		gina: IcsRangeSchema.optional(),
		other: IcsRangeSchema.optional(),
	}),
);

const ProductSchema = z.strictObject({
	brand: z.string(),
	name: z.string(),
	generic: z.string(),
	/** Printed after the name, for patients who know their inhalers by colour */
	colour: z.string().min(1).optional(),
	/** Products sharing a drug are added up for the ICS level */
	drug: z.string(),
	classes: z.array(z.enum(["SABA", "ICS", "LABA", "LAMA"])).min(1),
	device: z.enum(["pMDI", "DPI", "SMI"]),
	mcg: z.number().positive(),
	min_age: z.number().int().optional(),
	/** Can be both the maintenance and the reliever inhaler (formoterol combinations) */
	smart: z.boolean().default(false),
	/** Listed below the dividing header in the menus */
	rare: z.boolean().default(false),
	default: DoseSchema,
	/** Starting doses for the younger groups, where they differ from `default` */
	default_6to11: DoseSchema.optional(),
	default_under6: DoseSchema.optional(),
	/** Reliever dose printed in the red zone. Without one, the red zone names the inhaler only. */
	red_zone: z
		.strictObject({
			puffs: Puffs,
			/** Repeat interval while waiting for help. Without one, the dose is taken once. */
			every: z.string().optional(),
		})
		.optional(),
	/** Most puffs in one day, maintenance and as needed together */
	max_puffs_day: z
		.partialRecord(AgeEnum, z.number().int().positive())
		.default({}),
	/** Entry in `ics_doses`, when it isn't the same as `drug` */
	ics_dose: z.string().optional(),
	/** Its low / medium / high cut-offs are not confirmed yet */
	ics_placeholder: z.boolean().default(false),
});
export type Product = z.infer<typeof ProductSchema>;

const PresetSchema = z.strictObject({
	id: z.string(),
	age: AgeEnum,
	label: z.string(),
	detail: z.string(),
	items: z.array(DoseSchema.extend({ product: z.string() })).min(1),
});
export type Preset = z.infer<typeof PresetSchema>;

/** Yellow zone increase for one exact maintenance dose, adults only */
const IncreaseSchema = z.strictObject({
	product: z.string(),
	puffs: z.number().int().min(1).max(MAX_PUFFS),
	freq: z.enum(["OD", "BID"]),
	/** For this inhaler used as SMART, rather than with a SABA */
	smart: z.boolean().default(false),
	to: z.strictObject({
		product: z.string(),
		puffs: z.number().int().min(1).max(MAX_PUFFS),
		freq: z.enum(["OD", "BID", "QID"]),
	}),
	/** `to` is taken on top of the usual dose instead of replacing it */
	add: z.boolean().default(false),
	off_label: z.boolean().default(false),
});
export type Increase = z.infer<typeof IncreaseSchema>;

const OralSteroidSchema = z.strictObject({
	age: AgeEnum,
	label: z.string(),
	/** Patient wording that follows "start". "____" or a per-kg dose warns until it is typed over. */
	dose: z.string().min(1),
});
export type OralSteroid = z.infer<typeof OralSteroidSchema>;

const HandoutSectionSchema = z.strictObject({
	column: z.union([z.literal(1), z.literal(2), z.literal(3)]),
	title: z.string().min(1),
	points: z.array(z.string().min(1)).min(1),
	/** Boxes to tick instead of bullets */
	checklist: z.boolean().default(false),
	/** Link printed as a QR code under the section */
	qr: z.url({ protocol: /^https$/ }).optional(),
});
export type HandoutSection = z.infer<typeof HandoutSectionSchema>;

const ResourceSectionSchema = z.strictObject({
	title: z.string(),
	points: z.array(z.string()).default([]),
	links: z
		.array(
			z.strictObject({
				title: z.string(),
				url: z.url({ protocol: /^https$/ }),
				note: z.string(),
			}),
		)
		.default([]),
});
export type ResourceSection = z.infer<typeof ResourceSectionSchema>;

/** The range the tool uses for an inhaler: CTS, then GINA, then another named source */
export function icsRange(
	data: { ics_doses: Record<string, z.infer<typeof IcsDoseSchema>> },
	product: Product,
	age: Age,
) {
	if (!product.classes.includes("ICS")) return undefined;
	const by = data.ics_doses[product.ics_dose ?? product.drug]?.[age];
	for (const r of [by?.cts, by?.gina, by?.other])
		if (r?.medium_max) return { ...r, medium_max: r.medium_max };
	return undefined;
}

export const AsthmaDataSchema = z
	.strictObject({
		/** By steroid. The one source for every low / medium / high in the tool */
		ics_doses: z.record(z.string(), IcsDoseSchema),
		products: z.record(z.string(), ProductSchema),
		presets: z.array(PresetSchema),
		yellow_increases: z.array(IncreaseSchema),
		oral_steroids: z.array(OralSteroidSchema),
		/** The Resources tab, in order */
		resources: z.array(ResourceSectionSchema),
		/** Page 2 of the handout */
		handout: z.array(HandoutSectionSchema),
	})
	.superRefine((data, ctx) => {
		const ids = new Set<string>();
		for (const preset of data.presets) {
			const fail = (message: string) =>
				ctx.addIssue({ code: "custom", path: ["presets", preset.id], message });
			if (ids.has(preset.id)) fail("Duplicate preset id");
			ids.add(preset.id);
			for (const { product: id } of preset.items) {
				const product = data.products[id];
				if (!product) fail(`Unknown product "${id}"`);
				else if (
					product.classes.includes("ICS") &&
					!icsRange(data, product, preset.age)
				)
					fail(`${id} has no ICS range for ${preset.age}`);
			}
		}
		const doses = new Set<string>();
		for (const { product, puffs, freq, smart, to } of data.yellow_increases) {
			const dose = [product, puffs, freq, smart].join(" ");
			const fail = (message: string) =>
				ctx.addIssue({
					code: "custom",
					path: ["yellow_increases", dose],
					message,
				});
			if (doses.has(dose)) fail("Duplicate dose");
			doses.add(dose);
			for (const id of [product, to.product])
				if (!data.products[id]) fail(`Unknown product "${id}"`);
		}
	});
export type AsthmaData = z.infer<typeof AsthmaDataSchema>;
