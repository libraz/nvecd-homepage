---
title: nvecd query cache keys, invalidation and statistics
description: Learn what the nvecd query cache stores, how keys, the cost threshold, compression and eviction work, how writes invalidate entries and how to read CACHE STATS.
---

# Query cache

nvecd caches similarity results in memory so a repeated query does not re-run the search. Read this page when you size or tune the cache, need to predict whether a query will hit, or are reading `CACHE STATS`.

It covers what goes in the cache and under what key, the cost threshold that decides whether a result is stored at all, compression, the eviction and expiry rules, how a write invalidates cached results, the `CACHE` command surface, and how to read the statistics.

The cache is enabled by default and holds 32 MB. Every key named here is described alongside its range in [Configuration](/docs/configuration).

<DocDiagram name="cache-lookup" alt="A SIM or SIMV result is looked up under an MD5 cache key built from the query and the generation counters. A miss runs the search, and the result is stored only if the search took at least cache.min_query_cost_ms, which defaults to 10 ms. Stored results are serialized at 260 bytes per row and LZ4-compressed, and when the memory bound is reached the least recently used entries are evicted in batches." />

## What is cached

The cache holds complete `SIM` and `SIMV` result lists as the engine returns them: the IDs and their scores, before `min_score` is applied. Nothing else is cached.

| Request | Uses the cache |
|---|---|
| `SIM`, `SIMV` | yes, subject to the search-type policy below |
| `SIM` or `SIMV` with a non-empty `exclude=` | no: neither reads nor fills it |
| `SIM` with `explain=on` | no: neither reads nor fills it |
| `REC`, `TOP` | no |
| writes, `INFO`, `CONFIG`, the snapshot commands | no |

Each entry is classified into one of three search types, which carry independent policies:

| Search type | Query | Enabled | TTL |
|---|---|---|---|
| item search (`SIM`) | `SIM` without `filter=` or `diversify=` | yes | `cache.ttl_sec` |
| query-vector search (`SIMV`) | `SIMV` without `filter=` or `diversify=` | no | — |
| filtered search | either command with `filter=` or `diversify=` | yes | 60 seconds |

A `SIMV` without `filter=` or `diversify=` is not cached; `SIM mode=vectors` is an item search and is. A `SIMV` query carries its query vector inline, and an exact repeat of the same vector is rare, so caching it would spend memory without earning hits. A `SIMV` that carries a `filter=` or `diversify=` is a filtered search and *is* cached. These policies are compiled in, not configuration keys.

## The cache key

The key is the MD5 digest of a string built from the query and the state it was answered against. For `SIM`:

```text
SIM:<id_len>:<id>:<top_k>:<mode_len>:<mode>:a<adaptive>:g<co_occurrence_gen>:v<vector_gen>:m<metadata_gen>:d<dataset_gen>:n<norm_len>:<events_norm>:u<fusion_len>:<fusion>:p<popularity_gen>[:f<filter_len>:<filter>][:x<field_len>:<field>:<limit>]
```

For `SIMV` the item ID is replaced by an MD5 digest of the raw bytes of the query vector. The co-occurrence generation, the mode and the ranking options are absent:

```text
SIMV:<vector_digest>:<top_k>:v<vector_gen>:m<metadata_gen>:d<dataset_gen>[:f<filter_len>:<filter>][:x<field_len>:<field>:<limit>]
```

Each free-form field is written as its byte length, a colon, and the bytes, so no ID, mode or filter text can run into the field after it.

Everything that changes the result is in the key. To predict a miss, check whether any component differs:

| Two queries that differ in | Same key? |
|---|---|
| `top_k` | no. Asking for 10 results does not serve a cached request for 20, and asking for 5 does not reuse the first 5 of a cached 20. |
| `mode=` | no |
| `events_norm=` or `fusion_method=` value | no. `mode=fusion fusion_method=rrf` and `mode=fusion` are two keys. |
| omitting `events_norm=` or `fusion_method=` versus stating its default (`events_norm=none`, `fusion_method=linear`) | yes. The key always carries both fields, filled with the default when the query does not name one, so `mode=fusion` and `mode=fusion fusion_method=linear` share one entry. |
| omitting `adaptive=` versus stating the configured value | no. `<adaptive>` is `on`, `off`, or `default` when the query did not specify it. |
| the order of terms in `filter=` | no. The expression enters the key verbatim, so `filter=a=1,b=2` and `filter=b=2,a=1` are different keys for the same filter. |
| a `diversify=` cap | no. The field and limit are in the key together; a query without a cap has no `:x` part. |
| `min_score` | yes |

`min_score` is deliberately absent. It is applied to the result after the cache returns it, so one cached list serves every cutoff: a query at `min_score=0.5` and the same query at `min_score=0.9` both hit the same entry.

Five generation counters are in the key. Each is recorded only when the query depends on that store, and is `0` otherwise:

| Counter | Recorded by | Advances on |
|---|---|---|
| `co_occurrence_gen` | events and fusion `SIM` | any event that changes a co-occurrence score; each decay cycle |
| `vector_gen` | vectors and fusion `SIM`; every `SIMV` | any `VECSET` or `VECDEL` |
| `metadata_gen` | a query with `filter=` or `diversify=` | any `METASET`; any write that carries metadata |
| `dataset_gen` | every query | a `DUMP LOAD`; startup recovery |
| `popularity_gen` | an events or fusion `SIM` with `events_norm=popularity` | a change to a popularity value a query can read |

`popularity_gen` advances on an event that raises or lowers an item's effective popularity, and on an `ITEMDEL` of an item whose popularity was above the `1e-6` threshold. Removing a popularity entry that had already fallen to the threshold does not advance it, because every query already read that entry as 0.

## The cost threshold

A result is stored only if the search took at least `cache.min_query_cost_ms` (default 10.0). The measurement covers the engine call itself, not parsing or response formatting.

A cheap query gains nothing from being cached and still costs memory. A `flat` search over a few thousand vectors finishes in well under a millisecond and is never stored at the default. An `hnsw` search over a large corpus with a selective filter can exceed it easily. Lowering the threshold to 0 caches everything. That helps when diagnosing, but it fills the memory bound with entries that saved little.

::: tip A permanent miss is expected
The threshold is checked against the *uncached* cost. A query that never crosses it is re-run every time, and the cache reports a permanent miss for it. That is the intended outcome, not a fault.
:::

The threshold is one of several conditions. A result is stored only when all of them hold; the sections below explain each:

| Condition | If it fails |
|---|---|
| the request uses the cache and its search type is enabled ([What is cached](#what-is-cached)) | not cached |
| the search took at least `cache.min_query_cost_ms` | not stored; re-run on every repeat |
| every result ID is shorter than 256 bytes and contains no NUL byte ([Compression](#compression)) | the whole result set is refused |
| the result set is not larger than the whole memory bound ([Eviction, memory and TTL](#eviction-memory-and-ttl)) | refused outright |
| the cache is still the same published instance, still enabled, and all five generation counters still hold their lookup-time values ([Invalidation](#invalidation)) | the result is discarded |

## Compression

Results are serialized to a fixed 260 bytes per row: a 256-byte ID buffer plus a 4-byte score. With `cache.compression_enabled` (default true), they are LZ4-compressed before being stored.

The fixed-width layout is what makes compression pay. Real item IDs are far shorter than 256 bytes, so most of each record is zero padding that LZ4 removes almost entirely. The saving grows with the number of rows per entry, so it is largest where entries are largest. Disabling compression stores the serialized form as-is, trading that memory for the decompression on each hit.

An item ID of 256 bytes or longer, or one containing a NUL byte, cannot be stored without truncation. The whole result set is refused rather than cached wrong, so such a query is never cached.

## Eviction, memory and TTL

The cache is bounded by `cache.max_memory_mb` (default 32). The accounting covers the compressed payloads, the keys, the container overhead and the invalidation index. It is maintained incrementally rather than recomputed, so it stays accurate as entries come and go.

When an insert would exceed the bound, entries are evicted from the least-recently-used end until it fits, at least `cache.eviction_batch_size` (default 10) per pass. Evicting in batches keeps a full cache from running an eviction on every insert. A single result set larger than the whole bound is refused outright.

`cache.ttl_sec` (default 3600) expires entries by age. An entry stores the absolute expiry computed from the TTL in force when it was inserted. A lookup also re-checks the age against the current global TTL.

| Situation | Effect on expiry |
|---|---|
| TTL lowered at runtime | takes effect on entries already resident, through the lookup-time re-check |
| `cache.ttl_sec` set to 0 | entries inserted under the global TTL get no expiry |
| filtered searches, with `cache.ttl_sec` 0 | keep their 60-second TTL |
| entries already resident when `cache.ttl_sec` is set to 0 | keep the deadline they were stored with |

Expiry is lazy. An entry is removed when a lookup finds it expired, not by a background sweep. An expired entry that is never looked up again holds its memory until LRU pressure evicts it.

## Invalidation

Some writes clear the whole cache, and the per-write table further down marks them. Every other write is handled by two mechanisms that work together, neither of them a full clear:

| Mechanism | What it does | What it guarantees |
|---|---|---|
| generation counters in the key | make entries computed before a write unreachable | correctness |
| reverse index from item IDs to entries | erases the entries that reference a written item at once | memory is reclaimed without waiting for entries to age out |

<DocDiagram name="cache-invalidation" alt="The generation counters in the key make entries computed before a write unreachable, and a reverse index from item IDs to entries erases the entries that reference a written item at once. EVENT, VECSET and VECDEL invalidate on the mutated ID, and CTXDEL on every item of the removed context. METASET, a VECSET that carries metadata, an ITEMDEL that removed anything, and DUMP LOAD or a replica full sync clear the whole cache." />

The generation counters make stale entries unreachable. Any `VECSET` advances `vector_gen`, which every `SIMV` key and every vectors or fusion `SIM` key records. No such query issued afterwards can hash to an entry computed before it. This guarantees correctness, including for a brand-new item: no existing entry references it, so a per-item scheme would miss it.

The popularity generation covers a case the other counters miss. An event for an item in a context that holds no other item changes no edge, so `co_occurrence_gen` does not move, but it changes that item's popularity. Under `events_norm=popularity` that can reorder a cached list. Take an item `X` in the query item's row but outside the cached `top_k`: when its popularity falls, its normalized score rises, and it can enter the top `top_k`. The same query without `events_norm=popularity` still hits its entry, because raw sums did not move.

The reverse index reclaims the memory. Each entry records the item IDs it involves: the query ID plus the result IDs, up to 50 per entry. A write to any of them erases the entries referencing it immediately, rather than leaving them to age out. An event for the query item or for any item in a cached list therefore misses under every mode and every `events_norm=` value. Item `X` above is not in the cached list, so the reverse index does not know the entry depends on it; the popularity generation covers it.

Each write reaches the cache as follows. An entry misses when a generation its key recorded advances, when the reverse index erases it, or when the whole cache is cleared:

| Write | Generation that advances | Reverse-index erase | Whole cache cleared |
|---|---|---|---|
| `EVENT` that changes a pair score | `co_occurrence_gen`, and `popularity_gen` when the item's popularity changes | entries referencing the event's item, and the item of every state the event evicted | no |
| `EVENT` in a context that holds no other item | `popularity_gen` only, since no pair changes | entries referencing the event's item | no |
| decay cycle | `co_occurrence_gen` | — | no |
| `VECSET` without metadata | `vector_gen` | entries referencing the mutated ID only | no |
| `VECSET` that carries metadata | `vector_gen`, `metadata_gen` | — | yes |
| `VECDEL` | `vector_gen` | entries referencing the mutated ID only | no |
| `CTXDEL` | `co_occurrence_gen` and `popularity_gen`, as for an event | entries referencing every item the removed context held | no |
| `METASET` | `metadata_gen` | — | yes |
| `ITEMDEL` that removed anything | those of the stores it changed | — | yes |
| `DUMP LOAD`, or a full sync on a replica | `dataset_gen`, with the vector and metadata generations | — | yes |

The second row is the case of item `X` above: only an entry whose key recorded `popularity_gen`, that is an `events_norm=popularity` query, misses because of it.

The full clears have a reason each. A metadata change alters which items *any* filtered query returns, and metadata is not what the reverse index tracks, so there is no narrower set of entries to erase. A deleted item can sit anywhere in a cached list. A load replaces the whole dataset.

Selective invalidation reclaims memory. It does not keep the cache warm under a live event stream:

- Every events or fusion `SIM` key records the co-occurrence generation, so any event that changes a score makes every such cached entry unreachable.
- A vector write does the same, through the vector generation, to `SIMV` entries and to vectors and fusion `SIM` entries.

A workload that writes continuously can still hit only on repeats of a query issued between two such writes.

The insert side is guarded to match. A result is stored only if, at insert time:

1. the cache is still the same published instance it was looked up in,
2. the cache is still enabled, and
3. all five generation counters still hold the values captured at lookup time.

A write that lands while a query is running therefore discards that query's result, rather than caching a list computed against state that has already moved on.

## The CACHE command

```nvecd
CACHE STATS
CACHE CLEAR
CACHE ENABLE
CACHE DISABLE
```

| Command | Reply | Effect |
|---|---|---|
| `CACHE STATS` | `OK CACHE_STATS` | the statistics; see [Reading the statistics](#reading-the-statistics) |
| `CACHE CLEAR` | `OK CACHE_CLEARED` | empties the cache |
| `CACHE ENABLE` | `OK CACHE_ENABLED` | sets the `cache.enabled` runtime variable to true |
| `CACHE DISABLE` | `OK CACHE_DISABLED` | sets the `cache.enabled` runtime variable to false |

`SET cache.enabled true` and `CACHE ENABLE` do the same thing.

::: info Disabling keeps the entries
Disabling unpublishes the cache from the query handlers, so lookups and inserts stop, but it does not discard what the cache holds. Re-enabling exposes the same entries again, subject to their TTL and to the generation counters, which will have moved on if anything was written meanwhile. Clear explicitly if the memory is what matters.
:::

`cache.min_query_cost_ms` and `cache.ttl_sec` are also settable at runtime through `SET`.

The same operations are on the HTTP surface as `GET /cache/stats`, `POST /cache/clear`, `POST /cache/enable` and `POST /cache/disable`. See [HTTP API](/docs/http-api).

## Reading the statistics

`CACHE STATS` answers with `OK CACHE_STATS`, one `field: value` line per statistic, and `END`:

```nvecd
OK CACHE_STATS
cache_enabled: 1
cache_entries: 1284
cache_memory_bytes: 6291456
cache_memory_mb: 6.00
min_query_cost_ms: 10.00
ttl_sec: 3600
compression_enabled: 1
eviction_batch_size: 10
max_memory_mb: 32
total_queries: 48210
cache_hits: 31877
cache_misses: 16333
cache_misses_invalidated: 0
cache_misses_not_found: 16333
cache_hit_rate: 0.6612
evictions: 903
ttl_expirations: 1160
avg_hit_latency_ms: 0.041
avg_miss_latency_ms: 0.002
total_time_saved_ms: 402118.55
END
```

`GET /cache/stats` returns the same figures as JSON under the same keys, with `cache_enabled` and `compression_enabled` as booleans. The `# Cache` section of `INFO` carries the subset of them that shares these names. With no cache attached, those rows are all 0.

Whether the cache is earning its memory is one comparison. `total_time_saved_ms` is the sum of the original cost of every query a hit replaced: it is what the cache bought. Weigh it against `cache_memory_bytes`. A cache holding 32 MB and saving minutes of query time per hour is earning its keep; one saving milliseconds is not.

The miss counters split as follows:

| Counter | Counts | In practice |
|---|---|---|
| `cache_misses_not_found` | lookups that found no usable entry: the key was not present (a genuinely new query, or one whose generation component had moved on), the entry had expired, or the stored result could not be decoded | every miss lands here |
| `cache_misses_invalidated` | lookups that found an entry already flagged stale | stays at 0, because the write paths erase entries rather than flagging them |

The other counters point to a cause when the hit rate is low:

| Pattern | Meaning | Remedy |
|---|---|---|
| high `cache_misses_not_found`, low hit rate | the query mix has little repetition, or writes advance a generation counter faster than queries repeat | more memory does not fix either |
| `evictions` rising steadily, `cache_hit_rate` low | the working set does not fit in `cache.max_memory_mb`; entries are dropped before they are hit a second time | raise the bound; this is the case where it helps |
| `ttl_expirations` rising, low hit rate | entries age out before they are reused | raise `cache.ttl_sec`, but only after confirming the underlying data is stable enough for an older result to still be correct |

`avg_hit_latency_ms` covers lookup and decompression. Comparing it with `avg_miss_latency_ms` is not useful: a miss is measured only up to the point the lookup fails, not including the search that follows. The comparison that matters is `avg_hit_latency_ms` against `cache.min_query_cost_ms`, the cost a stored query had to exceed.

## See also

- [Fusion search](/docs/fusion) - the `mode=`, `events_norm=` and `fusion_method=` values that enter the cache key
- [Vector search](/docs/vector-search) - the `flat` and `hnsw` searches whose cost the threshold is checked against
- [Configuration](/docs/configuration) - the `cache` keys and their ranges
- [HTTP API](/docs/http-api) - `GET /cache/stats` and the other cache endpoints
- [Protocol](/docs/protocol) - the `CACHE` commands and the `SIM` and `SIMV` syntax
