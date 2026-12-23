+++
title = "Genetic panel testing reference"
description = "A reference and comparison of common panels and genes tested."
date = 2026-05-20
draft = false
template = "tool_page.html"

[taxonomies]
tags = ["tools"]
[extra]
keywords = "immunology, genetics, panel testing"
toc = false
authors = ["Joshua Yu"]
+++

{{ <genetics_reference /> }}

{% <dropdown header="How this tool works"> %}

**Gene lists** come from each vendor's public panel page. Panels change: it is your responsibility to confirm with the vendor. See the [Terms of Use](/termsofuse).

**Gene names.** Every gene has one official symbol, assigned by the [HUGO Gene Nomenclature Committee](https://www.genenames.org/help/faq/) (HGNC). Symbols are sometimes renamed (e.g. `MRE11A` is now `MRE11`), and many genes also have informal aliases (`A20` for `TNFAIP3`). The tool tries to convert every name to the current HGNC symbol before comparing.

| What you may see                   | What it means                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `BTK [1,2]`                        | Which preset sources list the gene, when more than one is loaded. See "Sources for loaded presets".                 |
| `MRE11A → MRE11`                   | A former symbol was matched to the current one.                                                                     |
| ⚠ Also an alias of `WWTR1`         | `TAZ` is `TAFAZZIN`'s former official symbol, but is also an informal name for `WWTR1`. Check you meant `TAFAZZIN`. |
| ⚠ Also a former symbol of `TCF7L1` | `TCF3` is a current symbol, but `TCF7L1` used to be called `TCF3`. Check which gene you meant.                      |
| Names more than one gene           | The name is used informally for several genes, with no official link to any one of them: pick the gene you meant.   |
| Not on any panel in this tool      | A typo, or a real gene none of these panels test.                                                                   |

{% </dropdown> %}
