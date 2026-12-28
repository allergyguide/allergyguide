import fuzzysort from "fuzzysort";
import type { Card, Product, Row } from "./schema";

const RESULT_LIMIT = 20;
/** One missing letter scores about 0.35 (omalizmab, dupixnt); unrelated names score under 0.33 */
const FUZZY_THRESHOLD = 0.34;

/**
 * Lowercase words, each with a leading space, so " tok" matches the start of any word. Units are
 * split from numbers, so "150mg" matches "150 MG/ML"
 */
const words = (s: string) =>
	` ${s
		.toLowerCase()
		.replace(/[^a-z0-9.%]+/g, " ")
		.replace(/(\d)(?=[a-z%])/g, "$1 ")
		.trim()}`;

const tokens = (query: string) => words(query).split(" ").filter(Boolean);

const matches = (haystack: string, toks: string[]) =>
	toks.every((t) => haystack.includes(` ${t}`));

const rowBrands = (row: Row) => [
	...row.products.map((p) => p.brand),
	...Object.values(row.notCovered),
];

const cardText = (card: Card) =>
	words(
		[
			card.ingredient,
			...new Set(card.rows.flatMap(rowBrands)),
			...card.rows.map((r) => r.strength),
		].join(" "),
	);

interface Entry {
	card: Card;
	ingredient: string;
	/** Ingredient, brands and strengths */
	text: string;
	names: string[];
	dins: string[];
	covered: boolean;
}

export type SearchIndex = Entry[];

export function buildIndex(cards: Card[]): SearchIndex {
	return cards.map((card) => {
		const brands = [...new Set(card.rows.flatMap(rowBrands))];
		return {
			card,
			ingredient: words(card.ingredient),
			text: cardText(card),
			names: [card.ingredient, ...brands].map(words),
			dins: card.rows.flatMap((r) => [
				...r.products.map((p) => p.din),
				...Object.keys(r.notCovered),
			]),
			covered: card.rows.some((r) => r.products.length > 0),
		};
	});
}

/** At least 4 digits, so "200" is a strength and not a DIN. Leading zeros can be left off */
const dinQuery = (query: string) => /^\d{4,8}$/.test(query.trim());
const dinMatches = (din: string, query: string) =>
	din.startsWith(query.trim()) ||
	din.replace(/^0+/, "").startsWith(query.trim());

export function search(index: SearchIndex, query: string): Card[] {
	const toks = tokens(query);
	if (toks.length === 0) return [];
	if (dinQuery(query)) {
		const found = index.filter((e) => e.dins.some((d) => dinMatches(d, query)));
		if (found.length > 0)
			return found.slice(0, RESULT_LIMIT).map((e) => e.card);
	}
	const start = ` ${toks.join(" ")}`;
	const rank = (e: Entry) =>
		(e.ingredient === start ? -16 : 0) +
		// A name that starts with the query, then allergy drugs, then covered drugs, then single ingredients
		(e.names.some((n) => n.startsWith(start)) ? 0 : 8) +
		(e.card.allergy ? 0 : 4) +
		(e.covered ? 0 : 2) +
		(e.card.ingredient.includes("/") ? 1 : 0);
	const found = index
		.filter((e) => matches(e.text, toks))
		.map((e) => ({ e, rank: rank(e) }))
		.sort((a, b) => a.rank - b.rank);
	if (found.length > 0) {
		return found.slice(0, RESULT_LIMIT).map(({ e }) => e.card);
	}
	// Nothing starts with these words: allow missing letters, but not loose matches. Compared name by
	// name, since a long list of brands would match almost anything
	const close = index.flatMap((e) => {
		const score = Math.max(
			...e.names.map((n) => fuzzysort.single(query, n.trim())?.score ?? 0),
		);
		return score >= FUZZY_THRESHOLD ? [{ e, score }] : [];
	});
	return close
		.sort((a, b) => b.score - a.score || rank(a.e) - rank(b.e))
		.slice(0, 5)
		.map(({ e }) => e.card);
}

/** The query's words that aren't part of the ingredient: a brand or a strength */
function extraTokens(card: Card, query: string): string[] {
	const ingredient = words(card.ingredient);
	return tokens(query).filter((t) => !ingredient.includes(` ${t}`));
}

/** The extra words that could name a brand: not numbers or units */
const brandTokens = (card: Card, query: string) =>
	extraTokens(card, query).filter(
		(t) => !/^([\d.%]|(mg|mcg|g|ml|l|h|hr|iu|units?)$)/.test(t),
	);

/** Splits rows into those that match the query's brand, strength or DIN, and the rest */
export function splitRows(
	card: Card,
	query: string,
): { matched: Row[]; rest: Row[] } {
	const toks = extraTokens(card, query);
	const hit = (row: Row) =>
		dinQuery(query)
			? [
					...row.products.map((p) => p.din),
					...Object.keys(row.notCovered),
				].some((d) => dinMatches(d, query))
			: matches(words([row.strength, ...rowBrands(row)].join(" ")), toks);
	const matched = card.rows.filter(hit);
	if (matched.length === 0) return { matched: card.rows, rest: [] };
	return { matched, rest: card.rows.filter((r) => !matched.includes(r)) };
}

/**
 * The covered products the card's status should describe: the brand or DIN searched for if there is
 * one, else everything in the matching rows. So "Elocom" shows Elocom's status, not its generic's.
 */
export function focusProducts(card: Card, query: string): Product[] {
	const products = splitRows(card, query).matched.flatMap((r) => r.products);
	const toks = brandTokens(card, query);
	const named = products.filter((p) =>
		dinQuery(query)
			? dinMatches(p.din, query)
			: toks.length > 0 && matches(words(p.brand), toks),
	);
	return named.length > 0 ? named : products;
}

/**
 * The non-benefit brand the user typed, when no covered product has that name (e.g. "Xolair" on the
 * omalizumab card). Without this the card would lead with Omlyclo's status as if it were Xolair's.
 */
export function uncoveredBrand(card: Card, query: string): string | null {
	const products = card.rows.flatMap((r) => r.products);
	const uncovered = card.rows.flatMap((r) => Object.entries(r.notCovered));
	if (products.length === 0) return null;
	if (dinQuery(query)) {
		if (products.some((p) => dinMatches(p.din, query))) return null;
		return uncovered.find(([din]) => dinMatches(din, query))?.[1] ?? null;
	}
	const toks = brandTokens(card, query);
	if (toks.length === 0) return null;
	if (!matches(cardText(card), tokens(query))) {
		// Found despite a typo ("xolar"): the closest name, if that is an uncovered brand
		const known = [card.ingredient, ...products.map((p) => p.brand)];
		const score = (name: string) =>
			fuzzysort.single(query, words(name).trim())?.score ?? 0;
		let best = Math.max(FUZZY_THRESHOLD, ...known.map(score));
		let closest: string | null = null;
		for (const [, brand] of uncovered) {
			const s = score(brand);
			if (s > best) [best, closest] = [s, brand];
		}
		// "ventoline" is closest to an uncovered Ventolin, but another Ventolin is covered
		const first = tokens(closest ?? "").slice(0, 1);
		return known.some((n) => matches(words(n), first)) ? null : closest;
	}
	if (products.some((p) => matches(words(p.brand), toks))) return null;
	// One word must start the name: "fluticasone diskus" doesn't mean "Flovent 100 Mcg Diskus"
	const named = uncovered.find(
		([, b]) =>
			matches(words(b), toks) && toks.some((t) => words(b).startsWith(` ${t}`)),
	);
	return named?.[1] ?? null;
}
