---
title: "nvecd use cases: recommendations, e-commerce, feeds, search"
description: "Six end-to-end nvecd guides run against a live server: recommendations, sessions, trending lists, e-commerce, real-time feeds and semantic search."
---

# Use cases

Pick the guide that matches what you want to build. Each one opens with the shortest command sequence for its case and the response it gets, then explains the detail. Every command in them was run against a live server.

| What you want to build | What you send to nvecd | What you ask nvecd | Guide |
|---|---|---|---|
| "Customers who bought this also bought", "readers of this article also read" | User actions only, such as views, purchases and clicks. No embedding model | `SIM <item> mode=events` for an item, `REC <user> mode=events` for a user | [Recommendations](/docs/use-cases/recommendations) |
| "Because you viewed this" on the next page of the same visit, for visitors who may not be logged in | User actions keyed by a session ID. No embedding model | `REC <session>`, with `TOP` when the visit has no history yet | [Within a session](/docs/use-cases/sessions) |
| A "trending now" or best-seller list, the same for every visitor | User actions, plus a category for filtering. No embedding model | `TOP`, with `filter=` or `diversify=` | [Trending now](/docs/use-cases/trending) |
| Similar products on a product page, including new products nobody has bought yet | User actions and product embeddings | `SIM <item>` in the default fusion mode, with `filter=` | [E-commerce](/docs/use-cases/e-commerce) |
| A "for you" feed that follows what each user reacts to now | A continuous stream of views, likes and skips | `REC <user>` after each reaction | [Real-time feed](/docs/use-cases/real-time-feed) |
| A search box that finds documents by meaning, and related articles | Document embeddings only | `SIMV` with the query's embedding, `SIM <item> mode=vectors` for related articles | [Semantic search](/docs/use-cases/semantic-search) |

| Guide | What it covers after the short version |
|---|---|
| [Recommendations](/docs/use-cases/recommendations) | Context keys, scores, `SIM` and `REC`, `TOP`, decay and pruning. |
| [Within a session](/docs/use-cases/sessions) | How `REC` weights the session's items, `max_seeds`, `exclude_seen`, and what to do when a visit ends. |
| [Trending now](/docs/use-cases/trending) | What popularity counts, decay as the definition of "now", `filter=`, `exclude=` and `diversify=`. |
| [E-commerce](/docs/use-cases/e-commerce) | Engagement-weighted events, product embeddings, `mode=fusion` with adaptive weighting, and metadata filters. |
| [Real-time feed](/docs/use-cases/real-time-feed) | A short half-life, negative signals, the settings that bound memory, and exploration slots. |
| [Semantic search](/docs/use-cases/semantic-search) | `SIMV` retrieval from a query vector, the relevance cutoff, the ANN index choice, and recall at corpus scale. |

Each guide also says where its use case runs into something nvecd does not do. Read [Recommendations](/docs/use-cases/recommendations) first if you read more than one. It is the smallest complete system, and the others build on its vocabulary.
