+++
title = "BC Drug Coverage Lookup"
description = "Look up BC PharmaCare coverage."
date = 2026-12-27
draft = false
template = "tool_page.html"

[taxonomies]
tags = ["tools"]
[extra]
keywords = "BC PharmaCare, coverage, formulary, Special Authority, price"
toc = false
authors = ["Joshua Yu"]
+++

{{ <bc_coverage /> }}

{% <dropdown header="About this tool"> %}

**Source.** Coverage and price information comes from the Province of British Columbia (BC PharmaCare). This tool is not affiliated with or endorsed by the Province. It is for convenience only, and may be incomplete, out of date or wrong. Confirm coverage and criteria on the [official BC PharmaCare Formulary Search](https://pharmacareformularysearch.gov.bc.ca/). See the [Terms of Use](/termsofuse).

**What a patient pays** depends on their plan, deductible and private insurance. This tool can't see any of those.

**Plans:** I is Fair PharmaCare, NP National Pharmacare, Z Assurance, C Income Assistance, G Psychiatric, P Palliative, W First Nations, B Residential Care, F At Home and D Cystic Fibrosis.

**Not covered** lists can include products that are no longer sold.

**Not modelled:** special rules for diabetes supplies, methadone, cystic fibrosis and other specialized programs.

{% </dropdown> %}
