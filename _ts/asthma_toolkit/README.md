# Asthma toolkit

## TODO:

- ? Asthma control scores
- ? Changelog
- ? Biologic eligibility tab

## Foreword:

For tools like this, I assume the clinician is assumed competent, and free to build almost any regimen - even a bad one (that's the price of freedom). The tool makes the usual plan the easiest to reach and simple to adjust. It does not try to catch every unsafe combination, because a) that is impossible and b) would be at the expense of the actual intended user, with presumably ++ false positive warnings, worse UI, warning fatigue, code complexity, and maintenance headache.

A warning should flag things where:

- the handout would be wrong or incomplete, or it is probably a slip, and
- it isn't already clearly visible on screen. A better default beats a warning.

## Structure

Tabs: an action plan generator (click a regimen, print one page), a searchable inhaler table, and a list of resources. More tabs potentially in the future.

- `static/toml/asthma/`: the reference data. `scripts/build-asthma.mts` merges them, validates them against `schema.ts` and writes `asthma.json`.
  - `inhalers.toml`: inhalers, default doses, daily puff limits.
  - `ics_doses.toml`: low / medium / high ICS ranges. Note that various different ranges exist per country / guideline
  - `regimens.toml`: one-click regimens, published yellow zone increases, oral steroids.
  - `content.toml`: the Resources tab (`resources.ts`) and handout page 2 (`handout.ts`).
- `inhalers.ts`: the inhaler table. It reads the same products as the action plan, so a dose is entered once.
- `plan.ts`: pure logic. Shorthand to patient wording, zones, ICS level, warnings, chart text.
- `pdf.ts`: the printed page. `main.ts`: the UI.

## Rules behind this toolkit

- How often an inhaler is taken decides its section: OD/BID is maintenance, anything as needed is reliever. (OD/BID could be expanded to TID, QID, etc. if needed)
- The plan tab is one column per zone. Choices flow left to right: green decides what yellow offers, and red follows the reliever. The handout preview below them is live. Its dose lines are locked to the choices above; only general wording can be edited, so the handout and "Copy for chart" agree on doses.
- Warnings never block printing, and typed doses are never refused (up to two digits).
- ICS ranges belong to a product, not a steroid: mometasone 160 in Enerzair is not mometasone 160 in Atectura.
- Menus list the usual inhalers first. `rare = true`, or not approved for the age group, puts one below a dividing header.
- Switching age keeps the inhalers. Ones not approved for the new age group get a one-line note, not a block.
- Changing the daily inhaler of a SMART plan changes the reliever too: to the new inhaler if it can be SMART, otherwise to Ventolin.
- The yellow zone is three lines, each prefilled from the regimen: increase the daily inhaler, add a controller, reliever dose. With nothing ticked it is the green zone regimen, with as-needed puffs up to the daily limit.
- Prefilled increases come from `yellow_increases` (adult source, never under 12) for that exact dose. Otherwise the dose is blank. Any dose can be typed: `yellowWarnings` checks it and never blocks printing. A prefilled dose is not flagged for going over a limit.
- Increasing SMART stops the as-needed puffs, because the increased dose uses up the daily limit. They can be ticked back on. Switching SMART on or off clears the increase.
- Changing a green zone inhaler or dose clears only the yellow lines that depend on it (`settle`).
- Changing age also clears the yellow zone lines and the oral steroid.
- Edited green wording names the inhalers, so changing one drops it. Edited yellow wording stays, with a warning if it names an inhaler that is no longer on the plan. A new preset or age clears both. Undo brings them back.
- A preset is highlighted while the green zone matches it exactly, however it got there. Changing an inhaler or dose only unselects it: nothing else is reset.
- Presets can change without touching the tests: `tests/samples.ts` has its own plans for the logic, and `tests/presets.test.ts` checks whatever presets exist.

### Some edge cases

- "Needs the reliever more than twice a week" is a yellow-zone sign for Ventolin only. With Symbicort as needed, that use is the treatment.
- "Helps for less than 3 hours" (4 under 6) is a red-zone sign for Ventolin only, for the same reason. The yellow zone says when Ventolin use is too high: over 12 puffs a day from age 12 (puffer only), otherwise needing it every 4 hours.
- Age changes the wording, not the layout. 6 to 11 is written as the child ("I"), under 6 to the parent ("My child"). Both list signs a caregiver can see.
- Only inhalers with a LABA or LAMA have a puff limit (`max_puffs_day`). Steroid-only inhalers show low / medium / high instead. The yellow zone shows no level: a short increase is meant to be high, and different steroids can't be added up. It warns when a steroid goes above 4 times its usual daily dose (`MAX_INCREASE`), the most any row of `yellow_increases` does.
- The page stays `draft = true` while any ICS range is a placeholder (`tests/data.test.ts`).

## Sources

See below for some of the reasoning behind some of the design choices made in the toolkit.

| Used for                                                                                | Source                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default doses, approved ages                                                            | [BC Guidelines, Asthma Appendix C: medication table (2023)](https://www2.gov.bc.ca/assets/gov/health/practitioner-pro/bc-guidelines/asthma_appendix_c.pdf)                                                                                                                                                                                                        |
| ICS cut-offs (`ics_doses.toml`)                                                         | [CTS 2021 guideline update](https://doi.org/10.1080/24745332.2021.1945887), Table 8, then GINA 2026, Box 4-2, where CTS has none (Zenhale). The Inhalers tab compares the two from the same numbers. For ages 6-11 GINA's cut-offs are lower than CTS. Under 6 is CTS ages 1-5; GINA (Box 11-3) gives only a low dose there, shown in the comparison but not used |
| Under-6 regimens                                                                        | BC Guidelines 2023                                                                                                                                                                                                                                                                                                                                                |
| Atectura strengths as low, medium, high                                                 | Kouri et al., CJRCCSM 2026 (below)                                                                                                                                                                                                                                                                                                                                |
| Trelegy 100 as medium, 200 as high                                                      | To stay within GINA 2026's bands for fluticasone furoate. CTS has 100 as low for Arnuity                                                                                                                                                                                                                                                                          |
| Enerzair 160 as high, by comparability with Atectura                                    | [Enerzair label](https://www.medicines.org.uk/emc/product/11886/smpc)                                                                                                                                                                                                                                                                                             |
| Yellow zone increases (adults, Canada)                                                  | [Kouri et al., CJRCCSM 2026](https://assets.allergyguide.ca/papers/asthma-kouri-2026.pdf), Table 1. CC BY-NC: keep the credit                                                                                                                                                                                                                                     |
| How to build a yellow zone (background)                                                 | [Kouri et al., Eur Respir J 2017](https://doi.org/10.1183/13993003.02238-2016), Table 3. Its doses are superseded by the 2026 review, but it provides some excellent principles behind step-up management.                                                                                                                                                        |
| ICS-containing reliever as the yellow zone step, 2 to 3 days before calling             | GINA 2026                                                                                                                                                                                                                                                                                                                                                         |
| Under 6: Ventolin 2-4 puffs up to every 4 hours, and calling after 24 hours             | [BC's plan for ages 1-5](https://www2.gov.bc.ca/assets/gov/health/practitioner-pro/bc-guidelines/asthmaactionplanages1-5_english.pdf) (May 2025). BC uses 24 hours for older ages too; from 6 the tool keeps 2 to 3 days on purpose                                                                                                                               |
| Symbicort limit: 8 puffs/day in total, maintenance included                             | BC Guidelines 2023; Kouri 2026, Table 1 (Canada). GINA 2026 differs: seek care above 12 in 24 hours, as-needed + maintenance (formoterol 54 mcg delivered, 72 mcg metered). Kept at the Canadian limit for now                                                                                                                                                    |
| The same 8 puffs/day under 12                                                           | GINA 2026, ages 6 to 11: seek care above 8 inhalations of budesonide-formoterol in 24 hours, as-needed + maintenance. Using it under 6, and for Zenhale, is our extrapolation                                                                                                                                                                                     |
| Zenhale as SMART                                                                        | GINA 2026: other low-dose ICS-formoterol, such as mometasone-formoterol, "may be suitable but have not been studied". The limit of 8 puffs/day for both strengths is a clinician decision, over the labelled 4. It gives 40 mcg of formoterol, under GINA's 54 mcg for budesonide-formoterol, but applying that to Zenhale is an extrapolation                    |
| Under 6: reliever not lasting 4 hours, very tired or limp, and needing it every 4 hours | The same BC plan for ages 1-5. The "every 4 hours" line is also used at 6 to 11, which is an extension                                                                                                                                                                                                                                                            |
| From 12: medical care above 12 puffs of Ventolin in a day                               | GINA 2026, Box 9-2                                                                                                                                                                                                                                                                                                                                                |
| Dexamethasone maximum of 12 mg                                                          | GINA 2026, Box 9-2 and Box 12-4                                                                                                                                                                                                                                                                                                                                   |
| Red zone salbutamol dose                                                                | GINA 2026, Box 9-4, moderate presentation. Kept for under 6: [BC's plan for ages 1-5](https://www2.gov.bc.ca/assets/gov/health/practitioner-pro/bc-guidelines/asthmaactionplanages1-5_english.pdf) gives 5 puffs every 20 minutes                                                                                                                                 |
| Page 2: how many patients use their inhaler incorrectly                                 | GINA 2026, p. 117 ("up to 70-80%"); [Sanchis et al., Chest 2016](https://doi.org/10.1016/j.chest.2016.03.041) (31% had correct technique, 144 studies)                                                                                                                                                                                                            |
