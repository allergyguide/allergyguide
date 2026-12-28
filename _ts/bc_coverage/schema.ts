import { z } from "zod";

// Browser-safe schemas shared by the refresh script, the build and the frontend

const DinSchema = z.string().regex(/^\d{8}$/);
/** Dollars, kept as a string so consumers use Decimal */
const MoneySchema = z.string().regex(/^\d+(\.\d+)?$/);

/**
 * - covered: open benefit for the general public (Fair PharmaCare, National Pharmacare or Plan Z)
 * - sa_some: as covered, but some patients need Special Authority (see the criteria links)
 * - sa: Special Authority required, except under any `plans` listed
 * - limited: covered only under the `plans` listed (e.g. Plan W only)
 * Non-benefit products are in a row's `notCovered` instead.
 */
export const StatusSchema = z.enum(["covered", "sa_some", "sa", "limited"]);
export type Status = z.infer<typeof StatusSchema>;

export const ProductSchema = z.object({
	din: DinSchema,
	brand: z.string().min(1),
	status: StatusSchema,
	/** Active plan codes, without SA */
	plans: z.array(z.string()),
	/** Partial benefit under the Low Cost Alternative or Reference Drug Program */
	partial: z.enum(["lca", "rdp"]).optional(),
	/** Fully covered DINs in the same LCA category; they can still need SA. Empty = none listed */
	alternatives: z.array(DinSchema).optional(),
	/** Key into `rdpReferences` */
	rdpCategory: z.string().optional(),
	/** Daily RDP cap, and the product's plans it does not apply to */
	rdpDailyCap: MoneySchema.optional(),
	rdpExemptPlans: z.array(z.string()).optional(),
	/** Per PharmaCare billing unit, markup included. Absent = not listed */
	price: MoneySchema.optional(),
	/** Most PharmaCare pays per unit, when below `price` */
	ceiling: MoneySchema.optional(),
	/** Absent = unit unknown (could be mL, g, dose or device) */
	unit: z.enum(["tablet", "capsule"]).optional(),
	/** Hand-verified pack price, from allergy_priority.json */
	pack: z.object({ label: z.string(), price: MoneySchema }).optional(),
});
export type Product = z.infer<typeof ProductSchema>;

export const SaLinkSchema = z.object({
	label: z.string().min(1),
	url: z.url(),
	/** The page lists practitioner exemptions. Not what they are: that text is BC's copyright */
	exemptions: z.literal(true).optional(),
});
export type SaLink = z.infer<typeof SaLinkSchema>;

/** One strength + form */
export const RowSchema = z.object({
	strength: z.string(),
	form: z.string(),
	products: z.array(ProductSchema),
	/** Non-benefit brands by DIN. May include discontinued products */
	notCovered: z.record(DinSchema, z.string()),
	/** Special Authority criteria pages. Empty on an SA row = link to the main list */
	saLinks: z.array(SaLinkSchema).optional(),
});
export type Row = z.infer<typeof RowSchema>;

export const CardSchema = z.object({
	ingredient: z.string().min(1),
	allergy: z.literal(true).optional(),
	rows: z.array(RowSchema).min(1),
});
export type Card = z.infer<typeof CardSchema>;

/** formulary.json: every ingredient with at least one benefit product */
export const FormularySchema = z.object({
	asOf: z.iso.date(),
	/** Reference (fully covered) ingredients per RDP category */
	rdpReferences: z.record(
		z.string(),
		z.array(z.object({ ingredient: z.string(), sa: z.boolean() })),
	),
	cards: z.array(CardSchema).min(1),
});
export type Formulary = z.infer<typeof FormularySchema>;

/** non_benefit.json: ingredients with no benefit product at all */
export const NonBenefitSchema = z.object({
	asOf: z.iso.date(),
	cards: z.array(CardSchema).min(1),
});
export type NonBenefit = z.infer<typeof NonBenefitSchema>;

export const AllergyPrioritySchema = z.object({
	/** Exact ingredient names, as in the formulary */
	ingredients: z.array(z.string()),
	/** Pack size in PharmaCare billing units, by DIN. Only add after checking against a known price */
	packs: z.record(
		DinSchema,
		z.object({ label: z.string().min(1), units: MoneySchema }),
	),
});
export type AllergyPriority = z.infer<typeof AllergyPrioritySchema>;
