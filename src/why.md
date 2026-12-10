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

Neither signal can answer every case on its own. A new item has no behaviour yet, so co-occurrence says nothing about it. Two items bought together may describe unrelated things, so their embeddings are far apart.

Serving both usually means two systems: a vector store, and an association table the application maintains next to it. Every request queries both and merges two ranked lists in application code.

nvecd keeps both indexes in one process. Events update co-occurrence as they arrive. Vectors are indexed as they are stored. One query returns one ranking computed from both. The trade-off is that every node holds the whole dataset in memory.

<DocDiagram name="signal-comparison" alt="With two systems, the application writes to an association store and a vector database separately and reconciles two ranked lists itself. With nvecd, one process holds the co-occurrence index and the vector index, blends both lists, and returns one ranking from one query." />

[Introduction](/docs/introduction) describes the two signals, how each is written and what each answers alone.

## One ranking, new items included

The blend is computed per query, never at write time. `SIM <item> <k> mode=fusion`, the default mode, scales each side's candidates to 0–1 within its own list, so the weakest candidate of each list scores 0 on that side. A list of one, or of equal scores, keeps its raw score clamped to 0–1. It then adds the two scores with weights, 0.6 for the vector side and 0.4 for the event side by default. The candidates are unioned, so an item found by only one side still ranks. `fusion_method=rrf` merges by rank position instead, which helps when a few very popular items dominate the co-occurrence sums.

The same query covers cold start, the period when an item is new and has no interaction history. When one side returns no candidates, its weight is dropped and the other side scores at full weight, so a brand-new item is ranked on its vector alone and its score is not scaled down. With adaptive fusion (`adaptive=on`, or `similarity.adaptive_fusion`), the vector weight follows how many co-occurrence neighbours the item has: 0.9 with none and 0.2 once it has 50, with the defaults. The application does not switch modes as an item matures. [Fusion](/docs/fusion) has the formulas and a worked example.

## Online, with no batch job

Every write takes effect on the next query to the primary, and on a replica once it has applied the record. Nothing is recomputed offline.

| Need | How nvecd handles it |
|---|---|
| Old behaviour should stop dominating | Scheduled decay multiplies every score by `events.decay_factor` each `events.decay_interval_sec` (0.99 every hour by default) |
| A user removed an item from a basket | `EVENT <context> DEL <item>` takes back that item's contribution; `events.negative_signals` also pushes the pair down |
| An item was withdrawn | `ITEMDEL` removes it from every context, from the co-occurrence index and from the vector store |
| Coming back after a restart | Events, vectors and metadata share one snapshot and, with `wal.enabled`, one write-ahead log. With `wal.sync_on_write` as well, nothing acknowledged is lost; with the defaults, a crash loses up to about an hour of writes |
| More read capacity | Read-only replicas follow the primary's write-ahead log asynchronously |

## What nvecd is not

| nvecd is not | Consequence |
|---|---|
| An embedding model | Items are encoded elsewhere and the vectors sent with `VECSET` |
| A distributed database | One process holds the whole dataset in memory. Replicas are full, read-only copies. There is no sharding and no cross-node query, and no node promotes itself to primary |
| A store for data larger than memory | All data lives in memory. The disk holds only snapshots and the write-ahead log, and nothing is read from disk to answer a query |
| A learned ranker | Fusion is a weighted sum of two normalized score lists. Nothing is trained |
| A full-text search engine | There is no text index. `filter=` matches stored metadata fields with comparison and set operators |
| Encrypted on the wire | No port speaks TLS. Keep nvecd on a private network, or put a TLS-terminating proxy or a tunnel in front of it |

[Comparison](/comparison#when-not-to-use-nvecd) turns these limits into concrete situations where another kind of system is the better choice.

nvecd has not reached 1.0. The snapshot format and the client library ABI have both changed between releases. Read [Persistence](/docs/persistence#upgrading-to-snapshot-format-version-3) before an upgrade, and keep a snapshot from the old release until the new one is confirmed.

## Where to go next

- [Comparison](/comparison) - nvecd against vector databases, search engines, offline recommenders and hand-built co-occurrence, including when not to use it.
- [Introduction](/docs/introduction) - the two signals, what each answers alone and how cold start is handled.
- [Getting started](/docs/getting-started) - one session end to end: events, vectors, the three search modes and a snapshot.
- [Recommendations](/docs/use-cases/recommendations) - a recommender built from events alone.
- [E-commerce](/docs/use-cases/e-commerce) - adding product vectors and adaptive fusion.
- [Benchmarks](/benchmarks) - how search latency, index recall and event ingest are measured, on what machine, and what is not measured.
