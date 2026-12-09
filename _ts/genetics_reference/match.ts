import type { Snapshot, SymbolMap } from "./schema";

// Browser-side matching of pasted gene symbols against the snapshot (no HGNC file needed).

export type SymbolMatch =
	| {
			kind: "panel";
			input: string;
			/** Current symbol as listed on the panels. */
			symbol: string;
			/** True when the input was an old name or alias; show "MRE11A -> MRE11". */
			renamed: boolean;
			/** Other genes this name also refers to, and how (TAZ: alias of WWTR1); show it, the match still stands. */
			clash?: SymbolMap["clashes"][string];
	  }
	| { kind: "ambiguous"; input: string; candidates: string[] }
	/** Not on any panel in this tool: may be a typo or a real gene no panel covers. */
	| { kind: "unmatched"; input: string };

/**
 * Builds a case-insensitive matcher. Same order as the refresh's `resolveSymbol`:
 * a symbol listed on a panel, then an old name or unique alias, then an ambiguous name.
 */
export function createMatcher(
	snapshot: Snapshot,
): (input: string) => SymbolMatch {
	const listed = new Map<string, string>();
	for (const panel of snapshot.panels) {
		for (const gene of panel.genes) {
			listed.set(gene.symbol.toUpperCase(), gene.symbol);
		}
	}
	// Maps, not record lookups: a pasted "constructor" must not hit Object.prototype
	const aliases = new Map(Object.entries(snapshot.symbols.aliases));
	const clashes = new Map(Object.entries(snapshot.symbols.clashes));
	const ambiguous = new Map(Object.entries(snapshot.symbols.ambiguous));

	return (raw) => {
		const input = raw.trim();
		const key = input.toUpperCase();
		const direct = listed.get(key);
		const symbol = direct ?? aliases.get(key);
		if (symbol) {
			return {
				kind: "panel",
				input,
				symbol,
				renamed: !direct,
				clash: clashes.get(key),
			};
		}
		const candidates = ambiguous.get(key);
		if (candidates) return { kind: "ambiguous", input, candidates };
		return { kind: "unmatched", input };
	};
}
