---
title: "Configuration Reference - nvecd config.yaml Options"
description: "nvecd config.yaml reference: events, vectors, similarity, snapshot, WAL, replication, API listeners, network ACLs, logging, cache, security, runtime changes."
---

# Configuration

nvecd reads a single YAML file at startup. This page lists every key the parser accepts, section by section, and describes the cross-key rules and operational consequences the option tables do not carry.

::: info Generated option tables

The option tables below are rendered from `src/config/config-schema.json`, which is the authority for every type, default, range and description. Editing a table by hand has no effect; correct the schema and regenerate.

:::

## Supplying a configuration file

```bash
nvecd -c /etc/nvecd/config.yaml
nvecd /etc/nvecd/config.yaml
nvecd -t -c /etc/nvecd/config.yaml
```

| Flag | Meaning |
|---|---|
| `-c <file>`, `--config <file>`, `--config=<file>` | configuration file path |
| `-t`, `--config-test` | validate the file, print the configuration and exit |
| `--standby` | start as a replica with no source (see [Replication](/docs/replication)) |
| `-h`, `--help` | print usage and exit |
| `-v`, `--version` | print the version and exit |

The path may also be given as a positional argument. Giving two configuration files is an error, and so is `--config-test` without a file.

Started with no file at all, the server runs on the built-in defaults shown in the tables below. It then accepts local clients only, because `network.allow_cidrs` defaults to `["127.0.0.1/32"]`.

A command-line mistake prints one line to stderr and exits with status 2:

| Mistake | Line printed |
|---|---|
| an unknown option | `nvecd: unknown option '<arg>' (see nvecd --help)` |
| an option given without its path | `nvecd: option '<arg>' requires a file path (see nvecd --help)` |
| two configuration files | `nvecd: more than one configuration file given (see nvecd --help)` |
| `-t` without a file | `nvecd: option '<arg>' requires a configuration file (see nvecd --help)` |

A file that cannot be read, parsed or validated exits with status 1. So does any failure while the server starts, which prints `Error: <message>` to stderr, for example `Error: snapshot.dir /var/lib/nvecd/snapshots: Permission denied`.

`examples/config.yaml` is rendered from the same schema and carries every key at its default.

## How a file is validated

Loading happens in three stages, and the first failure aborts startup.

1. The YAML is parsed and converted to JSON.
2. The JSON is checked against the embedded schema: types, enumerations and per-key numeric ranges.
3. The parsed structure is checked semantically, which is where the cross-key rules listed under each section live.

The schema sets `additionalProperties: false` at the root and in every section. A misspelled key is therefore rejected rather than silently ignored.

Sections are optional. An absent section takes its defaults in full. An empty file, or one holding only comments, loads as all defaults.

Booleans are spelled differently in the file and at runtime:

| Spelling | In the file | In the runtime `SET` command |
|---|---|---|
| `true`/`false`, `yes`/`no`, `on`/`off` | accepted in lower, Capitalised or UPPER case | accepted |
| `1`/`0` | integers; they fail the type check | accepted for a boolean variable |

A value that is well-formed YAML but does not fit the type it is read into is reported against its key, for example `Invalid value for events.context_buffer_size: '...' is out of range for this setting`.

A schema failure is reported with the key's dotted path in the form `SET` uses for the same key and value, behind the prefix `Configuration validation failed: `:

| Failure | Text |
|---|---|
| a number outside its range | `Configuration validation failed: Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)`, or `(must be <lo> or greater)` when the key has no maximum |
| a string outside its allowed words | `Configuration validation failed: Invalid logging.level value: loud (must be trace, debug, info, warn or error)` |
| any other schema failure, such as a wrong type or an unknown key | the validator's own text, followed by ` (see CONFIG HELP <path> for the allowed values)` |

A bound that is a whole number prints without a fraction (`0 to 1`, not `0.0 to 1.0`). `CONFIG VERIFY` answers the same text behind `ERROR CORRUPT` when the file it loads fails.

## `events`

Controls what each context remembers and how co-occurrence scores grow, fade and get pruned. Change `context_buffer_size` for how many items one context holds. Change `max_contexts`, `max_neighbors_per_item` and `min_support` to bound memory. Change `decay_interval_sec` and `decay_factor` for how fast old associations fade. See [Events and co-occurrence](/docs/events-and-co-occurrence).

<!-- BEGIN GENERATED: options events -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `context_buffer_size` | int | 50 | Maximum item states kept per context; a new item in a full context drops the state at score 0 changed longest ago, or the state changed longest ago when none has score 0 (10-10000) |
| `max_contexts` | int | 0 | Maximum contexts retained; the context written longest ago is evicted first (0 = unlimited) (0-100000000) |
| `retract_on_evict` | bool | false | Retract the co-occurrence and popularity contribution of every state that context_buffer_size or max_contexts drops |
| `max_neighbors_per_item` | int | 0 | Maximum retained co-occurrence neighbors per item (0 = unlimited) (0-1000000) |
| `min_support` | float | 0.0 | Prune co-occurrence edges with absolute score below this threshold (0 = disabled) (>= 0.0) |
| `decay_interval_sec` | int | 3600 | Decay interval in seconds (0 = disabled) (0-86400) |
| `decay_factor` | float | 0.99 | Decay factor (0.0-1.0) |
| `dedup_window_sec` | int | 60 | Deduplication time window in seconds (0 = disabled) (0-86400) |
| `dedup_cache_size` | int | 10000 | Deduplication cache size (LRU) for repeated ADD events inside the dedup window; 0 = disable (0-1000000) |
| `temporal_cooccurrence` | bool | false | Enable time-decay for co-occurrence updates |
| `temporal_half_life_sec` | float | 86400.0 | Half-life in seconds for temporal decay (score halves per this many seconds of age) (> 0.0) |
| `seed_recency_floor` | float | 1e-06 | Lower bound of a REC seed's recency factor, so old states keep at least this share of their score (1e-06-1) |
| `negative_signals` | bool | false | Enable negative signal (down-ranking) on DEL events |
| `negative_weight` | float | 0.5 | Reduction weight applied for negative signals (0.0-1.0) |
<!-- END GENERATED: options events -->

Semantic rules beyond the ranges above:

- `min_support` must not be negative.
- `decay_factor` must lie in 0.0–1.0.
- `temporal_half_life_sec` must be greater than zero.
- `negative_weight` must lie in 0.0–1.0.

Two keys depend on a switch:

| Key | Takes effect |
|---|---|
| `temporal_half_life_sec` | on co-occurrence pairs only when `temporal_cooccurrence` is true; on `REC` seed weights whether or not it is |
| `negative_weight` | only when `negative_signals` is true |

`max_contexts`, `max_neighbors_per_item` and `min_support` are the three bounds on graph growth. Left at their defaults, the graph is unbounded and grows with the data.

`context_buffer_size` counts distinct items, not events. A context holds one state per item, and memory per context follows the number of states it actually holds. When a new item arrives at a full context, one state is dropped:

| The full context holds | State dropped |
|---|---|
| at least one state at score 0 | the state at score 0 changed longest ago |
| no state at score 0 | the state changed longest ago |

Suppose a context is full and none of its states is at score 0. An event that adds a new item at score 0 then drops its own new state. That event changes nothing and is not counted in `total_events`.

`max_contexts` evicts the context written least recently; reading never refreshes it. While a nonzero `max_contexts` is reached, a `DEL`, `SET 0` or `ADD 0` for a context that does not exist changes nothing:

- it is not counted in `total_events`;
- it is not written to the WAL;
- it creates no state, so neither `CTXGET` nor `exclude_seen` sees the item.

Replay judges such an event the same way.

`dedup_cache_size` sizes the cache behind the `ADD` time window and nothing else. `SET` and `DEL` repeats need no cache, because they are recognised from the states themselves.

`decay_interval_sec` and `decay_factor` set the schedule described in [Events and co-occurrence](/docs/events-and-co-occurrence#decay). The schedule continues across restarts.

A state can be dropped by `context_buffer_size` or by `max_contexts`. `retract_on_evict` decides whether its contribution to co-occurrence and popularity goes with it:

| `retract_on_evict` | Contribution of a dropped state |
|---|---|
| `false` | stays and fades with decay; stays for good when `decay_interval_sec` is 0 |
| `true` | subtracted when the state is dropped. This costs an extra update of the dropped state's pairs on each such write, and, for an evicted context, a number of updates that grows with the square of its states |

The two behaviours and their approximations are described in [Events and co-occurrence](/docs/events-and-co-occurrence#what-a-dropped-state-leaves-behind).

The key is read at startup. Before changing it, note how a change takes effect:

- Dropped states are not written to the WAL. Replay derives them under the setting in force at the restart.
- After a change, the new setting therefore applies from the WAL records after the newest snapshot. Take a snapshot before changing it.
- States dropped while the key was `false` are not retracted when it becomes `true`.

<DocDiagram name="retract-on-evict-switch" alt="Changing retract_on_evict from false to true: the snapshot keeps the drops made before it, while the WAL records after it are replayed under the new setting and their drops are subtracted; a snapshot loaded under smaller limits subtracts the surplus only when the key is true" />

A snapshot loaded under a smaller `context_buffer_size` or `max_contexts` than it was written with keeps its newest states and contexts. With `retract_on_evict: true`, the load also subtracts the contribution of the rest. That subtraction takes time that grows with the number of contexts dropped. To drop them without it, set `retract_on_evict: false` for that start.

`seed_recency_floor` is the lower bound on the recency factor of a `REC` seed. A state older than a few half-lives keeps `score × seed_recency_floor` instead of fading to nothing. The diagram under [`REC`](/docs/protocol#rec) shows how the floor shares out the seed weight. Its range is `1e-6` to 1:

| Value | Seed weights |
|---|---|
| `1e-6` (the default) | set by the half-life alone |
| above the default | an old state counts as the same fixed fraction of a new one, however old it is |
| 1 | recency is removed from the seed weights altogether |

With `0.25` and `temporal_half_life_sec: 86400`, a state two days or more older than the newest one weighs a quarter of its score. A bulk import stamped long before the first live action then keeps a stable weight against that action.

The floor applies to a user's own old actions as well. With `0.25`, 99 old actions and one new one, all at score 100, give the new action about 3.9% of the weight. [TCP protocol](/docs/protocol#rec) works the example through.

After a restart that changes `temporal_half_life_sec` or `temporal_cooccurrence`, the retraction of a state loaded before the restart computes a different weight. With `temporal_cooccurrence: true`, the subtraction is then approximate:

- It covers the subtraction made by `DEL`, `CTXDEL` and an eviction under `retract_on_evict`.
- It stops at zero and never goes negative, but may not equal what was added.
- Replaying the events restores exactness.

## `vectors`

Sets how the vector store is sized and how distance is measured. Change `distance_metric` to switch between `cosine`, `dot` and `l2`. `index_presize_dimension` only pre-sizes the ANN index.

<!-- BEGIN GENERATED: options vectors -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `index_presize_dimension` | int | 768 | Dimension the ANN index is pre-sized for; the first stored vector fixes the dimension the store accepts (1-4096) |
| `distance_metric` | string | "cosine" | Distance metric for similarity search (`cosine` `dot` `l2`) |
<!-- END GENERATED: options vectors -->

`index_presize_dimension` must be greater than zero.

The dimension the store accepts comes from the data instead:

- The first stored vector fixes it. A later `VECSET` whose vector has a different length is rejected with a dimension mismatch.
- Changing `index_presize_dimension` after data exists does not change it. A snapshot restores its vectors at their saved length, and that length stays the store's dimension.

See [Vector search](/docs/vector-search).

## `similarity`

Controls how many results a search returns, how fusion weighs vectors against events, and which ANN index answers vector queries. Change `index_type` to pick the index, `fusion_vector_weight` and `fusion_event_weight` for the blend, and `default_top_k` and `max_top_k` for result counts. See [Vector search](/docs/vector-search) and [Fusion search](/docs/fusion).

<!-- BEGIN GENERATED: options similarity -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `default_top_k` | int | 100 | Number of results the HTTP search routes return when the body omits top_k; the TCP commands require top_k (1-10000) |
| `max_top_k` | int | 1000 | Maximum number of results allowed in similarity searches (1-10000) |
| `fusion_vector_weight` | float | 0.6 | Weight for the vector-similarity component in fusion mode (0.0-1.0) |
| `fusion_event_weight` | float | 0.4 | Weight for the co-occurrence component in fusion mode (0.0-1.0) |
| `sample_size` | int | 0 | Random sampling size for approximate search; sampling engages only when the live vectors exceed twice this value and the query has no filter (0 = never sample), and the maximum is the largest value whose doubling stays inside the 32-bit counter that comparison uses (0-2147483647) |
| `ivf_nlist` | int | 256 | Number of Voronoi cells/clusters for IVF index (0 = auto sqrt(n)) (0-65536) |
| `ivf_nprobe` | int | 8 | Number of clusters to probe at query time (1-65536) |
| `ivf_train_threshold` | int | 10000 | Minimum number of vectors before auto-training IVF index; the maximum is the range of the type it is read into, not a tuning limit (1-4294967295) |
| `ivf_seal_threshold` | int | 100000 | Seal the write buffer when it reaches this number of vectors; the maximum is the range of the type it is read into, not a tuning limit (1-4294967295) |
| `adaptive_fusion` | bool | false | Enable adaptive fusion weight computation based on item maturity |
| `adaptive_min_vector_weight` | float | 0.2 | Minimum vector weight, used for mature items with many co-occurrences (0.0-1.0) |
| `adaptive_max_vector_weight` | float | 0.9 | Maximum vector weight, used for new items with few co-occurrences (0.0-1.0) |
| `adaptive_maturity_threshold` | int | 50 | Co-occurrence neighbor count at which an item is considered mature; the maximum is the range of the type it is read into, not a tuning limit (1-4294967295) |
| `index_type` | string | "flat" | ANN index type: hnsw, ivf, or flat (brute-force) (`hnsw` `ivf` `flat`) |
| `hnsw_m` | int | 16 | HNSW number of connections per node; the maximum is the largest value whose doubled bottom-layer link count stays inside the 32-bit counter that holds it (2-2147483647) |
| `hnsw_ef_construction` | int | 200 | HNSW search width during construction; the maximum is the range of the type it is read into, not a tuning limit (1-4294967295) |
| `hnsw_ef_search` | int | 50 | HNSW search width during query; the maximum is the range of the type it is read into, not a tuning limit (1-4294967295) |
| `hnsw_max_elements` | int | 0 | HNSW pre-allocated capacity (0 = dynamic growth); the value is reserved at startup, and the maximum is a plain capacity bound (0-10000000) |
<!-- END GENERATED: options similarity -->

Cross-key rules:

- `default_top_k` must be greater than zero and `max_top_k` must be at least `default_top_k`.
- `adaptive_min_vector_weight` must not exceed `adaptive_max_vector_weight`, and `adaptive_maturity_threshold` must be greater than zero. The three take effect only when `adaptive_fusion` is true or a request passes `adaptive=on`.
- The IVF keys are validated only when `index_type: ivf`:
  - `ivf_nprobe` and `ivf_train_threshold` must be greater than zero.
  - `ivf_nprobe` must not exceed `ivf_nlist`, unless `ivf_nlist` is `0`.
  - With `ivf_nlist: 0` the cell count is the square root of the vector count, capped at 1024.
  - Training reads at most 10,000 sampled vectors.
- The HNSW keys are validated only when `index_type: hnsw`. `hnsw_m` must be at least 2, and both `ef` values must be greater than zero.
- `fusion_vector_weight` and `fusion_event_weight` are independent numbers, not two halves of one budget, so they are not required to sum to 1. Validation rejects them when both are 0, because fusion would then have nothing to rank by.

`sample_size` is 0 by default, so a flat scan is exact at any corpus size. Sampling is opt-in. A positive value engages it only when both conditions hold:

- the scan is unfiltered;
- the live vectors, deleted rows not counted, exceed twice that value.

A query with `filter=` is never sampled. How it runs depends on the index:

| Index | A query with `filter=` |
|---|---|
| flat | scans every row |
| a ready ANN index | is answered from the index |

See [Vector search](/docs/vector-search).

`hnsw_max_elements` is reserved at startup. Its maximum, 10,000,000, is a plain capacity bound. No loader constrains it, because the index is rebuilt from the vector store on load rather than read from the snapshot.

## `snapshot`

Controls where snapshots are written, how often, and how many automatic ones are kept. Set `interval_sec` to take them automatically, `retain` to bound how many stay on disk, and `mode` to choose whether a save blocks writers. See [Persistence](/docs/persistence).

<!-- BEGIN GENERATED: options snapshot -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `dir` | string | "/var/lib/nvecd/snapshots" | Snapshot directory path |
| `default_filename` | string | "nvecd.nvec" | Filename an argument-less DUMP SAVE writes inside the snapshot directory; validated like a client-supplied path, so a name holding whitespace or a control character, a name with a `..` component, and a name that resolves to the snapshot directory itself or outside it are refused (empty = fall back to a timestamped name). Must end in .nvec or .dmp, the extensions startup recovery scans for; any other name is rejected when the configuration loads |
| `interval_sec` | int | 0 | Snapshot interval in seconds (0 = disabled) (0-86400) |
| `retain` | int | 3 | Number of automatic snapshots to retain; only files named auto_*.nvec are pruned (0 = keep every file) (0-100) |
| `mode` | string | "fork" | Snapshot consistency mode: fork (copy-on-write; writes pause only across the sequence capture and fork()) or lock (global write lock, blocking) (`fork` `lock`) |
<!-- END GENERATED: options snapshot -->

`interval_sec` and `retain` must not be negative, and `mode` must be one of the two values.

At startup the server prepares `dir` in two steps:

1. It creates `dir` when it is missing, parents included. Each directory it creates gets mode `0700`; a directory that already exists keeps its mode.
2. It checks that it can write there.

If either step fails, startup aborts with `Error: snapshot.dir <path>: <reason>` and exit status 1, for example `Error: snapshot.dir /var/lib/nvecd/snapshots: Permission denied`.

`default_filename` is validated exactly like a client-supplied path. A name holding whitespace or a control character is refused, as is a name with a `..` component and a name that resolves to `dir` itself or outside it. A relative name is resolved against `dir`, and an absolute one is accepted only when it names a file inside `dir`. An empty value falls back to a timestamped name.

`retain` selects by name. It counts and prunes only files in `dir` named `auto_*.nvec`, the names the scheduler writes. A file from an explicit `DUMP SAVE` is therefore never removed, unless it is given such a name.

`mode` trades writer blocking against memory, and it changes what `DUMP SAVE` answers:

| `mode` | How the save runs | `DUMP SAVE` answers |
|---|---|---|
| `fork` | copy-on-write; writes pause only across the sequence capture and `fork()`, then the child writes the copy-on-write image while writers continue, and memory grows with the pages written in the meantime | `OK DUMP_SAVE_STARTED` |
| `lock` | blocks writes for the duration and reports the finished file synchronously | `OK DUMP_SAVED` |

With the WAL off, each co-occurrence decay that changes scores (hourly by default) is followed by a `fork` snapshot to `maintenance.nvec` in `dir`, even when `interval_sec` is 0.

## `performance`

Controls the worker threads, connection limits, timeouts and buffer sizes. Raise `max_connections` to admit more clients, lower `connection_timeout_sec` to close idle ones sooner, and change `max_query_bytes` to set the largest request.

<!-- BEGIN GENERATED: options performance -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `thread_pool_size` | int | 8 | Worker threads (0 = one per detected hardware thread); HTTP starts with this many and adds threads while requests are in progress, up to max_connections when that is larger (0-128) |
| `max_connections` | int | 1000 | Maximum concurrent connections across TCP, Unix sockets and HTTP; HTTP counts idle keep-alive connections (1-100000) |
| `max_connections_per_ip` | int | 100 | Maximum connections per IP address across TCP and HTTP, idle HTTP keep-alive connections included (0 = unlimited) (0-100000) |
| `connection_timeout_sec` | int | 300 | Idle timeout, and the deadline for receiving the first complete request, in seconds; idle HTTP keep-alive connections also close after it (1-3600) |
| `recv_buffer_bytes` | int | 4096 | TCP receive buffer size in bytes (1024-1048576) |
| `send_buffer_bytes` | int | 65536 | TCP send buffer size in bytes (1024-16777216) |
| `max_query_bytes` | int | 1048576 | Maximum bytes accepted for a single request (1024-16777216) |
| `shutdown_timeout_ms` | int | 5000 | Graceful shutdown timeout in milliseconds (100-60000) |
| `reactor_max_total_buffered_bytes` | int | 268435456 | Process-wide cap for bytes buffered by the TCP reactor (1048576-1073741824) |
<!-- END GENERATED: options performance -->

`thread_pool_size` must not be negative, and `max_connections` and `connection_timeout_sec` must be greater than zero.

These keys are not TCP-only. The HTTP server takes its limits from them too.

`thread_pool_size` is the number of HTTP worker threads the server starts with. It is resolved the same way as for TCP, so `0` means one per detected hardware thread on both. HTTP adds threads while requests are in progress, up to `max_connections` or `thread_pool_size`, whichever is larger.

The two connection limits count several surfaces together:

| Key | Counts together |
|---|---|
| `max_connections` | TCP, Unix-socket and HTTP connections |
| `max_connections_per_ip` | one address's TCP and HTTP connections |

An HTTP connection is counted from the moment it is accepted until it closes. An idle keep-alive connection therefore holds its slot, although it holds no worker thread.

`/health/*` and `/metrics` use the same slots. TCP clients that take every slot make the probes answer `503`, so size `max_connections` with the monitoring connections included.

`connection_timeout_sec` sets three limits at once:

- the TCP idle timeout;
- the deadline for a TCP connection's first complete request;
- the time after which an idle HTTP keep-alive connection is closed.

Lowering it to close idle HTTP connections sooner shortens the two TCP limits as well.

`max_query_bytes` is the maximum request body on both surfaces, and a body above it is refused. HTTP also refuses a request target over 8192 bytes with `TOOLARGE`.

## `api`

Chooses which listeners the server opens (TCP, HTTP and the Unix socket) and whether requests are rate limited. At least one listener must be enabled.

### `api.tcp`

The native protocol listener. It is on by default; change `bind` and `port` to move it.

<!-- BEGIN GENERATED: options api.tcp -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | bool | true | Enable the TCP listener (at least one of TCP, HTTP and the Unix socket must be enabled) |
| `bind` | string | "127.0.0.1" | TCP IPv4 bind address ("0.0.0.0" listens on every interface) |
| `port` | int | 11017 | TCP port (1-65535) |
<!-- END GENERATED: options api.tcp -->

`enabled: false` stops the server from opening the TCP listener. The server then answers over `api.http` or `api.unix_socket`. A configuration that disables all three is rejected with `api: at least one of tcp, http or unix_socket must be enabled`.

HTTP-only operation:

```yaml
api:
  tcp:
    enabled: false
  http:
    enabled: true
    port: 8080
```

A Unix-socket-only server sets `api.unix_socket.path` and leaves both `api.tcp.enabled` and `api.http.enabled` false. `nvecd-cli -s <path>` connects over the socket, as does `nc -U`.

### `api.http`

The HTTP API, off by default. Set `enabled` to open it. Set `cors_enabled` and `cors_allow_origin` to let a browser page call it.

<!-- BEGIN GENERATED: options api.http -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | bool | false | Enable HTTP server |
| `bind` | string | "127.0.0.1" | HTTP IPv4 bind address ("0.0.0.0" listens on every interface) |
| `port` | int | 8080 | HTTP port (1-65535) |
| `cors_enabled` | bool | false | Enable CORS headers |
| `cors_allow_origin` | string | "" | Value for Access-Control-Allow-Origin header when CORS is enabled |
| `timeout_sec` | int | 5 | HTTP read/write timeout in seconds (1-300) |
<!-- END GENERATED: options api.http -->

`port` is range-checked only when `enabled` is true; `timeout_sec` is checked either way.

An empty `cors_allow_origin` omits the header rather than sending `null`. `cors_enabled` alone therefore does not permit any origin.

A failed HTTP bind is logged, and the server keeps running on the TCP listener and the Unix socket, whichever of them started. Startup fails only when none of the three did. See [HTTP API](/docs/http-api).

### `api.unix_socket`

A local socket file instead of a port. Set `path` to open it.

<!-- BEGIN GENERATED: options api.unix_socket -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `path` | string | "" | Unix socket path (empty string = disabled) |
<!-- END GENERATED: options api.unix_socket -->

The Unix socket serves the same protocol as the TCP port, but it bypasses three checks:

- `network.allow_cidrs`;
- `performance.max_connections_per_ip`;
- rate limiting.

Filesystem permissions on the socket file are its access control. A failed Unix-socket bind is logged as `listener_start_failed`, and the server keeps running on the TCP or HTTP listener, whichever started. Startup fails only when none of the three did. A failed TCP or replication bind stops startup.

### `api.rate_limiting`

A token bucket per client, off by default. Set `enabled` to turn it on. `capacity` is the burst size and `refill_rate` the tokens added per second.

<!-- BEGIN GENERATED: options api.rate_limiting -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | bool | false | Enable rate limiting |
| `capacity` | int | 100 | Maximum number of tokens per client (burst size) (1-10000) |
| `refill_rate` | int | 10 | Tokens added per second per client (1-1000) |
| `max_clients` | int | 10000 | Maximum number of tracked clients (for memory management) (10-100000) |
<!-- END GENERATED: options api.rate_limiting -->

The three numeric keys are checked for positivity only when `enabled` is true.

Rate limiting keys on the client address:

| Connection | Rate-limit bucket |
|---|---|
| peer address readable | the bucket of that address |
| peer address cannot be read | one bucket shared with every other such connection |
| Unix socket | none; not rate-limited |

A request over the limit is answered according to its surface:

| Surface | Reply |
|---|---|
| HTTP | `429` |
| TCP | `ERROR RATELIMIT Rate limit exceeded`; the connection stays open |

## `network`

Decides which client addresses may connect. To admit clients from other hosts, add their ranges to `allow_cidrs`. To admit a monitoring system to the health probes and `/metrics` only, use `monitoring_allow_cidrs`.

<!-- BEGIN GENERATED: options network -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `allow_cidrs` | list | ["127.0.0.1/32"] | Allow CIDR list (empty = deny all) |
| `monitoring_allow_cidrs` | list | [] | CIDR list admitted to the HTTP health probes and /metrics only (empty = none) |
<!-- END GENERATED: options network -->

The list defaults to `["127.0.0.1/32"]`, with or without a configuration file. A server therefore accepts local clients only until the list names other ranges.

The check is fail-closed. An explicit empty list (`allow_cidrs: []`) denies every address, and the server still starts. Every entry must parse as a CIDR; an entry that does not fails the load rather than being skipped.

`allow_cidrs` and `monitoring_allow_cidrs` take IPv4 addresses and ranges only. An IPv6 entry is not a valid CIDR, so it fails the load with `network.allow_cidrs entry is not a valid CIDR: <entry>` (or the `monitoring_allow_cidrs` equivalent). Clients connecting over IPv6 are not supported: the TCP listener opens an IPv4 socket, and an IPv6 peer address never matches an entry.

The bind addresses are IPv4 as well. `api.tcp.bind`, `api.http.bind` and `replication.listen.bind` take an IPv4 address, with `0.0.0.0` for every interface. An empty value fails the load with `<key> must not be empty`. Any other value, a host name such as `localhost` included, fails it with `<key> must be an IPv4 address: <value>`.

Where `allow_cidrs` is checked:

| Surface | Checked |
|---|---|
| TCP listener | yes |
| HTTP | yes, on each connection when it is accepted and on each route |
| replication listener | yes |
| Unix socket | no |

When the list is empty and the TCP, HTTP or replication listener is enabled:

- the server logs the warning `network_acl_empty` once at startup;
- the refusal lines it logs carry the reason `allow_cidrs_empty`.

How often a refusal is logged is described in [Performance](/docs/performance#info).

::: warning Reaching a containerized server

A server in a container, or any client on another host, is outside the loopback default. Publishing the port does not admit it. For the server to be reachable from outside, set:

- `allow_cidrs` to the clients' ranges;
- `api.tcp.bind`, `api.http.bind` and `replication.listen.bind` to an address the container's network exposes.

:::

`monitoring_allow_cidrs` admits addresses to six HTTP routes only: `GET /health`, `/health/live`, `/health/ready`, `/health/detail`, `/health/primary` and `/metrics`. On HTTP the two lists combine like this:

| The address is in | The six monitoring routes | Every other HTTP route |
|---|---|---|
| `allow_cidrs` | admitted | admitted |
| `monitoring_allow_cidrs` only | admitted | `403` |
| neither list | `403` when it connects, before any request is read, then disconnected | `403` when it connects, before any request is read, then disconnected |

The list is empty by default, and the check is fail-closed. The TCP port and the Unix socket do not consult it. Entries are validated like those of `allow_cidrs`. The startup warning `network_acl_empty` looks at `allow_cidrs` alone.

To keep the loopback default while adding ranges, list the loopback address too:

```yaml
network:
  allow_cidrs:
    - "127.0.0.1/32"
```

A deployment that serves other hosts lists their ranges:

```yaml
network:
  allow_cidrs:
    - "127.0.0.1/32"
    - "10.0.0.0/8"
```

## `logging`

Sets how much the server logs, in which format and where. Change `level` for verbosity, `json` for the line format and `file` to log to a file instead of standard output.

<!-- BEGIN GENERATED: options logging -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `level` | string | "info" | Log level (`trace` `debug` `info` `warn` `error`) |
| `json` | bool | true | JSON format output |
| `file` | string | "" | Log file path (empty string = stdout, path = file output) |
<!-- END GENERATED: options logging -->

`level` and `json` are both changeable at runtime. `file` is not, because reopening the handle is a restart-level change.

The file is opened for appending, so a restart keeps the previous run's log. A `file` that cannot be opened is a startup error reported on standard output, and the server exits with status 1.

With `json: true`, each line is one JSON object. Its keys come in this order:

1. `time`, the local time in RFC 3339 with milliseconds and offset (`2026-12-10T12:34:56.789+09:00`);
2. `level`, one of the five `level` words;
3. `event`;
4. `message`, when the line has one;
5. the line's own fields.

With `json: false`, a line starts with `[<time>] [<level>] `, using the same time and level words. The remaining values follow as `key=value` pairs, so a warning reads `[<time>] [warn] event=...`.

Lines written before the configuration is read, such as `config_load_failed`, are always JSON.

### Log events

Each line names what happened in its `event` field. A line under `server_warning` or `server_error` names the detail in `type`, or names the failed step in `operation`. The table lists the words the guides refer to. Level is the line's own level: the line is written when `logging.level` is that value or a more verbose one.

| Word | Level | Event | Meaning |
|---|---|---|---|
| `config_loaded` | info | — | the configuration file named in `path` was read and validated; without `path`, the server runs on its defaults |
| `config_load_failed` | error | — | the configuration file could not be read, validated or applied, its directory could not be resolved, or, started without a configuration file, the defaults and the environment's secrets did not validate; the server exits with status 1 |
| `config_secret_from_env` | info | — | an environment variable supplied a secret key at startup; the line names the key and the variable, never the value |
| `server_starting` | info | — | the configuration is applied and the server is starting; `version` and `simd` name the build and the distance implementation in use |
| `network_acl_empty` | warn | — | `network.allow_cidrs` is empty while the TCP, HTTP or replication listener is enabled; written once at startup |
| `wal_without_snapshots` | warn | — | `snapshot.interval_sec` is 0 while `wal.enabled` is true; written once at startup |
| `recovery_snapshot_loaded` | info | — | startup recovery loaded the snapshot named in `filepath` |
| `recovery_skipped` | warn | — | startup recovery did not load local data, for the `reason` given |
| `config_validated` | info | — | the configuration file named in `path` passed validation; written when it is loaded and on every `CONFIG VERIFY` |
| `listener_started` | info | — | one listener is bound; `listener` is `tcp`, `unix_socket`, `http` or `replication` |
| `listener_start_failed` | error | — | a configured listener could not be opened; a TCP or replication failure ends the start, and a Unix-socket or HTTP failure is tolerated while another listener is up |
| `server_started` | info | — | the server accepts requests on every listener that started |
| `component_disabled` | info | — | a background component named in `component` does not run, for the `reason` given |
| `decay_clock_untrusted` | error | — | the clock reads earlier than the stored decay time or more than 366 days after it; decay is skipped and retried on the next tick |
| `snapshot_limits_enforced` | info | — | a snapshot load trimmed contexts and states to the current limits |
| `snapshot_refused` | warn | — | a snapshot save, load or retention cleanup was refused because another snapshot session or a background save was running |
| `wal_append_failed` | warn | — | a WAL append failed; writes are refused until restart |
| `replication_config_mismatch` | warn | — | a connected replication peer's event settings differ from this node's |
| `replication_link_refused` | warn | — | this replica's primary refused its handshake; `refuse_code` names the refusal, the link state names it too, and the link retries after a backoff |
| `replication_link_state_changed` | info | — | this replica's link moved to the state shown in `replication_link_state`; not written for `connecting` or when the state repeats the last one written, so a link retrying a down primary writes one `disconnected` |
| `replication_link_failed` | error | — | this replica stopped its link and latched the durability failure: the primary sent records it cannot apply in order (`reason`), or applying them failed (`error`); writes and role changes are refused until restart |
| `replication_session_closed` | warn | — | the primary ended a replica's session; `reason` names a closed cause, `error` a failure passed up from below, and `session` and `client_ip` name the session |
| `server_warning` | warn | — | a warning whose detail is in `type`, or in `operation` and `error` for a failed step; the rows below with `server_warning` under Event are some of its types |
| `server_error` | error | — | an error whose detail is in `type`, or in `operation` and `error` for a failed step |
| `connection_limit_reached` | warn | `server_warning` | a connection was refused at accept because the listener's connection budget was full: `performance.max_connections` for TCP, Unix socket and HTTP, 16 slots for the replication listener |
| `connection_rejected_acl` | warn | `server_warning` | a TCP, HTTP or replication connection was refused at accept because `network.allow_cidrs` does not admit its address (on HTTP, neither `network.allow_cidrs` nor `network.monitoring_allow_cidrs`) |
| `per_ip_limit_reached` | warn | `server_warning` | a connection was refused at accept because `performance.max_connections_per_ip` was reached |
| `request_rejected_acl` | warn | `server_warning` | an HTTP request was refused because the allow-list of its route does not admit the address; counted in `requests_refused_acl`, and in `failed_commands` on a command route |
| `request_rate_limited` | warn | `server_warning` | a TCP or HTTP request found its rate-limit bucket empty; counted in `requests_refused_rate_limit`, and in `failed_commands` on a command route |
| `request_buffer_limit_reached` | warn | `server_warning` | a request exceeded a size limit; the conditions and counters follow the table |
| `response_buffer_limit_reached` | warn | `server_warning` | a reply on a TCP or Unix-socket connection did not fit the 16 MiB per-connection response buffer or `performance.reactor_max_total_buffered_bytes`; the connection is closed and counted in `connections_closed_response_buffer_limit` |
| `request_rejected_busy` | warn | `server_warning` | a TCP or Unix-socket request was refused with `SERVER_BUSY` because the worker pool did not accept it; it is counted in `requests_refused_busy` and `failed_commands`, and the connection is closed after its earlier replies are flushed |
| `request_rejected_auth` | warn | `server_warning` | a TCP, Unix-socket or HTTP request was refused because `security.requirepass` is set and the request carried no password or a wrong one; `code` is `NOAUTH` or `WRONGPASS`, and the request is counted in `requests_refused_auth` and `failed_commands` |
| `replication_handshake_refused` | warn | `server_warning` | the replication listener refused a replica's handshake; `refuse_code` names the refusal (for example `auth`), and it is counted in `replication_handshakes_refused` |

`request_buffer_limit_reached` is written when:

- a request was longer than `performance.max_query_bytes`; on TCP and the Unix socket, also when the backlog of unread requests exceeds twice that;
- an HTTP request body exceeded `performance.max_query_bytes`, or its request target exceeded 8192 bytes.

The request is refused and counted in `requests_refused_buffer_limit`. It is also counted in `failed_commands` when it names a command (any TCP or Unix-socket line, or an HTTP command route). A TCP or Unix-socket connection is closed after the reply.

The refusal lines carry these fields:

| Line | Fields |
|---|---|
| every refusal line under `server_warning` | `client_ip` and `suppressed_since_last_log` |
| `request_rejected_auth` | also `code`, the error class |
| `replication_handshake_refused` | also `refuse_code`, the replication refusal |
| `connection_rejected_acl`, `request_rejected_acl` | also `reason` with the value `allow_cidrs_empty`, when `network.allow_cidrs` is empty |
| the replica's `replication_link_refused` | `refuse_code` and `detail`, and no address |

How often the refusal lines are written is described in [Performance](/docs/performance#info).

### Log reasons

`reason` holds a closed word. The table lists every word and the events that write it.

| Word | Event | Meaning |
|---|---|---|
| `allow_cidrs_empty` | `server_warning` | a `connection_rejected_acl` or `request_rejected_acl` refusal came from an empty allow-list, which refuses every address |
| `background_save_in_progress` | `snapshot_refused` | a background save was running; `child_pid` names its child while one exists |
| `checkpoint_not_durable` | `replication_session_closed` | the WAL did not become durable up to the snapshot's checkpoint within `replication.timeout_ms` |
| `config_not_available` | `server_warning` | `CONFIG SHOW` found no configuration to show (`operation` `config_show`) |
| `cooccurrence_index_not_available` | `component_disabled` | the decay scheduler has no co-occurrence index to decay (`component` `decay_scheduler`) |
| `decay_interval_sec_zero` | `component_disabled` | `events.decay_interval_sec` is 0, so periodic decay does not run (`component` `decay_scheduler`) |
| `first_frame_not_hello` | `replication_session_closed` | the replica's first frame was not a hello; `frame_type` names it |
| `frame_type_unexpected` | `replication_session_closed` | the replica sent a frame the session does not accept; `frame_type` names it |
| `full_sync_interrupted` | `recovery_skipped` | this replica's last full sync did not finish; its partial data is dropped and it syncs again from scratch |
| `hello_not_received` | `replication_session_closed` | the replica sent no hello within `replication.timeout_ms` |
| `interval_sec_zero` | `component_disabled` | `snapshot.interval_sec` is 0, so no automatic snapshot is taken (`component` `snapshot_scheduler`) |
| `load_in_progress` | `snapshot_refused` | a snapshot load was running |
| `lock_mode_save_in_progress` | `snapshot_refused` | a `lock`-mode save was running |
| `max_lag_exceeded` | `replication_session_closed` | the replica fell further behind than `replication.max_lag_mb` |
| `path_not_allowed` | `server_warning` | `CONFIG VERIFY` named a file outside the configuration directory, or outside `snapshot.dir` when the server runs without a configuration file (`operation` `config_verify`) |
| `promotion_answer_unexpected` | `replication_session_closed` | the replica sent a promotion answer while no promotion request was outstanding; `frame_type` names it |
| `receiver_thread_start_failed` | `replication_session_closed` | the thread that reads the replica's acknowledgements could not be started; `error` gives the cause |
| `records_sequence_mismatch` | `replication_link_failed` | a `records` frame's first record does not carry the sequence the frame announced |
| `records_trailing_bytes` | `replication_link_failed` | a `records` frame holds bytes after its last record |
| `recovery_base_not_available` | `replication_session_closed` | no snapshot whose following WAL is still retained could be found for a full sync, even after taking a new one |
| `snapshot_read_failed` | `replication_session_closed` | reading the snapshot being sent failed; `filepath` names it and `error` gives the cause |
| `snapshot_start_failed` | `replication_session_closed` | the background save for a full sync could not be started; `error` gives the cause |
| `wal_not_available` | `replication_session_closed` | this node has no WAL to stream from |

## `cache`

The query cache. Change `max_memory_mb` to size it, `ttl_sec` to expire entries and `min_query_cost_ms` to choose which searches are stored. See [Query cache](/docs/caching).

<!-- BEGIN GENERATED: options cache -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | bool | true | Enable/disable cache |
| `max_memory_mb` | int | 32 | Maximum cache memory in MB; the maximum is the range of the type it is read into, not a tuning limit (1-2147483647) |
| `min_query_cost_ms` | float | 10.0 | Minimum query cost to cache (ms) (>= 0.0) |
| `ttl_sec` | int | 3600 | Cache entry TTL (seconds, 0 = no TTL); the maximum is the range of the type it is read into, not a tuning limit (0-2147483647) |
| `compression_enabled` | bool | true | Enable LZ4 compression |
| `eviction_batch_size` | int | 10 | Number of entries to evict at once; the maximum is the range of the type it is read into, not a tuning limit (1-2147483647) |
<!-- END GENERATED: options cache -->

Semantic rules:

- `max_memory_mb` must be greater than zero when `enabled` is true.
- `ttl_sec` must not be negative.
- `min_query_cost_ms` must not be negative.
- `eviction_batch_size` must be greater than zero.

`ttl_sec` does not govern filtered searches, a `SIM` or `SIMV` with `filter=` or `diversify=`. Their entries keep a fixed 60-second TTL, even when `ttl_sec` is `0`, and no key changes it. [Query cache](/docs/caching) lists the policy for each search type.

| Keys | When they can change |
|---|---|
| `enabled`, `min_query_cost_ms`, `ttl_sec` | at runtime |
| `max_memory_mb`, `compression_enabled`, `eviction_batch_size` | fixed at startup, because they decide an allocation or a stored representation |

`min_query_cost_ms` is the reason a cache can show a low hit rate on a small corpus. A search that finishes faster than the threshold is never stored, so there is nothing to hit.

## `security`

Sets the password for write and admin commands. Set `requirepass` to require one; empty means no authentication.

<!-- BEGIN GENERATED: options security -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `requirepass` | string | "" | Required password for write/admin commands (empty = no auth) |
<!-- END GENERATED: options security -->

Setting `requirepass` closes both surfaces at once:

| Surface | What a client must send |
|---|---|
| TCP | `AUTH` on the connection, before a write or admin command |
| HTTP | on a gated route, `Authorization: Bearer <password>` or a `Basic` credential whose password matches |

Read commands and the health probes stay open on both.

The value is redacted to `***` by `CONFIG SHOW` and by the `security.requirepass` runtime variable. It may be at most 4096 bytes and must not contain CR, LF or NUL; these are the same rules `nvecd-cli` applies to a password file. A value that breaks either rule fails the load.

The environment variable `NVECD_SECURITY_REQUIREPASS` overrides the value in the file:

- An unset or empty variable leaves the file value in force.
- The override is validated exactly like a file value, including the length and character rules above. A failure exits with status 1.
- The startup log records the key and the variable's name (`config_secret_from_env`), never the value.

::: tip Keep the password out of the file

A password in a plain YAML file is protected by the file's permissions alone; supplying it through the environment keeps it out of the file.

:::

## `wal`

The write-ahead log, which makes crash recovery possible. Set `enabled` to turn it on. `sync_on_write` and `sync_interval_ms` trade durability against write throughput. See [Persistence](/docs/persistence).

<!-- BEGIN GENERATED: options wal -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | bool | false | Enable WAL-based crash recovery |
| `dir` | string | "/var/lib/nvecd/wal" | Directory holding WAL segment files |
| `max_file_size_bytes` | int | 67108864 | Maximum size per WAL file in bytes; the maximum is the largest integer the configuration reader carries, not a tuning limit (1-9223372036854775807) |
| `sync_on_write` | bool | false | fsync after every append (high durability, lower throughput); sync_interval_ms selects the batch interval when this is false |
| `sync_interval_ms` | int | 100 | Batch fsync interval in milliseconds when sync_on_write is false (0 = fsync on every append); the maximum is the range of the type it is read into, not a tuning limit (0-4294967295) |
| `include_vectors` | bool | true | Persist vector bodies in VECSET WAL records (metadata sent with a VECSET is logged either way); disable only when snapshots provide the required vector durability |
<!-- END GENERATED: options wal -->

`dir` must not be empty when `enabled` is true.

| WAL | `dir` at startup |
|---|---|
| enabled | created the same way as `snapshot.dir`: missing parents included, mode `0700`, writability checked. Startup aborts with `Error: wal.dir <path>: <reason>` when this fails |
| disabled | not created |

With `enabled` true and `snapshot.interval_sec` 0, the server logs the warning `wal_without_snapshots` once at startup. See [Persistence](/docs/persistence).

`sync_on_write` and `sync_interval_ms` trade durability against write throughput. `sync_interval_ms` has no effect while `sync_on_write` is true:

| `sync_on_write` | `sync_interval_ms` | fsync |
|---|---|---|
| `true` | ignored | after every append |
| `false` | 0 | on every append |
| `false` | above 0 | batched at that interval |

With `sync_on_write: true`, each write is fsynced on its own while the global write gate is held. There is no group commit across clients, so write throughput across all clients, TCP and HTTP together, is bounded by roughly one write per fsync. Each event in an HTTP `POST /events` batch is a separate write.

::: warning Vectors and crash recovery

`include_vectors` interacts directly with recovery. With it false:

- A `VECSET` writes no record. Only metadata sent with it is logged, as the equivalent `METASET`.
- A restart therefore restores vectors only as far as the last snapshot.
- A `VECDEL` in the log for a vector the snapshot does not contain is skipped, counted, and reported by `INFO` as `wal_replay_records_skipped`.
- A `METASET` replays whether or not the vector exists.

Turning it off is a decision to make snapshots the durability boundary for vector data. With it off, recovery skips the resulting gap instead of failing, so the server still starts.

:::

## `replication`

Replication between one primary and its replicas. `initial_role` decides whether a new node starts as `primary` or `replica`, and `listen.enabled` opens the port replicas connect to. `password` is what a replica must present to a primary.

<!-- BEGIN GENERATED: options replication -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `password` | string | "" | Password a replica must present to this node as primary (empty = not checked) |
| `timeout_ms` | int | 10000 | Milliseconds without a frame after which either side drops the replication link; heartbeats and acknowledgements are sent every quarter of it (1000-600000) |
| `wal_retain_mb` | int | 1024 | WAL kept on disk past the snapshot checkpoint so a reconnecting replica can catch up without a full sync, in MiB (0 = keep none); used only while listen.enabled is true; changeable at runtime (0-1048576) |
| `max_lag_mb` | int | 4096 | WAL a single replica may hold back from truncation before the primary disconnects it, in MiB (0 = unlimited); changeable at runtime (0-1048576) |
| `initial_role` | string | "primary" | Role taken when no replication state file exists yet; required when listen.enabled is true (`primary` `replica`) |
<!-- END GENERATED: options replication -->

`initial_role` is read only while the node has no replication state yet. From then on the stored state decides the role.

Replicas rebuild their data from the write-ahead log. With `listen.enabled` true, the load therefore fails unless all three hold:

- `initial_role` is written out;
- `wal.enabled` is true;
- `wal.include_vectors` is true.

`password` is redacted to `***` by `CONFIG SHOW`, by `GET /config` and by the `replication.password` runtime variable. The environment variable `NVECD_REPLICATION_PASSWORD` overrides it:

- An unset or empty variable leaves the file value.
- The override is validated like a file value.
- The startup log names the variable without its value.

`wal_retain_mb` and `max_lag_mb` can be changed at runtime.

### `replication.listen`

<!-- BEGIN GENERATED: options replication.listen -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | bool | false | Open the replication listener; requires wal.enabled, wal.include_vectors and an explicit initial_role |
| `bind` | string | "127.0.0.1" | Replication IPv4 bind address ("0.0.0.0" listens on every interface) |
| `port` | int | 11019 | Replication port (0 = the OS picks a free port) (0-65535) |
<!-- END GENERATED: options replication.listen -->

## `memory`

Caps the process's resident memory. Set `limit_mb` to make the server refuse writes that grow the data set once the limit is reached; 0 disables the cap.

<!-- BEGIN GENERATED: options memory -->
| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `limit_mb` | int | 0 | Resident set size in MiB at which writes that grow the data set are refused until it falls to 95% of the limit or less (0 = disabled); changeable at runtime (0-16777216) |
<!-- END GENERATED: options memory -->

While the resident set size is at or above `limit_mb`:

| Requests | Behaviour |
|---|---|
| `EVENT ADD`, `EVENT SET`, `VECSET`, `METASET` | refused |
| reads and deletions | go through |

Deleting data lowers the resident set only as far as the allocator returns memory to the system. Raising the limit is the dependable way out, and `limit_mb` can be changed at runtime.

## A minimal configuration

Enough to run and be reachable from the local host:

```yaml
vectors:
  index_presize_dimension: 384

api:
  tcp:
    bind: "127.0.0.1"
    port: 11017

network:
  allow_cidrs:
    - "127.0.0.1/32"
```

Everything else takes its default. Without the `network` section, `allow_cidrs` is still `["127.0.0.1/32"]`, so the server accepts local clients only.

## A hardened configuration

This configuration:

- turns authentication on;
- binds both surfaces to a private interface;
- turns rate limiting on;
- turns on the WAL and periodic snapshots;
- bounds the graph.

```yaml
events:
  context_buffer_size: 100
  max_contexts: 500000
  max_neighbors_per_item: 200
  min_support: 0.5
  decay_interval_sec: 3600
  decay_factor: 0.99

vectors:
  index_presize_dimension: 768
  distance_metric: "cosine"

similarity:
  default_top_k: 20
  max_top_k: 200
  index_type: "hnsw"
  hnsw_m: 32
  hnsw_ef_construction: 400
  hnsw_ef_search: 100
  adaptive_fusion: true
  adaptive_min_vector_weight: 0.2
  adaptive_max_vector_weight: 0.9
  adaptive_maturity_threshold: 50

snapshot:
  dir: "/var/lib/nvecd/snapshots"
  default_filename: "nvecd.nvec"
  interval_sec: 900
  retain: 12
  mode: "fork"

wal:
  enabled: true
  dir: "/var/lib/nvecd/wal"
  max_file_size_bytes: 134217728
  sync_on_write: false
  sync_interval_ms: 100
  include_vectors: true

performance:
  thread_pool_size: 0
  max_connections: 2000
  max_connections_per_ip: 50
  connection_timeout_sec: 120
  max_query_bytes: 1048576

api:
  tcp:
    bind: "10.0.1.5"
    port: 11017
  http:
    enabled: true
    bind: "10.0.1.5"
    port: 8080
    timeout_sec: 10
  rate_limiting:
    enabled: true
    capacity: 200
    refill_rate: 50
    max_clients: 20000

network:
  allow_cidrs:
    - "10.0.1.0/24"

security:
  requirepass: "replace-this"

cache:
  enabled: true
  max_memory_mb: 512
  min_query_cost_ms: 5.0
  ttl_sec: 600

logging:
  level: "info"
  json: true
  file: "/var/log/nvecd/nvecd.log"
```

Check it before restarting. `--config-test` reads and validates the file only. It does not open `logging.file`, so checking a configuration beside a running server leaves that server's log untouched.

On success it prints, in this order:

1. the `config_validated` and `config_loaded` log lines;
2. a `config_secret_from_env` line for each secret read from the environment;
3. `Configuration file is valid`;
4. a blank line;
5. the text `CONFIG SHOW` prints, with secrets shown as `***`.

It then exits with status 0:

```bash
$ nvecd -t -c /etc/nvecd/config.yaml
{"time":"<time>","level":"info","event":"config_validated","path":"/etc/nvecd/config.yaml"}
{"time":"<time>","level":"info","event":"config_loaded","path":"/etc/nvecd/config.yaml"}
Configuration file is valid

api:
  ...
security:
  auth_enabled: true
  requirepass: ***
...
```

## Inspecting configuration at runtime

`CONFIG SHOW` over TCP prints the running configuration as YAML, optionally narrowed to a section:

```nvecd
> CONFIG SHOW cache
+OK
compression_enabled: true
enabled: true
eviction_batch_size: 10
max_memory_mb: 32
min_query_cost_ms: 10.0
ttl_sec: 3600
END
```

`requirepass` appears as `***`. Beside it sits a derived `auth_enabled` flag, which has no counterpart in the file or the schema.

`CONFIG HELP <path>` prints the type, default, allowed values and description of one key. It reads them from the same schema the loader validates against.

`GET /config` over HTTP returns the same tree as JSON, with `security.requirepass` and `replication.password` shown as `***`. `nvecd -t` prints it too. All three go through one masking rule, so a secret is hidden on every surface. They are described in [TCP protocol](/docs/protocol) and [HTTP API](/docs/http-api).

`CONFIG VERIFY <filepath>` validates another file without applying it. With no argument, the reply is `CONFIG VERIFY requires 1 argument: <filepath>`. The path is resolved inside a root, and anything outside that root is refused:

| Server started | Root |
|---|---|
| with a configuration file | the directory the running configuration came from |
| without a configuration file | `snapshot.dir` |

## Changing configuration at runtime

Eight variables can be changed on a running server:

| Variable | Effect of a change |
|---|---|
| `logging.level` | takes effect on the next log record |
| `logging.json` | switches the record format |
| `cache.enabled` | enables or disables the query cache |
| `cache.min_query_cost_ms` | changes which searches are worth caching |
| `cache.ttl_sec` | changes entry lifetime |
| `replication.wal_retain_mb` | changes how much WAL is kept for reconnecting replicas |
| `replication.max_lag_mb` | changes how far a replica may fall behind before it is disconnected |
| `memory.limit_mb` | moves the memory limit; 0 disables it |

Every other key on this page is readable through `GET` and `SHOW VARIABLES` but rejects a write with `Variable '<name>' is immutable (requires restart)`.

```nvecd
> SET cache.ttl_sec 600
OK SET

> SET logging.level debug
OK SET

> GET cache.enabled
OK VARIABLES 1
cache.enabled: true (mutable)
END
```

Booleans accept `true`/`false`, `on`/`off`, `yes`/`no` and `1`/`0`, in any ASCII case. They are stored canonically as `true` or `false`, so a value written with an alias reads back in the canonical spelling.

Any other spelling is refused:

```nvecd
> SET cache.enabled maybe
ERROR ARG Invalid cache.enabled value: maybe (must be true, false, on, off, yes, no, 1 or 0)
```

An integer variable takes decimal digits only. A value that is not an integer reads the same as one out of range, such as `Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)`. For `cache.ttl_sec` and `cache.min_query_cost_ms` the bound reads `(must be 0 or greater)`.

`SHOW VARIABLES LIKE <prefix>%` lists names with their values and mutability.

A runtime change is not written back to the file, so a restart returns to the configured value.

`CACHE ENABLE` and `CACHE DISABLE` are shorthands for setting `cache.enabled`. The HTTP `/cache/enable` and `/cache/disable` routes do the same.

## See also

- [Operations](/docs/operations) - runtime variables, health checks and the memory limit in a running server
- [Persistence](/docs/persistence) - what the `snapshot` and `wal` keys produce on disk
- [Replication](/docs/replication) - the `replication` keys in a primary and replica setup
- [Docker deployment](/docs/docker-deployment) - passing a configuration file to a container
