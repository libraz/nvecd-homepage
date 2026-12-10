---
title: "Benchmarks - nvecd Recall, Latency and Ingest"
description: "Measured nvecd benchmarks: HNSW and IVF recall against latency, exact search scaling, query cache cost, event-side operations and streaming ingest."
---

<script setup>
import benchmark from './data/benchmark'
</script>

# Benchmarks

The tables and charts on this page are rendered from one measurement of nvecd v{{ benchmark.run.version }}, taken as {{ benchmark.run.passes }} passes of every case. That measurement is pending: until it lands, each results section says so instead of showing figures. No figure on this page will be estimated. All four benchmark binaries call the library directly, with no server and no TCP or HTTP in the path, so the figures are the cost of the data structures and not of the network layer. For guidance on acting on these figures, see [Performance](/docs/performance).

nvecd 0.9.1 changes no code that these benchmarks run, so the measurement is taken at v0.9.0 and its figures hold for 0.9.1 as well.

::: info Reproducible
The binaries live in `tests/benchmark/` of the [repository](https://github.com/libraz/nvecd), are built with the rest of the tests, and register with CTest under the `benchmark` label. Their test cases are prefixed `DISABLED_`, so an ordinary test run skips them.

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel

nice -n 10 ./build/bin/ann_recall_benchmark --gtest_also_run_disabled_tests
nice -n 10 ./build/bin/similarity_benchmark --gtest_also_run_disabled_tests
nice -n 10 ./build/bin/feed_benchmark --gtest_also_run_disabled_tests
NVECD_BENCH_SCALE=0.1 NVECD_BENCH_CTX_BUFFER_SIZE=20 NVECD_BENCH_RETRACT_ON_EVICT=0 \
  nice -n 10 ./build/bin/stream_scale_benchmark --gtest_also_run_disabled_tests \
  --gtest_filter="*StreamScale"
```

The figures come from a `Release` build, which is also what a plain `make` produces when no build type is given. A `Debug` build makes every figure several times worse and comparable to nothing. `--gtest_filter="*DISABLED_<case>"` runs one case at a time, which is how the figures here are taken. The stream benchmark reads its configuration from the three environment variables; the page reports `NVECD_BENCH_CTX_BUFFER_SIZE` 20 and 100, each with `NVECD_BENCH_RETRACT_ON_EVICT` 0 and 1.
:::

## Measurement environment

The figures are bounded by four limits:

- Everything is measured on one Apple Silicon machine, with {{ benchmark.run.simd }} kernels.
- Recall is measured at {{ benchmark.recall.vectors.toLocaleString('en-US') }} vectors and search at up to {{ benchmark.recExplore.vectors.toLocaleString('en-US') }}.
- The benchmarks call the library's data structures in-process, with no server in the path.
- The shipped packages are Linux x86_64 and aarch64, and no figures are published for them.

<BenchmarkResults section="environment" />

The machine is a shared workstation, not an isolated benchmark host, and it ran other work during the measurement. The run is arranged to limit what that work does to the figures:

- Cases run one at a time, each under `nice -n 10`.
- Before each case, the runner waits until the one-minute load average falls below {{ benchmark.run.loadGate }}.
- Each case times its operations from a single thread. The stream benchmark adds one reader thread, which is part of what it measures.
- The whole sequence runs {{ benchmark.run.passes }} times from one commit. A run of a case counts only when the one-minute load average was below {{ benchmark.run.loadLimit }} both before and after it, and every case keeps at least {{ benchmark.run.minRuns }} such runs. Runs taken while the machine was loaded are discarded by that criterion.

Each timing is the median of a case's counted runs, shown with the lowest and highest of those runs. Short bursts of other work inside a run do not show in the load average, so the criterion does not catch them, and the ranges are wide. They are widest for tail statistics: the 99th percentile and the longest single call. A figure that is the longest single call is labelled as such; it is a worst sample, not a typical cost.

The corpus and the queries are fixed by a seed, but the HNSW and IVF builds draw their own random numbers, so recall differs slightly between runs. Recall is shown as the median with its range over every run, since load does not change it. Eviction counts are deterministic and match in every run.

## The four benchmark binaries

<DocDiagram name="benchmark-method" alt="The four benchmark binaries, what each measures and the components it calls directly, with no server, network or protocol parsing in the measured path" />

`ann_recall_benchmark` measures the trade-off between recall and latency for the approximate indexes. Any ANN structure can be made arbitrarily fast by returning worse answers, so a latency for `hnsw` or `ivf` on its own says nothing. It sweeps the knob that controls the trade-off and reports recall next to latency at every point. Ground truth is an exhaustive scan over the same vectors with the same distance function, so the result is reproducible anywhere the binary builds, with no dataset to fetch.

`similarity_benchmark` profiles the vector search pipeline in ten measurements:

- the vector store's defragmentation rebuild
- the exhaustive cosine scan with pre-computed norms
- the top-k selection that follows the scan
- uniform random sampling
- end-to-end search by item
- end-to-end search by vector
- query cache lookup, for a hit and for a miss
- query cache mutation under the exclusive lock
- a context recommendation over 200,000 vectors, with and without exploration slots
- the same recommendation with exploration slots when no item is cold enough to fill them

`feed_benchmark` times four event-side operations directly on the stores:

- removing one item from an event store holding one million contexts
- reading the top 100 from the popularity list the index maintains over one million items
- summing the co-occurrence neighbours of fifty seeds without popularity normalization
- the same sum with popularity normalization

`stream_scale_benchmark` feeds a synthetic event stream with heavy-tailed item popularity into the event store and the co-occurrence index, then measures snapshot size and time, recommendation reads running against decay and context deletion, and the cost of deleting one context.

## Approximate index recall

Recall at `top_k` {{ benchmark.recall.topK }} against an exhaustive scan of the same corpus: {{ benchmark.recall.vectors.toLocaleString('en-US') }} vectors, {{ benchmark.recall.metric }}, {{ benchmark.recall.queries }} queries per point, dimensions 128 and 768. Two corpus shapes are measured. A uniform corpus draws independent random directions, which are near-orthogonal in high dimensions and leave neighbours separated by almost nothing — the pathological case for any graph or partition index. A clustered corpus is synthetic: it draws points around 200 random latent centroids. It models embeddings that fall into groups of related items, where approximate search works well. It is not a real model's distribution, and no figure on this page is measured on real embeddings.

The two corpora give very different answers, and both are shown.

HNSW is measured with `hnsw_m` 16 and `hnsw_ef_construction` 200, sweeping `hnsw_ef_search` from 10 to 512. IVF is measured with `ivf_nlist` 256, sweeping `ivf_nprobe` from 1 to 128. The speedup column divides the exhaustive scan's median by the index's median.

<BenchmarkResults section="recall" />

The benchmark also asserts. On the clustered corpus it checks the measured recall against the floors in the last table, so a change that degrades graph or partition quality fails the run instead of quietly making the published curve wrong. The uniform corpus is deliberately left unchecked: near-orthogonal vectors are where approximate search stops paying for itself, and the conclusion there is that it does not pay rather than that it reaches some particular number.

The engine-path series drives IVF through the path the server actually runs, rather than through the index in isolation: vectors arrive one at a time, training runs asynchronously once `ivf_train_threshold` is crossed, and buffered vectors are published into the inverted lists by a background pass. Its speedup is reported against `index_type: flat` on the same corpus through the same engine, which is what a deployment actually compares it with. It applies the same recall floors.

## Search latency

Measured at dimension {{ benchmark.pipeline.dimension }}, `top_k` {{ benchmark.pipeline.topK }}, {{ benchmark.pipeline.metric }}, median of {{ benchmark.pipeline.iterations }} iterations against a populated store, with the default `index_type: flat` and `sample_size: 0`, so every search is an exact scan of the whole matrix and its cost rises with corpus size.

<BenchmarkResults section="pipeline" />

The first table gives the end-to-end search. The second gives the parts of the exhaustive path, each measured on its own, and the maintenance work. What each column measures:

- Search by item id and search by query vector: the end-to-end search. The two differ only in whether the query vector is looked up or supplied.
- Scan and top-k: the two parts of the exhaustive path, measured separately. They are not a decomposition of the end-to-end figure.
- Sampling: drawing a sample of {{ benchmark.pipeline.sampleSize.toLocaleString('en-US') }} row indices, which applies only when `sample_size` is set and the corpus holds more than twice that many vectors.
- Defragmentation: the rebuild that runs once tombstones exceed a quarter of the store's slots. Each timed call defragments a freshly built store with 25% of its vectors deleted, prepared outside the timer. The rebuild holds the exclusive lock for the swap, so writers and searches wait for it.

## Query cache

Lookup latency for a key that is not present and for one that is, the hit including decompression of the stored entry, across caches holding different numbers of resident entries. The mutation table measures what the cache costs a writer: inserting one entry into an already-populated cache, and invalidating the {{ benchmark.cache.invalidateGroupSize }} entries that reference one item. Both mutations hold the exclusive lock.

<BenchmarkResults section="cache" />

## Recommendation with exploration slots

A `REC` in fusion mode over {{ benchmark.recExplore.vectors.toLocaleString('en-US') }} vectors, exactly scanned, from a context of {{ benchmark.recExplore.seeds }} seeds with 100 co-occurrence neighbours each, `top_k` {{ benchmark.recExplore.topK }}, and 1,000 excluded items. Each figure is the longest of {{ benchmark.recExplore.timedRuns }} timed calls. The first pair compares the same request with and without `explore=0.1:0`, where one item in ten has no popularity and the slots fill from the nearest neighbours. The last figure is the worst case for exploration: every item is popular, so each request widens its search up to `max_top_k` and finds nothing to place.

<BenchmarkResults section="recExplore" />

## Event-side operations

<BenchmarkResults section="feed" />

The `ITEMDEL` row is the work behind `ITEMDEL`: removing one item from an event store holding one million contexts. The `TOP` row is the read behind `TOP 100`: it takes the first 100 entries of the maintained ordered list of popular items instead of scanning all one million scores. The two sum rows are the core of a `REC` co-occurrence query: fifty seeds with a thousand neighbours each, summed into one candidate list, with raw scores and with `events_norm=popularity`.

## Streaming ingest at scale

The workload is a synthetic event stream with heavy-tailed item popularity, at one tenth of full scale (`NVECD_BENCH_SCALE={{ benchmark.stream.scale }}`):

- {{ benchmark.stream.contexts.toLocaleString('en-US') }} contexts over {{ benchmark.stream.items.toLocaleString('en-US') }} items
- each context's event count drawn from a geometric distribution with mean 18, clipped to 1–100
- item ids drawn from a Zipf distribution with exponent 1
- each context sending its latest 50 events as `SET 100`
- `max_contexts` {{ benchmark.stream.maxContexts.toLocaleString('en-US') }} and `max_neighbors_per_item` 100, so contexts are evicted throughout the run

Four configurations are measured: `context_buffer_size` 20 and 100, each with `retract_on_evict` off and on.

With `context_buffer_size` 100, every context's 50 events fit in its buffer, so no state is evicted and `retract_on_evict` has nothing to retract. Only the two rows with `context_buffer_size` 20 show what retraction costs.

<BenchmarkResults section="stream" />

The results are in three tables: ingest and eviction, memory and snapshot, and reads and deletion. What each column group measures:

- Ingest rate and longest write: measured while the stream is applied.
- Evicted contexts and states: the contexts dropped because `max_contexts` was reached, and the item states pushed out of a context that held more than `context_buffer_size`. These counts are exact.
- RSS: the process after ingest.
- Snapshot: writing the event store and co-occurrence index to one file and reading it back.
- Reads: a second thread runs recommendation reads, 50 seeds and `top_k` 200 each, while the index is decayed and swept 20 times and 1,000 contexts are deleted. The columns give the 99th-percentile read and the longest single neighbour summation.
- `CTXDEL`: deleting a single context holding 100 and 1,000 states, in a separate store, so these do not depend on the configuration in the row.

[Performance](/docs/performance#the-cost-of-retract-on-evict) explains what `retract_on_evict` costs and when.

## What is not measured

Things readers ask for that no benchmark here produces, and which therefore appear nowhere on this page:

- Per-operation SIMD timings: the scalar, NEON and AVX2 distance kernels are covered by correctness tests, not by a timing harness. The only SIMD figures available are the whole-scan costs above, on NEON.
- Recall of the sampling path: `sample_size` trades accuracy for speed, and the recall benchmark measures the ANN indexes rather than the sample. To find the value for your corpus, run the same queries with `sample_size: 0` and with the value you are considering, and compare the result sets.
- Vector corpora beyond {{ benchmark.recExplore.vectors.toLocaleString('en-US') }} vectors, and snapshot save times and file sizes for vectors: the snapshot figures above hold events only. [Performance](/docs/performance#running-on-more-than-one-machine) gives a method for measuring a snapshot on your own data.
- Throughput through the server: no benchmark drives the TCP or HTTP listeners, so connection handling, request parsing and response formatting are not in any figure.
