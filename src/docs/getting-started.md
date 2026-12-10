---
title: nvecd Getting Started - Events, Vectors and Fusion Search
description: "Run one nvecd session from build to snapshot: record events, store vectors, try the three search modes, filter by metadata and read the INFO output."
---

# Getting started

By the end of this page, a running nvecd server answers three questions about a small catalogue: which items are chosen together, which items have similar content, and both at once in one ranking. It is the first run of nvecd, and it takes one session from an empty server to a saved snapshot: a handful of events, the three search modes, a query vector, a metadata filter and the server statistics.

Run every command below against the same running server, in order. The exhaustive syntax for each command is in [TCP protocol](/docs/protocol); this page explains what the answers mean.

<DocDiagram name="deployment-topology" alt="The application, through nvecd-cli, libnvecdclient or any client of the TCP protocol or the HTTP API, reports interactions with EVENT, stores embeddings with VECSET and asks for neighbours with SIM, SIMV, REC and TOP, over TCP port 11017, or over HTTP port 8080 when the HTTP API is enabled. One nvecd process holds both signals: a co-occurrence index built from the event stream as it arrives, a vector index that is flat, HNSW or IVF over the stored embeddings, and a similarity engine that ranks by events, by vectors or by both fused and returns ranked items and scores. On local disk it keeps a snapshot holding both signals and an optional write-ahead log replayed on restart. Optionally, the WAL streams over port 11019 to replicas that serve reads, and every node holds the whole data set in memory." />

::: tip Using Docker or a package?
Docker users run the container image as described in [Docker deployment](/docs/docker-deployment) instead of building. Package users install nvecd as described in [Installation](/docs/installation#install-from-a-package) instead of building.
:::

## 1. Build {#build}

```bash
git clone https://github.com/libraz/nvecd.git
cd nvecd
make
```

The binaries land in `build/bin/`: `nvecd` (the server) and `nvecd-cli` (the client). System packages, build options and installing the binaries are covered in [Installation](/docs/installation).

## 2. Start the server {#start-the-server}

`examples/config.yaml` carries every option at its default. Before a first run, change one value: the snapshot directory.

It defaults to `/var/lib/nvecd/snapshots`, which an ordinary user cannot write to. Left as is, the server stops at startup with `Error: snapshot.dir /var/lib/nvecd/snapshots: Permission denied`. Point it somewhere writable. The server creates the directory when it is missing.

```bash
mkdir -p /tmp/nvecd-data
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml
```

The log shows the startup in this order:

| Log line | Written when |
|---|---|
| `listener_started` | A listener opened (one line per listener) |
| `listener_start_failed` | A listener failed to open |
| `server_started` | The server accepts connections; written after the listener lines |

Leave the server running and use a second terminal for everything below. Every configuration key is described in [Configuration](/docs/configuration).

The commands below call `nvecd-cli` by name. How it is found depends on how nvecd was installed:

| Installed from | Before the commands below |
|---|---|
| Source (this page) | In the second terminal, from the repository directory: `export PATH="$PWD/build/bin:$PATH"` |
| Package | Nothing: `nvecd-cli` is in `/usr/bin` |
| Docker image | Prefix each command with `docker exec nvecd`, where `nvecd` is the container name from [Docker deployment](/docs/docker-deployment) |

## 3. Record events {#record-events}

An event says that an item was acted on inside a context. The context is any grouping key, here the sessions of three shoppers:

```bash
nvecd-cli -p 11017 EVENT alice ADD camera 100
nvecd-cli -p 11017 EVENT alice ADD lens 80
nvecd-cli -p 11017 EVENT bob   ADD camera 100
nvecd-cli -p 11017 EVENT bob   ADD tripod 95
nvecd-cli -p 11017 EVENT carol ADD lens 70
nvecd-cli -p 11017 EVENT carol ADD tripod 60
```

`nvecd-cli` prints `EVENT` for each one. The reply on the wire is `OK EVENT`; `nvecd-cli` prints it without the leading `OK `. The score is an integer weight in the range 0 to 100; it is not a rating, only a relative strength for that interaction.

`CTXGET alice` lists what a context holds now: one line per item with its score and the timestamp of its last change, oldest change first. This per-item score is what the docs call the item's *state* in the context.

```bash
nvecd-cli -p 11017 CTXGET alice
```

```text
CTXGET 2
camera 100 1796874540
lens 80 1796874540
END
```

The timestamps are the server's clock when the events arrived, so yours differ. Even when a password is set with `security.requirepass`, read commands such as `CTXGET` need no `AUTH`; the password guards writes.

## 4. Search on co-occurrence {#search-on-co-occurrence}

```bash
nvecd-cli -p 11017 SIM camera 10 mode=events
```

```text
(2 results)
1) tripod (score: 9500.0000)
2) lens (score: 8000.0000)
```

Each shared context contributes the product of the two event weights, and the contributions add up. `camera` shared one context with each neighbour:

| Neighbour | Shared context | Weights | Score |
|---|---|---|---|
| `tripod` | `bob` | 100 and 95 | 9500 |
| `lens` | `alice` | 100 and 80 | 8000 |

Co-occurrence scores are unbounded sums, not similarities in [0, 1]. Comparing them across two different query items is meaningless. [Events and co-occurrence](/docs/events-and-co-occurrence) covers the scoring rule, decay and pruning.

An item that has never appeared in an event has no entry in the index at all:

```bash
nvecd-cli -p 11017 SIM camera_mk2 10 mode=events
```

```text
(0 results)
```

`nvecd-cli` renders the response; it is not the response. The server speaks a line-based text protocol. The same query on the wire looks like this:

```nvecd
OK RESULTS 2\r\n
tripod 9500.0000\r\n
lens 8000.0000\r\n
END\r\n
```

Scores are always rendered with four decimal places on the wire, and the CLI prints them as it received them.

## 5. Add vectors {#add-vectors}

Vectors come from outside; nvecd stores and compares them but does not produce them. This step stores four items, four dimensions each. `camera_mk2` is a new model that nobody has bought yet, so it has no events at all. `camera`, `lens` and `tripod` now carry both signals.

```bash
nvecd-cli -p 11017 VECSET camera     0.10 0.20 0.30 0.40
nvecd-cli -p 11017 VECSET lens       0.15 0.18 0.32 0.41
nvecd-cli -p 11017 VECSET tripod     0.90 0.10 0.05 0.02
nvecd-cli -p 11017 VECSET camera_mk2 0.11 0.21 0.29 0.39
```

Each answers `VECSET`. The first vector stored fixes the dimension for the whole store, and every later vector must have the same length. Four dimensions keep this example readable; `vectors.index_presize_dimension` in the shipped configuration is 768.

## 6. Search on vectors {#search-on-vectors}

```bash
nvecd-cli -p 11017 SIM camera 10 mode=vectors
```

```text
(3 results)
1) camera_mk2 (score: 0.9994)
2) lens (score: 0.9954)
3) tripod (score: 0.2677)
```

The metric is `vectors.distance_metric`, cosine by default, so the score is a cosine similarity. The query item itself is excluded. `camera_mk2` ranks first even though nobody has bought it: its embedding is close to `camera`'s, and that is all this mode looks at. [Vector search](/docs/vector-search) covers the metrics and the ANN index types.

## 7. Blend the two {#blend-the-two}

```bash
nvecd-cli -p 11017 SIM camera 10 mode=fusion
```

```text
(3 results)
1) camera_mk2 (score: 0.6000)
2) lens (score: 0.5967)
3) tripod (score: 0.4000)
```

Fusion builds the ranking in three steps:

1. The candidate set is the union of both searches. `camera_mk2` (vector only) and `tripod` (strong on events, weak on vectors) both survive.
2. Each source's scores are min–max normalized across its own candidate list. This puts the two incomparable scales, a cosine similarity and a co-occurrence sum, onto the same range.
3. The normalized scores are combined with the configured weights: `similarity.fusion_vector_weight` 0.6 for vectors and `similarity.fusion_event_weight` 0.4 for events.

The normalization is relative, so a short candidate list gives it an edge. With only two co-occurrence candidates, `lens` is the weaker of the two on the event side. Min–max maps it to 0 there, and its 0.5967 comes entirely from the vector side. The effect fades as the candidate list grows.

An item with no events at all shows the other half of the behaviour:

```bash
nvecd-cli -p 11017 SIM camera_mk2 10 mode=fusion
```

```text
(3 results)
1) camera (score: 0.9994)
2) lens (score: 0.9953)
3) tripod (score: 0.2901)
```

`camera_mk2` has no co-occurrence neighbours, so the event source contributes no candidates. The vector source is taken alone at weight one. With nothing to weigh it against, it is not normalized either. The scores are the plain cosine similarities `mode=vectors` would return, so a `min_score=` cuts the same items in both modes.

Adding `adaptive=on` makes the weight follow the query item's own data density instead of the fixed 0.6 / 0.4:

```bash
nvecd-cli -p 11017 SIM camera 10 mode=fusion adaptive=on
```

```text
(3 results)
1) camera_mk2 (score: 0.8720)
2) lens (score: 0.8672)
3) tripod (score: 0.1280)
```

`camera` has two co-occurrence neighbours against an `adaptive_maturity_threshold` of 50. It counts as a new item, so the vector weight rises to 0.872. As its neighbour count grows towards the threshold, that weight falls towards `adaptive_min_vector_weight`. [Fusion](/docs/fusion) covers the weights and the normalization in full.

## 8. Search with a query vector {#search-with-a-query-vector}

`SIMV` takes the vector instead of an item ID, so the query does not have to correspond to anything stored:

```bash
nvecd-cli -p 11017 SIMV 3 0.50 0.30 0.20 0.10
```

```text
(3 results)
1) tripod (score: 0.8685)
2) lens (score: 0.6569)
3) camera_mk2 (score: 0.6367)
```

The query vector must have the store's dimension. Nothing is excluded from the candidate set: with no query item, there is no self-match to remove. `camera` is therefore a possible result here as well.

## 9. Narrow the results {#narrow-the-results}

Metadata is attached per item. The item needs no vector, so an item known only from its events can carry metadata too:

```bash
nvecd-cli -p 11017 METASET camera     category:gear
nvecd-cli -p 11017 METASET lens       category:optics
nvecd-cli -p 11017 METASET tripod     category:gear
nvecd-cli -p 11017 METASET camera_mk2 category:gear
```

`filter=` drops any candidate whose metadata does not match. It accepts `=`, `:`, `!=`, `>`, `<`, `>=`, `<=`, `in(a|b|c)` and `nin(a|b|c)`. Several conditions separated by commas are combined with AND.

```bash
nvecd-cli -p 11017 SIM camera 10 mode=vectors filter=category:gear
```

```text
(2 results)
1) camera_mk2 (score: 0.9994)
2) tripod (score: 0.2677)
```

`min_score=` cuts the tail instead, after scoring:

```bash
nvecd-cli -p 11017 SIM camera 10 mode=vectors min_score=0.5
```

```text
(2 results)
1) camera_mk2 (score: 0.9994)
2) lens (score: 0.9954)
```

A threshold means different things in different modes:

| Mode | `min_score=` compares against |
|---|---|
| `mode=vectors` | A cosine similarity |
| `mode=fusion` | A normalized blend, or the lone side's own scale when only one side has candidates |
| `mode=events` | A raw co-occurrence sum |

## 10. Look at the server state {#look-at-the-server-state}

```bash
nvecd-cli -p 11017 INFO
```

```nvecd
INFO

# Server
version: 0.9.0
uptime_seconds: 0

# Stats
total_commands_processed: 24
failed_commands: 0
total_connections_received: 24
active_connections: 1
http_connections_received: 0
http_active_connections: 0
connections_refused_limit: 0
connections_refused_acl: 0
connections_refused_per_ip: 0
connections_closed_response_buffer_limit: 0
requests_refused_acl: 0
requests_refused_rate_limit: 0
requests_refused_buffer_limit: 0
requests_refused_busy: 0
requests_refused_auth: 0
busy_workers: 1
queued_connections: 0
http_busy_workers: 0
event_commands: 6
sim_commands: 9
vecset_commands: 4
wal_replay_records_skipped: 0

# Commandstats
cmdstat_event: calls=6,failed=0
cmdstat_sim: calls=9,failed=0
cmdstat_vecset: calls=4,failed=0
cmdstat_vecdel: calls=0,failed=0
cmdstat_metaset: calls=4,failed=0
cmdstat_itemdel: calls=0,failed=0
cmdstat_ctxdel: calls=0,failed=0
cmdstat_ctxget: calls=0,failed=0
cmdstat_rec: calls=0,failed=0
cmdstat_top: calls=0,failed=0
cmdstat_info: calls=1,failed=0
cmdstat_config: calls=0,failed=0
cmdstat_dump: calls=0,failed=0
cmdstat_cache: calls=0,failed=0
cmdstat_replication: calls=0,failed=0
cmdstat_other: calls=0,failed=0

# Memory
used_memory_bytes: 3256
used_memory_human: 3.18KB
vector_matrix_bytes: 64
events_bytes: 1480
vectors_bytes: 640
cooccurrence_bytes: 1136
ann_index_bytes: 0
ann_stash_bytes: 0
memory_limit_bytes: 0
memory_limited: 0
memory_health: healthy
process_rss_bytes: 12189696
process_rss_human: 11.6MB
process_rss_peak_bytes: 12189696
process_rss_peak_human: 11.6MB
total_system_memory_bytes: 137438953472
total_system_memory_human: 128GB
available_system_memory_bytes: 76718260224
available_system_memory_human: 71.4GB
system_memory_usage_ratio: 0.4418

# Cache
cache_enabled: 1
cache_entries: 0
cache_memory_bytes: 0
total_queries: 8
cache_hits: 0
cache_misses: 8
cache_hit_rate: 0.0000
evictions: 0
total_time_saved_ms: 0.00

# Data
tracked_ids: 3
contexts: 3
vectors: 4
dimension: 4
total_events: 6
deleted_items: 0
deleted_item_events_dropped: 0

# Maintenance
decay_runs: 0
decay_last_duration_ms: 0
decay_last_timestamp: 1788427790
cooccurrence_pairs: 6
cooccurrence_sweep_passes: 3
cooccurrence_sweep_removed: 0
contexts_evicted: 0
context_states_evicted: 0
snapshot_last_size_bytes: 0
snapshot_last_duration_ms: 0

# Replication
role: primary
replication_history_id: 
wal_sequence: 0
wal_durable_sequence: 0
replication_source: 
replication_link_state: none
replication_applied_sequence: 0
replication_lag_records: 0
replication_lag_ms: 0
replication_replicas: 0
replication_config_mismatch: 0
replication_records_skipped: 0
replication_full_syncs: 0
replication_connections_refused_limit: 0
replication_connections_refused_acl: 0
replication_handshakes_refused: 0
replication_handover_state: none
replication_last_handover_result: 
END
```

The `# Maintenance` section reports the decay, the background sweep, the eviction counters and the newest snapshot. A few values are worth reading against the session above:

| Field | Value | Why |
|---|---|---|
| `tracked_ids` | 3, not 4 | It counts items known to the co-occurrence index, and `camera_mk2` has only a vector |
| `cooccurrence_pairs` | 6 | Each of the three pairs is stored in both directions |
| `decay_last_timestamp` | The moment the decay schedule started | Nothing has decayed yet |
| `vector_matrix_bytes` | 64 | The vector matrix alone: four vectors of four floats |
| `used_memory_bytes` | 3256 | The total of the event, vector and co-occurrence stores |
| `cache_entries` | 0 | Every query ran far below `cache.min_query_cost_ms` (10 ms), and a query cheaper than that is not worth caching |
| `cache_misses` | 8 | The eight `SIM` lookups; an unfiltered `SIMV` is not cached at all under the default policy |

[Caching](/docs/caching) covers the cache policies and the invalidation rules.

## 11. Keep the state {#keep-the-state}

Everything so far lives in memory. `DUMP SAVE` writes a snapshot of events, co-occurrence, vectors and metadata into `snapshot.dir`.

Startup recovery only considers files whose name ends in `.nvec` or `.dmp`, so `DUMP SAVE` refuses any other name. Without an argument it writes the shipped `snapshot.default_filename`, `nvecd.nvec`. Here the name is given explicitly:

```bash
nvecd-cli -p 11017 DUMP SAVE nvecd.dmp
```

```nvecd
DUMP_SAVE_STARTED /tmp/nvecd-data/nvecd.dmp
```

The default snapshot mode is `fork`, so the response reports that a background save has started, not that it has finished. The path is the resolved absolute form of `snapshot.dir`; on macOS, `/tmp` resolves to `/private/tmp`. `DUMP STATUS` reports the outcome:

```bash
nvecd-cli -p 11017 DUMP STATUS
```

```nvecd
DUMP_STATUS
status: completed
filepath: /tmp/nvecd-data/nvecd.dmp
start_time: 1788427835
end_time: 1788427836
file_size: 1065
END
```

Restarting the server with the same configuration loads the snapshot. The log writes a `recovery_snapshot_loaded` line whose `filepath` is `/tmp/nvecd-data/nvecd.dmp`, and `SIM camera 10 mode=events` answers as it did before the restart. Automatic snapshots (`snapshot.interval_sec`), the write-ahead log and what a restart replays are covered in [Persistence](/docs/persistence).

The same commands are available over HTTP when `api.http.enabled` is on ([HTTP API](/docs/http-api)), and from C and C++ through the client library ([Client library](/docs/client-library)).

## Next steps

- [TCP protocol](/docs/protocol) - the exhaustive syntax for each command used above.
- [Events and co-occurrence](/docs/events-and-co-occurrence) - the scoring rule, decay and pruning.
- [Vector search](/docs/vector-search) - metrics and the ANN index types.
- [Fusion](/docs/fusion) - weights and normalization in full.
- [Persistence](/docs/persistence) - automatic snapshots, the write-ahead log and what a restart replays.
- [Use cases](/docs/use-cases/) - six guides, each built from one realistic application.
- [Glossary](/docs/glossary) - every term these pages use, defined in one place.
