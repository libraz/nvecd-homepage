---
title: nvecd Introduction - Event and Vector Signals in One Engine
description: Learn how nvecd keeps co-occurrence from events and vector similarity in one process, what each signal answers alone, and how fusion blends them per query.
---

# Introduction

nvecd is a server for "related items": products bought together, similar products, a "for you" feed, articles close in meaning to the one being read. The application sends it what users do and, if it has them, embeddings of the items. It then asks nvecd for the items that go with one item, or for one user. [Use cases](/docs/use-cases/) shows each of these with the commands it takes.

Inside, nvecd is an in-memory search engine. It keeps two independent signals about the same items and answers a query from either one, or from both blended into a single ranking. This page describes the model the engine is built on and the shape of problem it fits. Read it before deciding whether nvecd suits a workload, or before the guides that assume the model.

<DocDiagram name="overview" alt="An application writes what happened with EVENT and what each item looks like with VECSET, then asks for the neighbours of an item or a vector with SIM or SIMV. The event signal keeps per-context history and the items seen together, in the EventStore and the CoOccurrenceIndex. The vector signal keeps one vector per item, in the VectorStore and an AnnIndex that is flat, HNSW or IVF. Search, in the SimilarityEngine, ranks by one signal or both blended, with mode=events, mode=vectors or the default mode=fusion, and returns a ranked list of items and scores. A repeated query is answered from the SimilarityCache on a hit and runs the search only on a miss. The two signals are independent, so an item can be found by its events, by its vector or by both." />

## Two signals

The first signal is behavioural. A client reports an interaction with `EVENT <context> ADD <item> <score>`.

- The context is a grouping key: a session, a user, a basket, a page view.
- The score is an integer weight in the range 0 to 100.

Items that appear in the same context are treated as associated. The strength of the association grows with the weights of the events that produced it. Nothing outside the engine computes this. The co-occurrence index is derived from the event stream as it arrives, with no training step and no model.

The second signal is a vector, and it comes from outside. `VECSET <item> <f1> <f2> …` stores an embedding a client has already produced. nvecd does not encode anything: it stores vectors, indexes them and measures distance between them under the configured metric. The first vector stored fixes the dimension, and every later vector must match it.

The two signals describe the same item IDs but are maintained separately. An item can have events and no vector, a vector and no events, or both.

## Holding both in one process

"Items acted on together" and "items whose embeddings are close" are different questions. Answering both usually means running a vector database alongside an association store built in the application, then reconciling two ranked lists at request time.

nvecd keeps both indexes in one process, so the merge happens where both score lists already are. `SIM <item> <k> mode=fusion` returns one ranking, computed from one query, over one dataset.

One process also means one place to persist, one place to restore and one write path. Events, vectors and metadata go into the same snapshot. With `wal.enabled`, they also go into the same write-ahead log, so a restart brings back both signals at the same point in time. `wal.include_vectors: false` leaves vectors to the snapshot alone. See [Persistence](/docs/persistence).

In a deployment, nvecd sits beside the application as one server. The application sends events and vectors to it, asks it for similar items, and nvecd keeps its snapshots and write-ahead log on local disk.

## What each signal answers alone

| | Co-occurrence | Vector similarity |
|---|---|---|
| Answers questions about | Behaviour: what actually happened in the traffic | Content |
| Available for an item | Once the item appears in events | As soon as the item has an embedding, even if nobody has interacted with it |
| Needs a representation of the item's content | No, so it works for items with no usable text or image | Yes, the embedding |
| Sees | Associations content similarity cannot see, such as two unrelated products bought in one basket | Nothing about how items are used together |
| Scores | Unbounded sums, not similarities in [0, 1] | Computed under the configured metric |

Vector search can also be queried by a raw vector that belongs to no stored item at all (`SIMV`).

See [Events and co-occurrence](/docs/events-and-co-occurrence) and [Vector search](/docs/vector-search).

## The cold-start asymmetry

The two signals do not become useful at the same time. Co-occurrence for an item nobody has touched is empty. The item has no entry in the co-occurrence index at all, so `SIM` with `mode=events` returns zero results for it. Vector similarity for that same item is fully available the moment its embedding is stored.

<DocDiagram name="cold-start" alt="A new item has an embedding but no events, so only the vector signal answers for it and fusion ranks it on its vector alone. An established item has both signals, and the fusion weight shifts from the vector side towards the event side as its co-occurrence neighbours accumulate." />

Fusion makes the transition between the two continuous, rather than a switch the application has to throw.

When one source has no candidates, its weight is dropped and the surviving source is renormalized to one. A brand-new item is therefore ranked purely on its vector, and its score is not scaled down for the missing signal.

With `adaptive=on` (or `similarity.adaptive_fusion` in the configuration), the weight follows each item's own data density:

| Co-occurrence neighbours of the item | Vector weight |
|---|---|
| Few | Starts near `adaptive_max_vector_weight` |
| Approaching `adaptive_maturity_threshold` | Falls towards `adaptive_min_vector_weight` |

An item moves from content-ranked to behaviour-ranked as evidence accumulates, without a cutover. See [Fusion](/docs/fusion).

## How it compares

Against a general-purpose vector database and against an embedded ANN library:

| | nvecd | general-purpose vector database | embedded ANN library |
|---|---|---|---|
| Vector search | flat, HNSW or IVF, cosine / dot / L2 | yes | yes |
| Co-occurrence from an event stream | built into the engine | application's problem | out of scope |
| Blending both signals in one query | `mode=fusion`, optionally adaptive | application merges two result sets | out of scope |
| Ageing of associations | scheduled decay, plus per-pair temporal half-life | not applicable | not applicable |
| Down-weighting on a removal | `EVENT … DEL` with negative signals | not applicable | not applicable |
| Metadata filtering | comparison and set operators on stored metadata | yes | varies |
| Deployment | one process, one configuration file | service or cluster | linked into the application |
| Scale-out | asynchronous primary/replica replication, no sharding | sharding and replication | not applicable |
| Working set | resident in memory | commonly disk-backed | in-process |

nvecd differs in the middle rows of the nvecd column. Co-occurrence is a first-class engine feature, not something assembled from a key-value store. The blend between it and vector similarity is computed per query. Associations decay, so old behaviour stops dominating.

nvecd is behind in the bottom rows. Every node holds the whole dataset. A primary streams its write-ahead log to read replicas, but there is no sharding, no distributed query and no managed offering. Promoting a replica is an operator's command. [Replication](/docs/replication) describes the primary and replica set.

## What nvecd does not do

| nvecd does not | Instead |
|---|---|
| Produce embeddings | Items are encoded elsewhere and the result is sent with `VECSET` |
| Serve a dataset larger than memory | Snapshots and the write-ahead log make a restart recoverable; nothing is read from disk to answer a query |
| Rank with a model | Fusion is a weighted sum of two normalized score lists, not an inference step |
| Run as a cluster | Each node holds the whole dataset, there is no cross-node query, and no node elects a new primary by itself |

## Next steps

- [Getting started](/docs/getting-started) - runs one session end to end: events, vectors, all three search modes and a snapshot.
- [Installation](/docs/installation) - packages, the container image and building from source.
- [Events and co-occurrence](/docs/events-and-co-occurrence) - the scoring rule, decay and pruning.
- [Vector search](/docs/vector-search) - metrics and the ANN index types.
- [Fusion](/docs/fusion) - weights, normalization and adaptive blending.
- [Use cases](/docs/use-cases/) - six guides, each built from one realistic application.
- [Architecture](/docs/architecture) - the layers, the threads and the path a request takes.
- [Glossary](/docs/glossary) - every term these pages use, defined in one place.
