---
title: "nvecd Glossary - Events, Vectors and Fusion Terms"
description: "Definitions of the terms the nvecd docs use: contexts, states, co-occurrence, decay, ANN indexes, distance metrics, fusion, RRF, snapshots and the WAL."
---

# Glossary

Terms as nvecd uses them. Where general machine-learning usage is broader, the definition here is the one the code implements.

## Events and co-occurrence

### event

A record that a user did something with an item, such as viewing, buying or clicking it. It is sent as `EVENT <context> <ADD|SET> <item> <score> [timestamp=<epoch_sec>]` or `EVENT <context> DEL <item> [timestamp=<epoch_sec>]`. Each form changes the item's state in the context: `ADD` adds to the score up to 100, `SET` replaces it and `DEL` sets it to 0, taking back the item's contribution. An event for an item `ITEMDEL` deleted is dropped, and an event that leaves the state unchanged is acknowledged without being stored or logged. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### context

A group that interactions are collected under, such as a session, a user or a basket. It is the grouping key of an `EVENT` command: anything that makes two interactions belong together can be a context. Items in the same context co-occur. A context is forgotten with `CTXDEL` and read with `CTXGET`. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### state

The score an item currently holds in one context, with the timestamp of the newest event applied to it. A context holds at most one state per item and at most `events.context_buffer_size` states. A new item in a full context drops the state at score 0 changed longest ago, or, if none is at 0, the state changed longest ago. `events.retract_on_evict` decides whether its contribution to the co-occurrence index goes with it. `CTXGET` lists a context's states. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### co-occurrence

The association between two items that were acted on in the same context. Each context that holds both items contributes the product of their two scores, and the contributions add up into one symmetric score per pair. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### co-occurrence partner

Another item whose co-occurrence score with a given item is positive. An item can hold at most `events.max_neighbors_per_item` partners (the setting's "neighbors" are these), and the weakest by absolute score are dropped past it. `SIM <item> <k> mode=events` returns the query item's partners. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### co-occurrence index

The in-memory structure that holds every co-occurrence pair score and every item's popularity. A pair's score is stored in both directions, so reading an item's row lists its partners. Events update it, the decay scheduler ages it as a whole, and every write prunes it. It is part of a snapshot and is read back by recovery. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### co-occurrence search

A search that finds the items chosen together with a given item most often. It is `SIM <item> <k> mode=events` and returns the query item's highest-scoring [co-occurrence partners](#co-occurrence-partner), with their raw summed scores, or with popularity-normalized scores under `events_norm=popularity`. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### decay

The gradual fading of old behaviour, so that recent interactions count more than old ones. Every co-occurrence score is reduced periodically by the factor `events.decay_factor`, applied every `events.decay_interval_sec` seconds by a background scheduler. The reduction is lazy and constant-time, a background sweep removes what falls under the threshold, and the schedule continues across restarts. It is what keeps old behaviour from dominating and what bounds the growth of the scores. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### dedup window

A short period during which a repeated identical event is ignored, set by `events.dedup_window_sec`. An `ADD` event repeating the same context, item and score inside the window is acknowledged but not applied, so a client retry does not inflate a co-occurrence score. `SET` and `DEL` need no window: a repeat leaves the stored state unchanged. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### popularity

The sum of an item's current scores over every context, which `TOP` ranks by. It shrinks with every decay cycle along with the other scores. It counts engagement, not impressions. Popularity normalization and exploration slots both use it. See [Events and co-occurrence](/docs/events-and-co-occurrence#popularity-normalization).

### negative signal

A way to make a removal count against an item, not only erase it. With `events.negative_signals` enabled, a `DEL` event also lowers the removed item's co-occurrence score with each other item in the context, by that item's score times `events.negative_weight`, on top of taking back its own contribution. A pair driven to zero or below stops appearing in results. Disabled by default, in which case a `DEL` only takes its own contribution back. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### popularity normalization

A correction that stops very common items from dominating co-occurrence results. It is `events_norm=popularity` on `SIM` and `REC`. Each co-occurrence pair's score is divided by `sqrt(max(P_i, 1) × max(P_j, 1))`, where `P` is an item's popularity, so an item that appears in most contexts no longer outranks one that co-occurs with the query item more consistently. The default `events_norm=none` returns raw sums. See [Events and co-occurrence](/docs/events-and-co-occurrence#popularity-normalization).

### support (minimum support)

A cutoff that drops weak co-occurrence pairs, set by `events.min_support`. Co-occurrence pairs whose absolute score is below it are removed on writes and by the background sweep, which bounds memory in a long-running co-occurrence index whose scores decay. Zero disables it. See [Events and co-occurrence](/docs/events-and-co-occurrence).

### pruning

Removing weak pairs and surplus partners from the co-occurrence index. Every write prunes the items it touched: partners past `events.max_neighbors_per_item` and pairs below `events.min_support` are erased in both directions, and the background sweep removes whatever falls under the threshold. An erased pair stays gone until the same two items are scored together again. See [Events and co-occurrence](/docs/events-and-co-occurrence#retention-bounds).

### temporal co-occurrence

Co-occurrence that counts interactions close in time more than interactions far apart. With `events.temporal_cooccurrence` enabled, each pair's contribution is multiplied by a decay factor derived from the gap between the timestamps of the two states against `events.temporal_half_life_sec`, so states far apart in time associate their items less strongly. The factor depends on the pair alone, so a streaming update produces the same co-occurrence index as a batch rebuild. See [Events and co-occurrence](/docs/events-and-co-occurrence).

## Vectors and indexes

### vector search

A search that finds the items whose vectors are closest to the query. It is `SIM <item> <k> mode=vectors`, or `SIMV <k> <floats>` for a query vector that need not belong to a stored item. It ranks by the configured distance metric and ignores events entirely. See [Vector search](/docs/vector-search).

### dimension

The number of components in a vector; every vector in the store has the same number. It is fixed by the first vector stored and every later vector must match it; `vectors.index_presize_dimension` sizes the ANN index before that first write. See [Vector search](/docs/vector-search).

### distance metric

The rule that measures how close two vectors are. It is set by `vectors.distance_metric`, one of `cosine`, `dot` and `l2`, and applies to every vector comparison the server makes. See [Vector search](/docs/vector-search).

### cosine

The default distance metric. Scores are cosine similarities computed from vector norms recorded at write time; higher is closer. See [Vector search](/docs/vector-search).

### dot

The dot-product metric. The score is the raw dot product, so it is unbounded and sensitive to vector magnitude. See [Vector search](/docs/vector-search).

### L2

The Euclidean-distance metric. The reported score is `1 / (1 + distance)`, so higher is closer, as with the other metrics. See [Vector search](/docs/vector-search).

### normalization (vectors)

Scaling a vector to unit length. The server stores vectors exactly as sent and does not normalize them; the cosine metric divides by norms recorded at write time instead. A client that wants unit vectors sends unit vectors. See [Vector search](/docs/vector-search).

### flat index

Search with no index structure, the default `similarity.index_type`. A query scans the stored vectors directly, which is exact unless sampling engages. See [Vector search](/docs/vector-search).

### sampling

An opt-in shortcut that scores a random sample of vectors instead of all of them. It is controlled by `similarity.sample_size`, which is 0 (off) by default. With a positive value, once the live vectors exceed twice that value, an unfiltered flat scan scores a random sample rather than every vector. A flat scan with `filter=` still covers every row. At 0 the flat path is exact; a ready `hnsw` or `ivf` index stays approximate. See [Vector search](/docs/vector-search).

### ANN index

A data structure that finds close vectors quickly by giving up exactness (approximate nearest neighbour). A vector search runs against it; it is owned by the similarity engine and selected by `similarity.index_type`: `hnsw` or `ivf`. The default `flat` builds none and scans the stored vectors. See [Vector search](/docs/vector-search).

### HNSW

A graph-based ANN index, selected with `index_type: hnsw` and tuned by `hnsw_m`, `hnsw_ef_construction` and `hnsw_ef_search`. See [Vector search](/docs/vector-search).

### IVF

An inverted-file ANN index that partitions vectors into `ivf_nlist` clusters and searches `ivf_nprobe` of them. It trains once `ivf_train_threshold` vectors exist, and buffers later writes until `ivf_seal_threshold` publishes them into the lists. See [Vector search](/docs/vector-search).

## Search and fusion

### item ID

The string a client uses to name an item. Events, vectors and metadata share one ID space, which is what lets the two signals be blended for the same item. See [TCP protocol](/docs/protocol).

### score

Two distinct things. On an `EVENT`, an integer weight in the range 0 to 100 that a client assigns to an interaction. In a `SIM` or `SIMV` result, the ranking value the search produced, rendered on the wire with four decimal places. See [TCP protocol](/docs/protocol).

### top-k

The number of results a search is asked for, the second argument of `SIM` and the first of `SIMV`. It must be positive and no larger than `similarity.max_top_k`, which is checked when the command is parsed. See [TCP protocol](/docs/protocol).

### min score

A floor on result scores, set with the `min_score=` option. Results scoring below it are dropped after scoring; when it is omitted nothing is dropped, negative scores included. The scale it refers to differs per mode: a similarity in `mode=vectors`, a normalized blend in `mode=fusion`, a raw co-occurrence sum in `mode=events`, or a popularity-normalized value with `events_norm=popularity`. See [TCP protocol](/docs/protocol).

### metadata filter

A condition on item metadata that limits which items a command returns. It is the `filter=` option on `SIM`, `SIMV`, `REC` and `TOP`. Conditions are `key<op>value` with `=`, `:`, `!=`, `>`, `<`, `>=`, `<=`, `in(a|b|c)` or `nin(a|b|c)`; several conditions separated by commas must all match. Values are typed as bool, integer, float or string by their form. See [TCP protocol](/docs/protocol).

### fusion search

A search that blends the vector signal and the event signal into one ranking. It is `SIM <item> <k> mode=fusion`, the default mode. Both searches run, their candidate sets are unioned, each source's scores are normalized separately, and the two are combined with the blend weight. See [Fusion](/docs/fusion).

### blend weight

The pair of weights a fusion search applies to the two normalized score lists: `similarity.fusion_vector_weight` for the vector side and `similarity.fusion_event_weight` for the event side. When only one source produced candidates, its weight is set to one. See [Fusion](/docs/fusion).

### normalization (scores)

Rescaling each signal's scores to a common range so they can be added. This is the min–max rescaling a fusion search applies to each source's candidate list before blending under `fusion_method=linear`, the default, which puts an unbounded co-occurrence sum and a bounded similarity on the same range. It is relative to the candidates at hand: the weakest candidate of a source contributes zero from that source. A single candidate, or a list whose scores are all within 1e-4 of each other, is clamped into [0, 1] instead. See [Fusion](/docs/fusion).

### seed

An item of the context that `REC` uses as its query. An item is a seed when its current score is positive, so an item left at 0 by `DEL` is not. A seed's weight is its score, decayed by `events.temporal_half_life_sec` relative to the newest state in the context, and the decay never falls below `events.seed_recency_floor`. Seeds are ordered newest first and `max_seeds=<n>` keeps the first `n`. See [TCP protocol](/docs/protocol#rec).

### adaptive fusion

A fusion search that chooses its own blend weight per query, according to how much event data the item has. The weight is derived from the number of positive co-occurrence partners instead of the configured constants: the query item's for `SIM`, the seed-weighted sum over the context's [seeds](#seed) for `REC`. The vector weight runs from `adaptive_max_vector_weight` for an item with no partners down to `adaptive_min_vector_weight` at `adaptive_maturity_threshold` partners. Enabled per query with `adaptive=on` or globally with `similarity.adaptive_fusion`. See [Fusion](/docs/fusion).

### RRF (reciprocal rank fusion)

A way to blend the two rankings using only each candidate's rank, not its score. It is `fusion_method=rrf` on `SIM` and `REC`: a fusion search that replaces each candidate's min–max value with `61 / (60 + r)`, where `r` is its competition rank in its own list, so only order and not score magnitude enters the blend. The top of each list maps to 1. See [Fusion](/docs/fusion#rank-based-fusion).

### exploration slot

A share of a `REC` answer reserved for little-engaged items, so that new items get shown. It is `explore=<ratio>:<max_popularity>` on `REC`. Up to `top_k × ratio` (rounded half up) of the answer's rows are given to items that have a vector and an effective popularity at or below `max_popularity`, chosen by similarity to the context and returned in a separate block. The main result keeps the leading rows of the answer without the option. Popularity counts engagement, not impressions. See [Real-time feed](/docs/use-cases/real-time-feed#exploration-slots).

### query cache

The in-memory cache of `SIM` and `SIMV` results. An entry is stored only if the query took at least `cache.min_query_cost_ms`, keys carry generation counters so any write to the underlying store invalidates the affected space, and an unfiltered `SIMV` is not cached under the default policy. See [Caching](/docs/caching).

### runtime variable

A setting of the running server that can be read without a restart. `GET <variable>` reads one, `SHOW VARIABLES` lists them and `SET <variable> <value>` changes one. Every setting is readable, but only eight are mutable: `logging.level`, `logging.json`, `cache.enabled`, `cache.min_query_cost_ms`, `cache.ttl_sec`, `replication.wal_retain_mb`, `replication.max_lag_mb` and `memory.limit_mb`. See [TCP protocol](/docs/protocol#runtime-variables).

## Persistence and recovery

### snapshot

A single file holding the configuration, the context states, the co-occurrence index, the vectors and the metadata at one point in time. Written by `DUMP SAVE`, by the scheduler when `snapshot.interval_sec` is set, and read back by `DUMP LOAD` or by startup recovery. See [Persistence](/docs/persistence).

### checkpoint sidecar

A file named `<snapshot>.walseq` written next to a snapshot, holding the write-ahead log sequence number the snapshot covers. Recovery with the WAL enabled replays only records after that sequence. See [Persistence](/docs/persistence).

### WAL

The write-ahead log. Every accepted write is appended to it before it is applied, so a restart can replay whatever a snapshot does not already contain; with `wal.include_vectors: false` a `VECSET` is logged without its vector. Disabled by default (`wal.enabled`). See [Persistence](/docs/persistence).

### recovery

What a server does at startup: load the newest valid snapshot, and, with the WAL enabled, replay the log records after the snapshot's checkpoint before accepting writes. See [Persistence](/docs/persistence).

## Replication

### primary

The node that accepts writes and streams its write-ahead log to one or more replicas. It opens a dedicated replication listener, separate from the client TCP and HTTP ports. A write is answered without waiting for any replica, so replication is asynchronous. There is one primary at a time, with no multi-primary mode and no automatic election. See [Replication](/docs/replication).

### replica

A node that applies the primary's write-ahead log records in the same order, keeps its own WAL and snapshots, and serves reads from its own copy. It refuses writes with `READONLY Replica; writes go to the primary`. It is pointed at a primary with `REPLICATION FOLLOW <host> <port>`, and the source is saved in its state file. See [Replication](/docs/replication).

### full sync

Catching up by replacing a replica's whole dataset with the primary's snapshot. It happens when the replica holds nothing or the records it needs have been truncated. The replica installs the snapshot, then receives the records after its checkpoint. A replica with no data reports `loading` while it installs. See [Replication](/docs/replication#catching-up-continue-or-full-sync).

### handover

A planned move of the primary role that loses no acknowledged write. `REPLICATION HANDOVER <host> <port> <timeout_ms>` is sent to the current primary. It stops admitting writes, waits for the target replica to hold the final sequence, then moves the role, and on success follows the target. See [Replication](/docs/replication#planned-handover).

### promotion

Turning a replica into the primary. `REPLICATION PROMOTE` does it and starts a new history id. It is the step of an unplanned failover after the primary is lost, and a write the primary acknowledged that the replica never received is lost. nvecd does not detect the failure: promotion is an operator's command. See [Replication](/docs/replication#unplanned-failover).

## See also

- [Events and co-occurrence](/docs/events-and-co-occurrence) - contexts, scoring, decay and popularity
- [Vector search](/docs/vector-search) - distance metrics and the ANN indexes
- [Fusion search](/docs/fusion) - blending the two signals, adaptive fusion and RRF
- [Query cache](/docs/caching) - cache keys, generation counters and invalidation
- [Persistence](/docs/persistence) - snapshots, the WAL and recovery
- [Replication](/docs/replication) - primaries, replicas and role changes
