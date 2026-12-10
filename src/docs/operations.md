---
title: nvecd Operations - Runtime Settings, Probes, Monitoring, Backups
description: Operate nvecd with runtime variables, liveness, readiness and write-routing probes, access control, the memory limit, snapshot backups and graceful shutdown.
---

# Operations

This page is for whoever runs an nvecd server. It covers what an operator does to a running server: change a setting, gate traffic, restrict access, watch it, back it up and stop it. Each section links to the page that holds the full reference.

## Operating model

nvecd reads one configuration file at startup. Eight variables can be changed while the server runs. Every other key is startup-only: to change it, edit the file, validate it and restart the process. There is no reload signal.

A runtime change is not written back to the file, so a restart returns to the configured value. Record a permanent change in the file as well.

Validate a file before a restart depends on it:

```bash
nvecd -t -c /etc/nvecd/config.yaml
```

When the file parses and validates, the exit status is zero. The command prints `Configuration file is valid`, followed by the configuration as `CONFIG SHOW` prints it, with secrets shown as `***`. A file that fails to load or validate exits with status 1.

`CONFIG VERIFY <filepath>` runs the same validation from a client connection. It does not apply the file.

## Loading existing data

A new deployment usually starts from data the application already has: past orders or views, and embeddings for a catalogue or a corpus. Both load through the ordinary write commands. There is no separate import format.

### Past events

Send each past action as an `EVENT` with its original time in `timestamp=`. The timestamp decides which states are a context's newest, which `REC` seeds from first, and how `temporal_cooccurrence` weights each pair. An event without `timestamp=` is stamped with the time of the load, and the whole history then looks like one moment.

```bash
nvecd-cli -p 11017 EVENT user_1042 SET camera 100 timestamp=1764547200
nvecd-cli -p 11017 EVENT user_1042 SET lens 100 timestamp=1764633600
```

- Send each context's events oldest first. A full context (`events.context_buffer_size`, default 50) drops the states changed longest ago, so the newest history survives only if it arrives last.
- Prefer one `SET` per context and item, carrying the score the history adds up to, over replaying every `ADD`. Two `ADD`s of the same context, item and score whose timestamps lie within `events.dedup_window_sec` (default 60) of each other count once. A load of `SET` and `DEL` events can also be run again after an interruption without counting anything twice, under the conditions in [Events that change nothing](/docs/events-and-co-occurrence#events-that-change-nothing).
- The decay scheduler does not read timestamps. Every loaded pair enters at full weight and starts ageing when it is written, so a purchase from last year counts as much as one from yesterday. To weight history by age, load only a recent window, or lower the scores of older events before sending them.

### Existing vectors

Send each vector with `VECSET <id> <f1> ... <fN>`, and the fields that queries filter on with `METASET`. The first vector fixes the dimension for the server. nvecd stores the vectors it is given and computes none.

### Sending many writes

| Path | How it batches | Notes |
|---|---|---|
| TCP | Pipelining: write several commands before reading their replies; the server answers in order | Fastest path for a large load. Keep reading replies while writing: a client that writes the whole load first fills its connection's 16 MiB response buffer, and the server closes the connection |
| HTTP `POST /events` | Up to 1000 events per request | Each element is applied and logged on its own, and the reply lists `accepted`, `rejected` and one result per element. See [`POST /events`](/docs/http-api#post-events) |
| HTTP `POST /vecset` | One vector per request | No batch route for vectors |
| `nvecd-cli` | None: reads one command per line from standard input, sends it and waits for the reply | `nvecd-cli -p 11017 < load.txt`. Refused lines are printed on standard error and the run continues; the exit status does not count them |

Check every reply. A refused write is answered with an error and the load goes on past it. While `memory.limit_mb` is reached, `EVENT ADD`, `EVENT SET`, `VECSET` and `METASET` are refused with `NOMEMORY` ([Memory limit](#memory-limit)).

### After the load

With the write-ahead log on, every loaded write is also a log record. Take a snapshot when the load finishes, with `DUMP SAVE`, so that a restart reads one file instead of replaying the whole load ([Rotation and truncation](/docs/persistence#rotation-and-truncation)). `INFO` reports `contexts` and `total_events` for a first check of what arrived.

## Runtime variables

`SHOW VARIABLES` lists every variable with its value and mutability. `GET` reads one variable and `SET` writes one. `SET` is a write command, so it needs `AUTH` when `security.requirepass` is set.

```nvecd
> SHOW VARIABLES LIKE cache.%
OK VARIABLES 6
cache.compression_enabled: true (immutable)
cache.enabled: true (mutable)
cache.eviction_batch_size: 10 (immutable)
cache.max_memory_mb: 32 (immutable)
cache.min_query_cost_ms: 10 (mutable)
cache.ttl_sec: 600 (mutable)
END

> SET logging.level debug
OK SET
```

| Mutable variable | Effect of a change |
| --- | --- |
| `logging.level` | Takes effect on the next log record |
| `logging.json` | Switches the record format |
| `cache.enabled` | Enables or disables the query cache; `CACHE ENABLE` and `CACHE DISABLE` set the same variable |
| `cache.min_query_cost_ms` | Changes which searches are worth caching |
| `cache.ttl_sec` | Changes entry lifetime |
| `replication.wal_retain_mb` | Changes how much write-ahead log (WAL) is kept for reconnecting replicas |
| `replication.max_lag_mb` | Changes how far a replica may fall behind before it is disconnected |
| `memory.limit_mb` | Moves the memory limit; 0 disables it |

Every other variable is readable and rejects a write:

```nvecd
> SET vectors.index_presize_dimension 8
ERROR ARG Variable 'vectors.index_presize_dimension' is immutable (requires restart)
```

[Configuration](/docs/configuration#changing-configuration-at-runtime) lists the accepted value spellings and ranges.

## Startup and exit status

| Exit status | Cause |
| --- | --- |
| 0 | `--help`, `--version`, or a `-t` run on a valid file |
| 1 | Any failure while the server starts, printed as `Error: <message>` on stderr; also a `-t` run on a file that fails to load or validate |
| 2 | A usage error (an unknown option, a missing path, a second configuration file), printed as `nvecd: <reason> (see nvecd --help)` |

The listeners open last. Snapshot load and write-ahead log replay finish before the server accepts a connection, so a port that answers already serves the recovered data. The log writes `server_started` at that point.

The shipped systemd unit sets `Restart=on-failure` with `RestartSec=5`. A server that exits with a non-zero status is started again five seconds later, even when the cause is a configuration error. Run `nvecd -t` before `systemctl restart`, and read `journalctl -u nvecd` when the service keeps restarting.

Started with no configuration file, the server runs on the compiled-in defaults, which accept local clients only.

## Liveness, readiness and write routing

The HTTP API serves five probes. None requires a password and none is counted as a command. They need `api.http.enabled: true`.

<DocDiagram name="health-endpoints" alt="A process supervisor probes GET /health/live, which answers 200 while the process runs. A load balancer for reads probes GET /health/ready, which answers 200 when ready and 503 with reason loading while a snapshot is loading. A load balancer or virtual IP for writes probes GET /health/primary, which answers 200 only on the node that takes writes and 503 with reason replica, role_change_in_progress or durability_failed elsewhere. The five probes and /metrics are the six routes that network.monitoring_allow_cidrs admits." />

| Probe | Answers | Use it for |
| --- | --- | --- |
| `GET /health` | `200` with a timestamp | A bare reachability check |
| `GET /health/live` | `200` while the process runs | Restarting a dead process |
| `GET /health/ready` | `200` when ready; `503` with `"reason":"loading"` while a snapshot is loading | Taking a node out of read traffic |
| `GET /health/detail` | Always `200`; top-level `status` is `healthy`, or `degraded` while a snapshot is loading | Per-component counts on a dashboard |
| `GET /health/primary` | `200` on the node that takes writes; `503` with reason `replica`, `role_change_in_progress` or `durability_failed` elsewhere | Routing writes in a replica set |

```bash
curl -fsS http://127.0.0.1:8080/health/live
curl -fsS http://127.0.0.1:8080/health/ready
curl -fsS http://127.0.0.1:8080/health/primary
```

A snapshot is loading during `DUMP LOAD` and while a replica installs a full sync. Startup recovery is not in that window, because the listeners are not open yet. A probe during recovery finds no port at all, so give a liveness probe a start period longer than recovery takes on your data; the container image allows five minutes (see [Docker deployment](/docs/docker-deployment#health-check)).

A node at its memory limit or in a lock-mode save stays `200` on `/health/primary`. It refuses growing writes, but it is still the only node that can take them.

::: warning Probes share the connection limit
A probe's connection counts against `performance.max_connections` like any other. While the limit is reached the probe is answered `503`, so size `max_connections` with the monitoring connections included.
:::

A deployment without HTTP reads the same state over TCP. A command that arrives during a load is refused with `ERROR LOADING Snapshot load in progress`, and `REPLICATION STATUS` reports the role.

## Access control

Three settings decide who reaches the server. [Configuration](/docs/configuration) has the full reference for each.

| Setting | Default | What it restricts |
| --- | --- | --- |
| `network.allow_cidrs` | `["127.0.0.1/32"]` | Source addresses admitted to the TCP listener, the HTTP API and the replication listener. An explicit empty list denies every address |
| `network.monitoring_allow_cidrs` | `[]` | Source addresses admitted to the five probes and `GET /metrics` only |
| `security.requirepass` | `""` (no authentication) | Write and admin commands, on TCP through `AUTH` and on HTTP through `Authorization: Bearer <password>` or a `Basic` credential |

The address check is fail-closed: an address the lists do not admit is refused. The lists take IPv4 ranges only, and a client connecting over IPv6 matches none of them. The bind keys `api.tcp.bind`, `api.http.bind` and `replication.listen.bind` take an IPv4 literal only, and `0.0.0.0` listens on every interface. An empty value, a host name such as `localhost` or an IPv6 address fails the configuration load. The check does not apply to the Unix socket. To admit a client outside the loopback default, do both:

- List its range in `allow_cidrs`.
- Bind `api.tcp.bind` and `api.http.bind` to an address that client can reach.

The password restricts changes, not reads. With `requirepass` set, read commands and the probes stay open: `SIM`, `SIMV`, `REC`, `TOP`, `CTXGET`, `INFO`, `CONFIG SHOW` and the other read commands are served without `AUTH`. On an untrusted network, the address list is what keeps the data from being read.

Supply passwords through the environment to keep them out of the file. The startup log names the variable, never its value.

| Environment variable | Overrides |
| --- | --- |
| `NVECD_SECURITY_REQUIREPASS` | `security.requirepass` |
| `NVECD_REPLICATION_PASSWORD` | `replication.password` |

::: warning No TLS on any port
The TCP protocol, the HTTP API and the replication stream are plaintext, passwords included. Keep every port on a private network, or put a TLS-terminating proxy or a tunnel in front of it.
:::

`api.rate_limiting` adds a token bucket per client address, applied to TCP and HTTP requests. It is off by default.

| Connection | A request over the limit |
| --- | --- |
| HTTP | Answered `429` |
| TCP | Answered `ERROR RATELIMIT Rate limit exceeded`; the connection stays open |
| Unix socket | Not rate-limited |

## Monitoring

`INFO` over TCP and `GET /info` over HTTP report the same counters. `GET /metrics` serves them in the Prometheus text format.

```bash
nvecd-cli INFO
curl http://localhost:8080/metrics
```

A monitoring host that should not search or read the data goes in `network.monitoring_allow_cidrs`:

```yaml
network:
  allow_cidrs:
    - "10.0.1.0/24"
  monitoring_allow_cidrs:
    - "10.0.9.5/32"
```

| Question | `INFO` key | Metric |
| --- | --- | --- |
| Is the error rate rising? | `failed_commands` against `total_commands_processed` | `nvecd_commands_failed_total`, `nvecd_commands_total` |
| Are connections being turned away? | `connections_refused_limit`, `connections_refused_acl`, `connections_refused_per_ip` | `nvecd_connections_refused_limit_total`, `nvecd_connections_refused_acl_total`, `nvecd_connections_refused_per_ip_total` |
| Are requests waiting for a worker? | `busy_workers`, `queued_connections`, `requests_refused_busy` | `nvecd_busy_workers`, `nvecd_queued_connections`, `nvecd_requests_refused_busy_total` |
| Which side of the data is growing? | `events_bytes`, `vectors_bytes`, `cooccurrence_bytes`, `metadata_bytes`, whose total is `used_memory_bytes`; `vectors`, `contexts`, `metadata_items` | `nvecd_memory_bytes`, `nvecd_vectors`, `nvecd_contexts`, `nvecd_metadata_items` |
| Are writes being refused for memory? | `memory_limited` | `nvecd_memory_limited` |
| Is the cache earning its memory? | `cache_hit_rate`, `cache_memory_bytes` | `nvecd_cache_hit_ratio`, `nvecd_cache_memory_bytes` |
| Did the last snapshot succeed, and how large is it? | `snapshot_last_size_bytes`, `snapshot_last_duration_ms` | `nvecd_snapshot_last_size_bytes`, `nvecd_snapshot_last_duration_seconds` |
| How far behind is a replica? | `replication_lag_records`, `replication_lag_ms`, `replication_link_state` | `nvecd_replication_lag_records`, `nvecd_replication_lag_seconds`, `nvecd_replication_link_up` |

| Counter rising | Meaning |
| --- | --- |
| `connections_refused_limit` | `performance.max_connections` is too low for the load |
| `connections_refused_acl` | Connections arrive from addresses outside the allow lists |
| `requests_refused_busy` | `performance.thread_pool_size` is too small for the load |

[Performance](/docs/performance#info) explains each counter, and [HTTP API](/docs/http-api#metrics) lists every metric against its `INFO` key.

Refusal log lines are throttled. A listener logs each refusal type at most once per address in a 60-second window, and for at most 10 addresses per window. The counters stay exact, so alert on the counters and use the log lines to find the address.

## Memory limit

`memory.limit_mb` (default 0, off) caps the resident memory (RSS) of the process. The server samples its RSS once a second. From the moment RSS is at or above the limit until it falls to 95% of the limit or below, requests are handled as follows:

| Request | While the limit is reached |
| --- | --- |
| Writes that grow the data: `EVENT ADD`, `EVENT SET`, `VECSET`, `METASET` | Refused with `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` (HTTP `507`) |
| Deletes, reads and snapshots | Served |
| Replicated records arriving at a replica | Applied, whatever the replica's own limit |

```nvecd
> SET memory.limit_mb 24576
OK SET
```

The check is a sample, so writes in the second before it can take RSS past the limit. Set the limit below the memory the machine can give the process.

Deleting data lowers the resident set only as far as the allocator returns memory to the system. Raising the limit is the dependable way out of the limited state.

Snapshots also cost memory on a write-heavy server, depending on the mode:

| Snapshot mode | Memory cost | Writes during the save |
| --- | --- | --- |
| fork | Every page that a write dirties while the child runs is copied; leave headroom for it | Served |
| `lock` | No copy-on-write cost | Refused for the duration |

## Backups

A completed snapshot file is the backup artifact: a self-contained image whose integrity can be verified offline. The write-ahead log is not one. It is truncated against each snapshot and describes only the interval since the last one.

`snapshot.interval_sec` (default 0, off) starts a fork snapshot every interval, named `auto_YYYYMMDD_HHMMSS.nvec`. `snapshot.retain` (default 3) bounds how many of those are kept. Retention matches `auto_*.nvec` only, so a file that `DUMP SAVE` wrote under another name is never deleted.

To take a named backup and copy it off the host:

1. Run `nvecd-cli DUMP SAVE backup.nvec`. In `fork` mode the reply `OK DUMP_SAVE_STARTED <path>` means the save has started, not that it has finished.
2. Poll `nvecd-cli DUMP STATUS` until it reports `status: completed` for that path. `failed` carries the reason in `error`.
3. Run `nvecd-cli DUMP VERIFY backup.nvec`, then copy the file out of `snapshot.dir`.

Copy only the snapshot file. The `.walseq` sidecar beside it is bound to the write-ahead log of the machine that wrote it.

One snapshot operation runs at a time. A `DUMP SAVE` or `DUMP LOAD` that arrives while another is running is not queued. It is refused with `ERROR SNAPSHOT_BUSY Another snapshot is already in progress`.

::: warning Enabling the WAL without snapshots fills the disk
Write-ahead log space is reclaimed only when a snapshot completes or a replica takes a full sync. A deployment that enables the WAL and never takes a snapshot accumulates segments without bound. Set `snapshot.interval_sec` whenever `wal.enabled` is true; with it at 0, the server logs the warning `wal_without_snapshots` at startup.
:::

[Persistence](/docs/persistence) covers restore with `DUMP LOAD`, what a restart replays and the durability window of each fsync policy.

## What a refused request means

Each server state is refused with one token and one text on TCP, and with the same token on HTTP.

| Reply | State | What clears it |
| --- | --- | --- |
| `ERROR READONLY Snapshot in progress` | A lock-mode save is running | The save finishing |
| `ERROR READONLY Replica; writes go to the primary` | The write reached a replica; the connection then closes | Sending the write to the primary |
| `ERROR READONLY Role change in progress` | A handover or promotion is running | The role change finishing |
| `ERROR LOADING Snapshot load in progress` | A `DUMP LOAD` or a full sync is publishing | The load finishing |
| `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` | RSS is at `memory.limit_mb` | RSS falling to 95% of the limit, or a higher limit |
| `ERROR SERVER_BUSY Too many connections (performance.max_connections)` | The connection limit is reached | A connection closing |
| `ERROR RATELIMIT Rate limit exceeded` | The client's bucket is empty | The bucket refilling |
| `ERROR PERSISTENCE Writes are refused until restart` | A write-ahead log append or a durability step failed | A restart, after the cause (usually the disk) is fixed |
| `ERROR SHUTDOWN Server is shutting down` | Shutdown has begun | Nothing; send the request to another node |

`READONLY` is the only token a client may resend on unchanged, because nothing was applied. `PERSISTENCE` is a fail-stop state: the server refuses every write until it is restarted. [TCP protocol](/docs/protocol#refusals-by-server-state) and [HTTP API](/docs/http-api#refusals-by-server-state) list every state with its HTTP status.

## Logs

`logging.file` is empty by default, which keeps logs on stdout where the journal or the container runtime collects them. With `logging.json: true`, the default, each line is one JSON object with `time`, `level` and `event` first.

`logging.level` and `logging.json` change at runtime; `logging.file` does not. A log file is opened once, for appending, and held until the process exits. No signal reopens it. To rotate logs, do one of the following:

- Write to stdout and let the collector rotate them.
- Move the file, then restart the server.

## Shutdown and restart

`SIGINT` and `SIGTERM` request a graceful shutdown. The server handles no other signal, so `SIGHUP` terminates the process without the steps below.

1. The schedulers stop, so no new snapshot or decay pass starts.
2. A fork snapshot still running is waited for, within the shutdown budget.
3. The HTTP server and the listeners stop accepting connections.
4. Requests already read finish and their responses flush, within `performance.shutdown_timeout_ms` (default 5000).
5. The write-ahead log is closed last, which flushes pending writes.

Shutdown does not write a snapshot. What the next start recovers depends on the WAL:

| `wal.enabled` | The next start recovers |
| --- | --- |
| `true` | The newest checkpointed snapshot, then a replay of the log after it |
| `false` | The last completed snapshot only; everything after it is lost |

With the WAL disabled, run `DUMP SAVE` before a planned stop and wait for `DUMP STATUS` to report `completed`.

In a replica set, move the primary role with `REPLICATION HANDOVER` before stopping the primary. A handover loses no acknowledged write. [Replication](/docs/replication) describes handover and failover.

## See also

- [Configuration](/docs/configuration) - Every key, its default and its range
- [Persistence](/docs/persistence) - Snapshots, the write-ahead log and restart recovery
- [Replication](/docs/replication) - Primary and replica setup, handover and failover
- [Performance](/docs/performance) - Sizing, tuning and reading the counters
- [Docker Deployment](/docs/docker-deployment) - Running the published image
