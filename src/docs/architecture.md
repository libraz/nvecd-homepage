---
title: "Architecture - nvecd Layers, Request Path and Locks"
description: "How nvecd is built: the network, dispatch, search, store and storage layers, the request and read paths, the concurrency model, ownership, and the error model."
---

# Architecture

nvecd is a single process holding all of its data in memory, serving two protocol surfaces over one set of stores. This page describes the layers, the path a request takes through them, the locks that order concurrent access, and who owns what.

## Layer map

<DocDiagram name="architecture" alt="The network, dispatch, search, store and storage layers, with NvecdServer owning every component and the schedulers, replication manager and memory guard beside them" />

**Network.** Accepts connections, frames requests, and hands them to worker threads.

- `ConnectionAcceptor` runs an accept loop per listener: one for TCP, optionally one for a Unix domain socket.
- `IoReactor` is a single level-triggered event loop that owns every accepted descriptor. `reactor/event_multiplexer` is the portable readiness backend behind it.
- `ReactorConnection` holds the per-client buffers and write queue. It frames requests and responses with the helpers in `protocol_framing.h`.
- `ThreadPool` runs command execution off the event loop.
- `HttpServer` is a separate listener with its own worker threads, exposing most commands as JSON routes. `AUTH`, `DEBUG`, the runtime-variable commands, `CONFIG HELP` and `CONFIG VERIFY` work only over TCP.
- `RateLimiter` is an optional per-client token bucket in front of both.

**Dispatch.** Turns a request into a command and routes it.

- `command_parser` turns a request line into a `Command`.
- `RequestDispatcher` authenticates, checks the lifecycle gates, and routes.
- Handlers under `src/server/handlers/` own the non-query commands: `info_handler`, `admin_handler`, `debug_handler`, `dump_handler`, `cache_handler`, `variable_handler`, `replication_handler`.
- `filter_parser` turns a `filter=` expression into a `MetadataFilter`.

**Search.** Answers co-occurrence, vector and fusion searches.

- `SimilarityEngine` reads the four stores listed below and runs every search. It also owns the ANN index.

**ANN index.** `AnnIndex` is the interface, with `HnswIndex` and `IvfIndex` behind it. `similarity.index_type` (`flat`, `hnsw`, `ivf`) selects one through `ann_index_factory`. `SimilarityEngine` owns the index; `VectorStore` holds only the vectors it searches.

**Cache.** `SimilarityCacheController` owns the cache instance for the process lifetime. It is the single place that enables, disables, publishes and tunes the cache. `SimilarityCache` is the LRU itself, with:

- `cache_key_generator` deriving keys;
- `result_compressor` compressing stored entries;
- a reverse index from item ID to the cache keys that mention it.

**Stores.** Hold the data.

- `EventStore` holds a bounded list of item states per context, one state per item.
- `CoOccurrenceIndex` holds the item-to-item associations and the item popularity derived from those states. It applies each state change as a difference.
- `VectorStore` holds the vectors.
- `MetadataStore` holds the per-item attributes a filter matches against.

**Storage.** Records mutations and reads and writes snapshots.

- `WriteAheadLog` records each mutation.
- `snapshot_fork` and `snapshot_lock` are the two ways of writing a snapshot. `snapshot_session` owns the durability handshake both share.
- `snapshot_format_v1` is the on-disk format.
- `wal_codec` encodes a `Command` into a WAL payload and back.
- Reading a snapshot is done by free functions (`ReadSnapshotV1`, `VerifySnapshotIntegrity`, `GetSnapshotInfo`) with no reader class.

The `hnsw` and `ivf` indexes are not persisted: a snapshot holds the stores but no index. The server rebuilds the index from the vector store at startup, before any listener opens, and again after a replica installs a full sync. Restart time with `hnsw` grows with the corpus.

**Replication.** [Replication](/docs/replication) covers the operator's side.

- `replication::Manager` owns the node's role and its state file, and runs every role change.
- On a primary, `Source` serves the replication listener and streams durable WAL records to each replica.
- On a replica, `ReplicaLink` connects to the primary and installs a full sync or applies streamed records.
- `resync_decision` chooses between continuing, a full sync and a refusal.
- `write_admission` decides, for TCP and HTTP alike, whether a write is refused. It refuses a write:
  - on a replica;
  - during a role change;
  - after a durability failure;
  - at `memory.limit_mb`, which `MemoryGuard` samples.

**Schedulers.**

- `SnapshotScheduler` takes periodic fork snapshots and enforces retention.
- `DecayScheduler` applies exponential decay to the co-occurrence index and prunes negligible entries.

::: info Storage layer details

The storage layer is covered in full by [Persistence](/docs/persistence).

:::

## Request path

<DocDiagram name="request-path" alt="Accept, register with the reactor, dispatch a readable connection onto a pool worker, respond" />

Every TCP and Unix-socket request passes through both the reactor and the thread pool. HTTP has its own listener and workers.

1. **Accept.** The acceptor's own thread accepts a socket, checks the connection limits and the allowed CIDRs, and hands the descriptor to the reactor. Registration transfers ownership of the descriptor: if it fails, the acceptor closes the descriptor; if it succeeds, only the reactor does.
2. **Wait.** The socket now lives in the event loop, not on a thread. An idle connection costs a map entry, and the loop reaps connections that exceed the idle timeout.
3. **Read.** When the loop sees a readable descriptor, the connection reads and accumulates bytes. Two limits apply: a per-connection framing limit, and a process-wide budget for buffered, unprocessed bytes.
4. **Execute.** Once a complete request is framed, the connection submits it to `ThreadPool`. This is the thread boundary: everything up to here ran on the event loop thread, and everything after runs on a pool worker.
5. **Dispatch.** On the worker, the request goes through the rate limiter, is parsed, is checked against the authentication requirement and the lifecycle gates, and reaches its handler.
6. **Respond.** The response is queued back on the connection. If the socket cannot take it all, the reactor arms for writability and drains the remainder on the loop thread.

The HTTP surface does not go through the reactor. Where it differs from TCP and where it converges:

| Step | HTTP surface |
|---|---|
| Admission | The same connection budget and per-address count as the TCP and Unix-socket listeners |
| Allow lists | `network.allow_cidrs` and `network.monitoring_allow_cidrs`, checked when the connection is accepted |
| Idle keep-alive connection | Waits in the HTTP server's own event loop; handed to a worker thread only when a request arrives on it |
| Worker threads | Start at `performance.thread_pool_size`; grow with the number of requests in progress, up to `performance.max_connections` or `performance.thread_pool_size`, whichever is larger |
| Execution | Converges with TCP: builds the same `Command` and calls the same write path and the same engine |
| Shared state | The stores, the cache and the generation counters, shared with the TCP surface |

## Read path

<DocDiagram name="query-path" alt="A fusion query checking the cache, running both filtered signals, normalizing and blending, then cutting to top_k and storing the result" />

A search reads two signals, merges them and caches the result. A fusion `SIM`, which uses both signals, takes this path.

1. **Parse the filter.** A `filter=` argument becomes a `MetadataFilter`. Its presence changes the cache's search-type classification, since filtered and unfiltered results are not interchangeable.
2. **Check the cache.** A `SIM` carrying `exclude=` or `explain=on` skips the cache entirely. Otherwise the key is derived from:
   - the query ID, `top_k`, the mode, the adaptive flag, the `events_norm` choice and the fusion method;
   - the filter expression;
   - the `diversify=` cap, which, like a filter, makes the query a filtered search;
   - five generation counters: the co-occurrence generation, the vector generation, the metadata generation, the dataset generation and the popularity generation.

   Because a generation is part of the key, a mutation that bumps one makes every affected key unreachable; the old entries need not be found and deleted. On a hit the result is returned directly, with `min_score` applied on the way out.
3. **Run both signals.** The engine oversamples to three times the requested `top_k`, clamped to `similarity.max_top_k`. It runs the co-occurrence search and the vector search independently over the full store. The two are additive, not an intersection: an item that is content-similar but has never co-occurred still surfaces. The metadata filter is applied inside each search as candidates are gathered, and nowhere after it.
4. **Weight.** With adaptive fusion, the blend weight comes from the query item's positive neighbor count in the co-occurrence index, not from the truncated result list, so a small `top_k` cannot make a mature item look new. Otherwise the configured `fusion_vector_weight` and `fusion_event_weight` apply.
5. **Normalize and blend.** When both sources have candidates, each list is put on a 0–1 scale before the weighted sum. `fusion_method=linear`, the default, min-max normalizes the scores; `fusion_method=rrf` replaces each score with a value from its rank in its own list, so score magnitude does not enter. [Rank-based fusion](/docs/fusion#rank-based-fusion) covers the rank formula. The outcome depends on which sources have candidates:

   | Situation | Result |
   |---|---|
   | Both sources have candidates | Each source's list is rescaled by the fusion method before the weighted sum, so the two scales do not have to be comparable |
   | One source has no candidates | The other is used alone, at its own scale and at weight one |
   | The vector search fails and co-occurrence has candidates | The query answers on the co-occurrence candidates; the failure is logged unless the item simply has no vector |
   | The vector search fails and co-occurrence has none | The vector side's error is returned |

6. **Cut and store.** The merged list is cut to `top_k`; with `diversify=`, it is filled to `top_k` under the per-value cap. The result is measured and inserted into the cache only if all of these hold:
   - its cost reaches `cache.min_query_cost_ms`;
   - its search type is enabled;
   - the cache is still the published instance;
   - all five generation counters still hold the values captured at step 2.

   A result computed against state that has since changed is discarded rather than cached.

::: info Scoring details

The scoring itself is covered by [Fusion](/docs/fusion).

:::

## Concurrency model

Many threads touch the stores at once. A reader-writer lock per store lets reads run side by side, server-wide gates keep a snapshot's point in time exact, and atomics carry the counters and flags. The locks are taken in one fixed order.

<DocDiagram name="thread-model" alt="The threads nvecd runs, request-serving and background, and the one order in which every path takes its locks" />

**Locks that exist.**

| Lock | Protects |
|---|---|
| One `shared_mutex` per store | The contents of `EventStore`, `CoOccurrenceIndex`, `VectorStore`, `MetadataStore` — one each |
| `SnapshotCoordinator` write gate (`shared_mutex`) | Store writes hold it shared; a lock-mode save holds it exclusively, so writes drain while searches keep running |
| `SnapshotCoordinator` search gate (`shared_mutex`) | `SIM`, `SIMV`, `REC` and `TOP` hold it shared; `DUMP LOAD` publication holds it exclusively after the write gate |
| `SnapshotCoordinator` admission mutex (`mutex`) | Snapshot sessions — a lock-mode save, a load, a fork capture until its child exists, retention cleanup — admitted one at a time, a running fork child counting as one, none after shutdown begins |
| `write_serialization_gate` (`mutex`) | A mutation together with its WAL append, and the generation counters |
| `SimilarityCache::mutex_` (`shared_mutex`) | The LRU list, the entry map and the reverse index |
| `SimilarityEngine::ann_publication_mutex_` (`shared_mutex`) | The ANN label mapping published alongside a vector-store generation |
| `IoReactor::connections_mutex_` | The reactor's descriptor tables |

**Lock order.** There is one order, and every path takes the locks it needs in that order. That is what makes the paths safe against each other.

1. Write gate
2. Search gate
3. `write_serialization_gate`
4. The stores' own locks, in the fixed order event store, co-occurrence index, vector store, metadata store

| Path | Locks taken, in order |
|---|---|
| A request that mutates state | Write gate shared, then `write_serialization_gate`, then a store's lock |
| A search | Search gate shared, then the store locks it reads |
| A lock-mode save | Write gate exclusively |
| `DUMP LOAD` publication | Write gate exclusively, then search gate exclusively, then `write_serialization_gate` |
| A fork capture | An admitted session and `write_serialization_gate`, held across the WAL sequence capture and `fork()` |

Both snapshot modes acquire all four store locks at once, in the store order above.

**What `shared_mutex` buys.** A store's own lock is what makes concurrent reads possible: any number of `SIM` queries read the vector store at the same time, and a `VECSET` excludes them for the duration of the insert. The server-wide gates are not about the stores' internal consistency. They exist so that a snapshot's point-in-time boundary is real, and so that WAL order matches dependency order across both protocol surfaces.

**Where atomics replace a lock.**

| Atomic | Ordering and reason |
|---|---|
| Counters that only need to be monotonic: the per-command statistics, the connection counts, the cache's hit and miss counters | Relaxed ordering |
| The five generation counters and the lifecycle flags (`loading`, `read_only`, `durability_failed`) | Acquire/release ordering, because a reader must see the state the writer published before bumping them |
| The published cache pointer | Atomic so that enabling or disabling the cache never requires a lock on the query path |
| A cache entry's invalidation flag | Atomic so it can be set without taking the cache's write lock |

**What a reader is promised during a concurrent write.** Each store gives a reader a consistent view of *that store*. A query that touches the co-occurrence index and the vector store takes their locks separately, so it can observe a write that landed in one but not yet in the other. For example, `ITEMDEL` clears the event store, then the co-occurrence index, then the vector store, then the metadata store, so a concurrent query can briefly return the item from a side not yet cleared. Scores stay well-formed: each signal is normalized separately, and a side with no candidate adds nothing.

Consistency across all four stores at once exists only inside a snapshot, which holds all four store locks together while writes are excluded. A snapshot needs that; a query does not.

## Ownership and lifetime

<DocDiagram name="ownership" alt="NvecdServer owning every component, with HandlerContext holding non-owning pointers to them" />

`NvecdServer` is the single root owner. Every component is a `unique_ptr` member of it, except the WAL, which is a direct member. Nothing else owns anything:

- `SimilarityEngine` holds raw pointers to the stores.
- `SnapshotScheduler` and `DecayScheduler` hold raw pointers to what they operate on.
- `HandlerContext` is a struct of non-owning pointers plus references to the server's statistics and lifecycle flags. A handler receives the context and can reach everything without owning any of it.

The one exception is the ANN index, which `SimilarityEngine` owns outright.

**Construction order** is forced by those pointers:

1. The stores, because the engine takes their addresses.
2. The engine.
3. The cache controller, which publishes its cache pointer into the handler context.
4. The runtime variable manager, which needs the controller.
5. The handler context is filled in, and the dispatcher is built on it.
6. The network stack, last: thread pool, reactor, acceptors, then the HTTP server.

Recovery (snapshot load and WAL replay) runs after the stores exist and before the schedulers start. The WAL pointer is published into the handler context only after replay finishes.

**Shutdown order** is the reverse, and each step exists to keep a pointer valid until its last user is gone.

1. The schedulers stop, so nothing starts a new snapshot or decay pass.
2. Any in-flight fork child is waited for, within the configured shutdown budget.
3. The HTTP server stops, then the acceptors, so no new connection is admitted.
4. Requests already read from live connections finish and their responses flush while the event loop is still running, within `performance.shutdown_timeout_ms`.
5. The reactor stops, unregistering every client while the server state its close callbacks touch is still valid.
6. The thread pool is shut down, and this wait is deliberately unbounded. Queued tasks hold raw pointers to the stores, and returning while a worker is still running would let it read freed memory. The acceptors and reactor are already stopped, so no new task can arrive and the queue is finite.
7. The WAL is closed last, which flushes pending writes and joins its background fsync thread. By then every surface that could append is stopped.

The close is explicit: `Stop()`, or `AbortStart()` after a failed startup, closes the WAL once the schedulers that reference it are joined. Member destruction order is not what keeps the WAL valid.

## Error model

A failure is returned as a value and turned into a response at the edge. A client sees the same error classes on TCP and on HTTP.

Every fallible operation returns `Expected<T, Error>`. There are no exceptions on the request path; a failure is a value that propagates up to whichever layer knows how to turn it into a response. `Error` carries a code, a message and an optional context string; for a storage failure, the context is the file path.

`ErrorCode` is partitioned by module, and a code's numeric range identifies where it came from:

| Range | Module |
|---|---|
| 0–999 | General |
| 1000–1999 | Configuration |
| 2000–2999 | Event processing |
| 3000–3999 | Command parsing |
| 4000–4999 | Vector and similarity |
| 5000–5999 | Storage and snapshot |
| 6000–6999 | Network and server |
| 7000–7999 | Client |
| 8000–8999 | Cache |

Every error code belongs to one of 19 client-facing classes, and a client branches on the class token rather than the text. The tokens are listed under [Error responses](/docs/protocol#error-responses).

| Surface | An error becomes |
|---|---|
| TCP | `ERROR <TOKEN> <text>` |
| HTTP | `{"code": "<TOKEN>", "error": "<text>"}`, with an HTTP status derived from the class |

Some conditions are answered before a handler is reached:

| Reply | When |
|---|---|
| `NOAUTH` | An unauthenticated privileged command |
| `LOADING` | While a `DUMP LOAD` is publishing |
| `READONLY` | While a lock-mode snapshot holds the write gate, a role change runs, or the node is a replica; the text names which |
| `PERSISTENCE` | After a durability failure latched the fail-stop |

The full list is under [Refusals by server state](/docs/protocol#refusals-by-server-state).

## See also

- [TCP protocol](/docs/protocol) - every command the dispatch layer routes, with its replies and errors
- [Operations](/docs/operations) - running, monitoring and stopping a server
- [Persistence](/docs/persistence) - the snapshots and the WAL the storage layer writes
- [Replication](/docs/replication) - what the replication manager does on a primary and on a replica
- [Development](/docs/development) - building from source and running the tests
