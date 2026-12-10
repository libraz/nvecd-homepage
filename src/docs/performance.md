---
title: "Performance Tuning - nvecd Search, Cache and Memory"
description: "Tuning guide for nvecd: search mode and index type, event-structure sizing, the query cache, memory sizing and limits, monitoring, and slow queries."
---

# Performance

This page is a tuning guide: which settings change what, what each one costs, and how to tell from the server's own output whether a change helped. Measured figures live in [Benchmarks](/benchmarks) and are not repeated here.

## Choosing the search mode

To make a query cheaper, pick the mode that reads less. `mode=events` is bounded by how many neighbours the queried item has accumulated, not by corpus size, so it stays cheap as the corpus grows. `mode=vectors` scales with the number of vectors scanned. `mode=fusion` costs what both cost.

`SIM` and `REC` take `mode=` to select which signal answers the query. `SIMV` always searches vectors. The three modes cost different amounts because they read different structures.

| Mode | Reads | Cost |
|---|---|---|
| `mode=vectors` | The vector store only | A distance scan, or an ANN index lookup |
| `mode=events` | The co-occurrence index only | A lookup on the queried item's neighbour set |
| `mode=fusion` | Both, blended | The sum of the two, plus the blend |

::: tip Pick the cheapest mode

Pick the cheapest mode that answers the question. Content similarity needs only vectors. "Items that appear alongside this one" needs only events. Use fusion when a result has to reflect both and the extra latency is worth it; [Fusion](/docs/fusion) describes what the blend does.

:::

`SIMV` takes a query vector rather than an item id and accepts no `mode=` option. It has no item whose neighbours could be looked up, so it is always vector search.

## Sizing the event structures

Four settings bound how much the event side keeps. Each trades memory against quality.

::: tip Bound the event side

Set at least one of `max_neighbors_per_item` and `min_support` on a workload with heavy-tailed popularity. Leaving both unbounded is the usual reason event memory grows without a ceiling.

:::

```yaml
events:
  context_buffer_size: 50
  max_contexts: 0
  max_neighbors_per_item: 0
  min_support: 0.0
```

| Setting | What it bounds | Trade-off |
|---|---|---|
| `context_buffer_size` | The distinct items one context keeps a state for | Higher spans more items per association, but costs more work per `EVENT` and a slower `CTXDEL` on a full context |
| `max_contexts` | How many contexts stay resident; 0 is unlimited | A high limit costs nothing until contexts fill; unlimited grows without bound when each visitor gets a fresh context |
| `max_neighbors_per_item` | The neighbour set one item accumulates; 0 is unbounded | Unbounded, memory and co-occurrence query cost grow with the neighbour count |
| `min_support` | Edges by absolute score: those below the threshold are dropped | Prunes the long tail of associations seen once; interacts with decay |

`context_buffer_size` is the number of distinct items a single context keeps a state for. An event pairs its item with every other state in the context, so this number sets how many items an association can span, and the work an `EVENT` costs grows with it. A small limit models a session; a large one models a history.

`CTXDEL` takes back every pair once, so its time grows with the square of the number of states the context holds, and other writes wait while it runs. A large `context_buffer_size` therefore makes deleting a full context slower:

| States in the context | Pairs taken back |
|---|---|
| 100 | about 5,000 |
| 10,000 (the maximum) | about 50 million |

`max_contexts` caps how many contexts stay resident and evicts the one written least recently first. At 0 it is unlimited, and a workload that mints a fresh context per visitor grows without bound. Set it whenever contexts are not drawn from a closed set. A context allocates only for the states it holds, so a high limit costs nothing until contexts fill.

`max_neighbors_per_item` caps the neighbour set an item accumulates. The co-occurrence index is a map of maps, and this setting decides its width. Unbounded, a popular item accumulates an edge to everything it has ever appeared with, and both memory and the cost of a co-occurrence query grow with that count.

`min_support` drops edges whose absolute score falls below a threshold, which removes the long tail of associations seen once. It prunes by score rather than by count, so it interacts with decay: with `decay_factor` below 1, an edge that stops being reinforced eventually falls under the threshold and is dropped.

Decay itself costs a constant amount of work however large the index is. A background sweep reclaims the entries it leaves under the threshold. `INFO` reports the sweep, and the time the newest decay held the index, in its `# Maintenance` section.

### The cost of `retract_on_evict`

`events.retract_on_evict` adds work to every eviction, and the expensive case is a context evicted by `max_contexts`. To avoid it, raise `max_contexts` to the number of contexts in use, or lower `context_buffer_size`.

With the key on, each eviction also subtracts the evicted pairs from the index. What that costs depends on what caused the eviction:

| Eviction | Extra work with the key on |
|---|---|
| A state pushed out of a context by `context_buffer_size` | One more update of its pairs, equal in size to the update of the event that pushed it out |
| A context evicted by `max_contexts` | Pair updates that grow with the square of the states it held, the same cost as `CTXDEL` (4,950 pairs at 100 states) |

The context case is paid by the write that creates the new context. Other writes wait while it runs; reads continue between steps.

A deployment with `max_contexts` below its live contexts and a large `context_buffer_size` pays that cost on every write at a positive score that creates a context.

[Benchmarks](/benchmarks#streaming-ingest-at-scale) measures this cost under the four combinations of `context_buffer_size` 20 and 100 and `retract_on_evict` off and on.

Loading a snapshot under smaller limits than it was written with does the same work once, at the end of the load. With the key on, each context and state the limits no longer allow is subtracted from the index, and this takes longer the more contexts are dropped. The load logs the number dropped and the time it took as `snapshot_limits_enforced`. No figure is given here because none has been measured. To skip the subtraction for one start, set `retract_on_evict: false`.

## Choosing an index type

Keep `flat`, the default, while a scan fits the latency budget: it is exact and needs no setup. Switch to `hnsw` or `ivf` when it does not, and tune the recall knob from the table below.

<DocDiagram name="vector-index" alt="The three index types: flat scans every vector, hnsw walks a graph, ivf probes a few partitions after training" />

`similarity.index_type` selects the structure that answers a vector query.

```yaml
similarity:
  index_type: "flat"
  sample_size: 0
```

| Index | How it answers | Recall knob | Setup | Cost note |
|---|---|---|---|---|
| `flat` (default) | Scans vectors | None; exact unless `sample_size` applies | None: no build step, no training | Linear in corpus size and in dimension |
| `hnsw` | Searches a navigable graph | `hnsw_ef_search` | `hnsw_m` and `hnsw_ef_construction` take effect at build time | Higher `hnsw_ef_search` explores more of the graph: higher recall, more latency |
| `ivf` | Probes `ivf_nprobe` of `ivf_nlist` cells | `ivf_nprobe` | Trains once `ivf_train_threshold` vectors have arrived | Queries scan until training and the buffered-write pass finish |

`flat` returns the exact top-k unless a positive `sample_size` makes it score a random sample; the table under `sample_size` below gives the exact conditions.

`hnsw` builds a navigable graph. Recall is tuned by `hnsw_ef_search`, the search width at query time. `hnsw_m` and `hnsw_ef_construction` govern the graph itself and take effect at build time, so changing them means rebuilding. `hnsw_max_elements` reserves capacity at startup; at 0 the graph grows on demand.

HNSW and IVF indexes are not stored in snapshots. The server rebuilds them from the vectors at startup, before any listener opens, and again after a replica installs a full sync. Restart time with `hnsw` therefore grows with corpus size and with `hnsw_ef_construction`.

`ivf` partitions the corpus into `ivf_nlist` cells and probes `ivf_nprobe` of them per query. Recall is tuned by `ivf_nprobe`. The index has to be trained before it can answer anything:

1. Training starts asynchronously once `ivf_train_threshold` vectors have arrived.
2. Vectors written while training runs are buffered.
3. A background pass publishes the buffered vectors into the inverted lists.

Until both training and that pass finish, queries fall back to scanning. An IVF server is therefore not at its steady-state latency immediately after a cold start or a bulk load.

::: tip Choose by recall

Choose the knob value from the recall you need rather than the latency you want. The [recall curves in Benchmarks](/benchmarks#approximate-index-recall) show the shape of both curves. On clustered data, the median recall is already high at the smallest setting and reaches 1.0 by the third step of each sweep, while latency keeps rising with the knob, so a value past the point where recall stops changing adds latency and nothing else. On the uniform corpus, recall climbs slowly to the end of the sweep. Verify the setting on your own vectors. Recall depends on how clustered the corpus is, and on a corpus of near-orthogonal vectors no approximate index pays for itself.

:::

`sample_size` is an opt-in approximation for the scanning path. It is 0 (exact) by default. Whether a query scores every row or a sample depends on three things; "live vectors" excludes deleted rows.

| `sample_size` | Query | Live vectors | What the scan scores |
|---|---|---|---|
| 0 (default) | Any | Any | Every row: exact top-k |
| Positive | With `filter=` | Any | Every row: exact top-k |
| Positive | Unfiltered | At most twice `sample_size` | Every row: exact top-k |
| Positive | Unfiltered | More than twice `sample_size` | A random sample of about `sample_size` live rows |

Floyd sampling draws the rows without walking the whole corpus, so both selection and distance work scale with the sample size. The sampled rows are scattered across the matrix, though, so query cost still rises with corpus size rather than staying constant. Leave `sample_size` at 0 for exact answers.

## Tuning the query cache

Tune `min_query_cost_ms` first and `max_memory_mb` second. The cache only stores searches that took at least `min_query_cost_ms`, so a threshold above your query latency leaves it empty.

<DocDiagram name="cache-lookup" alt="A query checks the cache first, and on a miss runs the search and stores the result only if it took at least min_query_cost_ms" />

```yaml
cache:
  enabled: true
  max_memory_mb: 32
  min_query_cost_ms: 10.0
  ttl_sec: 3600
  compression_enabled: true
  eviction_batch_size: 10
```

::: warning Threshold can disable the cache

`min_query_cost_ms` decides whether the cache does anything at all. A result is stored only if producing it took at least this long. On a corpus where queries finish well under the threshold, nothing is ever cached, and the cache costs memory and lookup time while returning nothing. Compare the threshold against the query latency you actually observe before raising `max_memory_mb`.

:::

| Setting | Effect | Trade-off |
|---|---|---|
| `max_memory_mb` | Bounds resident entries | More entries kept, more memory held |
| `eviction_batch_size` | Entries evicted at once when `max_memory_mb` is reached | Amortises eviction work under the exclusive lock, instead of evicting one at a time |
| `ttl_sec` | Expires entries by age; 0 disables expiry | With 0, invalidation and eviction are the only ways an entry leaves |
| `compression_enabled` | Runs results through LZ4 | A little more lookup time for more entries in the same budget |

### Reading the cache statistics

```bash
nvecd-cli CACHE STATS
```

The server's reply opens with `OK CACHE_STATS`. `nvecd-cli` drops the `OK ` prefix, so it prints `CACHE_STATS` first, then the counters one per line, ending with `END`:

```nvecd
CACHE_STATS
cache_enabled: 1
cache_entries: 2450
cache_memory_bytes: 13056921
cache_memory_mb: 12.45
min_query_cost_ms: 10.00
ttl_sec: 3600
compression_enabled: 1
eviction_batch_size: 10
max_memory_mb: 32
total_queries: 10000
cache_hits: 8500
cache_misses: 1500
cache_misses_invalidated: 0
cache_misses_not_found: 1500
cache_hit_rate: 0.8500
evictions: 320
ttl_expirations: 12
avg_hit_latency_ms: 0.000
avg_miss_latency_ms: 0.920
total_time_saved_ms: 7820.00
END
```

Four readings decide whether the cache earns its memory.

| Compare | What it answers |
|---|---|
| `total_time_saved_ms` against `cache_memory_mb` | The latency the cache has actually removed, against the memory it holds. A cache that saves little while holding its full budget is not paying for itself |
| `cache_hit_rate` against `evictions` | Whether the budget is what loses entries |
| `cache_misses_not_found` against `cache_hit_rate` | Whether the query mix repeats at all |
| `avg_hit_latency_ms` against `avg_miss_latency_ms` | The speed-up each hit buys. When the two are close, queries are already fast, and `min_query_cost_ms` is the setting to look at rather than the budget |

`cache_hit_rate` alone can mislead. `total_queries` always equals `cache_hits + cache_misses`, so it cannot separate the causes of a low rate. `evictions` can:

| `cache_hit_rate` | `evictions` | Meaning |
|---|---|---|
| Low | Flat | The budget is not what loses entries. The misses are first-time queries, writes or TTL expiry, and more memory will not help. |
| Low | Climbing | The budget is too small for the working set. |

`cache_misses_not_found` counts every miss in practice, and `cache_misses_invalidated` stays at 0. A write erases the cached entries it affects rather than flagging them, and the store generations in the cache key turn a repeat after a write into a new key. A high not-found count with a low hit rate means one of two things, and more cache memory fixes neither:

- the query mix has little repetition, or
- writes advance a generation faster than queries repeat.

[Caching](/docs/caching) defines both counters.

`CACHE CLEAR` empties the cache. `CACHE ENABLE` and `CACHE DISABLE` turn it on and off without a restart, so you can A/B-measure a live workload.

## Vector dimension

A smaller dimension is the one change that lowers memory, scan cost and index size together. The store's dimension is fixed by the first vector it receives. `vectors.index_presize_dimension` only pre-sizes the ANN index. The dimension multiplies three things at once:

- the memory each vector occupies,
- the work a distance computation does,
- the size of an ANN index built over the vectors.

The scanning path is linear in dimension, so halving the dimension roughly halves scan cost. [Benchmarks](/benchmarks#search-latency) measures search latency at dimension 128 only, and [approximate-index recall](/benchmarks#approximate-index-recall) at dimensions 128 and 768. Latency at other dimensions follows the linear scaling but has not been measured. Where the embedding model allows a choice, the quality difference between dimensions is a property of the model, not of nvecd.

`vectors.distance_metric` selects `cosine`, `dot` or `l2`. Cosine normalises, so the store keeps a precomputed norm per vector and reduces the per-candidate work to a dot product.

## Confirming SIMD is active

Read the `simd` field of the `server_starting` startup line to see which distance kernel is in use. `Scalar` means neither AVX2 nor NEON is. The kernels have AVX2, NEON and scalar implementations, and the server selects one at run time from the CPU's reported features and logs the selection once at startup:

```text
{"time":"<time>","level":"info","event":"server_starting","version":"<version>","simd":"NEON"}
```

With `logging.json: false` the same fields come as `[<time>] [info] event=server_starting version=<version> simd=NEON`.

| `simd` value | When |
|---|---|
| `AVX2` | x86_64 with AVX2 |
| `NEON` | 64-bit ARM |
| `Scalar` | Neither is available |

`Scalar` on a machine that should have one of the others points at the build, not the CPU. An AVX2 build is only produced when the compiler accepted `-mavx2` at configure time, which CMake reports as a status line during configuration.

## Memory sizing

The vector matrix is the part to plan for: it is vectors times dimension times 4 bytes and dominates the store. For everything else, read the server's own fields instead of estimating.

<DocDiagram name="memory-layout" alt="What each store keeps in memory, which INFO field reports it, and which setting bounds it" />

Vector memory is arithmetic rather than a measurement. The store keeps one contiguous matrix, one norm per vector, one bit each for the normalised and deleted flags, and the item id string with its index entry:

```text
bytes ≈ vectors × dimension × 4      (the matrix, float32)
      + vectors × 4                  (norms)
      + vectors × 2 / 8              (normalised and deleted bits)
      + vectors × (id length + index overhead)
```

The matrix dominates the store as soon as the dimension is more than a few dozen. At dimension 768, a million vectors is about 3 GB of matrix, and everything else in the store is rounding.

An ANN index is a separate allocation on top of that:

| Index | Holds |
|---|---|
| `hnsw` | A norm per vector and the graph's adjacency lists, described below. It reads the store's matrix instead of copying it. When a vector is replaced, it keeps the old row in a stash until the next rebuild, so the graph keeps routing through it. |
| `ivf` | The centroids, the inverted lists of ids, and a copy of each vector still waiting in the write buffer |

`INFO` reports the index as `ann_index_bytes` and the stash within it as `ann_stash_bytes`.

HNSW links are 4-byte ids. A node holds at most `2 × hnsw_m` ids at layer 0 (`8 × hnsw_m` bytes) and at most `hnsw_m` ids in each upper layer it belongs to (`4 × hnsw_m` bytes per layer), before container overhead. The size of the whole graph is not measured; read `ann_index_bytes`.

Deleting a vector does not shrink the matrix. It sets a tombstone, and the space returns when the store defragments.

Event memory has no comparable formula, because the co-occurrence index is a map of maps whose width depends on the data. It grows with the number of items that have neighbours times the neighbour count each has accumulated, with both string keys stored, plus one state per item per context. `max_neighbors_per_item` is what bounds it.

Cache memory is bounded by `max_memory_mb` and reported exactly by `CACHE STATS`.

Metadata memory has no formula either. The metadata store is a hash map keyed by item id.

- An entry holds the fields `METASET` gave that item, each a field-name string and a value that is a string, an integer, a floating-point number or a bool.
- It grows with the number of items that carry metadata times their field count, plus the length of string keys and values.
- Only `memory.limit_mb` caps it, by refusing `METASET` once the process reaches the limit. `metadata_bytes` in `INFO` reports it, and it is part of `used_memory_bytes`.

Rather than estimating the total, read it:

| Field | Reports |
|---|---|
| `used_memory_bytes` (`INFO`) | The sum of `events_bytes`, `vectors_bytes`, `cooccurrence_bytes` and `metadata_bytes` |
| `vector_matrix_bytes` (`INFO`) | The vector matrix alone: vectors times dimension times four |
| `nvecd_memory_bytes` (HTTP metrics endpoint) | The same total as `used_memory_bytes` |
| `metadata_bytes` (`INFO`) | The metadata store alone |
| `cache_memory_bytes` | The cache |
| `ann_index_bytes` | The ANN index |
| `process_rss_bytes` | What the operating system holds for the process, where the platform can tell |

`used_memory_bytes` and `nvecd_memory_bytes` exclude the cache and the ANN index, which `cache_memory_bytes` and `ann_index_bytes` report. None of these fields includes allocator overhead. Size the machine against what the operating system reports for the process, and use these fields to attribute it.

### Memory limit

`memory.limit_mb` (default 0, off) caps the process's resident memory. The server samples its RSS once a second. Once RSS is at or above the limit, the server is limited until RSS falls to 95% of the limit or below.

| While limited | Behaviour |
|---|---|
| Writes that grow the data: `EVENT ADD`, `EVENT SET`, `VECSET` and `METASET` | Refused with `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb`, or HTTP `507` |
| Deletes: `EVENT DEL`, `VECDEL`, `ITEMDEL`, `CTXDEL` | Served |
| Reads and snapshots | Served |
| Allocator (glibc builds) | Asked to return free pages, once when the limit is reached and every 30 seconds after |

`INFO` reports `memory_limit_bytes` and `memory_limited`. `/metrics` reports `nvecd_memory_limit_bytes` and `nvecd_memory_limited`. `SET memory.limit_mb` changes the limit at runtime.

::: warning The limit is sampled

The check is a sample, so writes in the second before it can take RSS past the limit. Set the limit below the memory the machine can give the process. A replica applies replicated records whatever its own limit (see [Replication](/docs/replication#limits-and-non-goals)).

:::

## Monitoring

### INFO

```bash
nvecd-cli INFO
```

The response is grouped into sections and ends with `END`. These fields answer the common questions:

| Question | Fields |
|---|---|
| Error rate | `total_commands_processed` and `failed_commands` |
| Connection headroom | `performance.max_connections` minus the sum of `active_connections` and `http_active_connections`; idle HTTP keep-alive connections are included |
| Why connections were turned away | The `connections_refused_*` counters |
| Do TCP connections wait for a worker? | `busy_workers` and `queued_connections` |
| HTTP saturation | `http_busy_workers` against the number of CPU cores, since HTTP requests do not queue |
| Read-write mix | `event_commands`, `sim_commands` and `vecset_commands` |
| Memory pressure | `memory_health`, the server's own assessment |
| Cache headline | `cache_hit_rate`, repeated from the cache |
| Per command group | The `cmdstat_*` lines: calls and failures |
| Data volume the rest applies to | `tracked_ids`, `contexts`, `vectors`, `metadata_items` and `total_events` |

#### Refused connections

The three `connections_refused_*` counters count TCP, Unix-socket and HTTP connections refused when they were accepted. Each refused connection is counted under the first check that refused it, and the checks run in the order of the table. A Unix-socket connection has no address, so it can only be counted under `connections_refused_limit`.

| Counter | Check | A rise means |
|---|---|---|
| `connections_refused_limit` | Connection limit | `performance.max_connections` is too low for the load |
| `connections_refused_acl` | Allow lists | Connections arrive from addresses outside the allow lists |
| `connections_refused_per_ip` | Per-address limit | One address is using up its share |

A request refused after its connection was admitted is counted in a `requests_refused_*` counter instead, described next. The replication listener counts its own refusals in `replication_connections_refused_limit`, `replication_connections_refused_acl` and `replication_handshakes_refused` (see [Replication](/docs/replication#monitoring)).

#### Refused requests

The five `requests_refused_*` counters count requests refused after their connection was admitted, by reason:

| Counter | Counts | A rise means |
|---|---|---|
| `requests_refused_acl` | An HTTP request whose route's allow-list does not admit the address | Requests arrive from addresses outside the route's allow-list |
| `requests_refused_rate_limit` | A TCP or HTTP request that found its rate-limit bucket empty | `api.rate_limiting` is too tight for the load, or one client sends too fast |
| `requests_refused_buffer_limit` | A request refused as too large | Clients send oversized requests, or `performance.max_query_bytes` is too low for them |
| `requests_refused_busy` | A TCP or Unix-socket request refused because the worker pool did not accept it | `performance.thread_pool_size` is too small for the load |
| `requests_refused_auth` | A request refused for no or a wrong password while `security.requirepass` is set | Clients connect without the password or with a wrong one |

A refused request that names a command is also counted in `failed_commands` under its group. A request names a command when it is any TCP or Unix-socket line, or an HTTP request to a command route. A refused request to another HTTP path is counted only in its `requests_refused_*` counter.

#### Connections closed on the response buffer

`connections_closed_response_buffer_limit` counts TCP and Unix-socket connections the server closed after admitting them because a reply did not fit the response buffer. A reply does not fit when either holds:

- the reply would have taken the connection's unsent replies past 16 MiB, or
- the reactor's process-wide budget `performance.reactor_max_total_buffered_bytes` was used up.

The server then drops the reply, discards the requests still waiting, and closes the connection once its earlier replies are flushed. A connection is counted once, however many of its replies did not fit. A command whose reply was dropped stays counted in `total_commands_processed` and, if it failed, in `failed_commands`.

A rising count means one of these:

- clients send requests faster than they read the replies,
- clients ask for replies larger than 16 MiB, or
- `performance.reactor_max_total_buffered_bytes` is too low for the load.

#### Refusal logging

A listener logs each refusal type under four rules:

- Each address is logged at most once per window.
- At most 10 addresses are logged per window.
- A window is not a fixed slot on the clock. A new one starts with the first refusal of that type 60 seconds or more after the previous window started.
- The first line of a window carries the number of lines the previous window held back in `suppressed_since_last_log`; every other line carries 0. Until another refusal of that type arrives, the held-back count is not reported.

<DocDiagram name="refusal-log-window" alt="Refusal logging for one refusal type: each address is logged once per window and at most ten addresses per window, so an 11th address is held back; the first line of the next window carries suppressed_since_last_log with the count held back, and a count with no later refusal is never reported" />

The log is suppressed; the counts are not. They stay exact:

| Refused | Counted in |
|---|---|
| Connections | `connections_refused_*` and `replication_connections_refused_*` |
| Handshakes | `replication_handshakes_refused` |
| Requests, a too-large one included (`request_buffer_limit_reached`: `ERROR TOOLARGE` on TCP, `413` on HTTP) | The `requests_refused_*` counters, plus `failed_commands` under the group its verb or route names, for each one that names a command |
| Connections closed on a response buffer limit (`response_buffer_limit_reached`) | `connections_closed_response_buffer_limit` |

### The metrics endpoint

With `api.http.enabled` set, the server exposes Prometheus text format:

```bash
curl http://localhost:8080/metrics
```

It publishes, among others:

- `nvecd_start_time_seconds`;
- `nvecd_commands_total` and `nvecd_commands_failed_total`, broken down by command group;
- `nvecd_memory_bytes`, `nvecd_vectors`, `nvecd_events_total`, `nvecd_contexts`;
- the cache series `nvecd_cache_queries_total`, `nvecd_cache_hits_total`, `nvecd_cache_misses_total`, `nvecd_cache_hit_ratio` and `nvecd_cache_entries`.

[HTTP API](/docs/http-api#metrics) lists the others against their `INFO` keys.

Alert on the rate of change:

| Pattern | Meaning |
|---|---|
| `nvecd_cache_hit_ratio` falls while `nvecd_commands_total` for `vecset` rises | Writes are invalidating faster than reads can repopulate |
| `nvecd_memory_bytes` rises while `nvecd_vectors` is flat | The growth is on the event or metadata side; `events_bytes`, `cooccurrence_bytes` and `metadata_bytes` tell them apart |

### Health endpoints

There are five endpoints. None is counted, so probing them does not move the command counters:

| Endpoint | Purpose |
|---|---|
| `GET /health` | A bare liveness answer with a timestamp |
| `GET /health/live` | Liveness probe; 200 while the process is running |
| `GET /health/ready` | Readiness probe; 200 when ready, 503 during `DUMP LOAD` and while a replica installs a full sync |
| `GET /health/detail` | Per-component status, uptime, and counts for the event store, vector store, co-occurrence index and metadata store |
| `GET /health/primary` | Write routing; 200 on the node that takes writes, 503 elsewhere |

::: tip Probe readiness behind a load balancer

Put `GET /health/ready` behind a load balancer. It reports `not_ready` with a 503 during `DUMP LOAD` and while a replica installs a full sync, the windows in which the server is listening but cannot answer usefully. During startup recovery (snapshot load, WAL replay and the index rebuild) no port is open at all, so give liveness probes a start period longer than recovery plus the index rebuild.

:::

```bash
curl -s http://localhost:8080/health/detail
```

The response carries `status`, `uptime_seconds` and a `components` object:

| Component | Names |
|---|---|
| `vector_store` | The vector count and dimension |
| `event_store` | The context and event counts |
| `cooccurrence_index` | The number of items with neighbours |
| `metadata_store` | The number of items with a metadata map |

## Diagnosing a slow query

Work through the settings in the order they affect cost.

1. Check the startup log for the SIMD selection. `Scalar` where AVX2 or NEON was expected costs more than any configuration change will recover.
2. Turn on debug output with `DEBUG ON` and re-run the query in the same session. The setting is per-connection, so a separate one-shot invocation does not inherit it. Each `SIM` and `SIMV` response then carries an appended block with the mode that answered, the query time in microseconds, the result count before `min_score=` was applied (`candidates`) and the count after it (`results`). Candidates far above results means `min_score=` discards most of what the search returned, and a smaller `top_k` would answer the same question for less work.
3. Read `CACHE STATS`. A hit rate near zero with `total_queries` climbing usually means `min_query_cost_ms` is above the query's actual cost, so nothing is being stored.
4. Check whether the mode does more work than the question needs. A fusion query where `mode=vectors` would answer pays for both signals.
5. Check the corpus size against the index type. A `flat` index scans everything. If the corpus has outgrown the latency budget, the answer is structural, not a tuning one.

For memory rather than latency, compare the process RSS (`process_rss_bytes` in `INFO`) with the separate figures. `used_memory_bytes` (`nvecd_memory_bytes`) covers the event, vector, co-occurrence and metadata stores, and `events_bytes`, `vectors_bytes`, `cooccurrence_bytes` and `metadata_bytes` tell those sides apart. `cache_memory_bytes` covers the cache and `ann_index_bytes` the ANN index. Bound the side that is growing:

| Growing side | Bound it with |
|---|---|
| Cache | `max_memory_mb` |
| Events | `max_neighbors_per_item` and `max_contexts` |
| Vectors | Dimension or corpus size |

## Running on more than one machine

A primary streams its WAL to replicas over a dedicated replication port; [Replication](/docs/replication) covers setup, handover and failover.

- Each replica serves reads from its own copy, answering from the records it has applied, so read traffic can be spread across replicas. `replication_lag_records` shows how far behind a replica is.
- Writes go to the primary only.
- There is no clustering, sharding or distributed query. Every node holds the whole dataset and is sized as one server.

A new replica, or one that fell behind past what the primary keeps, receives a full sync. A full sync costs one snapshot on the primary and one load on the replica.

[Benchmarks](/benchmarks#streaming-ingest-at-scale) reports snapshot size and write and load time for the event side, from `stream_scale_benchmark`; no benchmark measures snapshot cost for vectors. To measure what a snapshot costs on your data, time the `DUMP SAVE` round trip and read the resulting file's size:

```bash
time nvecd-cli DUMP SAVE
ls -l /var/lib/nvecd/snapshots/
```

Run it against a populated server at the scale you actually operate at. In `fork` mode the save happens in a forked child. The round trip is then close to the fork cost rather than the write cost, and the file appears after the command has already returned. `DUMP STATUS` reports whether a save is still in progress. See [Persistence](/docs/persistence) for what the modes do.

## See also

- [Benchmarks](/benchmarks) - measured figures for search, recall and ingestion
- [Configuration](/docs/configuration) - the keys tuned here, with their defaults and ranges
- [Operations](/docs/operations) - watching memory and refusals in a running server
- [Architecture](/docs/architecture) - the threads and locks the costs here come from
