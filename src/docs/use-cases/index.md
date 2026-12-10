---
title: "nvecd use cases: recommendations, e-commerce, feeds, search"
description: Four end-to-end nvecd guides, each run against a live server with real responses, covering recommendations, e-commerce, real-time feeds and semantic search.
---

# Use cases

Pick the guide that matches what you want to build. Each one opens with the shortest command sequence for its case and the response it gets, then explains the detail. Every command in them was run against a live server.

| What you want to build | What you send to nvecd | Guide |
|---|---|---|
| "Customers who bought this also bought", "readers of this article also read" | User actions only, such as views, purchases and clicks. No embedding model | [Recommendations](/docs/use-cases/recommendations) |
| Similar products on a product page, including new products nobody has bought yet | User actions and product embeddings | [E-commerce](/docs/use-cases/e-commerce) |
| A "for you" feed that follows what each user reacts to now | A continuous stream of views, likes and skips | [Real-time feed](/docs/use-cases/real-time-feed) |
| A search box that finds documents by meaning, and related articles | Document embeddings only | [Semantic search](/docs/use-cases/semantic-search) |

| Guide | What it covers after the short version |
|---|---|
| [Recommendations](/docs/use-cases/recommendations) | Context keys, scores, `SIM` and `REC`, `TOP`, decay and pruning. |
| [E-commerce](/docs/use-cases/e-commerce) | Engagement-weighted events, product embeddings, `mode=fusion` with adaptive weighting, and metadata filters. |
| [Real-time feed](/docs/use-cases/real-time-feed) | A short half-life, negative signals, the settings that bound memory, and exploration slots. |
| [Semantic search](/docs/use-cases/semantic-search) | `SIMV` retrieval from a query vector, the relevance cutoff, the ANN index choice, and recall at corpus scale. |

Each guide also says where its use case runs into something nvecd does not do. Read [Recommendations](/docs/use-cases/recommendations) first if you read more than one. It is the smallest complete system, and the other three build on its vocabulary.
