---
title: nvecd compared with vector databases and recommenders
description: Compare nvecd with a vector database, a search engine with vectors, an offline-trained recommender, a key-value store with a vector module and SQL counts.
---

# nvecd compared with the alternatives

Several kinds of system overlap with nvecd, and none does exactly the same job. This page compares them by category, states where nvecd fits, and states where it does not.

::: info The assumption behind this comparison
The job compared here is item-to-item similarity served online: "related items", "more like this", "recommended for this session". For full-text search, analytics or a system of record, nvecd is not a candidate, and the categories below are the reference points.
:::

## The categories

| Category | Short name in the tables | What it is |
|---|---|---|
| Dedicated vector database | Vector DB | A service built to store embeddings and run nearest-neighbour search over them |
| Search engine with a vector field | Search engine | A text search engine that also indexes an embedding per document |
| Offline-trained recommender | Offline model | A model, such as matrix factorization or a neural ranker, trained in batch on interaction history and served from its output |
| Key-value store with a vector module | KV + vectors | A general in-memory data store with an add-on for vector search |
| Co-occurrence in SQL | SQL counts | Pair counts computed by a self-join over an interactions table, or kept in a counter table the application updates |

## What each one computes

| | nvecd | Vector DB | Search engine | Offline model | KV + vectors | SQL counts |
|---|---|---|---|---|---|---|
| Vector similarity | flat, HNSW or IVF; cosine, dot or L2 | Yes, usually with more index and compression options | Yes | Through learned item embeddings | Yes | No |
| Co-occurrence from events | Built in, updated per event | Built by the application | Built by the application | Learned from history at training time | Counters the application maintains | Yes, the whole purpose |
| Both signals in one query | `mode=fusion`, optionally adaptive | Application merges two result sets | Application merges two result sets | Inside the model | Application merges | Application merges |
| Freshness of the behavioural signal | Next query after the event | Whatever the application builds | Whatever the application builds | Last training run | Next query after the write | Last refresh of the counts, or the next query with a counter table updated per event |
| Ageing of old behaviour | Scheduled decay and a per-pair half-life | Not applicable | Not applicable | Retraining on a recent window | Application logic | Application logic |
| Full-text search | No | Varies | Yes | No | Varies | Database feature |
| Learned ranking | No | Varies | Varies | Yes | No | No |

## How each one runs

| | nvecd | Vector DB | Search engine | Offline model | KV + vectors | SQL counts |
|---|---|---|---|---|---|---|
| Deployment | One process, one configuration file | Service or cluster | Single node or cluster | Training pipeline plus a serving layer | Existing data store plus a module | Existing database |
| Data larger than memory | No | Commonly | Yes | Depends on the serving layer | Usually not | Yes |
| Scale-out | Asynchronous read replicas; no sharding | Sharding and replication | Sharding and replication | Depends on the serving layer | Replication; clustering varies | Database replication |
| Writers | One primary | Varies | Varies | Batch | Varies | Database's model |
| Encryption on the wire | None | Commonly supported | Commonly supported | Depends on the serving layer | Commonly supported | Commonly supported |

## Where nvecd fits

nvecd is a good fit when all of these hold:

- The question is "which items go with this item" or "which items go with this session", answered online.
- Interaction events arrive continuously, and a new interaction should change the next answer.
- Some items are new and have embeddings but no interactions yet.
- The dataset fits in one machine's memory, with room for the process, the ANN index and the copy-on-write cost of fork-mode snapshots.
- The network between the application and nvecd is private, or TLS can be terminated in front of it.

nvecd also works with one signal alone. A deployment with no vectors is an event-based recommender ([Recommendations](/docs/use-cases/recommendations)). A deployment with no events is an in-memory vector search with metadata filtering ([Semantic search](/docs/use-cases/semantic-search)).

## Where each alternative fits better

### Dedicated vector database

Choose it when vector search is the whole job and the corpus is large. It scales past one machine, often keeps data on disk, and usually offers more index types and vector compression than nvecd's flat, HNSW and IVF. Co-occurrence and the merge of two ranked lists then stay in the application.

Keeping one does not rule out nvecd beside it, either with a copy of the vectors or with events only. [Replace it or run both?](/faq#i-already-run-a-vector-database-do-i-replace-it-or-run-both) compares the setups.

### Search engine with a vector field

Choose it when users type queries and keyword relevance matters. nvecd has no text index. Its `filter=` matches stored metadata fields with comparison and set operators only, and conditions combine with AND.

### Offline-trained recommender

Choose it when ranking must learn from many features: user attributes, item attributes, time, price, position. nvecd's fusion is a weighted sum of two normalized score lists, not a trained model. The cost of the offline model is freshness: a new interaction or a new item counts only after the next training run. Some systems use both, with fast candidate retrieval in front of a learned ranking stage the application runs.

### Key-value store with a vector module

Choose it when the application already runs that store and needs vector search beside its other data. Co-occurrence can be built from its data structures, but scoring, decay, retraction and pruning are then application code that nvecd provides as engine features.

### Co-occurrence in SQL

Choose it when the interactions are already in a relational database, the counts can be refreshed in batch, and new items can wait for data. The self-join grows with the square of the items per context, so it is usually run as a periodic job rather than per request. A counter table updated on every event is as fresh as nvecd. What nvecd adds over it is decay of old pairs, exact retraction when an item leaves a context, pruning of weak pairs, and the vector side with fusion for items that have no events yet. With SQL counts, those are left to the application.

## When not to use nvecd

| Situation | Why nvecd does not fit |
|---|---|
| The dataset does not fit in one machine's memory | Every node holds the whole dataset, and nothing is read from disk to answer a query. There is no sharding. At dimension 768, a million vectors take about 3 GB for the matrix alone ([Memory sizing](/docs/performance#memory-sizing)) |
| Traffic must be encrypted end to end | The TCP protocol, the HTTP API and the replication stream are plaintext, passwords included. A TLS-terminating proxy or a tunnel covers the network, but the last hop into nvecd is plaintext |
| More than one node must accept writes | One primary takes every write. There is no multi-primary mode and no conflict resolution |
| Failover must happen without an operator | nvecd does not detect a failed primary or elect a new one. Promotion is an operator's command. `GET /health/primary` then tells a load balancer which node takes writes |
| Clients connect over IPv6 | nvecd listens on IPv4 only. A bind address must be an IPv4 literal, the address lists take IPv4 ranges only, and an IPv6 client matches none of them |
| Reads must require a password | `security.requirepass` protects write and admin commands only. Reads are restricted by source address with `network.allow_cidrs` |
| Ranking must come from a trained model | Fusion is a weighted sum; nvecd runs no inference |
| Users search by keywords | There is no text index or text relevance scoring |
| Items need several embeddings, or several metrics | Each item has one vector. The dimension is fixed by the first vector stored, and `vectors.distance_metric` is global and set at startup. A second embedding space needs a second nvecd process |
| Vectors have more than 4096 components | `VECSET` rejects a vector longer than 4096 |
| Embeddings must be generated by the engine | nvecd stores and compares vectors; a client produces them |
| The on-disk format and client ABI must stay stable across upgrades | nvecd has not reached 1.0, and both have changed between releases ([Persistence](/docs/persistence#upgrading-to-snapshot-format-version-3)) |

## Performance

[Benchmarks](/benchmarks) describes how search latency, component costs and approximate index recall are measured, and on what machine. No other system is measured there.

## Where to go next

- [Why nvecd](/why) - the problem it addresses and what it does not try to do.
- [Getting started](/docs/getting-started) - one session end to end: events, vectors, the three search modes and a snapshot.
- [Use cases](/docs/use-cases/) - six guides, each built from one realistic application.
- [FAQ](/faq) - durability, scale, security and project maturity.
