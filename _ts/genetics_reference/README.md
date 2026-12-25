# Genetics Reference Tool

Compares the genes on commercial genetic panels against a list of chosen genes.

## Data flow

Tool reads a committed snapshot, `static/tool_assets/genetics_reference/genetic_panels.json`. This is refreshed manually as of now with:

```sh
npm run refresh:genetics                    # scripts/build-genetics.mts
ALLOW_GENE_DROP=1 npm run refresh:genetics  # after checking a >20% gene-count drop by hand
ALLOW_UNRESOLVED=1 npm run refresh:genetics # after checking unresolved vendor symbols by hand
```

### panels_config.json

Gene panels information is listed in `panels_config.json` and validated with zod (`schema.ts`). Each entry has `name`, `shortName` (the column header, vendor first: `Invitae · CVID`), `url` (the vendor page) and `source`, plus an optional `note` (the note will be shown as a superscript over the panel with footnote).

### Vendors

Each vendor has a parser in `genetics_fetcher.mts`. A parser throws if the page structure has changed; will avoid writing a partial or guessed result on refresh.

| Source      | Gene list                                                                                                                                          | Coverage notes                                                                                                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BLUEPRINT` | The table behind the "Panel Content" button (`data-bs-target`)                                                                                     | Footnote markers: `#` suboptimal coverage and/or exons not included, `*` gene (partly) duplicated in the genome. Fails if the table has no "Gene" column header or the page's legend wording changes. |
| `INVITAE`   | `<meta name="genes">`                                                                                                                              | Per-gene assay notes and sequencing / del-dup flags from the page's `__NEXT_DATA__`. Must list the same genes as the meta tag.                                                                        |

### HGNC normalization

Every vendor symbol is resolved against the HGNC complete set (see `scripts/build-genetics.mts`). Lookup order (`hgnc.ts`, `resolveSymbol`):

1. Approved symbol.
2. Previous symbol, if it names exactly one gene (`MRE11A` → `MRE11`).
3. Alias, if it names exactly one gene.

Anything else (unknown or ambiguous) fails the refresh (see Guards). After checking it by hand, rerun with `ALLOW_UNRESOLVED=1`: the gene is then kept with `hgnc_id: null` under its vendor symbol, never dropped, and the page matches it only by that exact name. Names that resolve but also name another gene (`TAZ` → TAFAZZIN, also an alias of WWTR1) are reported for manual checking.

#### Ambiguous names and clashes

The first table that contains a name decides. A previous symbol or alias shared by two or more genes is **ambiguous** and requires the user to decide. Later tables can't change the result; they can only flag a **clash**, where the name resolves but is also another gene's name and the user is warned.

- `TAZ` is TAFAZZIN's previous symbol (step 2), so it resolves, even though it is also an alias of WWTR1 (a step 3 clash).
- `TCF3` is approved (step 1) but is also TCF7L1's previous symbol, which is also a clash.

An approved symbol that is also another gene's alias is not flagged: this is common, and aliases are informal.

- `A20` is an alias of both TNFAIP3 and IGKV1-27, so it is ambiguous. An ambiguous name goes into the snapshot only if at least one candidate is on a panel. Otherwise the page shows "Not on any panel in this tool".

The columns read from the HGNC complete set have the following information extracted:

| `hgnc_id`  | `symbol` | `prev_symbol`         | `alias_symbol`     |
| ---------- | -------- | --------------------- | ------------------ |
| HGNC:11577 | TAFAZZIN | CMD3A\|EFE2\|EFE\|TAZ | BTHS\|G4.5\|TAZ1   |
| HGNC:24042 | WWTR1    |                       | TAZ\|DKFZp586I1419 |
| HGNC:11896 | TNFAIP3  |                       | A20\|OTUD7C        |
| HGNC:5735  | IGKV1-27 |                       | IGKV127\|A20       |

These rows end up in the snapshot's `symbols` as `aliases: { "TAZ": "TAFAZZIN", "EFE": "TAFAZZIN", … }`, `clashes: { "TAZ": { "as": "alias", "symbols": ["WWTR1"] } }` and `ambiguous: { "A20": ["IGKV1-27", "TNFAIP3"] }`.

### Guards

A refresh fails, and leaves the committed snapshot unchanged, if:

- a listed panel has 0 genes,
- an entry is not a plausible gene symbol,
- the previous snapshot can't be read
- a panel lost more than 20% of its genes since the previous snapshot,
- any of a panel's genes doesn't resolve to HGNC: the page can't match it by its current symbol, and a parser reading the wrong column keeps the count but not the names,
- the browser matcher disagrees with `resolveSymbol` for any HGNC symbol

The drop check matches panels by `url`. A panel whose URL is not in the previous snapshot (a new panel, or an edited URL) skips it, and the refresh emits a warning.

### Snapshot

`{ hgncRelease, panels, symbols }`, defined by `SnapshotSchema` in `schema.ts`:

- `panels[]`: `name`, `shortName`, `url`, `source`, `note?`, `verifiedOn` (when the refresh checked it), and `genes[]`: `{ hgnc_id, symbol, vendorSymbol, coverageNote? }`.
- `symbols`: old names, unique aliases, clashes and ambiguous names of the panel genes. It is built from the full HGNC set.

## Frontend

Main job is: _"which of the genes I need does each panel miss, so I can request them?"_ Comparing whole panels comes second.

| File                                           | Notes                                                                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `templates/components/genetics_reference.html` | Mount point `#genetics-reference-mount`, called from `content/tools/genetics-reference.md` as `{{ <genetics_reference /> }}`. Holds the static loading skeleton: keep its markup in step with `picker()` and `geneBox()` in `main.ts` |
| `main.ts`                                      | lit-html UI, state, URL sync, snapshot loading                                                                               |
| `compare.ts`                                   | Pure logic, no DOM: rows, regions, pasted-list matching, presets, panel slugs                                                |
| `match.ts`                                     | `createMatcher(snapshot)`: pasted name to panel gene                                                                         |
| `presets.json`                                 | Preset gene lists with their sources, validated by `PresetsSchema`                                                           |
| `sass/components/_genetics_reference.scss`     | Styles, all scoped under `.genetics_reference`, classes prefixed `gr-`                                                       |
| `tests/compare.test.ts`, `tests/match.test.ts` | Logic tests                                                                                                                  |
| `tests/main.test.ts`                           | Renders the page in jsdom against the real snapshot                                                                          |
| `tests/presets.test.ts`                        | Every preset gene is a current, unambiguous symbol on a panel, or listed in the preset's `notOnAnyPanel`                     |

### Sharing comparisons

Selected panels and pasted genes are kept in the URL (`?panels=<slug>,<slug>&genes=BTK,MRE11A`), so a comparison can be shared. The slug is made from the panel `shortName` (`blueprint-pid`), since full names repeat across vendors. The URL is written 300 ms after the last change, after rendering to avoid browser issues with Safari.

### Column headers

- The panel's `shortName` includes vendor first.
- A meta line: the gene count, plus in list mode "· has X of Y".
- **Copy N missing**: the genes with — in that column plus the names on no panel in this tool, comma-separated, in pasted order.
- A superscript number where the panel has a `note`; the note itself is a footnote under the table.

### Cells

- ✓ "on panel" or — "not on panel". — always means "not on this panel": vendors' add-on rules differ.
- **Coverage notes** sourced from the vendor's own words only
- **Vendor symbol:** where `vendorSymbol` differs from the current `symbol`, "listed by vendor as MRE11A". Vendor's form may still use the old name.

### Gene comparison

Split on commas, semicolons and whitespace; repeats dropped ignoring case. Exact, case-insensitive matching with `createMatcher`, not fuzzy: symbol listed on a panel, then `symbols.aliases`, then `symbols.ambiguous` (the same order as the refresh). One row per pasted name, in pasted order; two names for one gene share a row.

| Row                                        | Shows                                                                                                                                                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Matched                                    | ✓ / — cells, notes inline                                                                                                                                                                            |
| Renamed                                    | Row header `MRE11A → MRE11`                                                                                                                                                                          |
| Clash                                      | In the tinted gene cell: warning icon plus "Also an alias of WWTR1" or "Also a former symbol of TCF7L1" (prefixed with the typed name when a row has several). The match stands                      |
| Ambiguous                                  | A cell spanning the panel columns: "Names more than one gene:" plus a button per candidate, which replaces the name in the box. Never picked automatically. Not counted in "has X of Y" until picked |
| Not found                                  | A spanning cell: "Not on any panel in this tool." plus a "Check the symbol on HGNC" link. Counted as missing from every panel                                                                        |
| Known gene, on none of the selected panels | A normal row, all —                                                                                                                                                                                  |

### Browsing mode (no genes pasted)

The union of the selected panels' genes, sorted by symbol, with filter chips: `All N · Shared by all N · Only <short name> N · <a> + <b> only N` ("Shared by both" for two panels; no chips for one). Empty combinations stay as disabled chips showing 0. Rows are keyed by `hgnc_id ?? symbol`, so unresolved genes are not lost.

### Presets

Available under the gene box, from `presets.json`. Each button adds its genes to the box; a preset counts as loaded while all its genes are in the box, so it survives editing and share links. Clicking a loaded preset removes its genes, except those another loaded preset still needs. Presets include citations of sources.

Genes are listed under the source that lists them, so a gene in two papers appears under both. The preset's full list is the union, worked out when the file is parsed:

```json
{
  "id": "veo-ibd",
  "name": "VEO-IBD",
  "notOnAnyPanel": ["IKBKG"],
  "sources": [
    { "citation": "First paper", "url": "https://…", "genes": ["ADA", "IKBKG"] },
    { "citation": "Second paper", "url": "https://…", "genes": ["ADA", "BTK"] }
  ]
}
```

A preset whose genes are not yet separated by source has one `genes` list on the preset and none on its sources. Mixing the two forms fails validation.

While a preset is loaded, each gene row shows the sources that list it (`ADA [1,2]`), numbered across the loaded presets in file order and explained under "Sources for loaded presets". With only one such source loaded there is nothing to tell apart, so no numbers are shown. Presets not yet separated get no numbers either, and say so there. Adding genes to a preset means older share links no longer count it as loaded, so they show no numbers until its button is clicked.

### Missing or invalid snapshot

The page fetches `/tool_assets/genetics_reference/genetic_panels.json` and parses it with `SnapshotSchema.safeParse`. If it is missing or fails, the page shows an error and no table.

### Previewing locally

Some useful genes to test behaviour: `MRE11A` (renamed), `TAZ` and `LYP` (clashes), `A20` (ambiguous), `EPCAM` (serious note, Invitae IEI), `IKBKG` / `NEMO` (real genes on no panel), `NOTAGENE` (unmatched).
