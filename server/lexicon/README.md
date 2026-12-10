# English dictionary data

The bundled lexicon is derived from Princeton WordNet and the Open English WordNet community’s 2025 release. See [the combined license and attribution](LICENSE.md).

The SQLite database retains headwords, glosses and inflections, derives synonym lists from shared synsets, and adds a spelling-search index. It can be rebuilt from the [2025 LMF archive](https://en-word.net/static/english-wordnet-2025.xml.gz) with `python3 scripts/study/build-wordnet.py archive.xml.gz server/lexicon/oewn-2025.sqlite` using a new output path. The workspace dictionary and user vocabulary are stored separately.
