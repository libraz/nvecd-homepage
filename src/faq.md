---
title: FAQ - nvecd
description: "Direct answers about nvecd: what it is for, the alternatives, crash loss, failover, memory, security, ranking quality, benchmarks and project maturity."
---

# Frequently asked questions

::: info Unfamiliar with a term?
Context, co-occurrence, fusion, snapshot and WAL are defined in the [Glossary](/docs/glossary).
:::

## Evaluating nvecd

### What is nvecd for?

nvecd returns related items: products bought together, similar products, a "for you" feed, articles close in meaning to the one being read. It is an in-memory search engine for item-to-item similarity, and it keeps two signals about the same item IDs:

- co-occurrence, derived from the events an application reports, such as views, purchases and likes;
- vector similarity, computed from embeddings the application stores.

A query answers from either signal, or from both blended into one ranking. Everything runs in one server process with one configuration file. Clients talk to it over a line-based TCP protocol or an optional JSON HTTP API. See the [Introduction](/docs/introduction).

### Does nvecd fit my use case?

It fits when what the application needs is a ranked list of item IDs that go with one item or one user:

| Use case | Guide |
|---|---|
| "Customers who bought this also bought", "readers of this article also read" | [Recommendations](/docs/use-cases/recommendations) |
| Similar products, including new products nobody has bought yet | [E-commerce](/docs/use-cases/e-commerce) |
| A "for you" feed that follows what each user reacts to now | [Real-time feed](/docs/use-cases/real-time-feed) |
| Suggestions for an anonymous visitor, from what they did earlier in the same visit | [Within a Session](/docs/use-cases/sessions) |
| A trending or best-seller list that follows recent activity | [Trending Now](/docs/use-cases/trending) |
| A search box that finds documents by meaning, and related articles | [Semantic search](/docs/use-cases/semantic-search) |

Each guide opens with the shortest command sequence for its case. [When is nvecd the wrong choice?](#when-is-nvecd-the-wrong-choice) lists the cases it does not fit.

### What do I need to send to nvecd?

At least one of two things, keyed by your own item IDs:

- User actions, one event per action: `EVENT <context> ADD <item> <score>`. The context is the grouping key, such as a user ID or a session ID. The score is an integer from 0 to 100 for how strong the action is.
- Embeddings of the items, with `VECSET <item> <f1> <f2> …`.

Metadata sent with `METASET` is optional and is only used to filter results. nvecd needs no item text, no feature table and no training data.

### Do I need an embedding model?

Not for recommendations from user actions alone. Co-occurrence needs only the events. An embedding model is needed for similar content, for search by meaning and for answers about items that have no events yet.

nvecd does not generate embeddings. It stores vectors that were produced elsewhere, indexes them and measures distance between them. The application encodes each item with any embedding model or hosted embedding API that returns a list of floats, and sends the result with `VECSET`. The first vector stored fixes the dimension for the whole store.

### How do I try nvecd?

Start a server from a package, the container image or a source build:

| Method | Platforms |
|---|---|
| RPM and DEB packages | Enterprise Linux 9 and 10, Ubuntu 22.04 and 24.04, on x86_64 and aarch64 |
| Container image `ghcr.io/libraz/nvecd` | `linux/amd64` and `linux/arm64` |
| Build from source | Linux and macOS |

There is no Windows build. [Getting started](/docs/getting-started) then runs one session from an empty server to a saved snapshot, and each guide under [Use cases](/docs/use-cases/) opens with the shortest command sequence for its case. See [Installation](/docs/installation) and [Docker deployment](/docs/docker-deployment).

### When is nvecd the wrong choice?

| Requirement | Why nvecd does not fit |
|---|---|
| The dataset is larger than one machine's memory | Every node holds the whole dataset in memory, and nothing is read from disk to answer a query |
| Writes must scale across nodes | There is one primary, no sharding and no distributed query |
| Ranking must come from a learned model over many features | nvecd blends two signals by weight and runs no model |
| The engine must produce embeddings from text or images | Vectors arrive already encoded |
| Encryption on the wire without a proxy | No port accepts TLS connections |
| Failover without an operator | Promotion is a manual command |
| Windows hosts | nvecd builds on Linux and macOS only |

[Comparison](/comparison) sets nvecd against other categories of tools.

### Is nvecd ready for production?

Not with the defaults, and not without accepting a pre-1.0 personal project. Out of the box the write-ahead log is off, the snapshot scheduler is off and no memory limit is set. The only automatic snapshot is the maintenance snapshot written after each decay, hourly by default, so a crash loses up to about an hour of writes. Without a memory limit the process grows until the operating system stops it. Change three settings before running it for real:

| Setting | Effect |
|---|---|
| `wal.enabled: true` | Writes after the newest snapshot survive a crash. With `wal.sync_on_write: true` as well, nothing acknowledged is lost |
| `snapshot.interval_sec` above 0 | Only a completed snapshot truncates the WAL, so this keeps the log and the replay at startup bounded. With the WAL on, decay no longer writes a maintenance snapshot |
| `memory.limit_mb` | Growing writes are refused at the limit instead of the process growing until it is killed |

[What do I lose on a crash?](#it-s-in-memory-what-exactly-do-i-lose-on-a-crash-or-a-power-failure) and [What happens at the memory limit?](#what-happens-at-the-memory-limit-eviction-refusal-or-an-oom-kill) give the detail.

Beyond configuration, the wire protocol and the configuration keys can still change between versions, failover is manual, and the sanitizer and integration test runs are not in CI. The [Project maturity](#project-maturity) questions give the detail.

### What licence is nvecd under?

The MIT License. The full text is in the `LICENSE` file of the [repository](https://github.com/libraz/nvecd).

## Compared with the alternatives

### Why not the vector extension of the database I already run, or a dedicated vector database?

If vector similarity is all you need, use one of those. nvecd's vector side does not do more than they do. nvecd is for applications that also need "chosen together" from user actions, and want both in one ranking.

What one process gives that two systems and glue code do not:

- One query blends both signals. `SIM <item> <k> mode=fusion` merges the co-occurrence and vector score lists inside the server. With two systems, the application fetches two lists and merges them itself.
- Co-occurrence is computed by the engine as events arrive. Next to a vector database, counting pairs, ageing them and taking them back is application code and a second store.
- Events, vectors and metadata share one snapshot and one write-ahead log, so a restart brings both signals back to the same point.

What a vector database has and nvecd does not: sharding, disk-backed indexes for data larger than memory, and managed hosting. Every nvecd node holds the whole dataset in memory. nvecd also has one distance metric per server, float32 vectors of at most 4096 components, and metadata filters whose conditions combine with AND only.

### I already run a vector database. Do I replace it or run both?

`mode=fusion` reads only the vectors nvecd itself holds. It cannot query another system. That leaves three setups:

| Setup | What nvecd holds | Fits when |
|---|---|---|
| Replace the vector database | Events and every vector | The corpus fits in one machine's memory, and nothing in the previous answer's list (sharding, disk-backed indexes, managed hosting) is needed |
| Run both, with a copy of the vectors in nvecd | Events, and the vectors of the items nvecd ranks, sent with `VECSET` | Behaviour and similarity should be blended in one query, and the copy fits in memory: about N × D × 4 bytes ([memory](#how-much-ram-do-i-need-for-n-items-d-dimensions-and-e-events)) |
| Run both, events only in nvecd | Events only; queries use `mode=events` | The vectors cannot be copied or do not fit. The application fetches a list from each system and merges them itself |

With a copy, the application writes each vector to both systems and deletes it from both (`VECDEL` or `ITEMDEL` on the nvecd side). The copy needs only the items that appear in related-item lists, not everything the vector database serves for search. Loading it the first time is described in [Loading existing data](/docs/operations#loading-existing-data).

### Isn't co-occurrence just item-to-item collaborative filtering from twenty years ago? Why not a learned model?

Yes, the event side is item-to-item co-occurrence, and nvecd runs no model. A pair's score is the product of the two items' scores in one context, summed over every context that holds both. See [How the pairwise score is computed](/docs/events-and-co-occurrence#how-the-pairwise-score-is-computed).

| It captures | It does not capture |
|---|---|
| What users actually chose together, from the second event onwards | Item or user features |
| Changes as they happen, with no training step and nothing to rebuild | Order inside a context: a pair counts the same whichever item came first |
| | Items nobody has acted on; that is what vectors and fusion cover |

A trained model, such as a two-tower model over user and item features, is the right tool when the ranking has to use many features or be optimized against a measured objective. nvecd does not replace one, and nothing in the repository measures nvecd's ranking quality against one.

### Why run a server at all? A SQL query or a nightly batch job can count "bought together".

It can. A self-join over an orders table counts the same pairs, and a nightly job is enough when a list up to a day old is acceptable. nvecd differs in when changes show:

| | Nightly batch job | nvecd |
|---|---|---|
| A new event counts | At the next run | Before `OK EVENT` is returned |
| An unlike, a dismissal or a deleted user is taken back | At the next run | Immediately, with `DEL`, a lower `SET` or `CTXDEL` |
| Old behaviour fades | However the job weights by date | Every `events.decay_interval_sec`, by `events.decay_factor` |
| Items nobody has acted on | Not covered | Covered by vectors and fusion |

If none of those rows matter, the batch job is less to operate.

### Why a custom text protocol instead of an existing wire protocol or gRPC?

Because nvecd shares its server, protocol and configuration machinery with [MygramDB](https://mygramdb.libraz.net), a full-text search engine by the same author. The line-oriented protocol comes from that lineage, and admin commands such as `INFO` answer in the same format on both. There is no gRPC.

The protocol can be driven with `nc` or `nvecd-cli`, and read as it is in a packet capture. Clients that want JSON use the HTTP API. Two surfaces reach the same engine and report the same scores:

| | TCP | HTTP |
|---|---|---|
| Default | Enabled, `127.0.0.1:11017` | Disabled; port 8080 when `api.http.enabled` is on |
| Format | One text line per command, pipelining allowed | JSON request and response bodies |
| Only here | `AUTH`, [runtime variables](/docs/glossary#runtime-variable), `CONFIG VERIFY` | Health probes and Prometheus `/metrics` |

The TCP protocol is also available on a Unix domain socket. See [TCP protocol](/docs/protocol) and [HTTP API](/docs/http-api).

### There's only a C/C++ client. What do I use from Python, Go or Node?

The HTTP API, or the TCP protocol over a plain socket. No client library ships for those languages. `libnvecdclient`, built from source, has a C++ class and a C API designed for FFI. The docs include a Python binding written with `ctypes` over the C API, as a recipe rather than a published package. `nvecd-cli` covers the command line. See [Client library](/docs/client-library).

## Durability and availability

### It's in-memory. What exactly do I lose on a crash or a power failure?

With the defaults, everything written after the newest snapshot. The write-ahead log (WAL) is off and no snapshot is scheduled. The one automatic snapshot is the one written after each decay pass, hourly by default, so the window is up to about an hour. With `events.decay_interval_sec: 0` there is no automatic snapshot, and only `DUMP SAVE` persists anything.

| Configuration | What can be lost |
|---|---|
| Defaults, WAL off | Writes after the newest snapshot: the hourly maintenance snapshot or the last `DUMP SAVE` |
| `wal.enabled: true`, fsync batched every `wal.sync_interval_ms` (default 100) | After a process crash, nothing acknowledged. After a power failure, the writes acknowledged since the last fsync: about the last 100 ms, plus the time one fsync takes |
| `wal.enabled: true` and `wal.sync_on_write: true` | Nothing that was acknowledged |

With `wal.include_vectors: false`, `VECSET` is not logged, so both WAL rows also lose the vectors written since the newest snapshot. On macOS, `fsync` does not flush the drive's own cache, so a power failure can lose more than the table says.

A write is appended to the WAL before it is applied. If an append fails, writes are refused until restart rather than acknowledged without a log record. A record torn at the end of the newest WAL segment is cut off and replay continues. A checksum mismatch anywhere else stops startup rather than starting from partial data.

With the WAL on, also set `snapshot.interval_sec`. Only a completed snapshot or a replica's full sync reclaims log space, so a WAL without snapshots grows without bound, and the server warns with `wal_without_snapshots` at startup. See [The durability window](/docs/persistence#the-durability-window).

### How long does a restart take?

Not measured through the server. On start, the server loads the newest valid snapshot, replays the WAL recorded after it, and rebuilds any ANN index from the restored vectors. The snapshot does not store the index, so `hnsw` and `ivf` are built from scratch on every start, and on a replica after every full sync. The listeners open only after that, so a port that answers already serves the recovered data. The nearest measurement is [Streaming ingest at scale](/benchmarks#streaming-ingest-at-scale): it times writing the event store and co-occurrence index to one snapshot file and reading it back, and reports the file size. That run calls the library directly and covers the event side only. It has no server, no WAL replay, no vectors in the snapshot and no index rebuild, so a restart with a vector corpus is still unmeasured. Time `DUMP SAVE` and a restart on your own data. See [Restart recovery](/docs/persistence#restart-recovery).

### How do I back up nvecd?

A completed snapshot file is the backup. Take one with `DUMP SAVE`, wait until `DUMP STATUS` reports `completed`, check it with `DUMP VERIFY`, then copy the file out of `snapshot.dir`. Copy only the snapshot file, not the `.walseq` file beside it. `snapshot.interval_sec` takes snapshots on a schedule, and `snapshot.retain` sets how many are kept. See [Backups](/docs/operations#backups).

### There's one writable node. What happens when the primary dies? Is failover automatic?

No. nvecd does not detect a failed primary or elect a new one. An operator promotes a replica with `REPLICATION PROMOTE` and points the other replicas at it with `REPLICATION FOLLOW`. Replication is asynchronous, so writes the old primary acknowledged but no replica had received are lost.

A planned move with `REPLICATION HANDOVER` loses no acknowledged write. `GET /health/primary` answers 200 only on the node that takes writes, for a router or a health checker. See [Replication](/docs/replication).

### Can it split-brain?

Yes. Nothing prevents two primaries. Promoting a replica while the old primary is still running and reachable leaves both accepting writes, on two histories that cannot be merged.

Each promotion starts a new history ID. A node whose history diverged is refused with `diverged` when it tries to follow again. `REPLICATION FOLLOW <host> <port> DISCARD` then drops its data and resynchronizes it, losing the writes it took alone. This detects a split after the fact; it does not prevent one. Stop the old primary from taking writes, for example by restarting it with `--standby`, before promoting. See [Unplanned failover](/docs/replication#unplanned-failover).

### How stale can a replica be?

There is no bound. The primary acknowledges a write before any replica has it. `INFO` reports `replication_lag_records` and `replication_lag_ms` on a replica, and the lag of each replica on the primary. A replica that holds back more than `replication.max_lag_mb` (default 4096) of WAL is disconnected, and then catches up or takes a full sync. A replica refuses writes with `ERROR READONLY Replica; writes go to the primary`. A client that writes to the primary and then reads from a replica, for example behind one load balancer, can miss its own write. Send a read that must see it to the primary. See [Monitoring](/docs/replication#monitoring).

## Scale and memory

### How much RAM do I need for N items, D dimensions and E events?

Vectors are arithmetic: about N × D × 4 bytes for the float32 matrix, plus a few bytes and the ID per vector. One million vectors of 768 dimensions take about 3 GB. An `hnsw` or `ivf` index is a separate allocation on top, and its size has no published formula.

Events have no closed formula, because their memory depends on how many co-occurrence partners each item accumulates. The units are 24 bytes per stored state plus each context's name and list, and one 12-byte slot per partner in an item's partner table, which is kept at most three quarters full. A linked pair has an entry in each item's table. [Streaming ingest at scale](/benchmarks#streaming-ingest-at-scale) reports the process RSS after a modelled production stream with the bounds below set. With the defaults the graph is unbounded. Bound it with `events.max_contexts`, `events.max_neighbors_per_item` and `events.min_support`. Add the query cache, 32 MB by default, and headroom for a fork-mode snapshot, which copies every page a write touches while it runs.

Size the machine by `process_rss_bytes`. `used_memory_bytes` in `INFO` counts events, vectors, co-occurrence and item metadata; it leaves out the cache and the ANN index, which `cache_memory_bytes` and `ann_index_bytes` report. `memory.limit_mb` is compared with the process's resident memory, not with `used_memory_bytes`. See [Memory sizing](/docs/performance#memory-sizing).

### What happens at the memory limit: eviction, refusal or an OOM kill?

Refusal, if a limit is set. Otherwise the operating system decides. With `memory.limit_mb` set, the server samples its resident memory once a second. At the limit, writes that grow the data are refused with `ERROR NOMEMORY` (HTTP `507`). Deletes, reads and snapshots are still served, and nothing is evicted to make room.

The limit is off by default. Without it, nothing in nvecd refuses a write, and the process grows until the operating system stops it. Because the limit is sampled, writes in the last second before a sample can overshoot it. A replica applies replicated records whatever its own limit, so give replicas at least the primary's memory. See [Memory limit](/docs/operations#memory-limit).

### Can it scale beyond one machine?

For reads, yes; for data size and writes, no. One primary streams its WAL to read replicas, and each replica serves reads from its own full copy. There is no sharding, clustering or distributed query. Every node holds the whole dataset and is sized as one server. Replication needs the WAL with vector bodies on both nodes. See [Replication](/docs/replication).

### What is the write ceiling?

Not measured through the server. All writes go to one node, and each one is logged and applied in order under a single write lock. With `wal.sync_on_write: true`, each write also takes its own fsync inside that lock, so the ceiling is about one write per fsync of the device. The only ingest benchmark calls the library with no network in the path, on the event side only: a stream with more contexts than `events.max_contexts` keeps, so contexts are evicted throughout. [Streaming ingest at scale](/benchmarks#streaming-ingest-at-scale) describes it, including the longest single write, and [What is not measured](/benchmarks#what-is-not-measured) lists the gaps.

## Security

### Is there authentication, TLS or access control?

One shared password, a source-address list, and no TLS.

| Setting | Default | Restricts |
|---|---|---|
| `network.allow_cidrs` | `127.0.0.1/32` | Source addresses for TCP, HTTP and replication |
| `network.monitoring_allow_cidrs` | Empty | Addresses admitted to the health probes and metrics only |
| `security.requirepass` | Empty | Write and admin commands |

With the password set, write and admin commands need `AUTH` on TCP, or an `Authorization` header (Bearer or Basic) on HTTP. Read commands and searches stay open. There are no users, no roles and no per-command permissions, and no delay or lockout after a failed `AUTH`. If the password is the only barrier, turn on `api.rate_limiting`. The address lists take IPv4 ranges only, and a client connecting over IPv6 matches none of them, so nvecd serves IPv4 clients only. The bind addresses likewise take an IPv4 literal; a host name or an IPv6 address there fails the configuration load. The Unix domain socket bypasses the address list; its file permissions are its access control.

The TCP protocol, the HTTP API and the replication stream are all plaintext, passwords included. `NVECD_SECURITY_REQUIREPASS` in the environment keeps the password out of the file. See [Access control](/docs/operations#access-control).

### Is it safe to expose nvecd to the internet?

No. Every port is plaintext, including the password when one is sent. The password guards only write and admin commands: searches and `CTXGET`, which returns a context's items, answer without it. The defaults bind to `127.0.0.1` and admit only loopback.

Keep every port on a private network, with `network.allow_cidrs` limited to the application hosts and `security.requirepass` set. Put a TLS-terminating proxy or a tunnel in front where traffic crosses an untrusted network. Rate limiting, `api.rate_limiting`, is off by default and works per client address.

## Events and ranking

### What should a context be?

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

A state at score 0 still marks the item as seen in that context, but it takes part in no pair. With `events.negative_signals` on, a `DEL` also lowers the item's pairs with the other items in that context, and nothing later takes that back. See [The three verbs](/docs/events-and-co-occurrence#the-three-verbs).

### How are two incomparable scores combined into one ranking?

By normalizing each list to 0–1 within itself, then adding them with weights. Fusion runs the co-occurrence search and the vector search for three times `top_k` candidates each. Under `fusion_method=linear`, the default, each list is min-max normalized: its weakest candidate becomes 0 and its strongest 1. The weakest candidate therefore adds nothing from that side, however real its raw score. A list of one candidate, or of equal scores, is not spread; each score is kept as it is, clamped to 0–1. See [Normalizing before merging](/docs/fusion#normalizing-before-merging). The two lists are unioned and summed with weights 0.6 for the vector side and 0.4 for the event side, so an item found by one side only can still rank.

When one side has no candidates, its weight is dropped and the other side answers alone at its own scale. `fusion_method=rrf` uses ranks instead of scores, with a fixed rank constant of 60. Because the window is three times `top_k`, linear fusion scores can change with `top_k`. See [Fusion](/docs/fusion).

### Why should I trust the default 0.6/0.4 weights? Can I tune fusion or turn it off?

Don't take them on trust. Nothing in the repository measures ranking quality for them; they are a starting point. What can change:

| Control | Scope |
|---|---|
| `similarity.fusion_vector_weight`, `similarity.fusion_event_weight` | The whole server, at startup |
| `adaptive=on`, or `similarity.adaptive_fusion` | Weights that follow each item's number of co-occurrence neighbours |
| `fusion_method=rrf` | One query |
| `mode=events` or `mode=vectors` | One query, with fusion off |

There is no per-query weight. `explain=on` on `SIM` or `REC` shows each row's raw and normalized scores and the weights applied. Judge the blend on your own data with it. See [Adaptive fusion](/docs/fusion#adaptive-fusion).

### Won't popular items dominate every result?

Under the raw co-occurrence score, they can. Two per-query options counter it:

- `events_norm=popularity` on `SIM` and `REC` divides each pair score by the square root of the two items' popularity.
- `fusion_method=rrf` blends by rank, so a few very large raw scores stop dominating the merge.

`events.max_neighbors_per_item` trims by raw score. It can already have dropped a niche pair that normalization would rank high, so raise it when using normalization. See [Popularity normalization](/docs/events-and-co-occurrence#popularity-normalization).

### What stops bots and spam events from skewing the results?

Very little. nvecd has no bot detection and no per-user or per-context event-rate limit. What bounds one actor:

- A context holds one state per item, capped at 100, so one context adds at most 100 to an item's score.
- A context holds at most `events.context_buffer_size` items, 50 by default.
- A repeated `ADD` with the same context, item and score inside `events.dedup_window_sec`, 60 seconds by default, is dropped.
- `api.rate_limiting`, off by default, limits requests per client address.

Many contexts can still lift an item. Filter automated traffic before it reaches nvecd.

### Is a write applied twice if I retry it after a timeout?

It can be. The server applies a command once it has read it, even when the reply never reaches the client. A timeout means the outcome is unknown.

- `SET` and `DEL` are safe to resend with the same `timestamp=`.
- A resent `ADD` is counted twice, unless the first copy is still inside `events.dedup_window_sec`. Read the context with `CTXGET` before resending, or send a `SET` instead.

See [Write commands](/docs/protocol#write-commands).

### Do old interactions fade?

Yes, by default. The decay scheduler multiplies every co-occurrence and popularity score by `events.decay_factor` (default 0.99) every `events.decay_interval_sec` seconds (default 3600). A background sweep removes entries that decay brings below the threshold. Setting `decay_interval_sec` to 0 turns decay off.

The schedule survives a restart: on start, the server applies the intervals it missed in one step. A separate setting, `events.temporal_cooccurrence` (off by default), weights each pair by the time between its two events. See [Decay](/docs/events-and-co-occurrence#decay).

### How does nvecd handle cold start for new items?

A new item with a vector and no events is ranked on its vector alone. When one side returns no candidates, fusion drops it and gives the other side a weight of 1, so the new item's score is not scaled down. The [e-commerce short version](/docs/use-cases/e-commerce#the-short-version) shows it: a product with no events gets similar products, while `mode=events` returns nothing for it.

<DocDiagram name="cold-start" alt="A new item has an embedding but no events, so fusion ranks it on its vector alone. As the item's co-occurrence neighbours accumulate, the fusion weight shifts from the vector side towards the event side." />

With adaptive fusion (`adaptive=on`, or `similarity.adaptive_fusion`), the weight follows the item's own data. It starts at 0.9 on the vector side and moves towards the event side as the item gains co-occurrence neighbours, reaching 0.2 at 50 neighbours with the defaults. An item with neither events nor a vector gets an empty result. See [Adaptive fusion](/docs/fusion#adaptive-fusion).

### Can I get "more like this" from vectors alone, with no events?

Yes. `SIM <item> <k> mode=vectors` ranks by the item's embedding alone, and the items need no events. `SIMV` takes a raw query vector, such as the embedding of a search phrase, and always searches vectors only. The [semantic search short version](/docs/use-cases/semantic-search#the-short-version) shows both.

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

## Search accuracy and benchmarks

### flat, hnsw or ivf: when is an exact scan the right answer?

Whenever its latency is acceptable at your corpus size, because it is the only exact option. `similarity.index_type` is fixed at startup:

| Index | Behaviour |
|---|---|
| `flat` (default) | Scans every vector; exact results. Cost grows with the number of vectors times the dimension |
| `hnsw` | Searches a graph; recall is tuned with `hnsw_ef_search` |
| `ivf` | Probes a few partitions; until training at `ivf_train_threshold` vectors, queries scan exactly |

`vectors.distance_metric` selects `cosine` (default), `dot` or `l2`, once for the whole server. Vectors are float32 with at most 4096 components. The first vector stored fixes the dimension, and moving to a model with another dimension means loading the new vectors into a server started on an empty data directory. See [Vector search](/docs/vector-search) and [Search latency](/benchmarks#search-latency).

### Do filters break approximate search?

They can return fewer than `top_k` rows. On `hnsw` and `ivf`, a filtered query fetches three times `top_k` candidates, drops those that fail the filter, and doubles the fetch until `top_k` remain or the index runs out. The exact `flat` scan evaluates the filter on every row, so it fills `top_k` whenever enough matching items exist. Fusion does not widen its fetch for a filter, and `min_score` is applied after the top `k` are chosen. See [Filtering, top-k and min_score](/docs/vector-search#filtering-top-k-and-min-score).

### Are the benchmarks honest? What hardware, what baseline, and how do I reproduce them?

They are not a comparison. No other system is measured, and the baseline is nvecd's own exhaustive scan. They measure the engine called as a library on one machine, with no network and no server in the path. [Measurement environment](/benchmarks#measurement-environment) gives the machine and the method, and the [Benchmarks](/benchmarks) page says how to run each binary. [What is not measured](/benchmarks#what-is-not-measured) lists the gaps.

### Approximate-index recall looks fine on synthetic data. What about real embeddings?

Not measured on real embeddings. The benchmark reports recall on two synthetic corpora: uniformly random vectors, the hard case for any graph or partition index, and clustered vectors, closer in shape to real embeddings. [Approximate index recall](/benchmarks#approximate-index-recall) shows both and what each one stands for. Recall also varies between runs on the same corpus, because the `hnsw` and `ivf` builds are seeded at random, so that page gives the median of all runs with the lowest and highest. Measure recall on a sample of your own vectors against `flat` before choosing `hnsw` or `ivf`, over more than one build.

### Can a cached result be stale after a write?

No. Each cache key includes generation counters for the co-occurrence, vector, metadata and dataset state. A write moves a counter, so entries computed before it can no longer be found. A result computed while a write landed is discarded rather than stored. Entries also expire by TTL. Unfiltered `SIMV` queries are not cached at all. See [Invalidation](/docs/caching#invalidation).

### Does the cache help with a continuous event stream?

Mostly not for event and fusion queries. Every events or fusion `SIM` key records the co-occurrence generation, so any event that changes a score makes every such entry unreachable. `REC` and `TOP` are never cached, and neither is a `SIMV` without `filter=` or `diversify=`. A search that took less than `cache.min_query_cost_ms` (default 10) is not stored, which excludes a `flat` search over a few thousand vectors. The cache pays off for read-mostly data, for vector-only searches while no vectors are being written, and for slow searches such as a selective filter over a large `hnsw` index. See [What is cached](/docs/caching#what-is-cached) and [Invalidation](/docs/caching#invalidation).

## Data and privacy

### Does CTXDEL really remove a user's data from the rankings, the WAL and the snapshots?

From the rankings, immediately; from disk, only as newer files replace older ones. If the context is the user ID, `CTXDEL <ctx>` subtracts every state the context holds from co-occurrence and popularity, removes the context, and is logged to the WAL. Some contributions cannot be taken back exactly:

- a state that `events.context_buffer_size` or `events.max_contexts` already dropped, while `events.retract_on_evict` is off, the default;
- a pair trimmed by `events.max_neighbors_per_item` or `events.min_support`;
- a negative signal.

`CTXDEL` gives the same reply for a context the server no longer holds, such as one `events.max_contexts` evicted. It then removes nothing and writes no WAL record, and with `events.retract_on_evict` off the evicted context's contributions stay in the rankings until decay wears them down, or for good with `events.decay_interval_sec: 0`. Turn on `events.retract_on_evict` where deletion requests must be exact.

Where a deleted context remains:

| Where | Holds the context | Until |
|---|---|---|
| rankings (co-occurrence and popularity) | no, apart from the contributions listed above | — |
| WAL segments | yes, the earlier events | a completed snapshot truncates them |
| WAL kept for a replication listener | yes, up to `replication.wal_retain_mb` (default 1024) beyond the truncation | it falls out of that budget |
| the next snapshot | no | — |
| older automatic snapshots | yes | `snapshot.retain` (default 3) prunes them as newer ones are written |
| files saved under another name with `DUMP SAVE` | yes | never pruned; delete them yourself |
| replicas | each keeps its own WAL and snapshot files | the rows above, applied on each replica |
| a restore of an older snapshot | brings the context back | re-send the deletes after the restore |

No command scrubs older files. See [`CTXDEL`](/docs/protocol#ctxdel) and [Retraction](/docs/events-and-co-occurrence#retraction).

### How do I remove an item completely?

Send `ITEMDEL <id>`. It removes the item from every store: its states in every context, its co-occurrence edges, its popularity, its vector and its metadata. The ID then stays on a deleted list.

| After `ITEMDEL` | Result |
|---|---|
| `EVENT` for the ID | Accepted and dropped |
| `VECSET` or `METASET` for the ID | Refused with `ERROR GONE` |
| `SIM` for the ID | An empty result |

`VECDEL` removes only the vector and keeps the metadata. The deleted list is part of the snapshot, so restoring a snapshot taken before an `ITEMDEL` brings the item back. Re-send the deletions after such a restore; `ITEMDEL` is safe to repeat. See [Restoring after ITEMDEL](/docs/persistence#restoring-after-itemdel).

### Does nvecd send telemetry?

No. nvecd's own code opens no outbound connection except replication to a primary you configure, and nothing is sent to the project or to any third party. None of the bundled third-party libraries makes a network call at run time. Building from source downloads pinned third-party dependencies at build time.

## Project maturity

### It's pre-1.0. What can break when I upgrade?

The wire protocol and the configuration keys can still change between versions. Read the release notes before upgrading.

- Take a `DUMP SAVE` before stopping the old server, and start the new one from it.
- A newer server reads older snapshots, but an older server may refuse a snapshot the newer one wrote. Keep the last older snapshot if a rollback may be needed.
- In a replica set, upgrade the replicas first, then move the primary role to an upgraded replica with `REPLICATION HANDOVER`, then upgrade the old primary. A replica can follow a primary only when the primary's WAL, snapshot and protocol versions fall within what the replica supports, so an old node may be unable to follow a new primary. The handover reply says so with `follow_blocked=true`.

See [Persistence](/docs/persistence#backups-and-copying-state-between-machines) for the upgrade notes.

### How is it tested?

With unit and integration tests in GoogleTest and a Python end-to-end suite. Not all of them run in CI:

| Check | Where it runs |
|---|---|
| Unit tests in a Debug build, with coverage uploaded | CI, on `main` and pull requests |
| Format check, unit tests, the end-to-end suite, clang-tidy on changed files | CI, on pushes to `develop` |
| Installing and starting each built package | Release workflow |
| Integration-labelled tests: snapshots, WAL crash recovery, replication | Locally only |
| AddressSanitizer and ThreadSanitizer builds | Locally only |
| macOS | Not automated |

There is no fuzzing and no UndefinedBehaviorSanitizer build. See [Development](/docs/development).

### Why C++17, and what guards memory safety?

The language comes from the same lineage as the protocol: nvecd shares its server, protocol and configuration machinery with [MygramDB](https://mygramdb.libraz.net), the same author's full-text search engine, which is also written in C++17. What guards memory safety in CI is compiler warnings (`-Wall -Wextra -Wpedantic`, not treated as errors), unit tests in a Debug build, and clang-tidy on changed files. AddressSanitizer and ThreadSanitizer are CMake options that are run locally, not in CI.

### Who maintains it?

nvecd is a personal project by libraz, released under the MIT License, and one person maintains it. No release schedule or support period is promised, and before 1.0 no compatibility between versions is promised either. Report a bug as an issue on [GitHub](https://github.com/libraz/nvecd/issues), and a security issue through a private GitHub security advisory rather than a public issue.

## Where to go next

- [Getting started](/docs/getting-started) - one session end to end: events, vectors, the three search modes and a snapshot.
- [Why nvecd](/why) - the problem it addresses and what it does not try to do.
- [Comparison](/comparison) - nvecd against the alternatives, including when not to use it.
- [Glossary](/docs/glossary) - the terms these answers use.
