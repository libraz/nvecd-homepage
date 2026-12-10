---
title: "nvecd persistence: snapshots, WAL, and restart recovery"
description: Configure nvecd snapshots and the write-ahead log, read the snapshot file format, recover at startup, and back up or move data with the DUMP commands.
---

# Persistence

nvecd keeps its data in memory. Two mechanisms put that data on disk:

- A snapshot is a complete image of the stores at one point in time.
- The write-ahead log (WAL) records every mutation between snapshots.

This page is for operators who configure durability, plan backups or diagnose a failed start. It covers how each mechanism is written, what recovery does with them at startup, and how to drive both with the `DUMP` commands.

## Snapshot modes

`snapshot.mode` selects how a snapshot is taken.

| Mode | How it works | Cost |
|---|---|---|
| `fork` (default) | The process forks; the child serializes the copy-on-write image while the parent keeps serving | Write traffic during the child's run dirties pages, and each dirtied page is copied |
| `lock` | The server publishes a read-only flag, drains in-flight writes, and serializes in the calling thread | Every write is refused for the whole serialization; searches keep being served |

Fork is the default because the parent excludes writers only across the sequence capture and the `fork()` call, not across the serialization. That pause still grows with resident memory, because `fork()` copies the page tables of the whole process.

Lock mode has no copy-on-write memory cost. During a lock-mode save, a client that sends `EVENT`, `VECSET`, `VECDEL`, `METASET`, `ITEMDEL` or `CTXDEL` receives `ERROR READONLY Snapshot in progress`.

A fork snapshot also depends on how the kernel accounts memory. Under strict overcommit (`vm.overcommit_memory=2`), `fork()` of a large process can fail. Under a cgroup memory limit, such as a container's, the pages copied during the child's run count against the same limit, so the child or the server can be OOM-killed. `snapshot.mode: lock` avoids both for `DUMP SAVE` only; the snapshot scheduler and decay maintenance always fork.

`snapshot.mode` governs `DUMP SAVE` only:

| Snapshot started by | Writer used |
|---|---|
| `DUMP SAVE` | The one `snapshot.mode` names |
| The snapshot scheduler | Always the fork writer |
| Decay maintenance (written when there is no WAL) | Always the fork writer |

## The fork sequence

<DocDiagram name="snapshot-fork" alt="A fork-mode save admits the save, takes a shared read lock on the four stores (events, co-occurrence, vectors and metadata), captures the WAL sequence of the highest operation in the image and forks; no write is in flight across these steps. The parent then releases the locks and keeps serving, while the child serializes the copy-on-write image to a temporary file and exits 0 or 1. A completion thread performs the only waitpid() for the child. On exit 0 it writes and fsyncs the checkpoint sidecar, then truncates the WAL up to the captured sequence; on exit 1 it removes the temporary files and leaves the WAL untouched. The snapshot file is published by an atomic rename." />

`DUMP SAVE`, the snapshot scheduler and decay maintenance all start their snapshots through the same routine. A fork-mode save therefore runs in the same order for each:

1. The capture is admitted as a snapshot session. Admission is refused while a `DUMP LOAD` or a lock-mode save is in flight, and once shutdown has begun. The capture then takes the write serialization mutex, which every write holds from appending its WAL record until it has applied it to the stores. No write can now sit between its append and its apply.
2. The writer publishes `in_progress`, so a second save is refused rather than racing. With a WAL configured, a checkpointed snapshot already at the target path is preserved first (see [The durability handshake](#the-durability-handshake)).
3. A shared read lock is acquired on all four stores at once: the event store, the co-occurrence index, the vector store and the metadata store. No store is mid-mutation when the image is frozen.
4. **The WAL sequence is read while the session, the mutex and the locks are held.** No write can be in progress, so the captured value is exactly the highest operation the about-to-be-frozen image contains. The sidecar records this value and the truncation uses it, so the log can never drop a record the snapshot does not carry.
5. The logger is quiesced **in the parent**, by a `pthread_atfork` prepare handler and a flush immediately before the call, and the process forks. The child never touches the logger. A sibling thread may have held the logger's registry mutex at fork time, and that mutex would stay locked forever in the child.
6. The child re-initializes the four inherited locks, closes every descriptor above standard error, and resets `SIGCHLD`, `SIGPIPE` and `SIGTERM` to their defaults. It then serializes the stores with logging suppressed. It exits `0` on a complete write and `1` otherwise. Its only diagnostic is a failure report written with an async-signal-safe `write(2)`.
7. The parent releases the locks, the mutex and the session and resumes serving. From here the running child counts as the snapshot session. The parent hands the child to a session object and returns.

The session owns the child from that point. The parent's request threads never reap it. A completion thread inside the session performs the single `waitpid()` for that pid. The same thread then runs the durability handshake: the sidecar write and the WAL truncate. It does not wait for a client request, a scheduler tick or shutdown.

## The durability handshake

Writing the file is only half of a snapshot. The other half is identical in both modes and runs through the same session object. What it does depends on the writer's outcome:

| Writer outcome | What the session does |
|---|---|
| Failed | Removes the temporary files the writer left behind and leaves the WAL untouched. The recovery base is exactly what it was before the attempt, so a failed snapshot costs nothing in durability terms |
| Succeeded, WAL configured | Writes the checkpoint sidecar, then truncates the WAL, in that order (below) |

The two steps after a successful write:

1. **Write the checkpoint sidecar.** A 32-byte file named `<snapshot path>.walseq` holds the magic `NWCP`, a format version, the captured WAL sequence, and the bound snapshot's size and whole-file CRC32. A CRC32 over the preceding 28 bytes follows. The file is written to a temporary file, fsynced and renamed into place, and then the parent directory is fsynced.
2. **Truncate the WAL** up to the captured sequence. Every segment whose records are all at or below that sequence is unlinked.

The sidecar comes first for crash safety. A crash between the two steps then leaves a WAL that is longer than necessary. The other order could leave a WAL cut back to a snapshot no reader will accept as a recovery base.

Reading a sidecar re-reads the snapshot's size and CRC32 and rejects the sidecar if either disagrees. A sidecar left beside a replaced or truncated snapshot is therefore not usable.

A failure in either step is a failed snapshot, reported as such, not a warning attached to a success.

### Saving over a checkpointed snapshot

A save to a path that already holds a checkpointed snapshot replaces the file before its new sidecar exists. For a moment the old sidecar describes bytes that are gone. To cover that window, before such a save writes anything, the existing snapshot and its sidecar are hard-linked under a hidden name, `.<name>.prev<extension>` (for `nvecd.nvec`, `.nvecd.nvec.prev.nvec`). Recovery treats the preserved pair as an ordinary candidate.

<DocDiagram name="checkpoint-crash-points" alt="One save over a checkpointed snapshot in six steps, with the recovery base a crash in each gap leaves: the previous pair until the rename, the preserved .prev pair between the rename and the sidecar, then the new snapshot with a longer WAL, and finally the new snapshot with the WAL truncated." />

| Situation | Result |
|---|---|
| Crash inside the window | Recovery uses the previous generation |
| The path validates on its own again | The session removes the preserved pair |
| The save fails and the path has no valid sidecar | The preserved pair stays the recovery base until a later save succeeds |

## Snapshot file format

A snapshot is a little-endian binary file. Multi-byte integers are little-endian, strings are length-prefixed with a `uint32` byte count, and CRC32 uses the zlib polynomial.

```text
Fixed header      magic "NVEC" (4 bytes) + format version uint32
V1 header         header_size uint32
                  flags uint32
                  snapshot_timestamp uint64
                  total_file_size uint64
                  file_crc32 uint32
                  reserved_length uint32 + reserved bytes
Config section    length uint64 + crc32 uint32 + serialized configuration
Statistics        length uint64 + crc32 uint32 + snapshot statistics
                  (present only when the kWithStatistics flag is set)
Store data        store_count uint32
                  per store:
                    store name (length-prefixed string)
                    store statistics (length uint64 + crc32 uint32 + data,
                                      or a zero length when absent)
                    store data (length uint64 + crc32 uint32 + data)
```

Section lengths are `uint64`, so one section can exceed 4 GiB. Counts and string lengths stay `uint32`.

The whole-file CRC32 lives in the header, not at the end of the file. The writer fills it in like this:

1. Emit the header with the CRC32 field zeroed.
2. Write every section.
3. Seek back and record the real total size.
4. Recompute the CRC32 over the complete file, with the field still zeroed, and patch it in at its fixed offset.

### Format versions

The current format is version 3. It always writes **six** store sections, in this order: `events`, `co_occurrence`, `vectors`, `metadata`, `deleted_items`, `item_scores`. Older versions are still read:

| Version | Store sections | Section length | Events and co-occurrence | After loading |
|---|---|---|---|---|
| 1 | Three (no metadata store) or four; written before the last two sections existed | `uint32` | A ring of events; edges and popularity as plain values | Empty deleted list, no popularity scores; carried-over values cannot be retracted |
| 2 | Exactly the six, in order | `uint32` | A ring of events; edges and popularity as plain values | Carried-over values cannot be retracted |
| 3 | Exactly the six, in order | `uint64` | States, each with its decay position | Exact retraction |

The reader rejects an unknown section name and a repeated name in every version. In version 2 and 3 it also rejects a section out of order.

Loading a version 1 file starts with an empty deleted list and no popularity scores. `TOP` then counts only the events applied after the load.

A version 1 or 2 snapshot stores events as a ring of events instead of states, and its co-occurrence edges and popularity as plain values. The load folds the events into states and takes the values as they are, at the current decay position. Nothing in such a snapshot records which context added how much, so that amount cannot be taken back. Later events, `DEL` and `CTXDEL` retract only what they add after the load, and the carried-over values fade with decay. The first snapshot the server writes afterwards is version 3.

A release that predates version 3 refuses a version 3 file with `Unsupported version: 3`. To move back to such a release, restore a snapshot of version 1 or 2 taken before the upgrade.

### Section contents

| Section | Contents |
|---|---|
| `events` | `uint32` context count, then per context its name and a `uint32` state count, then per state the item ID, the score as `int32`, the timestamp as `uint64` and the decay position as `float64`. Contexts are written least recently written first and states in list order, so a load reproduces the eviction order |
| `co_occurrence` | the decay position, the floor position (contributions stamped at or below it are untracked) and the time of the newest decay, then a `uint32` row count and per row the item ID, the row's own decay position and its neighbours as an ID and a `float64`. Values are stored as they are in memory, with no decay factor applied, one direction per row |
| `deleted_items` | `uint32` count, then that many item IDs as length-prefixed strings |
| `item_scores` | the popularity base position as `float64`, then a `uint32` count and that many entries of an item ID (length-prefixed string) and its stored popularity as a little-endian `float64` |

### What a load rejects

A load checks what the sections mean, not only their checksums. Each of these fails the load:

- A repeated ID in `deleted_items`, or a repeated ID in `item_scores`.
- A popularity that is not finite or not above zero.
- A state with a score outside 0–100.
- An ID that breaks the identifier rules.
- A decay position that is not finite.
- A state, a row, the floor or the popularity base whose position is ahead of the co-occurrence index's own. Such a value would take back more than was ever added.
- A deleted ID that still has state in any other section (a state, a co-occurrence row, a vector, metadata or a popularity score). The load fails with `Deleted item '<id>' has live state`, because a snapshot that holds both contradicts itself.

After every section is in, the load applies the configured retention bounds once. A snapshot written under looser `max_neighbors_per_item` or `min_support` values than the running configuration is trimmed to the new ones. With unchanged settings nothing is removed.

### Flags

The flags word carries two bits:

| Flag | Value | Set when |
|---|---|---|
| `kWithCRC` | `0x10` | Always |
| `kWithStatistics` | `0x08` | Only when the caller supplies statistics |

Neither the server's save paths nor the fork child supplies statistics. Snapshots written by a running server therefore report `flags: 16` and `has_statistics: false`.

### Size limits

No fixed size limit applies to a file. Before allocating anything, a load checks:

- `total_file_size` against the size of the file on disk.
- Each section length against the bytes that remain.
- Each count against the smallest record it could describe.

A damaged length is therefore refused instead of becoming a huge allocation. The configuration and statistics sections are capped at 16 MiB and a single string at 256 MiB.

A load reads a section whole into memory. Starting from a very large snapshot needs temporary memory of about the size of its largest section, on top of what the loaded data then occupies.

### Integrity

`DUMP VERIFY` runs a fast check and a load runs the full one:

| Check | `DUMP VERIFY` | Load |
|---|---|---|
| The file exists and is readable | Yes | Yes |
| Magic and version | Yes | Yes |
| Length on disk equals `total_file_size` | Yes | Yes |
| Whole-file CRC32 | Yes | Yes |
| CRC32 of the config section, the statistics section, each store's statistics and each store's data | No | Yes |
| No trailing bytes inside any section | No | Yes |
| Deserializes the data | No | Yes |

`DUMP VERIFY` is cheap enough for a periodic health check. A failed load reports which section failed: the error names the config, statistics, event store, co-occurrence, vector store, metadata store, deleted items or item scores checksum specifically.

A disk that fills mid-write leaves a truncated snapshot, and both size validation and CRC32 verification catch a truncated file. In practice such a file never appears under its final name, because the rename into place is atomic.

## The write-ahead log

The WAL recovers the mutations that happened after the last snapshot.

::: warning The WAL is off by default
It is disabled by default (`wal.enabled: false`); without it, a restart recovers exactly the last snapshot and everything after it is lost.
:::

<DocDiagram name="wal-lifecycle" alt="A write handler appends its record to the WAL before applying it to the stores, and fsync follows the configured policy. A new segment starts when the current one would exceed the size limit, and a snapshot checkpoint truncates the segments it covers." />

Segments are files named `wal-NNNNNN.log` in `wal.dir`. Each starts with an 8-byte header (magic `NWAL` plus a version) and then carries records of the form:

```text
[body_length uint32] [crc32 uint32] [sequence uint64] [timestamp_us uint64] [op uint8] [payload]
```

Sequence numbers are contiguous across segments; replay treats a gap as corruption.

The record kinds written are:

- An event. `ADD` and `SET` share one kind; `DEL` has its own.
- A vector set.
- A vector delete.
- A metadata set.
- An item delete.
- A context delete.
- A co-occurrence maintenance record. It carries a decay factor and the Unix time the decay is scheduled at. That time lets a restart continue the decay schedule instead of restarting it. A maintenance record whose factor is 1 only stamps that time and decays nothing.

### Ordering

**The record is appended before the in-memory mutation, not after.** A write handler validates the command, appends the record, and only then applies it to the stores.

A refused append propagates as an error, so a client never receives `OK` for a write the log would not accept. The server also latches a fail-stop state, because a WAL that cannot accept a record can no longer describe what the server did. Until a restart, `EVENT`, `VECSET`, `VECDEL`, `METASET`, `ITEMDEL` and `CTXDEL` are refused on both surfaces:

| Surface | Refusal |
|---|---|
| TCP | `ERROR PERSISTENCE Writes are refused until restart` |
| HTTP | `503`, no `Retry-After`, body `{"code":"PERSISTENCE","error":"Writes are refused until restart"}` |

The WAL error detail goes to the `wal_append_failed` log line only. The latch is separate from the lock-mode snapshot flag, so a save finishing does not clear it.

Some writes are applied as a no-op and write no record:

- An event that the deduplication window rejects.
- An event that would leave its context's state unchanged.
- An event for an item that `ITEMDEL` deleted.
- A `CTXDEL` for a context the server does not hold.

A `CTXDEL` for a known context is logged before it is applied, so replay performs the same removal and retraction.

Replay applies each record under the same decay position the live server had when it wrote it, so the recovered states and values equal the live ones. The one difference is an entry within rounding distance of the pruning threshold. The background sweep may or may not have removed it by the time the server stopped.

The mutation and its append run together under a serialization mutex shared by the TCP and HTTP surfaces. WAL order therefore matches dependency order across both surfaces. A `VECDEL` cannot be replayed before the `VECSET` that created the vector it removed, and a `VECSET` refused after an `ITEMDEL` never reaches the log at all.

### fsync policy

::: warning Acknowledged writes and fsync
With `wal.sync_on_write: true`, every append is passed to `fsync(2)` before the handler returns. On Linux an acknowledged write then survives a power failure when the storage honours cache flushes. On macOS `fsync` does not flush the drive's own cache, and nvecd does not use `F_FULLFSYNC`. Otherwise a background thread fsyncs at most every `wal.sync_interval_ms` milliseconds. That is cheaper, but a power failure loses the writes acknowledged since the last fsync: about one interval plus the time the fsync itself takes.
:::

| `sync_on_write` | `sync_interval_ms` | When an append is fsynced |
|---|---|---|
| `true` | any | Before the handler returns |
| `false` | above 0 | By a background thread, at most every `sync_interval_ms` milliseconds |
| `false` | `0` | Before the handler returns. Nobody would perform the fsync otherwise, so the server promotes this combination to per-append fsync when it opens the log |

Per-append fsync has no group commit. Every write takes the server-wide write gate and is fsynced inside it, so writes from all clients and from both the TCP and HTTP surfaces are fsynced one at a time. Each event in an HTTP `POST /events` batch is its own append. With `sync_on_write`, write throughput is therefore bounded by about one write per fsync of the device.

A short or failed write closes the current segment and refuses further appends to it. Recovery repairs only a torn tail:

| Damage found at startup | What recovery does |
|---|---|
| A record header or body cut short by the end of the newest segment | Cuts it off, fsyncs the cut, and continues replay |
| A torn record in any other segment | Stops startup |
| A length prefix outside the valid range | Stops startup |
| A CRC mismatch anywhere | Stops startup |

A record appended after a short write would therefore either be cut off with the torn one or make the server fail to start.

### Rotation and truncation

A new segment is started when the current one would exceed `wal.max_file_size_bytes` (64 MiB by default). Segment numbers are six digits wide; the reader matches that fixed width only.

A crash between creating a new segment and writing its 8-byte header leaves the newest segment with a partial header. It holds no record, so opening the log removes it. A short header in any other segment, or a complete header with the wrong magic or version, stops startup.

Two things reclaim WAL space: truncation, which runs as part of the snapshot durability handshake (`DUMP SAVE`, a scheduled snapshot, `DUMP LOAD`), and a replica's full sync. A deployment that enables the WAL and takes no snapshot accumulates segments without bound. When `wal.enabled` is true and `snapshot.interval_sec` is 0, the server logs the warning `wal_without_snapshots` once at startup, on a primary and a replica alike.

### Omitting vector bodies

`wal.include_vectors: false` omits the vector payload. A `VECSET` then writes no record. The exception is a `VECSET` that carries metadata (the HTTP `/vecset` form): that metadata is logged as the equivalent `METASET` record. Operators choose this setting when snapshots are their intended durability boundary for vector data and the log only needs to carry events and metadata.

The consequence is direct: **a vector written while that setting was off cannot be recovered from the WAL.** Only a snapshot taken after the write holds it.

Replay tolerates the resulting gap narrowly. It also skips records that validation added after they were logged now rejects. Each record type is handled as follows:

| Record during replay | Outcome |
|---|---|
| `VECDEL` whose subject vector is missing | Skipped and counted. A deliberate absence, not corruption |
| `METASET` with no vector for its item | Replays. A `METASET` no longer depends on a vector |
| `ITEMDEL` | Never skipped |
| `VECSET` whose item ID would break the line protocol (empty, or carrying whitespace or a control byte) | Skipped and counted |
| `VECSET` whose components the store refuses | Skipped and counted |
| Legacy text `METASET` whose pairs used a comparison or `in(...)` | Skipped and counted. The `METASET` grammar now rejects such pairs instead of storing one value |
| Other text `METASET` written by release 0.7.0 or earlier | Replays with the pair syntax it was written with (below) |
| Any other operation, or any other failure: a CRC mismatch, a truncation anywhere but the end of the newest segment, a decode failure, a dimension mismatch | Stops recovery |

A legacy text `METASET` record replays under its original pair syntax:

- A value is read literally, so a `"` is an ordinary byte.
- An empty pair is skipped.
- A repeated key keeps its last value.
- A record left with no pair is skipped and counted.

`INFO` reports the running total of skipped records as `wal_replay_records_skipped`, so the size of the gap survives log rotation.

## Restart recovery

<DocDiagram name="recovery" alt="With the WAL enabled, startup runs five steps. The server selects and loads the newest snapshot whose checkpoint sidecar validates, opens the WAL and recovers its sequence, not below the checkpoint, and replays only the records after the checkpoint. Only then is the WAL handed to the write handlers and the fork writer, so no record is applied twice or appended a second time. Finally the ANN index is rebuilt from the restored store and the server starts serving. With wal.enabled false, the newest valid snapshot is loaded and nothing is replayed." />

Before recovery, the server creates any missing directory it needs, parents included, each with mode `0700`: `snapshot.dir` always, and `wal.dir` when the WAL is enabled. A directory it cannot create or write to aborts startup with `Error: snapshot.dir <path>: <reason>` (or `wal.dir`) and exit status 1.

With the WAL enabled, startup runs this sequence, and the order is load-bearing.

1. **Select a snapshot.** The server lists regular files in `snapshot.dir` whose extension is `.nvec` or `.dmp` and which have a `.walseq` sidecar beside them, newest modification time first. For each candidate it validates the sidecar, then deserializes the snapshot into a staged set of stores and publishes them only on success. The first candidate that survives both wins.
2. **Open the WAL.** Opening scans the segment directory, discards header-only segments left by a previous run that appended nothing, recovers the current sequence, and starts a fresh segment. The recovered sequence is never lower than the loaded snapshot's checkpoint. A log that truncation and idle restarts emptied therefore does not hand out sequence numbers the snapshot already covers. A log whose last record lies below the checkpoint contradicts the snapshot, and startup fails.
3. **Replay.** Records strictly after the checkpointed sequence are re-applied. The floor is the sidecar's sequence plus one, or one when no snapshot was loaded. When the log holds records past the floor but not the floor itself, startup fails rather than replaying a partial tail. That is the state after truncation against a snapshot that is no longer there. Each record goes through the same write path live traffic uses, so recovery reconstructs exactly the state the original command produced.
4. **Publish the WAL.** Only now do the write handlers and the fork writer receive the WAL pointer. Until this moment it is null, which keeps replay from appending every replayed record a second time.

The ANN index is rebuilt from the restored vector store afterwards. Both the snapshot load and the replay fill the store directly rather than through the incremental add path, so the index would otherwise be empty or hold only the replayed tail.

### Snapshots without a usable sidecar

A sidecar tells recovery where replay should begin. A snapshot **without** one is not a candidate while any snapshot with a sidecar exists. A **stale** sidecar is one whose recorded size or CRC32 does not match the snapshot beside it. The remaining cases:

| Situation (WAL enabled) | What startup does |
|---|---|
| A candidate has a stale sidecar | Rejects it with a warning and moves to the next-newest candidate |
| Candidates exist and every one of them fails | Fails, rather than silently starting on empty stores |
| The directory holds no candidate at all | Starts empty |
| No snapshot has a sidecar, and the WAL holds no records | Loads the newest valid snapshot, gives it a sidecar with checkpoint 0, and replays from sequence 1 |
| No snapshot has a sidecar, and the WAL holds records | Fails with `snapshot <file> has no WAL checkpoint and wal.dir <dir> holds records; move one of them aside`. The server cannot tell which records the snapshot already contains |

In the last case, move the snapshot or the WAL segments out of the way to proceed.

With the WAL disabled, the same candidate scan runs without the sidecar requirement, the newest valid snapshot is loaded, and nothing is replayed.

### The durability window

What survives depends on the configuration and on whether only the process stopped or the machine lost power. Each record is written to the log file as it is appended, so after a process crash the operating system still holds it; only a power loss reaches what has not been fsynced.

| Configuration | After a process crash | After a power loss |
|---|---|---|
| WAL enabled, `sync_on_write` set | Everything acknowledged | Everything the platform's `fsync` made durable (see [fsync policy](#fsync-policy)) |
| WAL enabled, batched fsync | Everything acknowledged | Everything except about the last `sync_interval_ms` plus the time one fsync takes |
| WAL disabled | Everything up to the last completed snapshot | Everything up to the last completed snapshot |

With `wal.include_vectors: false`, `VECSET` is not logged, so both WAL rows also lose the vectors written since the last completed snapshot.

## The DUMP commands

[Protocol](/docs/protocol) carries the exhaustive argument syntax. This section says what each subcommand is for.

### DUMP SAVE

`DUMP SAVE [path]` writes a snapshot. With no argument it uses `snapshot.default_filename`, which goes through the same path validation as a client-supplied name. The name must end in `.nvec` or `.dmp`, the extensions startup recovery scans for. Any other name is refused before a file is written, so no save can checkpoint the WAL against a file recovery would skip.

When the reply comes back depends on the mode:

| Mode | Reply | Sent |
|---|---|---|
| `fork` | `OK DUMP_SAVE_STARTED <path>` | As soon as the child exists |
| `lock` | `OK DUMP_SAVED <path>` | After the whole handshake has completed |

```bash
nvecd-cli DUMP SAVE backup.nvec
```

```nvecd
OK DUMP_SAVE_STARTED /var/lib/nvecd/snapshots/backup.nvec
```

In lock mode the same command answers `OK DUMP_SAVED /var/lib/nvecd/snapshots/backup.nvec`.

A fork-mode save is finished when `DUMP STATUS` reports `completed` for the path that was requested. Over HTTP, poll `GET /dump/status` after a `POST /dump/save` that answered `"completed":false`. Then read `file_size`; `failed` carries the reason. Only after that is the file safe to copy or verify. `INFO` shows the same figures as `snapshot_last_size_bytes` and `snapshot_last_duration_ms`.

One snapshot session runs at a time. A session is a lock-mode save, a load, or a background save from its capture until its durability handshake has finished.

- A `DUMP SAVE` or `DUMP LOAD` that arrives while another session is running is refused, not queued, with `ERROR SNAPSHOT_BUSY Another snapshot is already in progress`, whichever operation is running.
- The `snapshot_refused` log line is the only place that names the session holding the slot. `requested` is the refused operation (`save`, `load` or `cleanup`), `reason` names the running session (listed under [Log reasons](/docs/configuration#log-reasons)), and `child_pid` is the background save's child while one exists.
- A retention cleanup that finds the slot taken is retried on every scheduler tick until it runs. Each refused attempt is logged the same way, with `requested` set to `cleanup`.
- Once shutdown has begun, both commands are refused with `ERROR SHUTDOWN Server is shutting down`.

### DUMP LOAD

`DUMP LOAD <path>` replaces the live state with a snapshot:

1. The file is deserialized into staged stores first, so a corrupt or semantically invalid snapshot can only damage those.
2. The live stores are swapped in under exclusive gates.
3. The ANN index is rebuilt and the query cache is cleared.

With a WAL configured, a load is treated as a deliberate rollback. The loaded snapshot becomes the newest recovery base and the pre-load WAL tail is discarded, so a later restart does not replay the mutations the operator just rolled back. Because the loaded file becomes the recovery base, its name must end in `.nvec` or `.dmp` when a WAL is configured. Without a WAL any name loads.

A load is refused while a background fork save is still writing, since that save would finish later and outrank the loaded snapshot.

If any durability step of a load fails after publication, the server latches the same fail-stop state and keeps refusing commands as loading. It needs a restart: it will not resume serving on a state whose recovery base is uncertain.

### DUMP VERIFY

`DUMP VERIFY <path>` runs the integrity check described under [Integrity](#integrity) without loading anything.

### DUMP INFO

`DUMP INFO <path>` reports the header without reading store data:

```bash
nvecd-cli DUMP INFO backup.nvec
```

For a snapshot of a server that holds one four-dimensional vector and one event (`VECSET item1 0.1 0.2 0.3 0.4`, then `EVENT user_alice ADD item1 100`), the header reads:

```nvecd
OK DUMP_INFO /var/lib/nvecd/snapshots/backup.nvec
version: 3
stores: 6
flags: 16
file_size: 465
timestamp: 1795872917
has_statistics: false
END
```

### DUMP STATUS

`DUMP STATUS` reports the state of the fork writer. It has four states, and all but `idle` carry extra fields:

| Status | Fields |
|---|---|
| `idle` | none |
| `in_progress` | `filepath`, `pid`, `start_time` |
| `completed` | `filepath`, `start_time`, `end_time`, `file_size` |
| `failed` | `filepath`, `start_time`, `end_time`, `error` |

```nvecd
OK DUMP_STATUS
status: completed
filepath: /var/lib/nvecd/snapshots/backup.nvec
start_time: 1767225600
end_time: 1767225601
file_size: 465
END
```

`file_size` is the size in bytes of the published file. `completed` and `failed` describe the last snapshot, not a current one, and persist until the next save starts.

Issuing `DUMP STATUS` also publishes a finished background snapshot's outcome. On a server with no snapshot scheduler running, that is how the writer leaves `in_progress`.

<DocDiagram name="dump-save-lifecycle" alt="DUMP STATUS moves from idle to in_progress when a save starts: the child writes, the session thread reaps it and runs the handshake, and the outcome waits until a scheduler tick, DUMP STATUS or the next DUMP SAVE publishes it as completed or failed. DUMP SAVE and DUMP LOAD get SNAPSHOT_BUSY meanwhile." />

## Automated snapshots

```yaml
snapshot:
  dir: "/var/lib/nvecd/snapshots"
  default_filename: "nvecd.nvec"
  interval_sec: 3600
  retain: 3
  mode: "fork"
```

`interval_sec` is `0` by default, which disables the scheduler entirely. When it is positive, a background thread starts a fork snapshot every interval, named `auto_YYYYMMDD_HHMMSS.nvec`.

`retain` bounds the number of automatic snapshots kept:

- Retention matches `auto_*.nvec` only and sorts by modification time. A snapshot written by `DUMP SAVE` under any other name is never deleted.
- A pruned snapshot's `.walseq` sidecar is removed with it, sidecar first, so no orphaned sidecar accumulates.
- Cleanup runs after a fork child has been reaped, not while one is in flight. A newly started snapshot therefore cannot appear after the file count was taken and leave `retain + 1` files behind.

Each scheduler tick also publishes the outcome of a finished background snapshot, which moves the writer out of `in_progress`. The tick is one of three publishers: `DUMP STATUS` and the next `DUMP SAVE` publish a finished outcome too, so a `DUMP SAVE` never waits for a tick. The durability handshake itself waits for none of them; the session's own thread has already run it.

### Decay maintenance without a WAL

With the WAL enabled, a decay is a WAL record and no maintenance snapshot is written. With the WAL disabled, every co-occurrence decay (`events.decay_interval_sec`, hourly by default) is followed by a fork snapshot to `maintenance.nvec` in `snapshot.dir`, whether or not the snapshot scheduler is enabled.

- A time stamp without a decay takes no snapshot. The decay scheduler records such a stamp the first time it runs on an index that has never decayed.
- Writes are excluded only across the capture and `fork()`, as for any fork snapshot.
- When `maintenance.nvec` is the newest snapshot, restart selects it by the ordinary rules, so decayed or pruned pairs do not come back.
- If the snapshot cannot start because another save is running, or its child fails, the failure is logged and the server stays writable. The decayed scores already in memory reach disk with the next snapshot.

The time of the newest decay is part of the index state. A snapshot stores it and a WAL record carries it. After a restart the scheduler computes how many intervals were missed and applies them at once, as described in [events-and-co-occurrence.md](/docs/events-and-co-occurrence#decay). When the system clock is behind the stored time, or more than 366 days ahead of it, the scheduler logs `decay_clock_untrusted` and decays nothing until the clock is sane.

Temporary files left by a writer whose process no longer exists are reclaimed at startup and on every retention pass. A temporary is named `.<snapshot name>.tmp.<pid>.<n>` and only the process that created it can publish it, so one whose owner is gone can never complete.

## File permissions and path restrictions

| Created item | Mode |
|---|---|
| Snapshot temporary files, WAL segments, checkpoint sidecars | `0600` |
| Directories the server creates for `snapshot.dir` and `wal.dir`, parents included | `0700` |
| An existing directory | Not changed |

Before writing, the server validates the parent directory:

- It must be owned by the server's effective user.
- It must not be writable by group or others.
- No ancestor directory may be group- or world-writable without the sticky bit.

Once validated, the directory is held open as a descriptor. Every later operation (creating the temporary, renaming it into place, fsyncing) is performed relative to that descriptor, so replacing a directory in the path after validation cannot redirect the write.

A path supplied to any `DUMP` subcommand is checked as follows:

- A path that contains `..` anywhere is rejected outright.
- After canonicalization it must resolve inside `snapshot.dir`.
- A name that will become a recovery base (every `DUMP SAVE`, and `DUMP LOAD` with a WAL configured) must also end in `.nvec` or `.dmp`.

The same validation applies to `snapshot.default_filename`, because that value comes from a configuration file rather than from the code. A configured name that escapes the snapshot directory is refused rather than resolved against it.

## Backups and copying state between machines

A replica kept current by [Replication](/docs/replication) copies state continuously. To move a dataset to a machine that is not a replica, or to keep a copy outside the replica set, script it from outside:

```bash
nvecd-cli -h source-host DUMP SAVE transfer.nvec
scp source-host:/var/lib/nvecd/snapshots/transfer.nvec \
    target-host:/var/lib/nvecd/snapshots/
nvecd-cli -h target-host DUMP VERIFY transfer.nvec
nvecd-cli -h target-host DUMP LOAD transfer.nvec
```

Copy only the snapshot file. The `.walseq` sidecar is bound to the WAL of the machine that wrote it and means nothing on another. `DUMP LOAD` writes the destination's own sidecar as part of its handshake.

In fork mode `DUMP SAVE` returns before the snapshot is published. The snapshot is written to a temporary file and renamed into place only on success. A script that copies immediately finds no file at that path, or an earlier snapshot of the same name. Poll `DUMP STATUS` until it reports `completed` for that path, or run `DUMP VERIFY` on the destination before loading. Run `DUMP VERIFY` in any case: it is the only check that the transfer itself was clean.

For a backup, copying a completed snapshot file is sufficient: it is a self-contained image whose integrity is verifiable offline. The WAL is not a backup artifact. It is truncated against each snapshot and describes only the interval since the last one.

### Restoring after ITEMDEL

The deleted list lives in the snapshot. Restoring a snapshot taken before an `ITEMDEL` therefore brings the item back with everything it had at that time. With a WAL configured, `DUMP LOAD` also discards the WAL tail that held the delete. Restart recovery is not affected: it replays the `ITEMDEL` records written after the snapshot it loads.

After restoring an older snapshot, the application re-issues its deletions. `ITEMDEL` succeeds for an ID that is already deleted and for one nvecd has never seen, so re-sending the application's whole deletion list is safe.

### Upgrading from a release without ITEMDEL

Take a `DUMP SAVE` before stopping the old server, and let the new one start from that snapshot.

In a release without `ITEMDEL`, `VECDEL` also removed the item's metadata. Now `VECDEL` removes only the vector. A WAL written by the older release still holds its `VECDEL` records, and replaying them on the new server keeps the metadata those deletes had removed. A snapshot taken just before the upgrade truncates the WAL, so no such record is replayed.

The older snapshot itself loads as version 1, as described under [Snapshot file format](#snapshot-file-format). The first snapshot the new server writes is version 3, which the older release cannot read.

### Upgrading to snapshot format version 3

Take a `DUMP SAVE` before stopping the old server and let the new one start from that snapshot. With a WAL, the snapshot also truncates the log, so no record in the old form is replayed.

- A release that predates version 3 cannot read a version 3 file and refuses it with `Unsupported version: 3`. The first snapshot or maintenance snapshot the new server writes is version 3, so keep the last older snapshot if a rollback may be needed.
- The WAL records of the new release, the context delete and the maintenance record with its decay time, are not understood by an older release. A WAL written by an older release replays on the new one, but its events are applied with the current rules: a repeated `ADD` saturates at 100, and `SET` and `DEL` act on states.
- Repeated `ADD` and `SET` events no longer behave as before. An `ADD` of an item the context already holds is added to its score up to 100, a repeated `SET` changes nothing, and a `DEL` takes the item's contribution back. Scores built from the same event stream therefore differ from those of an older release.
- Data loaded from an older snapshot keeps its values, and they decay as usual, but a later `DEL` or `CTXDEL` cannot take them back, as described under [Snapshot file format](#snapshot-file-format). To get exact retraction for all data, load the events into an empty data directory again.
- `events.context_buffer_size` counts items rather than events and `events.dedup_cache_size` sizes the `ADD` window only. The `ADD` window is not primed from a snapshot after a restart.

## See also

- [Replication](/docs/replication) - streaming the WAL to replicas that apply the same records
- [Protocol](/docs/protocol) - the exhaustive argument syntax of the DUMP commands
- [Configuration](/docs/configuration) - the snapshot, wal and events settings
- [Events and co-occurrence](/docs/events-and-co-occurrence) - the decay schedule that snapshots and WAL records carry
