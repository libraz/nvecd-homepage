---
title: "nvecd use cases: recommendations, e-commerce, feeds, search"
description: Four end-to-end nvecd guides, each run against a live server with real responses, covering recommendations, e-commerce, real-time feeds and semantic search.
---

# Use cases

Four end-to-end guides for building an application on nvecd, each built around one thing nvecd does. Every command in them was run against a live server and shows the response the server actually sent. Each guide also says where its use case runs into something nvecd does not do.

| Guide | What it teaches |
|---|---|
| [Recommendations](/docs/use-cases/recommendations) | A recommender built from interaction events alone, with no vectors and no embedding model. |
| [E-commerce](/docs/use-cases/e-commerce) | Engagement-weighted events, product embeddings, `mode=fusion` with adaptive weighting, and metadata filters. |
| [Real-time feed](/docs/use-cases/real-time-feed) | A high-rate engagement stream with a short half-life, negative signals, and the settings that bound memory. |
| [Semantic search](/docs/use-cases/semantic-search) | `SIMV` retrieval from a query vector over a document corpus, the ANN index choice, and recall at corpus scale. |

Read [Recommendations](/docs/use-cases/recommendations) first. It is the smallest complete system, and the other three build on its vocabulary.
