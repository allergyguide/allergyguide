import type { SymbolMatch } from "./match";
import type { Gene, PanelSnapshot } from "./schema";

/** Max panels compared at once: 3 panels give at most 7 regions, 4 would give 15. */
export const MAX_PANELS = 3;

/** One gene across the selected panels. `cells[i]` is the gene as listed on panel i, or undefined if absent. */
export interface Row {
	symbol: string;
	cells: (Gene | undefined)[];
}

/** Comparison key: HGNC ID, or the symbol for unresolved genes (hgnc_id null), so they are not lost. */
export const geneKey = (g: Gene) => g.hgnc_id ?? g.symbol.toUpperCase();

const bySymbol = (a: Row, b: Row) =>
	a.symbol.localeCompare(b.symbol, "en", { numeric: true });

/** Union of the panels' genes, one row each, sorted by symbol. */
export function buildRows(panels: PanelSnapshot[]): Row[] {
	const rows = new Map<string, Row>();
	panels.forEach((panel, i) => {
		for (const gene of panel.genes) {
			const key = geneKey(gene);
			let row = rows.get(key);
			if (!row) {
				row = {
					symbol: gene.symbol,
					cells: panels.map(() => undefined),
				};
				rows.set(key, row);
			}
			row.cells[i] = gene;
		}
	});
	return [...rows.values()].sort(bySymbol);
}

export interface Region {
	/** Bit i set = gene is on panel i. */
	mask: number;
	label: string;
	rows: Row[];
}

const bitCount = (n: number) => n.toString(2).replace(/0/g, "").length;

/**
 * Splits rows by which panels list them: shared by all first, then "Only <a>", ..., then pairs.
 * Every combination is returned, empty ones included ("Only B (0)" is information too).
 */
export function buildRegions(rows: Row[], names: string[]): Region[] {
	const panelCount = names.length;
	const full = (1 << panelCount) - 1;
	const masks = Array.from({ length: full }, (_, i) => i + 1).sort(
		(a, b) =>
			(b === full ? 1 : 0) - (a === full ? 1 : 0) ||
			bitCount(a) - bitCount(b) ||
			a - b,
	);
	const label = (mask: number) => {
		if (mask === full) {
			if (panelCount === 1) return "All genes";
			return panelCount === 2 ? "Shared by both" : "Shared by all";
		}
		const picked = names.filter((_, i) => mask & (1 << i));
		return picked.length === 1
			? `Only ${picked[0]}`
			: `${picked.join(" + ")} only`;
	};
	const maskOf = (row: Row) =>
		row.cells.reduce((m, c, i) => (c ? m | (1 << i) : m), 0);
	return masks.map((mask) => ({
		mask,
		label: label(mask),
		rows: rows.filter((r) => maskOf(r) === mask),
	}));
}

/** Splits a pasted list on commas, semicolons and whitespace; drops repeats (case-insensitive), keeps order. */
export function parseGeneList(text: string): string[] {
	const seen = new Set<string>();
	return text
		.split(/[\s,;]+/)
		.filter((t) => t.length > 0)
		.filter((t) => {
			const key = t.toUpperCase();
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
}

type PanelMatch = Extract<SymbolMatch, { kind: "panel" }>;

/** One row of the pasted-list matrix, in pasted order. */
export type ListEntry =
	/** `names`: every pasted name that resolved to this gene (two names for one gene give one row). */
	| { kind: "gene"; row: Row; names: PanelMatch[] }
	| Extract<SymbolMatch, { kind: "ambiguous" }>
	| Extract<SymbolMatch, { kind: "unmatched" }>;

/**
 * Matches a pasted list against the selected panels, one entry per row in pasted order.
 * A gene that is in the tool but on none of the selected panels still gets a row (all cells empty)
 */
export function matchList(
	inputs: string[],
	match: (input: string) => SymbolMatch,
	panels: PanelSnapshot[],
): ListEntry[] {
	const lookups = panels.map(
		(p) => new Map(p.genes.map((g) => [g.symbol.toUpperCase(), g])),
	);
	const entries: ListEntry[] = [];
	const genes = new Map<string, Extract<ListEntry, { kind: "gene" }>>();
	for (const input of inputs) {
		const m = match(input);
		if (m.kind !== "panel") {
			entries.push(m);
			continue;
		}
		const key = m.symbol.toUpperCase();
		const existing = genes.get(key);
		if (existing) {
			existing.names.push(m);
			continue;
		}
		const entry = {
			kind: "gene" as const,
			row: { symbol: m.symbol, cells: lookups.map((l) => l.get(key)) },
			names: [m],
		};
		genes.set(key, entry);
		entries.push(entry);
	}
	return entries;
}

/** Stable URL id for a panel, from its vendor-first short name (survives snapshot reordering; full names repeat across vendors). */
export const panelSlug = (p: PanelSnapshot) =>
	p.shortName
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

/** A preset counts as loaded while all its genes are in the box, so it survives editing and share links. */
export function isPresetLoaded(
	text: string,
	preset: { genes: string[] },
): boolean {
	const inBox = new Set(parseGeneList(text).map((g) => g.toUpperCase()));
	return preset.genes.every((g) => inBox.has(g.toUpperCase()));
}

/**
 * Adds a preset's genes to the box, or removes them if it is loaded.
 * Removing keeps the genes another loaded preset still needs.
 */
export function togglePreset<P extends { genes: string[] }>(
	text: string,
	preset: P,
	presets: P[],
): string {
	if (!isPresetLoaded(text, preset)) {
		return parseGeneList(`${text}, ${preset.genes.join(", ")}`).join(", ");
	}
	const keep = new Set(
		presets
			.filter((p) => p !== preset && isPresetLoaded(text, p))
			.flatMap((p) => p.genes.map((g) => g.toUpperCase())),
	);
	const drop = new Set(
		preset.genes.map((g) => g.toUpperCase()).filter((g) => !keep.has(g)),
	);
	return parseGeneList(text)
		.filter((g) => !drop.has(g.toUpperCase()))
		.join(", ");
}

/** Reference numbers (1-based positions in `sources`) of the sources that list a gene. */
export function sourceNumbers(
	symbol: string,
	sources: { genes?: string[] }[],
): number[] {
	const key = symbol.toUpperCase();
	return sources.flatMap((s, i) =>
		s.genes?.some((g) => g.toUpperCase() === key) ? [i + 1] : [],
	);
}

/** Replaces one name in a pasted list, e.g. when the user picks a candidate for an ambiguous name. */
export function replaceToken(text: string, from: string, to: string): string {
	return parseGeneList(text)
		.map((t) => (t === from ? to : t))
		.join(", ");
}
