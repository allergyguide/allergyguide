import { createMatcher } from "./match";
import type { Gene, Snapshot, SymbolMap } from "./schema";

/** A resolved HGNC gene. */
export interface HgncGene {
	hgnc_id: string;
	symbol: string;
}

/** Lookup tables keyed by UPPERCASE symbol */
export interface HgncIndex {
	approved: Map<string, HgncGene>;
	previous: Map<string, HgncGene[]>;
	alias: Map<string, HgncGene[]>;
}

/** A resolved symbol that also names other genes in a lower-priority table (e.g. TAZ: previous of TAFAZZIN, alias of WWTR1). */
export interface Conflict {
	as: "previous" | "alias";
	symbols: string[];
}

export type Resolution =
	| {
			via: "approved" | "previous" | "alias";
			gene: HgncGene;
			conflict?: Conflict;
	  }
	| { via: "ambiguous"; gene: null; candidates: string[] }
	| { via: "unknown"; gene: null };

const REQUIRED_COLUMNS = [
	"hgnc_id",
	"symbol",
	"status",
	"prev_symbol",
	"alias_symbol",
] as const;

/** Multi-value cells look like `"SKIV2|SKIV2L"`; single values are unquoted. */
const splitCell = (cell: string | undefined) =>
	(cell ?? "")
		.replace(/^"|"$/g, "")
		.split("|")
		.filter((v) => v.length > 0);

const push = (map: Map<string, HgncGene[]>, key: string, gene: HgncGene) => {
	const k = key.toUpperCase();
	const list = map.get(k);
	if (!list) map.set(k, [gene]);
	else if (!list.some((g) => g.hgnc_id === gene.hgnc_id)) list.push(gene);
};

/** Parses the HGNC complete set TSV (`hgnc_complete_set.txt`). Only approved entries are indexed. */
export function parseHgnc(tsv: string): HgncIndex {
	const [header, ...rows] = tsv.split("\n");
	const columns = header.split("\t");
	const col = Object.fromEntries(
		REQUIRED_COLUMNS.map((name) => {
			const i = columns.indexOf(name);
			if (i === -1) throw new Error(`HGNC file is missing column "${name}".`);
			return [name, i];
		}),
	) as Record<(typeof REQUIRED_COLUMNS)[number], number>;

	const index: HgncIndex = {
		approved: new Map(),
		previous: new Map(),
		alias: new Map(),
	};
	for (const row of rows) {
		const cells = row.split("\t");
		if (cells[col.status] !== "Approved") continue;
		const gene = { hgnc_id: cells[col.hgnc_id], symbol: cells[col.symbol] };
		const key = gene.symbol.toUpperCase();
		const clash = index.approved.get(key);
		if (clash) {
			// Lookup is case-insensitive, so this would silently replace one gene with the other
			throw new Error(
				`HGNC approved symbols ${clash.symbol} and ${gene.symbol} differ only by case.`,
			);
		}
		index.approved.set(key, gene);
		for (const s of splitCell(cells[col.prev_symbol]))
			push(index.previous, s, gene);
		for (const s of splitCell(cells[col.alias_symbol]))
			push(index.alias, s, gene);
	}
	if (index.approved.size === 0) {
		throw new Error("HGNC file has no approved entries.");
	}
	return index;
}

/** Other genes the symbol names in the `as` table, excluding the gene it resolved to. */
function findConflict(
	index: HgncIndex,
	key: string,
	gene: HgncGene,
	as: Conflict["as"],
): Conflict | undefined {
	const others = (index[as].get(key) ?? []).filter(
		(g) => g.hgnc_id !== gene.hgnc_id,
	);
	return others.length > 0
		? { as, symbols: others.map((g) => g.symbol) }
		: undefined;
}

/**
 * Resolves a vendor symbol to its current HGNC gene, case-insensitively.
 * Order: approved symbol, then previous symbol, then alias; the first table that matches decides.
 * Within that table, a previous symbol or alias only resolves if it names exactly one gene; otherwise it is ambiguous.
 * Lower tables are not consulted to decide, but two clashes are returned as `conflict` for a person to check:
 * - approved symbol that is also another gene's previous symbol (TCF3: also TCF7L1's old name)
 * - previous symbol that is also another gene's alias (TAZ: TAFAZZIN's old name, WWTR1's alias)
 * Approved symbols that are also another gene's alias are not flagged (common, and aliases are informal).
 */
export function resolveSymbol(index: HgncIndex, symbol: string): Resolution {
	const key = symbol.toUpperCase();
	const approved = index.approved.get(key);
	if (approved) {
		return {
			via: "approved",
			gene: approved,
			conflict: findConflict(index, key, approved, "previous"),
		};
	}

	for (const via of ["previous", "alias"] as const) {
		const matches = index[via].get(key);
		if (!matches) continue;
		if (matches.length === 1) {
			return {
				via,
				gene: matches[0],
				conflict:
					via === "previous"
						? findConflict(index, key, matches[0], "alias")
						: undefined,
			};
		}
		return {
			via: "ambiguous",
			gene: null,
			candidates: matches.map((g) => g.symbol),
		};
	}
	return { via: "unknown", gene: null };
}

/** Something a person should look at after a refresh. Unresolved genes are kept, never dropped. */
export type ResolutionIssue =
	| { kind: "unknown"; vendorSymbol: string }
	| { kind: "ambiguous"; vendorSymbol: string; candidates: string[] }
	| { kind: "duplicate"; vendorSymbol: string; symbol: string }
	| {
			kind: "conflict";
			vendorSymbol: string;
			symbol: string;
			conflict: Conflict;
	  };

/**
 * Maps a panel's vendor symbols to Gene records, attaching each vendor coverage note (keyed by vendor symbol).
 * Renamed genes (previous symbol / alias) resolve silently unless the symbol clashes with another gene (`conflict`, still resolved).
 * Unknown and ambiguous symbols are kept with `hgnc_id: null` and reported.
 * Two vendor symbols resolving to the same gene keep the first and report the second; their coverage notes are both kept.
 */
export function resolvePanelGenes(
	index: HgncIndex,
	vendorSymbols: string[],
	coverageNotes: Record<string, string> = {},
): { genes: Gene[]; issues: ResolutionIssue[] } {
	const genes: Gene[] = [];
	const issues: ResolutionIssue[] = [];
	const byId = new Map<string, Gene>();
	// hasOwn: a vendor symbol like "constructor" must not read Object.prototype
	const noteOf = (s: string) =>
		Object.hasOwn(coverageNotes, s) ? coverageNotes[s] : undefined;
	const withNote = (gene: Gene): Gene => {
		const coverageNote = noteOf(gene.vendorSymbol);
		return coverageNote ? { ...gene, coverageNote } : gene;
	};
	for (const vendorSymbol of vendorSymbols) {
		const r = resolveSymbol(index, vendorSymbol);
		if (r.gene) {
			const first = byId.get(r.gene.hgnc_id);
			if (first) {
				const note = noteOf(vendorSymbol);
				if (note && first.coverageNote !== note) {
					first.coverageNote = first.coverageNote
						? `${first.coverageNote} ${note}`
						: note;
				}
				issues.push({ kind: "duplicate", vendorSymbol, symbol: r.gene.symbol });
				continue;
			}
			const gene = withNote({ ...r.gene, vendorSymbol });
			byId.set(r.gene.hgnc_id, gene);
			genes.push(gene);
			if (r.conflict) {
				issues.push({
					kind: "conflict",
					vendorSymbol,
					symbol: r.gene.symbol,
					conflict: r.conflict,
				});
			}
			continue;
		}
		issues.push(
			r.via === "ambiguous"
				? { kind: "ambiguous", vendorSymbol, candidates: r.candidates }
				: { kind: "unknown", vendorSymbol },
		);
		genes.push(withNote({ hgnc_id: null, symbol: vendorSymbol, vendorSymbol }));
	}
	return { genes, issues };
}

/** Every symbol HGNC knows (approved, previous, alias), sorted for stable output. */
const allKeys = (index: HgncIndex) =>
	[
		...new Set([
			...index.approved.keys(),
			...index.previous.keys(),
			...index.alias.keys(),
		]),
	].sort();

const isOnPanel = (index: HgncIndex, panelIds: Set<string>, symbol: string) =>
	panelIds.has(index.approved.get(symbol.toUpperCase())?.hgnc_id ?? "");

/**
 * Builds the snapshot's symbol map from the FULL HGNC index, so a name is judged against every gene:
 * An approved symbol of a gene on no panel is never mapped to a panel gene that uses it as an old name or alias.
 */
export function buildSymbolMap(
	index: HgncIndex,
	panelIds: Set<string>,
): SymbolMap {
	const map: SymbolMap = { aliases: {}, clashes: {}, ambiguous: {} };
	for (const key of allKeys(index)) {
		const r = resolveSymbol(index, key);
		if (r.gene) {
			if (!panelIds.has(r.gene.hgnc_id)) continue;
			if (r.via !== "approved") map.aliases[key] = r.gene.symbol;
			if (r.conflict) map.clashes[key] = r.conflict;
		} else if (
			r.via === "ambiguous" &&
			r.candidates.some((c) => isOnPanel(index, panelIds, c))
		) {
			map.ambiguous[key] = r.candidates;
		}
	}
	return map;
}

/**
 * Checks that the browser matcher gives the same answer as `resolveSymbol` for every HGNC symbol.
 * Returns one line per disagreement (empty when they agree).
 */
export function checkMatcher(index: HgncIndex, snapshot: Snapshot): string[] {
	const match = createMatcher(snapshot);
	const genes = snapshot.panels.flatMap((p) => p.genes);
	const panelIds = new Set(genes.flatMap((g) => g.hgnc_id ?? []));
	// Unresolved vendor symbols are listed as-is, so the browser matches them directly
	const unresolved = new Set(
		genes.filter((g) => !g.hgnc_id).map((g) => g.symbol.toUpperCase()),
	);

	const mismatches: string[] = [];
	for (const key of allKeys(index)) {
		if (unresolved.has(key)) continue;
		const r = resolveSymbol(index, key);
		const expected =
			r.gene && panelIds.has(r.gene.hgnc_id)
				? `panel ${r.gene.symbol}`
				: r.via === "ambiguous" &&
						r.candidates.some((c) => isOnPanel(index, panelIds, c))
					? "ambiguous"
					: "unmatched";
		const m = match(key);
		const actual = m.kind === "panel" ? `panel ${m.symbol}` : m.kind;
		if (actual !== expected) {
			mismatches.push(`${key}: expected ${expected}, got ${actual}`);
		}
	}
	return mismatches;
}

/** Downloads the pinned HGNC complete set and checks its SHA-256 before parsing. */
export async function loadHgnc(
	url: string,
	sha256: string,
): Promise<HgncIndex> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Failed to fetch HGNC file ${url}: ${response.statusText}`);
	}
	const bytes = await response.arrayBuffer();
	const digest = Array.from(
		new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
		(b) => b.toString(16).padStart(2, "0"),
	).join("");
	if (digest !== sha256) {
		throw new Error(
			`HGNC file checksum mismatch for ${url}: expected ${sha256}, got ${digest}.`,
		);
	}
	return parseHgnc(new TextDecoder().decode(bytes));
}
