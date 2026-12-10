---
title: FAQ - nvecd
description: Answers to common questions about nvecd, covering memory sizing, restarts, cold start, deleting data, replicas, TLS, authentication, clients and licensing.
---

# Frequently asked questions

::: info Unfamiliar with a term?
Context, co-occurrence, fusion, snapshot and WAL are defined in the [Glossary](/docs/glossary).
:::

## General

### What is nvecd?

nvecd is an in-memory search engine for item-to-item similarity. It keeps two signals about the same item IDs:

- co-occurrence, derived from the events an application reports, such as views, purchases and likes;
- vector similarity, computed from embeddings the application stores.

A query answers from either signal, or from both blended into one ranking. Everything runs in one server process with one configuration file. Clients talk to it over a line-based TCP protocol or an optional JSON HTTP API. See the [Introduction](/docs/introduction).

### Does nvecd generate embeddings?

No. nvecd stores vectors that were produced elsewhere, indexes them and measures distance between them. The application encodes each item with its own model and sends the result with `VECSET`. The first vector stored fixes the dimension for the whole store.

### Does nvecd train a model?

No. The co-occurrence index is updated from each event as it arrives, with no training step. Fusion is a weighted sum of two normalized score lists, not an inference step. A ranking learned from user and item features needs an offline-trained recommender; nvecd does not replace one. See [Why nvecd](/why).

### When is nvecd the wrong choice?

| Requirement | Why nvecd does not fit |
|---|---|
| The dataset is larger than one machine's memory | Every node holds the whole dataset in memory, and nothing is read from disk to answer a query |
| Writes must scale across nodes | There is one primary, no sharding and no distributed query |
| Ranking must come from a learned model over many features | nvecd blends two signals by weight and runs no model |
| The engine must produce embeddings from text or images | Vectors arrive already encoded |
| Encryption on the wire without a proxy | No port speaks TLS |
| Windows hosts | nvecd builds on Linux and macOS only |

[Comparison](/comparison) sets nvecd against other categories of tools.

## Data model and events

### What is a context, and how do I choose one?

A context is the grouping key of an event: the first argument of `EVENT`. Two items are associated when the same context holds a state for both of them.

| Context | Associates |
|---|---|
| A user ID | The items one person interacted with |
| A session ID | The items seen in one visit |
| An order ID | The items bought together |

Narrower contexts give sharper associations from fewer events. Wider ones fill the index faster but mix unrelated interests. Set `events.max_contexts` when contexts are not drawn from a closed set, such as one per visitor. See [Events and co-occurrence](/docs/events-and-co-occurrence#contexts).

### What is the difference between ADD, SET and DEL?

Each verb sets the item's score in one context, an integer from 0 to 100.

| Verb | New score | Typical use |
|---|---|---|
| `ADD n` | The old score plus `n`, capped at 100 | Clicks, views, plays |
| `SET n` | `n` | A rating, a like, a bookmark |
| `DEL` | 0 | An unlike or a dismissed recommendation |

A state at score 0 still marks the item as seen in that context, but it takes part in no pair. See [The three verbs](/docs/events-and-co-occurrence#the-three-verbs).

### Do old interactions fade?

Yes, by default. The decay scheduler multiplies every co-occurrence and popularity score by `events.decay_factor` (default 0.99) every `events.decay_interval_sec` seconds (default 3600). A background sweep removes entries that decay brings below the threshold. Setting `decay_interval_sec` to 0 turns decay off.

The schedule survives a restart: on start, the server applies the intervals it missed in one step. A separate setting, `events.temporal_cooccurrence` (off by default), weights each pair by the time between its two events. See [Decay](/docs/events-and-co-occurrence#decay).

### How do I delete a user's data?

If the context is the user ID, send `CTXDEL <ctx>`. It subtracts every state the context holds from co-occurrence and popularity, then removes the states and the context. The HTTP form is `POST /ctxdel`.

Some contributions cannot be taken back exactly:

- a state that `events.context_buffer_size` or `events.max_contexts` already dropped;
- a pair trimmed by `events.max_neighbors_per_item` or `events.min_support`;
- a negative signal.

A snapshot file written before the delete still contains the context. The cost of `CTXDEL` grows with the square of the number of states in the context. See [`CTXDEL`](/docs/protocol#ctxdel) and [Retraction](/docs/events-and-co-occurrence#retraction).

### How do I remove an item completely?

Send `ITEMDEL <id>`. It removes the item from every store: its states in every context, its co-occurrence edges, its popularity, its vector and its metadata. The ID then stays on a deleted list.

| After `ITEMDEL` | Result |
|---|---|
| `EVENT` for the ID | Accepted and dropped |
| `VECSET` or `METASET` for the ID | Refused with `ERROR GONE` |
| `SIM` for the ID | An empty result |

`VECDEL` removes only the vector and keeps the metadata. The deleted list is part of the snapshot, so restoring a snapshot taken before an `ITEMDEL` brings the item back. Re-send the deletions after such a restore; `ITEMDEL` is safe to repeat. See [Restoring after ITEMDEL](/docs/persistence#restoring-after-itemdel).

### Is a write applied twice if I retry it after a timeout?

It can be. The server applies a command once it has read it, even when the reply never reaches the client. A timeout means the outcome is unknown.

- `SET` and `DEL` are safe to resend with the same `timestamp=`.
- A resent `ADD` is counted twice, unless the first copy is still inside `events.dedup_window_sec`. Read the context with `CTXGET` before resending, or send a `SET` instead.

See [Write commands](/docs/protocol#write-commands).

## Vectors and search

### Which distance metrics and index types are available?

`vectors.distance_metric` selects `cosine` (default), `dot` or `l2`. The metric is global and fixed at startup. `similarity.index_type` selects the index:

| Index | Behaviour |
|---|---|
| `flat` (default) | Scans every vector; exact results |
| `hnsw` | Searches a graph; recall is tuned with `hnsw_ef_search` |
| `ivf` | Probes a few partitions after training; queries scan until training finishes |

A vector holds at most 4096 components. See [Vector search](/docs/vector-search) and [Choosing an index type](/docs/performance#choosing-an-index-type).

### Can I change the vector dimension later?

Not on a store that holds vectors. The first vector stored fixes the dimension, and every later `VECSET` of another length is refused. The dimension is restored on restart, even when the store is empty. To move to an embedding model with another dimension, load the new vectors into a server started on an empty data directory. See [When the dimension is fixed](/docs/vector-search#when-the-dimension-is-fixed).

### Can I search with a vector that is not stored?

Yes. `SIMV` takes a raw query vector, such as the embedding of a search phrase, and returns the nearest stored items. It always searches vectors only. Fusion needs an item ID to look up co-occurrence, so `SIMV` takes no `mode=` option. See [Querying by a raw vector](/docs/vector-search#querying-by-a-raw-vector).

### Can I filter results by item attributes?

Yes. `METASET` stores typed attributes per item, and `filter=` matches them with comparison and set operators. The filter runs while candidates are collected, so a filtered query still returns up to `top_k` matching items. It works in every mode, and an item needs no vector to carry metadata. See [Metadata and filtering](/docs/vector-search#metadata-and-filtering).

## Fusion and ranking

### What does fusion do?

Fusion runs the co-occurrence search and the vector search independently, puts each result list on a 0 to 1 scale, and adds them with weights. The defaults are 0.6 for the vector side and 0.4 for the event side. The two lists are unioned, so an item found by only one side can still rank. `mode=fusion` is the default for `SIM` and `REC`. See [Fusion](/docs/fusion).

### How does nvecd handle cold start for new items?

A new item with a vector and no events is ranked on its vector alone. When one side returns no candidates, fusion drops it and gives the other side a weight of 1, so the new item's score is not scaled down.

<DocDiagram name="cold-start" alt="A new item has an embedding but no events, so fusion ranks it on its vector alone. As the item's co-occurrence neighbours accumulate, the fusion weight shifts from the vector side towards the event side." />

With adaptive fusion (`adaptive=on`, or `similarity.adaptive_fusion`), the weight follows the item's own data. It starts at 0.9 on the vector side and moves towards the event side as the item gains co-occurrence neighbours, reaching 0.2 at 50 neighbours with the defaults. An item with neither events nor a vector gets an empty result. See [Adaptive fusion](/docs/fusion#adaptive-fusion).

### What does nvecd return for a new user with no history?

`REC` recommends from the items a context holds. An unknown context, or one with no item at a positive score, answers with no results. The application can fall back to `TOP`, which returns the most popular items, with the same `filter=` and `exclude=` options. See [`REC`](/docs/protocol#rec).

### Are scores comparable across modes?

No. Each mode has its own scale.

| Query | Score range |
|---|---|
| `mode=events` | Unbounded sums of event scores |
| `mode=vectors` with `cosine` | −1 to 1 |
| `mode=vectors` with `dot` | Unbounded |
| `mode=vectors` with `l2` | 0 to 1 |
| `mode=fusion` with both sides present | 0 to 1 |

When one side is empty, a fusion result keeps the scale of the side that answered. A `min_score` cutoff tuned for one mode or one fusion method needs to be chosen again for another. See [Normalizing before merging](/docs/fusion#normalizing-before-merging).

### Should I use linear or rank-based fusion?

| | `fusion_method=linear` (default) | `fusion_method=rrf` |
|---|---|---|
| Uses | The score gaps | Only the order |
| Prefer it when | The raw scores carry meaningful spread | A few very popular items dominate the co-occurrence scores |

See [Rank-based fusion](/docs/fusion#rank-based-fusion).

## Caching and performance

### How much memory does nvecd need?

Vector memory is arithmetic: about `vectors × dimension × 4` bytes for the matrix, plus a few bytes and the ID per vector. At dimension 768, one million vectors take about 3 GB. An `hnsw` or `ivf` index is a separate allocation on top.

Event memory has no formula, because it depends on how many neighbours each item accumulates. Bound it with `events.max_neighbors_per_item`, `events.max_contexts` and `events.min_support`. The query cache holds 32 MB by default. A fork-mode snapshot copies every page a write touches while it runs, so leave headroom for it.

Size the machine by what the operating system reports for the process (`process_rss_bytes`), and use the per-store fields in `INFO` to see which side grows. See [Memory sizing](/docs/performance#memory-sizing).

### What happens when memory runs out?

With `memory.limit_mb` set, the server samples its resident memory once a second. Once it reaches the limit, writes that grow the data are refused with `ERROR NOMEMORY` (HTTP `507`). Deletes, reads and snapshots are still served.

The limit is off by default. Without it, nothing in nvecd refuses a write, and the process grows until the operating system stops it. A replica applies replicated records whatever its own limit, so give replicas at least the primary's memory. See [Memory limit](/docs/operations#memory-limit).

### Can a cached result be stale after a write?

No. Each cache key includes generation counters for the co-occurrence, vector, metadata and dataset state. A write moves a counter, so entries computed before it can no longer be found. A result computed while a write landed is discarded rather than stored. Entries also expire by TTL. Unfiltered `SIMV` queries are not cached at all. See [Invalidation](/docs/caching#invalidation).

### How fast is nvecd?

It depends on the mode and the index. A co-occurrence query costs what the queried item's neighbour list costs, whatever the corpus size. A `flat` vector query scans the whole corpus, so its cost grows with the number of vectors and the dimension. A fusion query costs both.

Measured figures are on [Benchmarks](/benchmarks). [Performance](/docs/performance) explains which settings change what.

## Persistence and replication

### What happens when nvecd restarts?

The server loads the newest valid snapshot, then replays the write-ahead log (WAL) recorded after it. The listeners open only after recovery, so a port that answers already serves the recovered data. ANN indexes are rebuilt from the restored vectors during startup.

The WAL is off by default. Without it, a restart recovers only the last completed snapshot, and shutdown does not write one. Run `DUMP SAVE` before a planned stop in that case. See [Restart recovery](/docs/persistence#restart-recovery).

### How much data can a crash lose?

| Configuration | What survives a crash |
|---|---|
| WAL enabled, `wal.sync_on_write: true` | Every acknowledged write |
| WAL enabled, batched fsync | Everything except the last `wal.sync_interval_ms` |
| WAL disabled (default) | Everything up to the last completed snapshot |

With the WAL enabled, also set `snapshot.interval_sec`. Only a completed snapshot truncates the log, so a WAL without snapshots grows without bound. See [The durability window](/docs/persistence#the-durability-window).

### How do I back up nvecd?

A completed snapshot file is the backup. Take one with `DUMP SAVE`, wait until `DUMP STATUS` reports `completed`, check it with `DUMP VERIFY`, then copy the file out of `snapshot.dir`. Copy only the snapshot file, not the `.walseq` file beside it. `snapshot.interval_sec` takes snapshots on a schedule, and `snapshot.retain` sets how many are kept. See [Backups](/docs/operations#backups).

### Can nvecd run on several machines?

Yes, as one primary with read replicas. The primary streams its WAL to each replica, and every replica serves reads from its own full copy. Writes go to the primary only.

There is no sharding, clustering or distributed query. Every node holds the whole dataset and is sized as one server. Replication is asynchronous, and both nodes need the WAL with vector bodies. See [Replication](/docs/replication).

### Is there automatic failover?

No. nvecd does not detect a failed primary or elect a new one. An operator promotes a replica with `REPLICATION PROMOTE`. Writes the old primary acknowledged but no replica had received are lost in that case. A planned move with `REPLICATION HANDOVER` loses no acknowledged write. `GET /health/primary` answers 200 only on the node that takes writes, for routing. See [Replication](/docs/replication#limits-and-non-goals).

## Operations and security

### Does nvecd support TLS?

No. The TCP protocol, the HTTP API and the replication stream are all plaintext, passwords included. Keep every port on a private network, or put a TLS-terminating proxy or a tunnel in front of it. See [Access control](/docs/operations#access-control).

### How does authentication work?

`security.requirepass` sets one password. With it set, write and admin commands need `AUTH` on TCP, or an `Authorization` header (Bearer or Basic) on HTTP. Read commands and searches stay open, so on an untrusted network the address list is what keeps data from being read.

| Setting | Default | Restricts |
|---|---|---|
| `network.allow_cidrs` | `127.0.0.1/32` | Source addresses for TCP, HTTP and replication |
| `network.monitoring_allow_cidrs` | Empty | Addresses admitted to the health probes and metrics only |
| `security.requirepass` | Empty | Write and admin commands |

`NVECD_SECURITY_REQUIREPASS` in the environment keeps the password out of the file. See [Access control](/docs/operations#access-control).

### Should I use the TCP protocol or the HTTP API?

Both reach the same engine and the same write path, and they report the same scores.

| | TCP | HTTP |
|---|---|---|
| Default | Enabled, `127.0.0.1:11017` | Disabled; port 8080 when enabled |
| Format | One text line per command, pipelining allowed | JSON request and response bodies |
| Only here | `AUTH`, runtime variables, `CONFIG VERIFY` | Health probes and Prometheus `/metrics` |

The same protocol as TCP is also available on a Unix domain socket. See [TCP protocol](/docs/protocol) and [HTTP API](/docs/http-api).

### Which client libraries are available?

`libnvecdclient` is a shared library with a C++ class and a C API, installed by building from source. The C API is designed for FFI, and the docs include a Python binding written with `ctypes`. There is no packaged client for other languages. Any language can call the HTTP API, and any line-based socket client can speak the TCP protocol. `nvecd-cli` covers the command line. See [Client library](/docs/client-library).

### How do I install nvecd?

| Method | Platforms |
|---|---|
| RPM and DEB packages | Enterprise Linux 9 and 10, Ubuntu 22.04 and 24.04, on x86_64 and aarch64 |
| Container image `ghcr.io/libraz/nvecd` | `linux/amd64` and `linux/arm64` |
| Build from source | Linux and macOS |

The packages ship the server and the CLI. There is no Windows build. See [Installation](/docs/installation) and [Docker deployment](/docs/docker-deployment).

## Project status

### Is nvecd stable enough to upgrade without care?

nvecd is pre-1.0. The wire protocol and the configuration keys can still change between versions. Read the release notes before upgrading.

- Take a `DUMP SAVE` before stopping the old server, and start the new one from it.
- A newer server reads older snapshots, but an older server may refuse a snapshot the newer one wrote. Keep the last older snapshot if a rollback may be needed.
- In a replica set, a node may be unable to follow a primary that runs a newer version. Upgrade it before it follows.

See [Persistence](/docs/persistence#backups-and-copying-state-between-machines) for the upgrade notes.

### What licence is nvecd under?

The MIT License. The full text is in the `LICENSE` file of the [repository](https://github.com/libraz/nvecd).

### Where do I report a bug or a security issue?

Open an issue on [GitHub](https://github.com/libraz/nvecd/issues). Report a security issue through a private GitHub security advisory rather than a public issue.
