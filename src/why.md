---
title: Why nvecd - item similarity from behaviour and embeddings
description: The problem nvecd solves, how co-occurrence and vector similarity combine in one process, how fusion handles cold start, and what nvecd is not built for.
---

# Why nvecd

nvecd answers one question online: given an item, which other items belong next to it. Products bought together, similar products, a "for you" feed and related articles are all this question. It answers from two kinds of evidence at once, what users did with the items and what the items contain. Both are held in memory in one process.

## The problem

A "related items" or "more like this" list needs two signals that usually live in different systems.

- Behaviour. Items acted on together in one session, one basket or one user's history are related. The count of how often two items share such a context is called co-occurrence.
- Content. Items whose embeddings are close are related. An embedding is a vector that a model produced from an item's text, image or attributes.

Each signal fails where the other works. A new item has no behaviour yet, so co-occurrence knows nothing about it. Two items bought together may describe unrelated things, so their embeddings are far apart.

Serving both usually means two systems: a vector store, and an association table the application maintains next to it. Every request queries both and merges two ranked lists in application code.

nvecd keeps both indexes in one process. Events update co-occurrence as they arrive. Vectors are indexed as they are stored. One query returns one ranking computed from both.

<DocDiagram name="signal-comparison" alt="With two systems, the application writes to an association store and a vector database separately and reconciles two ranked lists itself. With nvecd, one process holds the co-occurrence index and the vector index, blends both lists, and returns one ranking from one query." />

The trade-off is that every node holds the whole dataset in memory.

## Two signals

| | Co-occurrence | Vector similarity |
|---|---|---|
| Written with | `EVENT <context> ADD <item> <score>` | `VECSET <item> <f1> <f2> …` |
| Answers | Which items were acted on together | Which items have close embeddings |
| Available for an item | After the item appears in events | As soon as its vector is stored |
| Cannot see | Items nobody has touched | How items are used together |
| Computed by | nvecd, from the event stream, with no training step | An external model; nvecd stores, indexes and compares the vectors |

The two signals use the same item IDs and are maintained separately. An item can have events, a vector, or both. [Events and co-occurrence](/docs/events-and-co-occurrence) and [Vector search](/docs/vector-search) describe each one in full.

## Fusion

The two signals are never combined at write time. Each is kept in its own index, and the blend is computed per query. Neither index stores anything about the blend, and each query chooses its own mode and merge method.

`SIM <item> <k> mode=fusion` queries both sides and merges the results. Fusion is the default mode.

1. Each side returns its own candidates.
2. Each list is scaled to 0–1 within itself, because raw co-occurrence sums and cosine similarities are on different scales.
3. The two scaled scores are added with weights. The defaults are 0.6 for the vector side and 0.4 for the event side, set by `similarity.fusion_vector_weight` and `similarity.fusion_event_weight`.

The candidates of the two sides are unioned, not intersected. An item found by only one side can still rank. `fusion_method=rrf` merges by rank position instead of score value, which helps when a few very popular items dominate the co-occurrence sums. [Fusion](/docs/fusion) has the formulas and a worked example.

## Cold start

Cold start is the period when an item is new and has no interaction history. Co-occurrence returns nothing for it. Vector similarity works for it the moment its embedding is stored.

<DocDiagram name="cold-start" alt="A new item has an embedding but no events, so fusion ranks it on its vector alone. As the item's co-occurrence neighbours accumulate, the fusion weight shifts from the vector side towards the event side." />

Fusion handles this without a switch in the application:

- When one side returns no candidates, its weight is dropped and the other side scores at full weight. A brand-new item is ranked on its vector alone, and its score is not scaled down for the missing signal.
- With adaptive fusion (`adaptive=on`, or `similarity.adaptive_fusion` in the configuration), the vector weight follows how many co-occurrence neighbours the item has. With the defaults it is 0.9 for an item with no neighbours and falls to 0.2 once the item has 50.

An item therefore moves from content-ranked to behaviour-ranked as its events accumulate.

## Online, with no batch job

Every write takes effect on the next query. Nothing is recomputed offline.

| Need | How nvecd handles it |
|---|---|
| Old behaviour should stop dominating | Scheduled decay multiplies every score by `events.decay_factor` each `events.decay_interval_sec` (0.99 every hour by default) |
| A user removed an item from a basket | `EVENT <context> DEL <item>` takes back that item's contribution; `events.negative_signals` also pushes the pair down |
| An item was withdrawn | `ITEMDEL` removes it from every context, from the graph and from the vector store |
| Restart without losing state | Events, vectors and metadata share one snapshot and, with `wal.enabled`, one write-ahead log |
| More read capacity | Read-only replicas follow the primary's write-ahead log asynchronously |

## What nvecd is not

| nvecd is not | Consequence |
|---|---|
| An embedding model | Items are encoded elsewhere and the vectors sent with `VECSET` |
| A distributed database | One process holds the whole dataset in memory. Replicas are full, read-only copies. There is no sharding |
| A learned ranker | Fusion is a weighted sum of two normalized score lists. Nothing is trained |
| A full-text search engine | There is no text index. `filter=` matches stored metadata fields with comparison and set operators |
| Encrypted on the wire | No port speaks TLS. Keep nvecd on a private network, or put a TLS-terminating proxy or a tunnel in front of it |

[Comparison](/comparison#when-not-to-use-nvecd) turns these limits into concrete situations where another kind of system is the better choice.

nvecd has not reached 1.0. The snapshot format and the client library ABI have both changed between releases. Read [Persistence](/docs/persistence#upgrading-to-snapshot-format-version-3) before an upgrade, and keep a snapshot from the old release until the new one is confirmed.

## Where to go next

- [Comparison](/comparison) - nvecd against vector databases, search engines, offline recommenders and hand-built co-occurrence, including when not to use it.
- [Introduction](/docs/introduction) - the model in more detail.
- [Getting started](/docs/getting-started) - one session end to end: events, vectors, the three search modes and a snapshot.
- [Recommendations](/docs/use-cases/recommendations) - a recommender built from events alone.
- [E-commerce](/docs/use-cases/e-commerce) - adding product vectors and adaptive fusion.
- [Benchmarks](/benchmarks) - measured search latency and index recall, with the measurement environment.
