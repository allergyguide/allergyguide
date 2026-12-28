# BC Drug Coverage Lookup

## Purpose

Quick, to the point lookup for drug coverage from BC PharmaCare.

## Structure

- `compile.mts`: parses data files and apply coverage rules. Run by `scripts/build-bc-coverage.mts`.
- `schema.ts`: format of `formulary.json` and `non_benefit.json`.
- `data/allergy_priority.json`: priority medications and hand-checked pack sizes.
- `search.ts`, `main.ts`: the page.

The compiled JSONs are under `private-tools/bc_coverage/`. `build:core` fetches it, validates it and puts it to `static/tool_assets/bc_coverage/`.

## Refreshing the data (quarterly)

```sh
npm run refresh:bc_coverage -- ../allergyguide-private/private-tools/bc_coverage
```

or

```sh
npm run refresh:bc_coverage -- ../allergyguide-private/private-tools/bc_coverage ~/pharmacare-files # has the below sources
```

Set `ALLOW_DROP=1` only for a first run (no existing `formulary.json`) or when a drop of over 10% in covered products is real.

### If a download fails

Each name must start and end as shown:

| File                             | Source                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pddf*.zip` or `pharmacare*.zip` | [Formulary ZIP](https://www.health.gov.bc.ca/pharmacare/outgoing/pddf.zip). Leave it zipped                                                                                                      |
| `lca*.xlsx`                      | [LCA and RDP data files](https://www2.gov.bc.ca/gov/content/health/practitioner-professional-resources/pharmacare/pharmacies/low-cost-alternative-lca-and-reference-drug-program-rdp-data-files) |
| `rdp*.xlsx`                      | Same page                                                                                                                                                                                        |
| `sa-drug-list*.html`             | [Special Authority drug list](https://www2.gov.bc.ca/gov/content/health/practitioner-professional-resources/pharmacare/programs/special-authority/sa-drug-list)                                  |

## About BC's data

BC's data dictionaries: [formulary file](https://www2.gov.bc.ca/assets/gov/health/health-drug-coverage/pharmacare/pddf-inter.pdf) (2017, partly outdated) and [LCA/RDP sheets](https://www2.gov.bc.ca/assets/gov/health/health-drug-coverage/pharmacare/lca-rdp-datadict.pdf).

- **Dates:** regular plans end every Dec 31, so rows are filtered by the date in the file's name, never today's date.
- **Special Authority:** a product needs it only if it has an active `SA` plan row. `Ltd Use Flag` is per product, not per plan.
- **Prices already include markup.** Fasenra syringe $4,115.54 × 1.05, EpiPen $90.5083 × 1.08.
- **Billing units are not stated.** The same form can be priced per device (EpiPen) or per mL (Fasenra). Only tablets and capsules are assumed. Everything else shows "per billing unit" unless its pack size is checked by hand and added to `allergy_priority.json`.
- **Reference Drug Program:** `RDP Cat` is blank in the formulary file, so categories come from the RDP sheet. `RDP Price` is a daily cap, but it's also filled in for drugs outside the program, where it must be ignored.
- **Not covered (`NB`)** includes products discontinued long ago. So does the covered list (e.g. Bronkaid).
- **Same row doesn't mean interchangeable:** it only means the same ingredient, strength and form.

## Other

- **Service worker:** `pwa_IGNORE_FILES` in `zola.toml` must keep `tool_assets/bc_coverage/.*`, or every site visitor downloads the data. The `.*` is required.

## TODO

- [ ] Verify pack sizes in `allergy_priority.json`.
- [ ] Set `draft = false` in `content/tools/bc-coverage.md`.
- [ ] Check that the built `sw.js` lists no `bc_coverage` files.
