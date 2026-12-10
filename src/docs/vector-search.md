---
title: nvecd vector search metrics, index types and filtering
description: Register vectors, choose a distance metric, pick flat, hnsw or ivf, and apply metadata filters, top-k and min_score in an nvecd similarity query.
---

# Vector search

This page is for anyone who stores embeddings in nvecd and queries them with `SIM` or `SIMV`. It covers registering vectors, the distance metrics, the three index types, deletion and fragmentation, metadata filtering, and the order in which a filter and a score cutoff are applied.

nvecd stores one embedding per item ID in a contiguous in-memory matrix. A query ranks candidates against it by a similarity metric.

<DocDiagram name="vector-path" alt="A VECSET is validated, logged and stored as a matrix row; a vector query is scored through the index or a full scan, filtered while candidates are collected, and cut to top_k and then min_score." />

The full command syntax is in [protocol](/docs/protocol). Every key named here is described with its range in [configuration](/docs/configuration).

## Registering and deleting vectors

```nvecd
VECSET item42 0.12 -0.44 0.98
VECDEL item42
```

| Command | Reply | Behaviour |
|---|---|---|
| `VECSET` | `OK VECSET` | Stores the vector. For an existing ID it overwrites the row in place. |
| `VECDEL` | `OK VECDEL` | Deletes the vector. Idempotent: on an unknown ID it also returns `OK VECDEL` and writes nothing to the write-ahead log (WAL). |

With `wal.include_vectors: false`, a `VECSET` writes no WAL record, so vectors are restored only as far as the last snapshot. Metadata sent with a `VECSET` (the HTTP `/vecset` form) is still logged, as the equivalent `METASET` record. See [Persistence](/docs/persistence).

Every component must be finite. nvecd checks both the components and the resulting L2 norm before anything is stored. A vector holds at most 4096 components.

### When the dimension is fixed

The store learns its dimension from the first vector written to it. From then on it rejects any `VECSET` of a different length. A store that has never held a vector accepts any length as its first write.

`vectors.index_presize_dimension` does not constrain writes. It only pre-sizes the ANN index at startup. As soon as one vector exists, the index is rebound to the store's real dimension.

Recovery re-establishes the dimension even when the persisted corpus is empty, so a restart does not reopen the any-length window. Clearing the store resets the dimension to unset.

### Normalization

Vectors are stored exactly as sent; nvecd does not normalize on write. It does compute and keep the L2 norm of each row. The cosine kernel uses that norm, so a query does not recompute the candidate's magnitude.

::: tip Normalize client-side for dot
Normalization affects the metric choice. Under `dot`, magnitude is part of the score, so a longer vector outranks a shorter one pointing the same way. If that is not wanted, normalize client-side before sending. Under `cosine` the norms divide out and normalization makes no difference.
:::

## Distance metrics

`vectors.distance_metric` selects the metric. It accepts `cosine` (the default), `dot` and `l2`. Any other value is rejected at config load.

There is no `similarity.metric` key. The metric lives under `vectors`; `similarity.index_type` selects the index that applies it.

| Value | Score | Range |
|---|---|---|
| `cosine` | `dot(a,b) / (‖a‖·‖b‖)` | −1 to 1 |
| `dot` | `dot(a,b)` | unbounded |
| `l2` | `1 / (1 + ‖a−b‖)` | 0 to 1 |

All three scores are similarities: higher means more similar, and results always sort descending. `l2` maps the Euclidean distance through `1/(1+d)` to follow that convention. Under cosine, a vector whose norm is below `1e-7` scores 0 instead of causing a division by zero.

The metric is global and chosen at startup. It applies to `SIM`, to `SIMV` and to the ANN index. The index receives the same metric, so its ranking cannot drift from the brute-force kernel.

## Storage layout

Vectors live in a single contiguous `[n × dimension]` float matrix. Alongside it the store keeps:

- an array of precomputed norms, one per row;
- an ID-to-row map;
- a row-to-ID vector.

A scan walks the matrix in order and prefetches four rows ahead. It keeps the best `top_k` in a bounded min-heap, so only the surviving IDs are ever materialized as strings.

A read takes a snapshot that holds a read lock for its whole lifetime. A query therefore never sees the matrix reallocated underneath it.

## SIMD dispatch

The dot-product, L2-norm and L2-distance kernels each have an AVX2, a NEON and a scalar implementation. On first use, nvecd detects the CPU at runtime and picks an implementation. Only implementations compiled into the binary are candidates:

| Implementation | Candidate when |
|---|---|
| AVX2 | the compiler accepted `-mavx2` for the one source file that holds the AVX2 kernels |
| NEON | the build defined `__ARM_NEON` |
| Scalar | always; it is the fallback |

The active implementation is written to the log at startup, in the `simd` field of the `server_starting` line. No command reports it.

```text
{"time":"<time>","level":"info","event":"server_starting","version":"<version>","simd":"NEON"}
```

A build with `NVECD_PORTABLE_BUILD` targets the base instruction set of the architecture, except for the AVX2 kernel file. The result:

- A portable x86-64 binary still reports `AVX2` on a CPU that supports it, and `Scalar` on one that does not.
- NEON is part of the AArch64 baseline, so it stays available in a portable build.

See [installation](/docs/installation) for the build options.

## Index types

`similarity.index_type` selects one of `flat`, `hnsw` and `ivf`. Any other name is rejected at config load.

| Index | Build cost | Query cost | Result |
|---|---|---|---|
| `flat` (default) | none | linear in the corpus | exact, unless sampling is enabled |
| `hnsw` | paid per write, as each vector is inserted into a graph | grows with the logarithm of the corpus | approximate; recall set by the `hnsw_*` keys |
| `ivf` | k-means training in a background thread once the store is large enough | roughly proportional to `nprobe / nlist`, plus a scan of the write buffer | approximate; recall set by the `ivf_*` keys |

<DocDiagram name="vector-index" alt="A flat index scans every row of the matrix on each query, an hnsw index inserts each vector into a proximity graph as it is written, and an ivf index searches the cells nearest the query plus a flat write buffer. When a delete defragments the store, or the store generation advances by more than the one write just made, the index is rebuilt from the whole store, and queries fall back to a brute-force scan of a fresh snapshot in the meantime." />

### flat

`flat` is the default. It builds no index object: every query scans the whole matrix. Build cost is zero and query cost is linear in the corpus.

The result is exact at any size, because `similarity.sample_size` defaults to 0. A positive `sample_size` opts in to uniform random sampling:

| Condition | Scan |
|---|---|
| `sample_size` is 0 (default) | every row; exact |
| `sample_size` is positive and live vectors are at most twice that value | every row; exact |
| `sample_size` is positive and live vectors exceed twice that value | a random sample of about `sample_size` live rows, different per query; approximate |
| the query has `filter=` | every row, whatever `sample_size` is |

Deleted rows do not count as live vectors. A filtered query never samples, so a sparse filter is not left with too few survivors.

### hnsw

`hnsw` is a multi-layer proximity graph. Every `VECSET` inserts into the graph incrementally. Build cost is therefore paid per write rather than in a batch, and the index is queryable as soon as it holds anything. Query cost grows with the logarithm of the corpus rather than linearly.

| Key | Default | Sets | Trade-off |
|---|---|---|---|
| `hnsw_m` | 16 | connections per node | higher raises recall; costs memory and build time |
| `hnsw_ef_construction` | 200 | search width during insertion | higher raises recall; costs memory and build time |
| `hnsw_ef_search` | 50 | search width at query time | trades query latency for recall without rebuilding anything |
| `hnsw_max_elements` | 0 | pre-allocated capacity | 0 grows dynamically |

Tune `hnsw_ef_search` first, because changing it needs no rebuild.

`VECDEL` marks a graph node retired rather than unlinking it. Once retired nodes reach a quarter of the graph, the graph compacts itself, provided it holds at least 64 nodes.

### ivf

`ivf` partitions the corpus into Voronoi cells with k-means and keeps an inverted list per cell. A query scores only the `ivf_nprobe` cells nearest the query instead of the whole corpus. Query cost falls roughly in proportion to `nprobe / nlist`.

IVF must be trained before it can partition anything:

- Training starts once the store holds `ivf_train_threshold` vectors (default 10000).
- It runs in a background thread, so ingestion is not blocked.
- The run copies a random sample of at most 10000 live vectors, and k-means trains on exactly that sample.

New vectors go to a flat write buffer, both before training finishes and after it. The buffer is brute-force searched alongside the cells. A just-written vector is therefore findable immediately, at the cost of a linear scan over the buffer. The buffer is sealed into the cells in either of these cases:

- it reaches `ivf_seal_threshold` vectors;
- a maintenance pass finds that no write arrived since the previous pass, which drains the tail of a stream that has gone quiet.

| Key | Default | Sets | Trade-off |
|---|---|---|---|
| `ivf_nlist` | 256 | number of cells; 0 derives `sqrt(n)`, capped at 1024 | more cells are smaller, which lowers per-cell cost but needs a proportionally higher `nprobe` for the same recall |
| `ivf_nprobe` | 8 | cells scored per query | higher raises recall and query cost |
| `ivf_train_threshold` | 10000 | store size at which training starts | — |
| `ivf_seal_threshold` | 100000 | write-buffer size at which the buffer is sealed into the cells | a larger buffer means a longer linear scan per query |

### When the index is rebuilt

Normally an index is updated incrementally. It is rebuilt from the whole store instead when the store's compact layout changes underneath it:

| Trigger | Why a rebuild is needed |
|---|---|
| a `VECDEL` that triggers a defragment | the defragment re-keys every row, so the index no longer corresponds to the store |
| a write that finds the store's generation advanced by more than the one write it just made | the index missed changes |
| server start | snapshots and the WAL hold the vectors but not the index, so recovery builds it again from the restored store |
| `DUMP LOAD`, or a replica installing a full sync | the whole store is replaced |

For `hnsw` and `ivf`, the build at start is part of every restart and grows with the number of vectors. The listeners open only after it finishes.

While a rebuild or an IVF training run leaves the index inconsistent with the store, queries do not return stale rows. They fall back to the brute-force path against a fresh snapshot. A result is correct whether or not the index is current; only its cost depends on the index.

`tests/benchmark/ann_recall_benchmark.cpp` measures recall against exact brute force. It scores each index's top-k against an exhaustive scan of the same corpus. See [benchmarks](/benchmarks) for how to run it and what it reports.

Recall is not fixed for a given corpus and configuration. The `hnsw` build draws each node's level, and the `ivf` training draws its sample and its initial centroids, from a seed taken at random when the index is built. Two builds over the same vectors therefore differ, and so does their recall. The index is rebuilt at every start, on `DUMP LOAD` and on a replica's full sync, so after any of these an approximate search can return a slightly different list for the same query, and a replica can differ from its primary. `flat` is exact and is not affected.

## Deletion and fragmentation

`VECDEL` does not move any other row. It does three things:

1. marks the row a tombstone;
2. removes the ID from the lookup map;
3. records the slot as reusable.

The next `VECSET` of a new ID takes a reusable slot before appending. A delete-then-insert workload therefore does not grow the matrix.

Until the threshold below is crossed, tombstoned rows still occupy memory. A `flat` scan still visits them and skips them. A workload that deletes heavily without inserting keeps paying for the deleted rows until the ratio crosses.

Once tombstones exceed a quarter of the allocated slots, the store defragments itself. It rebuilds the matrix from the live rows only, which reclaims the memory and re-keys every row. No command forces a defragment; it happens as part of the delete that crosses the threshold.

## Metadata and filtering

Metadata is registered per item. An item does not need a vector to have metadata, and `VECDEL` leaves the metadata in place:

```nvecd
METASET item42 category:shoes,price:8900,in_stock:true
```

The parser assigns each value a type:

| Value as written | Type |
|---|---|
| `true`, `false` | boolean |
| a bare integer | integer |
| a decimal | floating-point number |
| anything else | string |

A comparison between incompatible types never matches. The one exception is integers and floating-point numbers, which are compared numerically with each other.

`filter=` takes comma-separated conditions and combines them with AND. There is no OR and no grouping.

| Operator | Example | Matches |
|---|---|---|
| `=` | `filter=category=shoes` | field equals the value |
| `:` | `filter=category:shoes` | alias for `=` |
| `!=` | `filter=category!=shoes` | field differs, or is absent |
| `>` | `filter=price>5000` | field greater than the value |
| `<` | `filter=price<5000` | field less than the value |
| `>=` | `filter=rating>=4` | field greater than or equal |
| `<=` | `filter=rating<=4` | field less than or equal |
| `in(…)` | `filter=category=in(shoes\|boots\|sandals)` | field equals any listed value |
| `nin(…)` | `filter=category=nin(books\|music)` | field equals none of the listed values, or is absent |

Write `in(…)` and `nin(…)` after `=` or `:`, and separate their values with `|`. Combine several conditions with commas:

```nvecd
SIM item42 10 mode=vectors filter=category=shoes,price<10000,rating>=4
```

An item whose metadata lacks the field fails every operator except `!=` and `nin(…)`. Those two treat an absent field as different from every value. An item with no metadata at all therefore survives only a filter made entirely of `!=` and `nin(…)` conditions.

::: info METASET clears the query cache
`METASET` invalidates the whole query cache, because a metadata change can alter which items any filtered query returns. See [caching](/docs/caching).
:::

## Filtering, top-k and min_score

The order in which these are applied decides how many results a caller gets back.

| Step | Where it runs | Effect on the result count |
|---|---|---|
| metadata filter | inside each retrieval arm, while candidates are gathered | over-fetch and backfill keep the count at `top_k` when enough matches exist |
| top-k selection | bounded heap in each arm | at most `top_k` rows |
| query cache | stores the top-k list before `min_score` | none |
| `min_score` | on the returned rows, last | can only shrink the response |

### The filter runs during collection

The metadata filter is not a post-processing stage. It is applied only inside each retrieval arm, as candidates are gathered. A candidate that fails the filter never enters the top-k heap. A fusion query therefore merges two lists that both already satisfy the filter.

Because the filter runs during collection, a filtered query does not simply return fewer results. The engine over-fetches and then backfills:

| Path | Over-fetch | Backfill |
|---|---|---|
| vector search | three times `top_k`, capped at `similarity.max_top_k` | — |
| ANN index | as above | doubles the fetch and searches again, until `top_k` survivors are found or the index is exhausted |
| co-occurrence search | — | doubles the fetch against the neighbour list in the same way |

On the exact scan, a filtered query fills `top_k` whenever enough matching items exist anywhere in the corpus, not only among the first `top_k` unfiltered candidates. A result can still come back short in two cases:

- the ANN path stops widening once the index returns fewer candidates than requested;
- a `diversify=` cap removes further rows.

### min_score runs last

`min_score` runs after top-k selection. It is a cutoff on the returned rows, not a search parameter, so it can only shrink the response.

| `min_score` | Rows returned |
|---|---|
| not set | no row is cut; under `cosine` or `dot`, rows with a negative score are returned |
| `min_score=0` | rows scoring 0 or more; fewer than `top_k` when the corpus holds too few non-negative matches |
| any value | the top-k rows whose score is at or above the value |

For example:

```nvecd
SIM item42 10 mode=vectors min_score=0.8
```

This asks for the 10 best matches, then drops those scoring below 0.8. If only three clear the cutoff, three come back; the engine does not look for seven more. To get ten results above a threshold, request a larger `top_k` and cut the list client-side.

`min_score` is also applied after the query cache, which is why it is not part of the cache key. The cache stores the pre-cutoff top-k. Two queries that differ only in `min_score` share one cache entry, and each cuts the same stored list. Changing `min_score` never causes a miss. See [caching](/docs/caching).

## Querying by a raw vector

`SIMV` skips the ID lookup and ranks against a vector supplied inline:

```nvecd
SIMV 10 filter=category=shoes 0.12 -0.44 0.98
```

Options come before the components. The first token without an `=` starts the vector. The query vector must meet these rules:

- same dimension as the store;
- finite components and a finite norm;
- under cosine, a non-zero norm; a zero-norm query is rejected.

`SIMV` takes no `mode=` option, and fusion is not available to it: there is no item ID from which to look up co-occurrence neighbours. See [fusion](/docs/fusion).

Both `SIM` and `SIMV` answer with a count line, then one line per result. Scores are rendered to four decimal places:

```nvecd
OK RESULTS 3
item17 0.9312
item88 0.9044
item03 0.8771
END
```

## See also

- [Fusion](/docs/fusion) - combining the vector list with the co-occurrence list in `mode=fusion`.
- [Caching](/docs/caching) - what the query cache stores, its key, and which writes invalidate it.
- [Protocol](/docs/protocol) - the full syntax of `VECSET`, `VECDEL`, `METASET`, `SIM` and `SIMV`.
- [Configuration](/docs/configuration) - the `vectors.*` and `similarity.*` keys named here.
- [Benchmarks](/benchmarks) - how recall and latency are measured for each index type.
