import { z } from "zod";

// Browser-safe schemas shared by the refresh script and the frontend

/**
 * A single gene symbol. Matches all approved HGNC symbols (2026-11-23)
 * Rejects spaces, footnote markers and punctuation. A junk filter basically
 */
export const GeneSymbolSchema = z.string().regex(/^[A-Z0-9][A-Za-z0-9@_-]*$/);

export const SourceSchema = z.enum(["BLUEPRINT", "INVITAE"]);

/** Panel config entry. `url` is the vendor page: the link shown to users and the page scraped. */
/** Column header label, vendor first so same-named panels stay distinct: "Invitae · CVID". */
const ShortNameSchema = z.string().regex(/^\S.* · \S.*$/);

export const PanelConfigSchema = z.object({
	name: z.string().min(1),
	shortName: ShortNameSchema,
	url: z.url(),
	source: SourceSchema,
	/** Optional; shown as a numbered footnote under the table. Unused for now  */
	note: z.string().min(1).optional(),
});
export const PanelsConfigSchema = z.array(PanelConfigSchema);

export type PanelConfig = z.infer<typeof PanelConfigSchema>;

/**
 * A gene as listed on a panel. `hgnc_id` is the stable key for comparisons.
 * It is null when the vendor symbol could not be resolved (unknown or ambiguous); such genes are kept, never dropped.
 */
export const GeneSchema = z.object({
	hgnc_id: z
		.string()
		.regex(/^HGNC:\d+$/)
		.nullable(),
	symbol: GeneSymbolSchema,
	vendorSymbol: GeneSymbolSchema,
	/** Vendor-stated coverage detail or limitation for this gene (e.g. exons not analyzed), shown next to its checkmark. */
	coverageNote: z.string().min(1).optional(),
});
export type Gene = z.infer<typeof GeneSchema>;

const IsoDate = z.iso.date();

export const PanelSnapshotSchema = PanelConfigSchema.extend({
	/** When the refresh script last fetched and checked this panel. */
	verifiedOn: z.iso.datetime(),
	genes: z.array(GeneSchema).min(1),
});

export type PanelSnapshot = z.infer<typeof PanelSnapshotSchema>;

/**
 * Other names of panel genes, so the browser can match pasted lists without the HGNC file.
 * Built at refresh from the full HGNC set; keys are UPPERCASE.
 */
export const SymbolMapSchema = z.object({
	/** Previous symbol or unique alias -> current symbol of a panel gene (MRE11A -> MRE11). */
	aliases: z.record(z.string(), GeneSymbolSchema),
	/**
	 * Names that resolve to a panel gene but also name other genes, and how they name them: `previous` (TCF3: a former
	 * symbol of TCF7L1) or `alias` (TAZ: an alias of WWTR1). Shown to the user.
	 */
	clashes: z.record(
		z.string(),
		z.object({
			as: z.enum(["previous", "alias"]),
			symbols: z.array(GeneSymbolSchema).min(1),
		}),
	),
	/** Names of several genes, at least one on a panel (FCGR3: FCGR3A, FCGR3B). Never picked automatically. */
	ambiguous: z.record(z.string(), z.array(GeneSymbolSchema).min(2)),
});
export type SymbolMap = z.infer<typeof SymbolMapSchema>;

export const SnapshotSchema = z.object({
	/** HGNC release used for symbol resolution (date of the pinned complete set). */
	hgncRelease: IsoDate,
	panels: z.array(PanelSnapshotSchema),
	symbols: SymbolMapSchema,
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

const noRepeats = (genes: string[]) =>
	new Set(genes.map((g) => g.toUpperCase())).size === genes.length;

const PresetGenesSchema = z
	.array(GeneSymbolSchema)
	.min(1)
	.refine(noRepeats, "duplicate gene in list");

/** A citation for a preset list, with the genes that source lists. */
export const PresetSourceSchema = z.object({
	citation: z.string().min(1),
	url: z.url().optional(),
	/** Missing only while the preset's merged list has not been separated by source. */
	genes: PresetGenesSchema.optional(),
});
export type PresetSource = z.infer<typeof PresetSourceSchema>;

/**
 * A gene list from published references, loaded into the gene box with one click.
 * Genes are current HGNC symbols; `tests/presets.test.ts` checks them against the snapshot.
 * Once parsed, `genes` is always the full list: the union of the sources' genes, or the merged list as written.
 */
export const PresetSchema = z
	.object({
		id: z.string().regex(/^[a-z0-9-]+$/),
		name: z.string().min(1),
		/** Merged list, only for a preset whose genes are not yet separated by source. */
		genes: PresetGenesSchema.optional(),
		/** Genes the references list that no panel in the tool covers (e.g. F12 for HAE). The test allows these, and only these, to be unmatched. */
		notOnAnyPanel: z.array(GeneSymbolSchema).optional(),
		sources: z.array(PresetSourceSchema).min(1),
	})
	.refine(
		(p) => p.sources.every((s) => (s.genes === undefined) === !!p.genes),
		"list genes under every source, or once on the preset, not both",
	)
	.transform((p) => ({
		...p,
		genes: p.genes ?? [...new Set(p.sources.flatMap((s) => s.genes ?? []))],
	}))
	.refine(
		(p) => noRepeats(p.genes),
		"sources spell the same gene with different case",
	)
	.refine(
		(p) => (p.notOnAnyPanel ?? []).every((g) => p.genes.includes(g)),
		"notOnAnyPanel must be a subset of genes",
	);
export type Preset = z.infer<typeof PresetSchema>;

export const PresetsSchema = z
	.array(PresetSchema)
	.refine(
		(ps) => new Set(ps.map((p) => p.id)).size === ps.length,
		"duplicate preset id",
	);
