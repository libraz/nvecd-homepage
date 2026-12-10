---
title: "TCP Protocol Reference - nvecd Text Commands"
description: "nvecd TCP text protocol reference: framing, AUTH, the EVENT, VECSET, SIM, SIMV, REC and TOP commands, the filter grammar, error replies, and nvecd-cli."
---

# TCP protocol

nvecd serves a line-delimited text protocol on its TCP port and, when configured, on a Unix domain socket. This page is the reference for every command: its arity, its option tokens, the exact bytes the server sends back, and the privilege it requires.

## Connecting

The TCP listener binds `api.tcp.bind` (default `127.0.0.1`) on `api.tcp.port` (default `11017`).

`api.tcp.enabled: false` removes the listener. Clients then connect through the Unix socket or the HTTP server. The configuration is rejected when TCP, HTTP and the Unix socket are all disabled.

`network.allow_cidrs` decides which peers may connect over TCP:

- A peer whose address does not match it is sent `ERROR NOPERM Access denied by network.allow_cidrs` once and disconnected.
- An empty `network.allow_cidrs` denies every address, so a reachable deployment lists at least one CIDR.
- An empty list is logged once at startup as the warning `network_acl_empty`. The refusal lines it causes are logged with the reason `allow_cidrs_empty`.

See [Configuration](/docs/configuration).

Any line-oriented client works. With `nc`:

```bash
$ printf 'VECSET item1 0.1 0.2 0.3 0.4\nSIM item1 5 mode=vectors\n' | nc 127.0.0.1 11017
OK VECSET
OK RESULTS 1
item2 0.9940
END
```

With `telnet`, for an interactive session:

```bash
$ telnet 127.0.0.1 11017
Trying 127.0.0.1...
Connected to localhost.
Escape character is '^]'.
INFO
OK INFO
...
END
```

The server sends no banner on connect; the first bytes a client receives are the response to its first command.

When `api.unix_socket.path` is set, the same protocol is served on that socket. The socket differs from the TCP listener in three ways:

- It skips the CIDR check entirely. Filesystem permissions on the socket file are the access control.
- Per-IP connection limits do not apply to it.
- Rate limiting does not apply to it.

```bash
$ printf 'INFO\n' | nc -U /var/run/nvecd.sock
```

The shipped [client library](/docs/client-library) and `nvecd-cli` speak this protocol; both are described below.

## Framing

A request is one line terminated by `\n` or `\r\n`. A command cannot span lines. An embedded newline or an embedded NUL byte is rejected rather than silently truncated.

Several commands may be pipelined into one write. The server answers them in order.

A response is a sequence of CRLF-terminated lines with exactly one trailing CRLF. Handler bodies that build their text with bare `\n` are normalised before the bytes leave the socket, so a client may split on `\r\n` unconditionally.

Case sensitivity depends on what the token names:

- Option names, boolean spellings and enum values (`mode=`, `fusion_method=`, `events_norm=`) are ASCII case-insensitive, so `MODE=EVENTS` and `explain=On` are accepted.
- Item IDs, context IDs, metadata keys and values, and filter fields and values are case-sensitive.

An error text echoes a rejected value as the client spelled it: `MODE=Vectorz` is answered `Invalid mode value: Vectorz (must be events, vectors or fusion)`. See [Quoting](#quoting) for the three places a value may be double-quoted.

A request the server cannot take in is refused before it reaches a handler:

| Condition | Reply | Counted in |
|---|---|---|
| A request longer than `performance.max_query_bytes` (default 1 MiB) | `ERROR TOOLARGE Request too large` | `failed_commands`, `requests_refused_buffer_limit` |
| An unterminated line that grows past that limit; the reply is sent at once, without waiting for a newline | `ERROR TOOLARGE Request too large (no newline detected)` | `failed_commands`, `requests_refused_buffer_limit` |
| A connection that exhausts the reactor's process-wide buffer budget, `performance.reactor_max_total_buffered_bytes` | `ERROR TOOLARGE Request too large` | `failed_commands`, `requests_refused_buffer_limit` |
| The worker pool cannot accept the request for processing | `ERROR SERVER_BUSY Worker pool is saturated` | `failed_commands`, `requests_refused_busy`; also logged as `request_rejected_busy` |

Each of these closes the connection once the reply has been flushed. `failed_commands` counts the refusal under the group its verb names. [Performance](/docs/performance#info) describes how often a refusal is logged.

A reply that does not fit the 16 MiB per-connection response buffer or the reactor budget is dropped. The connection is closed once its earlier replies are flushed and is counted once in `connections_closed_response_buffer_limit`. A too-large or saturated-pool refusal whose own reply does not fit either is counted in both.

A response is framed by its first line alone. A reply whose first line is listed below continues up to the first line that is exactly `END`; a line that only begins with `END`, such as the result row `END 0.5` for an item named `END`, does not end it.

| First line | Body, then `END` | Used by |
|---|---|---|
| `OK RESULTS <n>` | `<n>` lines of `<id> <score>`, then any `# EXPLAIN`, `# EXPLORE` and `# DEBUG` block | `SIM`, `SIMV`, `REC`, `TOP` |
| `OK VARIABLES <n>` | `<n>` lines of `<name>: <value> (mutable\|immutable)` | `GET`, `SHOW VARIABLES` |
| `OK CTXGET <n>` | `<n>` lines of `<id> <score> <timestamp>` | `CTXGET` |
| `OK CACHE_STATS` | `key: value` lines | `CACHE STATS` |
| `OK INFO` | sections of `key: value` lines | `INFO` |
| `OK DUMP_INFO <filepath>` | `key: value` lines | `DUMP INFO` |
| `OK DUMP_STATUS` | `key: value` lines | `DUMP STATUS` |
| `OK REPLICATION_STATUS` | `key: value` lines | `REPLICATION STATUS` |
| `+OK` | help text, configuration or verification result | `CONFIG HELP`, `CONFIG SHOW`, `CONFIG VERIFY` |

Every other reply is exactly one line:

| Line | Used by |
|---|---|
| `OK EVENT`, `OK VECSET`, `OK VECDEL`, `OK METASET`, `OK ITEMDEL`, `OK CTXDEL` | writes |
| `OK SET` | `SET` |
| `OK AUTH`, `OK AUTH no_password_required` | `AUTH` |
| `OK DEBUG_ON`, `OK DEBUG_OFF` | `DEBUG` |
| `OK CACHE_CLEARED`, `OK CACHE_ENABLED`, `OK CACHE_DISABLED` | `CACHE CLEAR`, `CACHE ENABLE`, `CACHE DISABLE` |
| `OK DUMP_SAVED <filepath>`, `OK DUMP_SAVE_STARTED <filepath>`, `OK DUMP_LOADED <filepath>`, `OK DUMP_VERIFIED <filepath>` | `DUMP SAVE`, `DUMP LOAD`, `DUMP VERIFY` |
| `OK REPLICATION_FOLLOWING ...`, `OK REPLICATION_PROMOTED ...`, `OK REPLICATION_HANDED_OVER ...` | `REPLICATION FOLLOW`, `REPLICATION PROMOTE`, `REPLICATION HANDOVER` |
| `ERROR <TOKEN> <text>` | any failure |

A client therefore needs neither the command it sent nor the connection's `DEBUG` state to find the end of a reply.

Scores are rendered with exactly four decimal places (`0.9940`). The HTTP surface rounds to the same precision, so the two surfaces report the same number for the same query.

## Authentication and privileges

Every command carries one of three privilege levels: read, write or admin.

| `security.requirepass` | Unauthenticated connection | After `AUTH` succeeds |
|---|---|---|
| empty | all three levels are open | all three levels are open |
| set | read commands only; write and admin commands are refused with `ERROR NOAUTH Authentication required` | all three levels are open |

| Privilege | Commands |
|---|---|
| Read | `SIM`, `SIMV`, `REC`, `TOP`, `CTXGET`, `INFO`, `CONFIG HELP`, `CONFIG SHOW`, `CACHE STATS`, `DEBUG ON`, `DEBUG OFF`, `GET`, `SHOW VARIABLES`, `REPLICATION STATUS` |
| Write | `EVENT`, `VECSET`, `VECDEL`, `METASET`, `ITEMDEL`, `CTXDEL`, `SET`, `CACHE CLEAR`, `CACHE ENABLE`, `CACHE DISABLE` |
| Admin | `DUMP SAVE`, `DUMP LOAD`, `DUMP VERIFY`, `DUMP INFO`, `DUMP STATUS`, `CONFIG VERIFY`, `REPLICATION FOLLOW`, `REPLICATION PROMOTE`, `REPLICATION HANDOVER` |

`CTXGET` is a read command, so it is served without `AUTH` even when `security.requirepass` is set. The contexts it returns are as readable as the results of `REC`, which names the same states in `explain=on`.

Authentication is per connection. It is not carried across reconnects.

`NOAUTH` and `WRONGPASS` refusals are logged as `request_rejected_auth` with their token in `code`. [Performance](/docs/performance#info) describes how often a refusal is logged.

### `AUTH <password>`

Authenticates the connection so that write and admin commands are accepted when `security.requirepass` is set. Send it once after connecting.

```nvecd
AUTH <password>
```

The password is every byte after the single space or tab that ends the `AUTH` keyword. Blanks before the keyword are ignored. The password is taken as opaque bytes: it is not trimmed, split or upper-cased, so a password containing spaces authenticates as configured. Comparison is constant-time.

```nvecd
> AUTH s3cret
OK AUTH

> AUTH wrong
ERROR WRONGPASS Invalid password
```

On a server with no password configured, `AUTH` succeeds and says so:

```nvecd
> AUTH anything
OK AUTH no_password_required
```

## Write commands

Every command in this group needs the write privilege.

| Command | Arguments | Reply on success |
|---|---|---|
| `EVENT` | `<ctx>`, then `ADD <id> <score>`, `SET <id> <score>` or `DEL <id>`, then an optional `timestamp=` | `OK EVENT` |
| `VECSET` | `<id>` and the vector's floats | `OK VECSET` |
| `VECDEL` | `<id>` | `OK VECDEL` |
| `METASET` | `<id>` and an optional pair token | `OK METASET` |
| `ITEMDEL` | `<id>` | `OK ITEMDEL` |
| `CTXDEL` | `<ctx>` | `OK CTXDEL` |

::: warning A missing reply is not a failure

A write whose reply never arrives, because the client timed out or the connection dropped, may still be applied. The server applies a command once it has read it and does not undo it when the reply cannot be delivered. A timeout therefore means the outcome is unknown, not that the write failed.

What to do next depends on the verb:

- `SET` or `DEL`: send it again with the same `timestamp=`. A repeat that leaves the state as it is changes nothing.
- `ADD`: a second copy is counted twice, unless the first copy is still inside `events.dedup_window_sec`, which drops the repeat. With the window at 0, or after it has passed, send a `SET` with the score you want, or read the context with `CTXGET` first.

:::

### `EVENT`

```nvecd
EVENT <ctx> ADD <id> <score> [timestamp=<epoch_sec>]
EVENT <ctx> SET <id> <score> [timestamp=<epoch_sec>]
EVENT <ctx> DEL <id> [timestamp=<epoch_sec>]
```

Applies an event to the state that context `<ctx>` holds for item `<id>`. `ADD` and `SET` take a score; `DEL` does not. The subcommand keyword is case-insensitive.

| Argument | Rule |
|---|---|
| score | an integer in the inclusive range 0–100 |
| `timestamp=` | unsigned epoch seconds, written as decimal digits only; a sign, a fraction or a value beyond 2^64−1 is rejected, the same set the HTTP surface accepts |
| `timestamp=` omitted or `0` | the server stamps the event with its own clock; a `SET` or `DEL` takes the state's timestamp instead when that is later |

All three forms answer `OK EVENT`, including a deduplicated repeat that changes nothing.

```nvecd
> EVENT user_alice ADD item1 100
OK EVENT

> EVENT user_alice SET item2 90 timestamp=1730000000
OK EVENT

> EVENT user_alice DEL item2
OK EVENT
```

A context holds one state per item, and each verb is a transition of it:

| Verb | New score of the item in the context |
|---|---|
| `ADD n` | the current score plus `n`, saturating at 100 |
| `SET n` | `n` |
| `DEL` | 0; the item stays in the context as seen, with no signal |

`events.context_buffer_size` is the number of distinct items a context keeps. A context holding that many states is full.

Some events leave the state as it is, or change only its recency. In the table, "no change" means the event is answered `OK EVENT` like a duplicate, is not written to the WAL and does not change co-occurrence or popularity.

| Event | Effect |
|---|---|
| Same score as the state, with a timestamp no later than the stored one | no change |
| A state at score 0 for a new item, in a full context that holds no state at score 0 | no change |
| `SET` or `DEL` whose timestamp is older than the item's state | no change |
| `DEL`, `SET 0` or `ADD 0` for a context that does not exist, while a nonzero `events.max_contexts` is reached | no change; it is not counted in `total_events` and creates no state, so the item appears in neither `CTXGET` nor `exclude_seen`, and replay judges it the same way |
| Same score with a newer timestamp, which includes an event without `timestamp=` against a state that is not ahead of the server's clock | updates the state's recency only |

Re-sending a `SET` or `DEL` with the same `timestamp=` is therefore idempotent. What each transition does to the co-occurrence graph and to popularity is described in [Events and co-occurrence](/docs/events-and-co-occurrence).

Both identifiers are validated:

- Neither may be empty.
- Neither may carry a byte at or below `0x20` or the `0x7F` delete byte. Such a byte in an ID lets one ingestion surface corrupt another's framing.
- Bytes at or above `0x80` are left alone, so multi-byte UTF-8 identifiers work.

A space-delimited command cannot carry either violation, so these rejections can only come from the JSON surface.

An event for an item that `ITEMDEL` deleted is answered `OK EVENT` and then dropped: nothing is stored, nothing is written to the WAL, and `INFO` counts it in `deleted_item_events_dropped` rather than in `total_events`. A late view beacon for a removed item is therefore not an error for the client that sent it.

### `VECSET`

```nvecd
VECSET <id> <f1> <f2> ... <fN>
```

Registers or replaces the vector for `<id>`. The dimension is the number of float tokens. It must match the dimension the store is already using, and the first stored vector fixes that dimension. `vectors.index_presize_dimension` only pre-sizes the ANN index. A dimension above 4096 is refused with `Vector dimension exceeds maximum of 4096`.

`<id>` follows the same identifier rule as an `EVENT` item ID. A space-delimited command cannot violate it, so a rejection is reached through the JSON surface, where it is a 400 and nothing is stored or logged.

```nvecd
> VECSET item1 0.1 0.2 0.3 0.4
OK VECSET

> VECSET item1 0.1 0.2 0.3
ERROR ARG Vector dimension mismatch: expected 4, got 3
```

An ID that `ITEMDEL` deleted cannot be registered again:

```nvecd
> VECSET removed 0.1 0.2 0.3 0.4
ERROR GONE Item is deleted: removed
```

`VECSET` over TCP takes no metadata; use `METASET` for that.

### `VECDEL`

```nvecd
VECDEL <id>
```

Removes the vector and its ANN entry. The item's metadata stays, because metadata belongs to the item, not to the vector. A later `VECSET` of the same ID finds its metadata still in place. `ITEMDEL` is the command that removes everything.

`VECDEL` is idempotent. An ID with no vector answers `OK VECDEL` as well and writes nothing to the WAL.

```nvecd
> VECDEL item2
OK VECDEL

> VECDEL nope
OK VECDEL
```

### `METASET`

```nvecd
METASET <id> [<key:value[,key:value...]>]
```

Replaces the metadata map of `<id>`. The item needs no vector. An item known only from events can carry metadata, and `filter=` and `diversify=` then apply to it on every search mode.

The pairs are one token of `key:value` or `key=value` entries separated by `,`. Each entry becomes one metadata entry. The token holds no space unless a value is [quoted](#quoting).

| Pair token | Result |
|---|---|
| none: `METASET <id>` alone | clears the item's metadata; the map is replaced with the empty set |
| an entry with a comparison operator, or an `in(...)` or `nin(...)` value | rejected rather than reduced to a stored value |
| an empty entry, as in `k:1,,j:2` | `metadata contains an empty pair` |
| a key given twice in one command | `Duplicate metadata key: <key>` |

Values are typed by their spelling:

| Value spelling | Stored as |
|---|---|
| lower-case `true` or `false` | boolean |
| a bare integer | integer |
| a finite decimal literal (optional sign, digits, optional fraction and exponent), including an integer too large for 64 bits | double |
| anything else, `nan`, `inf` and hex spellings included | string |
| a quoted value | string, always |

```nvecd
> METASET item1 category:books,price:12,active:true
OK METASET

> METASET item1 zip:"007",title:"red shoes"
OK METASET

> METASET item1
OK METASET

> METASET removed category:books
ERROR GONE Item is deleted: removed
```

Because metadata affects filtered results broadly, a successful `METASET` clears the whole query cache.

### `ITEMDEL`

```nvecd
ITEMDEL <id>
```

Permanently deletes an item from every store:

- its state in every context
- its co-occurrence row and every edge that points at it
- its popularity score
- its vector and ANN entry
- its metadata

A context that held no other item disappears with it. The ID then stays on a deleted list with no way back.

```nvecd
> ITEMDEL tripod
OK ITEMDEL
```

The reply is the same whether or not nvecd knew the ID. An unknown ID is recorded on the deleted list, so an application can delete ahead of the data. A repeated `ITEMDEL` of the same ID does nothing. The query cache is cleared only when the command actually removed something.

After the delete, each command treats the ID as follows:

| Command | Result for a deleted ID |
|---|---|
| `EVENT` | `OK EVENT`; the event is dropped and counted in `deleted_item_events_dropped` |
| `VECSET`, `METASET` | `ERROR GONE Item is deleted: <id>` |
| `VECDEL` | `OK VECDEL`, no change |
| `SIM <id>`, `REC` seeded by it | an empty result in every mode |
| `ITEMDEL` | `OK ITEMDEL`, no change |

Registration writes fail loudly because a periodic sync job that re-sends a deleted item is a bug in that job. A refused write keeps the item from coming back silently. Events are dropped quietly because they arrive late from clients that cannot know about the delete.

The stores are cleared one after another. A search running at the same moment can therefore see the item partly removed, with its states gone and its vector still present. A write cannot bring it back in between, because the ID is on the deleted list before any store is touched.

The deleted list is part of the snapshot. Loading a snapshot taken before an `ITEMDEL` brings the item back; [Persistence](/docs/persistence#restoring-after-itemdel) describes what to do about that.

### `CTXDEL`

```nvecd
CTXDEL <ctx>
```

Forgets a context. The command subtracts the contribution of every state the context holds from co-occurrence and popularity, then removes the states and the context. The context identifier follows the rules of an `EVENT` context.

```nvecd
> CTXDEL user_alice
OK CTXDEL
```

The reply is the same whether or not the server knew the context:

- An unknown context is not written to the WAL, so a repeated `CTXDEL` does nothing.
- A known context is logged to the WAL before it is applied, and the cached results of every item it held are invalidated.

`CTXDEL` is a write command. It needs the write privilege and is refused while a lock-mode save holds the stores.

What is subtracted is what the context's state table still holds. These cannot be taken back exactly:

- a state that `events.context_buffer_size` or `events.max_contexts` already dropped
- a pair trimmed by `events.max_neighbors_per_item` or `events.min_support`
- a negative signal
- a value loaded from a snapshot of an older format

[Events and co-occurrence](/docs/events-and-co-occurrence#retraction) lists them.

The cost grows with the square of the number of states in the context: about 5,000 pairs for 100 states and about 50 million at the 10,000 limit. Other writes wait while it runs.

The HTTP form is `POST /ctxdel`.

## Read commands

### `CTXGET`

```nvecd
CTXGET <ctx>
```

Returns the states a context currently holds. `CTXGET` needs the read privilege.

The first line is `OK CTXGET <n>`, followed by `n` lines of `<id> <score> <timestamp>`, then `END`. The states are ordered by the time of their last change, oldest first. A state at score 0, which is what `DEL` leaves, is listed. An unknown context answers `OK CTXGET 0` and `END`.

```nvecd
> CTXGET user_alice
OK CTXGET 2
item1 100 1730000000
item2 0 1730000100
END
```

The identifiers cannot contain a space or a newline, so a row never collides with the `END` line.

Reading changes nothing. It does not move a state in the order, is not written to the WAL, does not pass through the query cache and is not counted as an event.

The command group is `ctxget`, which `INFO` and `/metrics` report. While a snapshot load is publishing, `CTXGET` is refused with `ERROR LOADING Snapshot load in progress`, like the search commands. The HTTP form is `GET /ctxget`.

The count tells an application whether a context is full, that is, whether it holds `events.context_buffer_size` states. A full context pushes one state out on every event that stores a state for a new item. Which state goes, and whether a state at score 0 for the new item is stored at all, depends on whether the context holds a state at score 0:

| Full context | State pushed out by a new item | `DEL`, `SET 0` or `ADD 0` for a new item |
|---|---|---|
| holds a state at score 0 | the state at score 0 changed longest ago | stored like any other state |
| holds no state at score 0 | its first state, the first line of the reply | stores nothing and pushes nothing out |

## Search commands

All four search commands need the read privilege and answer with an `OK RESULTS <n>` block.

| Command | Query | Required arguments |
|---|---|---|
| `SIM` | an existing item | `<id> <top_k>` |
| `SIMV` | a query vector | `<top_k>`, then the vector's floats after every option |
| `REC` | the states of a context | `<ctx> <top_k>` |
| `TOP` | none; popularity alone | `<top_k>` |

Each command takes a different set of options. An option a command does not take is refused, as `Invalid SIM option: <t>`, `Invalid SIMV option: <t>`, `Invalid REC option: <t>` or `Invalid TOP option: <t>`; `explain=` on `SIMV` and `TOP` is refused as `explain option is not supported` instead.

| Option | `SIM` | `SIMV` | `REC` | `TOP` |
|---|---|---|---|---|
| `mode=`, `adaptive=` | yes | refused | yes | refused |
| `events_norm=`, `fusion_method=` | yes | refused | yes | refused |
| `filter=` | yes | yes | yes | yes |
| `min_score=` | yes | yes | yes | refused |
| `exclude=` | yes | yes | yes | yes |
| `diversify=` | yes | yes | yes | yes |
| `explain=` | yes | refused | yes | refused |
| `max_seeds=`, `exclude_seen=`, `explore=` | refused | refused | yes | refused |

### `SIM`

```nvecd
SIM <id> <top_k> [mode=events|vectors|fusion] [adaptive=on|off] [filter=<expr>] [min_score=<float>]
                 [exclude=<id>|<id>...] [diversify=<field>:<n>] [explain=on|off]
                 [events_norm=none|popularity] [fusion_method=linear|rrf]
```

Searches for items similar to `<id>`. A plain `SIM <id> <top_k>` runs in `fusion` mode, which blends co-occurrence and vector similarity; `mode=` selects one source alone. The reply is an `OK RESULTS <n>` block of `<id> <score>` rows.

```nvecd
> SIM item1 5 mode=vectors
OK RESULTS 1
item2 0.9940
END

> SIM item1 5 mode=fusion adaptive=on min_score=0.5
OK RESULTS 1
item2 0.9947
END
```

`top_k` is a positive integer and must not exceed `similarity.max_top_k`. Options may appear in any order after `top_k`. An unrecognised token is rejected rather than ignored.

| Option | Values | Default |
|---|---|---|
| `mode=` | `events`, `vectors`, `fusion` | `fusion` |
| `adaptive=` | a boolean spelling | server's `similarity.adaptive_fusion` |
| `filter=` | a filter expression (see below) | no filter |
| `min_score=` | any finite float | no cut |
| `exclude=` | item IDs separated by `\|` | nothing excluded |
| `diversify=` | `<field>:<n>` | no cap |
| `explain=` | a boolean spelling | `off` |
| `events_norm=` | `none`, `popularity` | `none` |
| `fusion_method=` | `linear`, `rrf` | `linear` |

A boolean option takes any of `true`, `false`, `on`, `off`, `yes`, `no`, `1` and `0`, in any ASCII case. Anything else is `Invalid <name> value: <v> (must be true, false, on, off, yes, no, 1 or 0)`.

An option given more than once is `Duplicate SIM option: <name>`, with the name in lower case, such as `Duplicate SIM option: exclude`. `SIMV`, `REC` and `TOP` name themselves the same way.

`min_score=` is applied after the search, so it trims the result set rather than widening it. Without it no row is cut, so rows with a negative score are returned. `min_score=0` keeps rows with a score of 0 or more.

`events_norm=popularity` divides each co-occurrence score by the popularity of the two items it joins, before candidates are ranked. An item that co-occurs with everything then no longer outranks a specific neighbour by volume alone. [Events and co-occurrence](/docs/events-and-co-occurrence) gives the formula. It changes the `events` mode and the events side of `fusion`.

`fusion_method=rrf` blends the two lists by rank instead of by normalized score, as described in [Fusion](/docs/fusion). It changes `mode=fusion` only.

An option the request's effective mode ignores is a syntax error. The effective mode is the mode the search runs in, so an omitted `mode=` counts as `fusion`. When several options fail, the first is reported, in the order `adaptive=`, `events_norm=`, `fusion_method=`:

| Option given | Refused when the effective mode is | Text |
|---|---|---|
| `adaptive=` | `events` or `vectors` | `adaptive= applies only to mode=fusion` |
| `events_norm=` | `vectors` | `events_norm= applies only to mode=events or mode=fusion` |
| `fusion_method=` | `events` or `vectors` | `fusion_method= applies only to mode=fusion` |

`mode=events events_norm=popularity` and `mode=fusion fusion_method=rrf` are valid. `mode=events fusion_method=rrf` and `mode=vectors adaptive=on` are not. `SIMV` and `TOP` refuse both options as `Invalid SIMV option: <t>` and `Invalid TOP option: <t>`. `SIM` refuses `explore=` as `Invalid SIM option: <t>`.

`candidate_limit=` is recognised and explicitly refused, so a client using it fails loudly instead of getting an unbounded answer:

```nvecd
> SIM item1 5 candidate_limit=100
ERROR SYNTAX candidate_limit option is not supported
```

Any other unknown token is a syntax error:

```nvecd
> SIM item1 5 bogus=1
ERROR SYNTAX Invalid SIM option: bogus=1

> SIM item1 5 mode=events fusion_method=rrf
ERROR SYNTAX fusion_method= applies only to mode=fusion

> SIM item1 5 exclude=a exclude=b
ERROR SYNTAX Duplicate SIM option: exclude
```

An ID with no vector and no co-occurrence neighbours, including one nvecd has never seen or one that was deleted, answers `OK RESULTS 0` in every mode instead of an error:

```nvecd
> SIM nosuch 5
OK RESULTS 0
END
```

How a mode treats an ID without a vector:

| Mode | ID without a vector |
|---|---|
| `mode=events` | does not matter; this mode never consults the vector store |
| `mode=vectors` | the search needs a vector for the ID |
| `mode=fusion` | ranks the co-occurrence candidates alone |

The HTTP routes take the same choice as `mode` and answer `200` with an empty `results` array.

The three modes are described in [Vector search](/docs/vector-search) and [Fusion search](/docs/fusion).

### `SIMV`

```nvecd
SIMV <top_k> [filter=<expr>] [min_score=<float>] [exclude=<id>|<id>...] [diversify=<field>:<n>] <f1> <f2> ... <fN>
```

Searches by a query vector rather than by an existing ID. Every option token must precede the vector: the parser stops treating tokens as options at the first token containing no `=`, and reads the rest as floats. `SIMV` accepts no `mode=` and no `adaptive=`; it always searches vectors.

```nvecd
> SIMV 3 0.1 0.2 0.3 0.4
OK RESULTS 2
item1 1.0000
item2 0.9940
END

> SIMV 3 filter=active:true 0.1 0.2 0.3 0.4
OK RESULTS 1
item1 1.0000
END
```

The query vector's dimension must match the store's:

```nvecd
> SIMV 3 1 2 3
ERROR ARG Query vector dimension mismatch: expected 4, got 3
```

`SIMV` has a single source and no score breakdown, so it refuses `explain=`:

```nvecd
> SIMV 3 explain=on 0.1 0.2 0.3 0.4
ERROR SYNTAX explain option is not supported
```

### `REC`

```nvecd
REC <ctx> <top_k> [mode=events|vectors|fusion] [adaptive=on|off] [filter=<expr>] [min_score=<float>]
                  [max_seeds=<n>] [exclude_seen=on|off] [exclude=<id>|<id>...] [diversify=<field>:<n>] [explain=on|off]
                  [events_norm=none|popularity] [fusion_method=linear|rrf] [explore=<ratio>:<max_popularity>]
```

Recommends items for a context, using the items in that context's state table as the query. The common call is `REC <ctx> <top_k>`: it returns items related to what the context already holds, leaving out the items the context holds itself. The reply has the same shape as `SIM`, plus the `# EXPLORE` block when the request carries `explore=`.

`mode=`, `adaptive=`, `filter=`, `min_score=`, `events_norm=` and `fusion_method=` behave as they do on `SIM`, including the refusal of an option the effective mode ignores. The options only `REC` takes are:

| Option | Values | Default |
|---|---|---|
| `max_seeds=` | integer from 1 to 10000 | every seed |
| `exclude_seen=` | a boolean spelling | `on` |
| `explore=` | `<ratio>:<max_popularity>` | no exploration rows |

A seed is an item of the context that `REC` searches from. The seeds are chosen and weighted in four steps:

1. An item is a seed when its current score is positive. An item at score 0, which is what `DEL` leaves, is not a seed.
2. Each seed's weight is its score, decayed by `events.temporal_half_life_sec` relative to the newest timestamp among the context's states, a state at score 0 included. The decay factor never falls below `events.seed_recency_floor`. The half-life applies here whether or not `events.temporal_cooccurrence` is on.
3. Seeds are ordered by their timestamp, newest first; a tie goes to the state changed more recently. `max_seeds=<n>` keeps the first `n`. The `timestamp=` of the events decides the order, so a bulk import stamped in the past does not push recent activity out of the seeds.
4. The kept weights are normalized to sum to 1.

A bulk import that stamps every event with one timestamp gives all its states the same recency. The first later event is then weighted against them with the whole elapsed time discounted at once. The age of that import timestamp therefore sets how much the import counts against live activity.

The floor caps how far an import's weight can fall relative to live activity. With `seed_recency_floor: 0.25` and a half-life of one day, an imported state stamped two or more days before the newest state of the context weighs `score × 0.25`, however much older it is. The floor applies to every state, not to imports alone. Examples at that setting, all states at score 100:

| Context | Weights | Share of the total |
|---|---|---|
| three imported states stamped at one time, one live action 13 days later | 25, 25, 25 and 100 | 1/7, 1/7, 1/7 and 4/7 |
| the same, with the action 60 days later | 25, 25, 25 and 100 | 1/7, 1/7, 1/7 and 4/7 |
| 99 actions older than two days, one new action | 25 each, and 100 for the new action | the new action gets 100 / (100 + 99 × 25), about 3.9% |

<DocDiagram name="seed-recency-floor" alt="The recency factor with a one-day half-life falls from 1 and stops at seed_recency_floor 0.25, so imports 13 and 60 days old weigh the same: three imports and one live action split 1/7, 1/7, 1/7 and 4/7, and one new action among 99 older ones gets 3.9%" />

At the default floor of `1e-6`, the new action in the last row gets almost all of the weight. The value `1` turns recency off, and the seed weights follow the scores alone. A state whose timestamp equals the newest one in the context is not decayed, so the floor does not affect it.

Stamp an import with an explicit old timestamp. Without `timestamp=` the server stamps the event with the current time, and the import weighs as much as the live action.

Each mode then scores candidates as follows:

| Mode | Candidate score |
|---|---|
| `events` | the sum, over every seed, of the seed's weight times its co-occurrence score with the candidate; the sum covers each seed's whole neighbour list, so a candidate's score does not depend on `top_k` |
| `vectors` | one seed with a vector is used exactly as `SIM` would use it; with several, the query is the weighted mean of their vectors (unit-normalized first when the metric is cosine), searched like `SIMV` |
| `fusion` | both lists are cut to the same per-source depth `SIM` uses and blended the same way; `adaptive=on` takes its maturity from the seeds' positive neighbour counts, weighted the same way |

`exclude_seen=` decides whether the context's own items can be returned:

- With `exclude_seen=on`, every item the context holds a state for is excluded from the results, one at score 0 included.
- With `off`, those items can be returned, and a seed can come back as the neighbour of another seed.

```nvecd
> EVENT dave ADD camera 100 timestamp=1767225600
OK EVENT

> EVENT dave ADD tripod 95 timestamp=1767225600
OK EVENT

> EVENT carol ADD camera 100 timestamp=1767225600
OK EVENT

> EVENT carol ADD lens 100 timestamp=1767225600
OK EVENT

> REC carol 10 mode=events
OK RESULTS 1
tripod 4750.0000
END

> REC carol 10 mode=events exclude_seen=off
OK RESULTS 3
camera 5000.0000
lens 5000.0000
tripod 4750.0000
END
```

Both of carol's items have weight 100 at the same timestamp, so each is a seed of weight 0.5. `tripod` co-occurs with `camera` at 100 × 95 = 9500 in dave's context and scores 0.5 × 9500 = 4750. The two seeds co-occur with each other at 100 × 100 = 10000 in carol's context, so with `exclude_seen=off` each comes back as the other's neighbour at 0.5 × 10000 = 5000.

These cases answer `OK RESULTS 0`, never an error:

- an unknown context
- a context with no seeds
- a search with no candidates
- `mode=vectors` with no seed that has a vector

Under the default `mode=fusion`, seeds without vectors leave the answer to the events side alone. An application that gets an empty answer can fall back to `TOP`.

`REC` returns exactly what `SIM <item>` with the same options returns, in all three modes, when all of these hold: the context holds a single item, `exclude_seen` is `on`, and `SIM` on that item succeeds. With `exclude_seen=off` the item can come back as its own vector neighbour.

### `TOP`

```nvecd
TOP <top_k> [filter=<expr>] [exclude=<id>|<id>...] [diversify=<field>:<n>]
```

Returns the most popular items, score descending and ties by ascending ID.

An item's popularity is the sum, across all contexts, of the score each context currently holds for it. It follows the states, not the events:

- `SET 80` followed by `SET 20` leaves 20.
- `DEL` takes the item's score in that context back to 0.
- `CTXDEL` removes the whole context's share.

```nvecd
> TOP 2
OK RESULTS 2
camera 300.0000
lens 180.0000
END
```

Popularity decays with the co-occurrence graph. Each decay pass multiplies every score by `events.decay_factor`, and an item whose score falls to `1e-6` or below drops out. With `events.decay_interval_sec: 0` the score does not age. Pruning does not touch it.

An item that no context holds at a positive score, such as one that only has a vector, never appears. A score beyond the float range is reported as the float maximum, with the order decided on the full value.

`TOP` takes neither `min_score=`, `mode=` nor `adaptive=`, which are answered `Invalid TOP option: <token>`, and it refuses `explain=` with `explain option is not supported`. Its results are not cached.

### `exclude=`

`SIM`, `SIMV`, `REC` and `TOP` take `exclude=<id>|<id>|...`, a list of item IDs that must not appear in the results.

Exclusion happens while candidates are collected, not after the top `k` are chosen. The result therefore still holds `top_k` rows unless the candidates run out. Duplicates are collapsed.

| List | Result |
|---|---|
| empty: `exclude=` with nothing after the equals sign | excludes nothing; answered like a request without the option |
| an empty entry: `a\|\|b`, a leading `\|` or a trailing `\|` | `exclude contains an empty ID` |
| `exclude=""` | `exclude contains an empty ID` |
| more than 10000 IDs, counted before duplicates are collapsed | `exclude accepts at most 10000 IDs, got <n>`; the list holds at most 10000 IDs |

An ID containing `|`, a space or `"` is written [quoted](#quoting). `exclude="a|b"|c` excludes the two IDs `a|b` and `c`.

The HTTP surface takes the list as a JSON array and applies the same limit with the same message. The request as a whole is still bounded by `performance.max_query_bytes`, so very long IDs reach that limit before the count.

A `SIM` or `SIMV` with a non-empty `exclude=` neither reads nor fills the query cache.

### `diversify=`

`diversify=<field>:<n>` caps how many results may share one value of a metadata field. The search walks its candidates in score order and skips an item once `n` items with the same value of `<field>` have been kept. An item without the field is never skipped.

Values compare the way `filter=` equality compares them:

- The integer `1` and the double `1.0` are the same value.
- The string `"1"` is a different value.
- A boolean equals only a boolean.

Diversifying changes which rows remain, never their scores. When one group dominates the candidates, the result can hold fewer than `top_k` rows:

- A single-source search widens its candidate fetch, up to `similarity.max_top_k`, before giving up.
- A fusion search does not widen, because a wider fetch would change the normalization and with it the scores.

`<n>` runs from 1 to `similarity.max_top_k`. The field follows the metadata key rule, so `diversify=` always splits at its last `:`.

### `explain=`

`explain=on` on `SIM` or `REC` adds a block before the reply's `END` line. The block breaks each score into its parts. The result rows do not change:

```nvecd
> SIM item1 2 explain=on
OK RESULTS 2
item7 1.0000
item3 0.0000
# EXPLAIN 2
item7 event_score=10000.0000 event_score_normalized=1.0000 vector_score=0.9940 vector_score_normalized=1.0000 event_weight=0.4000 vector_weight=0.6000
item3 vector_score=0.6667 vector_score_normalized=0.0000 event_weight=0.4000 vector_weight=0.6000
END
```

The block follows every successful reply to an `explain=on` request, as `# EXPLAIN 0` when there are no results. An `ERROR` never carries it. A `REC` with `explore=` puts its `# EXPLORE` block after `# EXPLAIN`. On a `DEBUG ON` connection `# DEBUG` comes after both, before `END`.

The block has one line per result row, in the same order:

- A component is omitted when its source produced no candidate for that row.
- `event_score_normalized` and `vector_score_normalized` are the values the blend used; on a single-source result they equal the raw score.
- The weights are the effective ones after adaptive weighting.
- On `REC`, `seeds=` lists the seeds that contributed to the events score, largest contribution first, ties by ascending ID. The line omits it when the events side contributed nothing.
- A seed is listed even when it fails the filter, because the filter applies to candidates, not to the seeds.
- `seeds=` joins the seed IDs with `|`. An ID that contains `|`, `"`, `\` or `,`, or is empty, is written quoted with the escapes of [Quoting](#quoting), so the list can always be split again; the HTTP form returns an array.

A row that `min_score=` drops leaves the block as well. An `explain=on` request neither reads nor fills the query cache. `SIMV` and `TOP` refuse the option.

### `explore=`

`explore=<ratio>:<max_popularity>` on `REC` reserves exploration slots: up to `min(top_k, floor(top_k × ratio + 0.5))` rows of the answer go to items that have a vector and a popularity of at most `max_popularity`. Those items are chosen by similarity to the context. [Real-time feed](/docs/use-cases/real-time-feed#exploration-slots) describes the pool, how the slots are filled and what popularity does and does not measure.

| Part | Range |
|---|---|
| `ratio` | 0 to 1 |
| `max_popularity` | 0 or greater |

Both parts are required and are separated by one `:`. `0:0` is valid.

The exploration rows come back in their own block:

```nvecd
> REC carol 4 mode=events explore=0.5:0
OK RESULTS 1
tripod 4750.0000
# EXPLORE 2
cold1 0.6100
cold2 0.5800
END
```

- `OK RESULTS <n>` counts the main rows only. `# EXPLORE <e>` gives the number of exploration rows, and each row has the `<id> <score>` form of a result row.
- An exploration row's score is its similarity to the context's query vector, on the scale of a `mode=vectors` row. Rows are ordered by that score, highest first, ties by ascending ID.
- The block follows every successful `REC` that carried `explore=`, as `# EXPLORE 0` when no slot was filled.
- The slots are filled from items that have a vector, by similarity to the context's query vector. That query vector is built from the seeds' vectors. A deployment without vectors therefore always gets `# EXPLORE 0`, as does a context none of whose seeds has a vector.
- An unknown context or one without seeds answers `OK RESULTS 0` followed by `# EXPLORE 0` and `END`.
- A request without the option never gets the block, and an `ERROR` never carries it.
- The blocks come in the order result rows, `# EXPLAIN` (with `explain=on`), `# EXPLORE`, `# DEBUG` (on a `DEBUG ON` connection), then `END`. `# EXPLAIN` covers the main rows only; an exploration row carries no breakdown.
- `min_score=` applies to the main rows only and never drops an exploration row, because the two are on different scales.

<DocDiagram name="search-reply-layout" alt="A search reply: the OK RESULTS line, the main rows, then the optional # EXPLAIN, # EXPLORE and # DEBUG blocks, then END" />

A client that does not parse the block still finds the end of the reply at `END`.

### The `filter=` grammar

A filter expression is a comma-separated list of conditions, all of which must match. Each condition is `<field><operator><value>`.

- Over TCP the whole expression is one space-delimited token, so it cannot contain a space. The HTTP `filter` string keeps any whitespace as part of the field or value.
- The field must not be empty and the value must not be empty.
- Values are typed the same way `METASET` types them. A [quoted](#quoting) value is always a string.
- An empty condition, as in `a:1,,b:2` or a leading or trailing `,`, is `filter contains an empty condition`.
- `filter=` with nothing after the equals sign is no filter.

| Operator | Meaning | Example |
|---|---|---|
| `=` | equal | `filter=category=books` |
| `:` | equal, alias for `=` | `filter=category:books` |
| `!=` | not equal | `filter=category!=books` |
| `>` | greater than | `filter=price>10` |
| `<` | less than | `filter=price<10` |
| `>=` | greater than or equal | `filter=price>=20` |
| `<=` | less than or equal | `filter=price<=5` |
| `in(a\|b\|c)` | member of the list | `filter=category=in(books\|music)` |
| `nin(a\|b\|c)` | not a member of the list | `filter=category=nin(books\|music)` |

`in(...)` and `nin(...)` are written as a value after `=` or `:`, with `|` separating members. An empty member, as in `in(a||b)`, or a list with no member such as `in()`, is `in() contains an empty value`. `in("")` is the one member that is the empty string. `nin(...)` is the conjunction of `!=` against each member.

Conditions combine with `,` as a conjunction. There is no disjunction between conditions and no grouping; `in(...)` is the way to express a set.

```nvecd
> SIM item1 5 mode=vectors filter=active:true,price>10
OK RESULTS 1
item2 0.9940
END

> SIM item1 5 mode=vectors filter=bogus
ERROR ARG Invalid filter condition: bogus
```

An item with no metadata is evaluated as an empty metadata map. It fails every condition except `!=` and `nin(...)`, which treat an absent field as different from every value. Unless the filter is made only of those two, it therefore narrows results to items that have been through `METASET` or the HTTP `/metaset` and `/vecset` routes.

### Quoting

Quoting lets a value carry a space, `,`, `|`, `(`, `)` or `"`, which the unquoted grammar reserves. Only values can be quoted, and only in four positions; keys and fields cannot:

| Position | May be quoted | A leading `"` there | Example |
|---|---|---|---|
| `METASET` key | no | `Quoted value is not allowed here` | `"zip":007` |
| `METASET` value | yes | opens a quote | `zip:"007"` |
| `filter=` field | no | `Quoted value is not allowed here` | `filter="title"=x` |
| `filter=` value | yes | opens a quote | `filter=title="red shoes"` |
| `in(...)` or `nin(...)` member | yes | opens a quote | `filter=tag=in("a b"\|c)` |
| `exclude=` entry | yes | opens a quote | `exclude="a\|b"\|c` |
| positional ID | no | an ordinary byte, kept in the ID | `sku:"42"` |
| any other option value | no | an ordinary byte, kept in the value | `mode="events"` is `Invalid mode value: "events" (must be events, vectors or fusion)` |

```nvecd
> METASET item1 zip:"007",title:"red shoes"
OK METASET

> SIM item1 5 filter=title="red shoes" exclude="a|b"|c
OK RESULTS 0
END
```

- A `"` opens a quote when it is the first byte of the value or follows one of `:`, `=`, `|`, `,` and `(`. Any other `"` is an ordinary byte.
- Inside a quote a space does not end the token, and `,`, `|` and `(` carry no meaning. The escapes are `\"` and `\\`; the next unescaped `"` closes the quote. Any other backslash sequence is `Invalid escape in quoted value`.
- After the closing quote the token ends or continues with `,`, `|` or `)`. Anything else is `Unexpected text after quoted value`, and a line that ends inside a quote is `Unterminated quoted value`.
- A quoted value is always a string: `zip:"007"` stores the string `007`, and `price="10"` matches the string `10` and not the integer 10. `""` is the empty string, which `in("")` accepts as a member, while `exclude=""` is an empty ID and is refused as `exclude contains an empty ID`.

The text a client sends is the quoted form; the stored value is the unquoted one. `# EXPLAIN` writes a `seeds=` ID with the same escapes.

## Administrative commands

| Command | Reply on success | Privilege |
|---|---|---|
| `INFO` | `OK INFO` block | Read |
| `CONFIG HELP`, `CONFIG SHOW` | `+OK` line, help text or configuration, then `END` | Read |
| `CONFIG VERIFY` | `+OK` line, verification result, then `END` | Admin |
| `DUMP SAVE` | `OK DUMP_SAVED <filepath>` or `OK DUMP_SAVE_STARTED <filepath>` | Admin |
| `DUMP LOAD`, `DUMP VERIFY` | `OK DUMP_LOADED <filepath>`, `OK DUMP_VERIFIED <filepath>` | Admin |
| `DUMP INFO`, `DUMP STATUS` | `OK DUMP_INFO <filepath>` block, `OK DUMP_STATUS` block | Admin |
| `REPLICATION STATUS` | `OK REPLICATION_STATUS` block | Read |
| `REPLICATION FOLLOW`, `REPLICATION PROMOTE`, `REPLICATION HANDOVER` | `OK REPLICATION_FOLLOWING ...`, `OK REPLICATION_PROMOTED ...`, `OK REPLICATION_HANDED_OVER ...` | Admin |
| `CACHE STATS` | `OK CACHE_STATS` block | Read |
| `CACHE CLEAR`, `CACHE ENABLE`, `CACHE DISABLE` | `OK CACHE_CLEARED`, `OK CACHE_ENABLED`, `OK CACHE_DISABLED` | Write |
| `DEBUG ON`, `DEBUG OFF` | `OK DEBUG_ON`, `OK DEBUG_OFF` | Read |
| `GET`, `SHOW VARIABLES` | `OK VARIABLES <n>` block | Read |
| `SET` | `OK SET` | Write |

A block is a first line, `key: value` or row lines, then `END`, as listed under [Framing](#framing).

### `INFO`

```nvecd
INFO
```

Reports server, traffic, memory, cache and data counters as an `END`-terminated block.

```nvecd
> INFO
OK INFO

# Server
version: 0.9.0
uptime_seconds: 0

# Stats
total_commands_processed: 1
failed_commands: 0
total_connections_received: 1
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
event_commands: 0
sim_commands: 0
vecset_commands: 0
wal_replay_records_skipped: 0

# Commandstats
cmdstat_event: calls=0,failed=0
cmdstat_sim: calls=0,failed=0
cmdstat_vecset: calls=0,failed=0
cmdstat_vecdel: calls=0,failed=0
cmdstat_metaset: calls=0,failed=0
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
used_memory_bytes: 1880
used_memory_human: 1.84KB
vector_matrix_bytes: 0
events_bytes: 960
vectors_bytes: 416
cooccurrence_bytes: 296
metadata_bytes: 208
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
total_queries: 0
cache_hits: 0
cache_misses: 0
cache_hit_rate: 0.0000
evictions: 0
total_time_saved_ms: 0.00

# Data
tracked_ids: 0
contexts: 0
vectors: 0
dimension: 0
metadata_items: 0
total_events: 0
deleted_items: 0
deleted_item_events_dropped: 0

# Maintenance
decay_runs: 0
decay_last_duration_ms: 0
decay_last_timestamp: 0
cooccurrence_pairs: 0
cooccurrence_sweep_passes: 0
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

Flags print as `0` or `1`. HTTP `/info` uses the same key names.

| Row | Meaning |
|---|---|
| `used_memory_bytes` | memory held by the event, vector, co-occurrence and metadata stores: the sum of `events_bytes`, `vectors_bytes`, `cooccurrence_bytes` and `metadata_bytes` |
| `used_memory_human` | `used_memory_bytes` with the unit and precision of a byte count (`1.63KB`, `0B`) |
| `vector_matrix_bytes` | the vector matrix alone (`vectors × dimension × 4`) |
| `metadata_bytes` | memory held by the metadata store; part of `used_memory_bytes` |
| `ann_index_bytes` | the ANN index's own memory; 0 without an index |
| `ann_stash_bytes` | the part of the ANN index holding the old rows of replaced vectors until the next rebuild; 0 without an index |
| `memory_limit_bytes` | `memory.limit_mb` in bytes; 0 when no limit is set |
| `memory_limited` | 1 while growth writes are refused at that limit |
| `process_rss_*` | the process's resident memory and its peak; omitted when the platform query fails, never printed as 0 |
| `*_system_memory_*`, `system_memory_usage_ratio` | the machine's memory; omitted when the platform query fails, never printed as 0 |
| `cmdstat_<group>` | calls and failures of each command group; the call counts sum to `total_commands_processed` and the failures to `failed_commands`, and HTTP `/info` and `/metrics` report the same groups |
| `wal_replay_records_skipped` | running count of WAL records that recovery could not restore, described in [Persistence](/docs/persistence) |
| `deleted_items` | number of IDs on the deleted list |
| `deleted_item_events_dropped` | number of events dropped because their item was on the deleted list, counted from server start or the last `DUMP LOAD`; unlike the list, the count is not saved in a snapshot |
| `metadata_items` | number of items with a metadata map stored; an item whose map was emptied by `METASET` with no pairs still counts until `ITEMDEL` removes it |
| `total_events` | number of events that changed a context's state; an event that changed nothing, and one the deduplication window dropped, is not in it |

The `# Cache` section always has its rows, all 0 when no cache is attached. It carries the `CACHE STATS` rows of the same names, so `cache_enabled` tells the two cases apart.

The `# Maintenance` section reports the background work on the co-occurrence index and the snapshots. HTTP `/info` carries the same figures in its `maintenance` object. `/metrics` carries them as the `nvecd_decay_*`, `nvecd_cooccurrence_*`, `nvecd_context*` and `nvecd_snapshot_last_*` series; the table in [HTTP API](/docs/http-api#metrics) maps each INFO key to its metric.

| Line | Meaning |
|---|---|
| `decay_runs` | decays applied with a factor below 1 since start; a catch-up after downtime counts once, and decays replayed from the WAL count |
| `decay_last_duration_ms` | how long the newest decay held the index exclusively, which is the longest a reader waited on it |
| `decay_last_timestamp` | Unix time the decay schedule last advanced to; the first tick sets it without decaying, and it is 0 before that |
| `cooccurrence_pairs` | directed edges stored, including those below the threshold that the sweep has not removed yet, so each pair counts twice |
| `cooccurrence_sweep_passes` | complete passes of the background sweep over the index |
| `cooccurrence_sweep_removed` | edges the sweep removed |
| `contexts_evicted` | contexts evicted by `events.max_contexts` |
| `context_states_evicted` | states dropped by `events.context_buffer_size` |
| `snapshot_last_size_bytes` | size of the newest successful snapshot, 0 before the first |
| `snapshot_last_duration_ms` | how long that snapshot took |

A `cooccurrence_pairs` that keeps growing while `cooccurrence_sweep_passes` does not move means the sweep cannot finish a pass between writes. Search results are unaffected, because values under the threshold are never returned. Only memory reclamation is late.

The `# Replication` section is the same block `REPLICATION STATUS` returns. On a primary it has one `replica<N>:` line per connected replica. A server without replication reports itself as a primary with no link, plus its WAL sequences, or 0 without a WAL. [Replication](/docs/replication#monitoring) describes each key.

### `CONFIG`

```nvecd
CONFIG HELP [path]
CONFIG SHOW [path]
CONFIG VERIFY <filepath>
```

Reads the help for configuration keys, shows the running configuration, and checks a configuration file without applying it.

`CONFIG HELP` with no path lists the configuration sections; with a path it prints the type, default, allowed values and description of that key.

```nvecd
> CONFIG HELP similarity.index_type
+OK
similarity.index_type

Type: string (enum)
Default: "flat"
Allowed values:
  - "hnsw"
  - "ivf"
  - "flat"
Description: ANN index type: hnsw, ivf, or flat (brute-force)
END
```

`CONFIG SHOW` prints the running configuration as YAML, optionally narrowed to one section. `security.requirepass` and `replication.password` are redacted to `***`. A derived `security.auth_enabled` flag is shown alongside them.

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

`CONFIG VERIFY` loads and validates a configuration file without applying it. With no argument it is `CONFIG VERIFY requires 1 argument: <filepath>`.

The path is resolved inside the directory the running configuration file came from. A server started without a configuration file resolves it inside the snapshot directory instead. Every path that resolves outside that root, does not exist, or cannot be opened is refused with one message, so the command answers no questions about the surrounding filesystem.

```nvecd
> CONFIG VERIFY /etc/passwd
ERROR NOPERM Configuration file is not accessible
```

### `DUMP`

```nvecd
DUMP SAVE [filepath]
DUMP LOAD <filepath>
DUMP VERIFY <filepath>
DUMP INFO <filepath>
DUMP STATUS
```

Saves, loads, checks and inspects snapshot files. `DUMP SAVE` with no filepath is the common call: it writes a snapshot to `snapshot.default_filename`. A walk-through of all five forms follows below.

A relative filepath is resolved against `snapshot.dir`; an absolute one is used as given. Either must resolve to a file inside `snapshot.dir`, and a path that resolves outside it is refused with `ERROR ARG Invalid filepath: path traversal detected`.

Only `DUMP SAVE` may omit its filepath. It then writes `snapshot.default_filename`, which goes through the same validation. `LOAD`, `VERIFY` and `INFO` without a filepath are refused as `DUMP <S> requires 1 argument: <filepath>`.

`DUMP LOAD`, `DUMP VERIFY` and `DUMP INFO` wrap whatever went wrong underneath into one message naming the resolved path. A missing file and a corrupt file are therefore told apart by the reason, not by the message shape.

The two replies to `DUMP SAVE` give different durability guarantees, selected by `snapshot.mode`:

| `snapshot.mode` | Reply | State of the file when the reply arrives |
|---|---|---|
| `fork` | `OK DUMP_SAVE_STARTED <filepath>` | not readable yet |
| `lock` | `OK DUMP_SAVED <filepath>` | complete |

With `snapshot.mode: fork`:

```nvecd
> DUMP SAVE
OK DUMP_SAVE_STARTED /var/lib/nvecd/snapshots/nvecd.nvec
```

With `snapshot.mode: lock`:

```nvecd
> DUMP SAVE
OK DUMP_SAVED /var/lib/nvecd/snapshots/nvecd.nvec
```

`DUMP STATUS` reports the background writer. Every fork snapshot passes through it: a fork-mode `DUMP SAVE`, the snapshot scheduler's snapshot and the decay maintenance snapshot. Even with `snapshot.mode: lock` the status can therefore show an automatic or maintenance snapshot. A lock-mode `DUMP SAVE` never appears in it.

`status: idle` is the only field when nothing has run. The other three states carry the path and timings, and a failure carries its message.

```nvecd
> DUMP STATUS
OK DUMP_STATUS
status: completed
filepath: /var/lib/nvecd/snapshots/nvecd.nvec
start_time: 1788427643
end_time: 1788427643
file_size: 465
END
```

| `status` | Fields added to the path and timings |
|---|---|
| idle (`status: idle`) | none; `status` is the only field |
| `in_progress` | `pid` |
| `completed` | `file_size`, the size of the published file in bytes; for a fork save it is read once the parent has seen the child exit |
| `failed` | `error` |

`start_time` and `end_time` are Unix seconds.

::: tip Waiting for a background save

A fork-mode `DUMP SAVE` returns before the file exists. To know that a background save finished:

1. Poll `DUMP STATUS` until `status` is `completed` and `filepath` names the file that was requested.
2. Read `file_size`.

`failed` carries the reason in `error`. `INFO` reports the same size as `snapshot_last_size_bytes` once a snapshot has succeeded.

:::

`DUMP LOAD` replaces the live stores with the snapshot's contents, rebuilds the ANN index and clears the cache. With a WAL configured it also makes that snapshot the recovery base and discards the pre-load WAL tail. Without a WAL, restart recovery picks the newest snapshot by modification time as usual.

`DUMP VERIFY` checks integrity without loading.

`DUMP INFO` reads the header. `version` is the snapshot file format version, not the server version. `timestamp` is the time the snapshot was written, in Unix seconds.

Starting from an empty server:

```nvecd
> VECSET item1 0.1 0.2 0.3 0.4
OK VECSET

> EVENT user_alice ADD item1 100
OK EVENT

> DUMP SAVE nvecd.nvec
OK DUMP_SAVE_STARTED /var/lib/nvecd/snapshots/nvecd.nvec

> DUMP INFO nvecd.nvec
OK DUMP_INFO /var/lib/nvecd/snapshots/nvecd.nvec
version: 3
stores: 6
flags: 16
file_size: 465
timestamp: 1795872917
has_statistics: false
END

> DUMP VERIFY nvecd.nvec
OK DUMP_VERIFIED /var/lib/nvecd/snapshots/nvecd.nvec

> DUMP LOAD nvecd.nvec
OK DUMP_LOADED /var/lib/nvecd/snapshots/nvecd.nvec
```

Snapshots and persistence failures refuse some commands while they last:

| Server state | Refused commands | Reply |
|---|---|---|
| a lock-mode save holds the stores | `EVENT`, `VECSET`, `VECDEL`, `METASET`, `ITEMDEL`, `CTXDEL` | `ERROR READONLY Snapshot in progress` |
| a load is publishing | those six writes, and `SIM`, `SIMV`, `REC`, `TOP` and `CTXGET` | `ERROR LOADING Snapshot load in progress` |
| fail-stop, latched by a failed WAL append for an admitted write | the same six writes, until the server is restarted | `ERROR PERSISTENCE Writes are refused until restart` |

Diagnostic and admin commands keep working and report their own conflicts. [Persistence](/docs/persistence) covers the mechanics.

### `REPLICATION`

```nvecd
REPLICATION STATUS
REPLICATION FOLLOW <host> <port> [DISCARD]
REPLICATION PROMOTE [FORCE]
REPLICATION HANDOVER <host> <port> <timeout_ms>
```

Controls this node's role in a primary and replica set. [Replication](/docs/replication) describes when to use each subcommand and what follows it.

| Subcommand | Reply |
|---|---|
| `STATUS` | `OK REPLICATION_STATUS`, then the `# Replication` section described under `INFO`, then `END` |
| `FOLLOW <host> <port> [DISCARD]` | `OK REPLICATION_FOLLOWING source=<host>:<port> sync=<continue\|fullsync>`; the node becomes a replica of the primary whose replication listener is at `<host>:<port>` |
| `PROMOTE [FORCE]` | `OK REPLICATION_PROMOTED replication_history_id=<id> first_sequence=<n>`; the replica becomes a primary on a new history |
| `HANDOVER <host> <port> <timeout_ms>` | `OK REPLICATION_HANDED_OVER final_sequence=<n> primary=<host>:<port> follow_blocked=<true\|false>`; `follow_blocked` is always present and is `true` when this node cannot follow the new primary's version, the handover itself having succeeded |

`STATUS` is a read command; the other three are admin commands.

The arguments are checked before anything else:

| Argument | Accepted | Refusal |
|---|---|---|
| `<host>` | 1 to 255 printable ASCII bytes without spaces | `Invalid host: <v> (must be 1 to 255 printable ASCII bytes)` |
| `<port>` | a decimal from 1 to 65535 | `Invalid port: <v> (must be 1 to 65535)` |
| `<timeout_ms>` | a decimal from 1 to 600000 | `Invalid timeout_ms: <v> (must be 1 to 600000)` |
| `DISCARD`, `FORCE` | the word itself, in any case | `Invalid REPLICATION FOLLOW option: <t>` or `Invalid REPLICATION PROMOTE option: <t>` for another word where one belongs |

An extra argument is refused by the subcommand's own arity text.

A node without `wal.enabled` and `wal.include_vectors` answers `STATUS` with a primary that has no link and no `replica<N>:` lines. It answers `FOLLOW`, `PROMOTE` and `HANDOVER` with `ERROR CONFLICT replication is not enabled`.

A second role change while one is running is refused with `ERROR CONFLICT Role change in progress`. The other refusals are listed under [Error responses](#error-responses).

### `CACHE`

```nvecd
CACHE STATS
CACHE CLEAR
CACHE ENABLE
CACHE DISABLE
```

Shows the query cache's counters, empties it, and switches it on or off.

`CACHE ENABLE` and `CACHE DISABLE` are shorthands for setting the `cache.enabled` runtime variable. Both are write-privileged, as is `CACHE CLEAR`.

None of the four degrades quietly when its dependency is missing:

| Commands | Dependency | Reply when it is missing |
|---|---|---|
| `CACHE STATS`, `CACHE CLEAR` | the cache controller | `Cache controller is not initialized` |
| `CACHE ENABLE`, `CACHE DISABLE` | the runtime variable manager; the controller is never consulted | `Runtime variable manager is not initialized` |

```nvecd
> CACHE CLEAR
OK CACHE_CLEARED

> CACHE DISABLE
OK CACHE_DISABLED

> CACHE ENABLE
OK CACHE_ENABLED
```

`CACHE STATS` is an `END`-terminated block:

```nvecd
> CACHE STATS
OK CACHE_STATS
cache_enabled: 1
cache_entries: 0
cache_memory_bytes: 0
cache_memory_mb: 0.00
min_query_cost_ms: 10.00
ttl_sec: 3600
compression_enabled: 1
eviction_batch_size: 10
max_memory_mb: 32
total_queries: 9
cache_hits: 0
cache_misses: 9
cache_misses_invalidated: 0
cache_misses_not_found: 9
cache_hit_rate: 0.0000
evictions: 0
ttl_expirations: 0
avg_hit_latency_ms: 0.000
avg_miss_latency_ms: 0.000
total_time_saved_ms: 0.00
END
```

Flags print as `0` or `1`. `cache_memory_mb` is `cache_memory_bytes` in megabytes. `max_memory_mb` is the configured bound, `cache.max_memory_mb`.

The rows of `INFO`'s `# Cache` section are the ones of these with the same names. `GET /cache/stats` carries all of them under the same keys. [Query cache](/docs/caching) explains what the counters mean.

### `DEBUG`

```nvecd
DEBUG ON
DEBUG OFF
```

Adds a block of timing and candidate counts to the search replies of the current connection.

Debug mode is a property of the connection that issued it, not of the server, and it is dropped when the connection closes.

```nvecd
> DEBUG ON
OK DEBUG_ON
```

While it is on, every `SIM`, `SIMV`, `REC` and `TOP` response carries an extra block before its `END` line:

```nvecd
> SIM item1 3 mode=vectors
OK RESULTS 0
# DEBUG 4
mode: vectors
query_time_us: 2
candidates: 0
results: 0
END
```

`# DEBUG 4` names the number of fields that follow.

| Field | Meaning |
|---|---|
| `mode` | the search mode; `vectors` for `SIMV`, `popularity` for `TOP` |
| `query_time_us` | the search time; `0` on a cache hit, because the timing covers the search the lookup replaced |
| `candidates` | the result count before `min_score=` was applied |
| `results` | the result count after `min_score=` was applied |

On a `REC` with `explore=`, `candidates` and `results` count the main rows left after the exploration slots were taken, never the `# EXPLORE` rows.

`DEBUG OFF` turns it off again:

```nvecd
> DEBUG OFF
OK DEBUG_OFF
```

### Runtime variables

```nvecd
SET <variable> <value>
GET <variable>
SHOW VARIABLES [LIKE <pattern>]
```

`SET` changes a runtime variable, `GET` reads one and `SHOW VARIABLES` lists them. They cover the settings that can be read, and for eight of them changed, without a restart.

`SET` returns `OK SET`. `GET` returns the variable as a one-row `SHOW VARIABLES` reply. `GET` and `SET` of an unknown variable answer `ERROR NOTFOUND`.

Only eight variables are mutable:

- `logging.level`
- `logging.json`
- `cache.enabled`
- `cache.min_query_cost_ms`
- `cache.ttl_sec`
- `replication.wal_retain_mb`
- `replication.max_lag_mb`
- `memory.limit_mb`

Every other known variable is readable but rejects a write.

```nvecd
> SET cache.ttl_sec 600
OK SET

> GET cache.enabled
OK VARIABLES 1
cache.enabled: true (mutable)
END

> SET vectors.index_presize_dimension 8
ERROR ARG Variable 'vectors.index_presize_dimension' is immutable (requires restart)

> GET nosuch
ERROR NOTFOUND Unknown variable: nosuch
```

A value is checked by the variable's type:

| Variable type | Accepted | Refusal |
|---|---|---|
| boolean | `true`/`false`, `on`/`off`, `yes`/`no` and `1`/`0`, in any ASCII case; stored canonically as `true` or `false` | the boolean text listed under [Error responses](#error-responses) |
| integer | decimal digits within its range | a value that is not an integer reads the same as one out of range: `Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)` |
| `cache.ttl_sec`, `cache.min_query_cost_ms` | a value of 0 or greater | reads `(must be 0 or greater)` |
| `logging.level` | one of its allowed words | lists its allowed words |

`SHOW VARIABLES` returns `OK VARIABLES <n>`, one `<name>: <value> (mutable|immutable)` line per variable sorted by name, then `END`.

`LIKE` matches the whole name:

- `%` matches any run of characters, including none.
- `_` matches exactly one character.
- There is no escape character.
- Letters match regardless of ASCII case.

`cache.%` lists the `cache.` variables, and `%ttl%` lists every variable whose name contains `ttl`. A pattern without a wildcard, such as `cache`, matches only a variable of exactly that name.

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

> SHOW VARIABLES LIKE cache
OK VARIABLES 0
END
```

The full variable list and its mutability is in [Configuration](/docs/configuration).

## Error responses

Every failure is a single `ERROR <TOKEN> <text>` line. The token names the class of the error. The text is for people and may change. A client branches on the token.

Refusals are counted as follows:

- A rejected command, including one refused by the rate limiter, still counts towards the `total_commands_processed` and `failed_commands` counters under the group its verb names. The failure ratio an operator alerts on therefore cannot exceed one.
- A request refused before it reaches a handler, with `Request too large`, `Request too large (no newline detected)` or `Worker pool is saturated`, is counted the same way, under the group its verb names.
- Each of these refusals, the rate-limited one included, and a refusal for no or a wrong password, also counts in the `requests_refused_*` row of its reason (see [Performance](/docs/performance#info)).

The set of tokens is closed; each error carries exactly one of them.

| Token | Meaning |
|---|---|
| `ARG` | a value is invalid |
| `SYNTAX` | the request's shape is invalid: an unknown command, option or field, a wrong argument count or a missing required part, a duplicate, an option with no effect, an empty list element or bad quoting |
| `NOTFOUND` | the named thing does not exist |
| `GONE` | a write to a permanently deleted id |
| `NOAUTH` | authentication required |
| `WRONGPASS` | wrong password |
| `NOPERM` | not permitted: a network ACL, or a path the server must not use |
| `CONFLICT` | conflicts with the node's current replication role |
| `SNAPSHOT_BUSY` | a snapshot operation is already running |
| `CORRUPT` | the named file (snapshot, configuration) is unusable |
| `TOOLARGE` | the request exceeds a size limit |
| `RATELIMIT` | rate limited |
| `LOADING` | a snapshot is loading |
| `READONLY` | writes are refused for now: a replica, a role change or a lock-mode snapshot |
| `PERSISTENCE` | persistence failed; writes are refused until restart |
| `NOMEMORY` | memory limit reached |
| `SERVER_BUSY` | connection or worker capacity exhausted |
| `SHUTDOWN` | the server is shutting down |
| `INTERNAL` | anything else |

The HTTP status of each token is in the [HTTP API](/docs/http-api#error-codes).

The rows below are keyed by the message text:

- Where a row begins with an upper-case token (`NOAUTH`, `WRONGPASS`, `NOPERM`, `LOADING`, `READONLY`, `PERSISTENCE`, `NOMEMORY`, `SERVER_BUSY`, `SHUTDOWN`, `SNAPSHOT_BUSY`, `RATELIMIT` or `CONFLICT`), that word is the token.
- Every other row is sent behind the token from the table above that matches its cause: `SYNTAX` for an argument-count or option error, `ARG` for an invalid value, `TOOLARGE` for a size limit, and so on.

| Text | Cause |
|---|---|
| `Empty command` | line of only spaces or tabs (a completely empty line is skipped without a reply) |
| `Command must be a single line` | embedded CR or LF |
| `Command must not contain embedded NUL bytes` | NUL byte in the request |
| `Unknown command: <NAME>` | unrecognised first token |
| `Request too large` | request exceeds `performance.max_query_bytes`, or the reactor's shared buffer budget is exhausted |
| `Request too large (no newline detected)` | limit reached before any newline arrived |
| `Worker pool is saturated` | the worker pool could not accept the request |
| `Rate limit exceeded` | a TCP client address over the `api.rate_limiting` budget; Unix-socket connections are exempt |
| `Internal server error` | the request raised an unexpected exception while it was processed |
| `NOAUTH Authentication required` | write or admin command on an unauthenticated connection |
| `WRONGPASS Invalid password` | `AUTH` with the wrong password |
| `NOPERM Access denied by network.allow_cidrs` | a connection from an address outside `network.allow_cidrs`; the line is sent once when the connection is accepted, then the server closes it |
| `SERVER_BUSY Too many connections (performance.max_connections)` | a connection beyond `performance.max_connections`, counted across TCP, Unix-socket and HTTP connections; the line is sent once, best effort, then the server closes it |
| `SERVER_BUSY Too many connections from this address (performance.max_connections_per_ip)` | a connection beyond `performance.max_connections_per_ip` for one address, counted across its TCP and HTTP connections; sent and closed the same way |
| `LOADING Snapshot load in progress` | `DUMP LOAD` is publishing |
| `READONLY Snapshot in progress` | `EVENT`, `VECSET`, `VECDEL`, `METASET`, `ITEMDEL` or `CTXDEL` while a lock-mode `DUMP SAVE` holds the stores |
| `PERSISTENCE Writes are refused until restart` | the same writes after a WAL append failed; only a restart clears it |
| `READONLY Replica; writes go to the primary` | the same six writes on a replica; the server closes the connection after the reply, and the write can be resent to the primary |
| `READONLY Role change in progress` | the same six writes, `DUMP SAVE` or `DUMP LOAD` while a `REPLICATION` command or a handover holds the role; nothing was applied, so it can be resent |
| `CONFLICT DUMP LOAD is not allowed on a replica` | `DUMP LOAD` on a replica |
| `NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` | `EVENT ADD`, `EVENT SET`, `VECSET` or `METASET` while the resident set is at or above `memory.limit_mb`; deletions and reads are still served |
| `AUTH requires 1 argument: <password>` | `AUTH` with nothing after the separator |
| `EVENT requires at least 3 arguments: <ctx> <type> <id> [<score>]` | `EVENT` arity |
| `EVENT ADD requires 4-5 arguments: <ctx> ADD <id> <score> [timestamp=<value>]` | `EVENT ADD` arity |
| `EVENT SET requires 4-5 arguments: <ctx> SET <id> <score> [timestamp=<value>]` | `EVENT SET` arity |
| `EVENT DEL requires 3-4 arguments: <ctx> DEL <id> [timestamp=<value>]` | `EVENT DEL` arity |
| `Invalid type value: <T> (must be ADD, SET or DEL)` | an `EVENT` type that is not `ADD`, `SET` or `DEL` in any case, echoed as the client spelled it |
| `Score must be in range [0, 100], got <n>` | event score out of range |
| `Invalid integer: <t>` | integer token that is not a whole decimal number, such as a decimal score or `top_k` |
| `Invalid timestamp value: <v>` | `timestamp=` that is not unsigned decimal digits fitting 64 bits |
| `Invalid EVENT option: <t>` | the token after the score (or after the ID for `DEL`) is not `timestamp=` |
| `Context cannot be empty` / `ID cannot be empty` | empty `EVENT` context or item ID |
| `Context must not contain whitespace or control characters` | `EVENT`, `CTXDEL` or `REC` context carrying a byte at or below `0x20`, or `0x7F` |
| `ID must not contain whitespace or control characters` | the same rule for an `EVENT` item ID, for the ID of `VECSET`, `VECDEL`, `METASET`, `ITEMDEL` or `SIM`, and for each `exclude=` entry |
| `VECSET requires at least 2 arguments: <id> <floats>` | `VECSET` arity |
| `Invalid float: <t>` | float token that is not a number: trailing characters (a hex spelling included), a non-finite spelling such as `nan` or `inf`, or a magnitude beyond the float range |
| `ID cannot be empty` | `VECSET` with an empty item ID |
| `Vector cannot be empty` | `VECSET` with no components |
| `Vector dimension exceeds maximum of <n>` | `VECSET` above the store's hard ceiling |
| `Vector dimension mismatch: expected <n>, got <m>` | `VECSET` dimension |
| `Vector norm must be finite` | `VECSET` whose components are finite but whose norm overflows the float range |
| `Query vector cannot be empty` | `SIMV` with no components |
| `Query vector components must be finite` | non-finite component in a `SIMV` query vector |
| `Query vector norm must be finite and non-zero` | `SIMV` query vector whose norm cannot be used |
| `Query vector dimension mismatch: expected <n>, got <m>` | `SIMV` dimension |
| `VECDEL requires 1 argument: <id>` | `VECDEL` arity |
| `ITEMDEL requires 1 argument: <id>` | `ITEMDEL` arity |
| `CTXDEL requires 1 argument: <ctx>` | `CTXDEL` arity |
| `CTXGET requires 1 argument: <ctx>` | `CTXGET` arity |
| `Item is deleted: <id>` | `VECSET` or `METASET` on an ID that `ITEMDEL` deleted |
| `METASET requires at least 1 argument: <id> [<key:value[,key:value...]>]` | `METASET` with no ID |
| `METASET takes at most 2 arguments: <id> [<key:value[,key:value...]>]` | `METASET` with more than an ID and one pair token, such as an unquoted space in a value |
| `METASET accepts only key:value pairs, got <key> with a comparison or in(...) value` | `METASET` pair using `>`, `<`, `>=`, `<=`, `!=` or `in(...)` |
| `metadata contains an empty pair` | `METASET` pair list with an empty entry, such as `k:1,,j:2` |
| `Duplicate metadata key: <key>` | `METASET` naming one key twice |
| `Metadata keys must be non-empty with no whitespace, control character, ',' or filter operator (: = < > !)` | `METASET` key that a `filter=` condition could not address |
| `SIM requires at least 2 arguments: <id> <top_k>` | `SIM` arity |
| `SIMV requires at least 2 arguments: <top_k> <floats>` | `SIMV` arity, including a request whose tokens after `top_k` are all options |
| `REC requires at least 2 arguments: <ctx> <top_k>` | `REC` arity |
| `TOP requires at least 1 argument: <top_k>` | `TOP` arity |
| `top_k must be positive, got <n>` | non-positive `top_k` |
| `top_k <n> exceeds maximum allowed: <m>` | `top_k` above `similarity.max_top_k`, however large |
| `Invalid mode value: <v> (must be events, vectors or fusion)` | unknown mode |
| `Invalid <name> value: <v> (must be true, false, on, off, yes, no, 1 or 0)` | `adaptive=`, `exclude_seen=` or `explain=` value that is not a boolean spelling |
| `Invalid SIM option: <t>` / `Invalid SIMV option: <t>` / `Invalid REC option: <t>` / `Invalid TOP option: <t>` | unknown option token, or one the command does not take (`min_score=`, `mode=` and `adaptive=` on `TOP`; `max_seeds=`, `exclude_seen=` and `explore=` outside `REC`; `events_norm=` and `fusion_method=` on `SIMV` and `TOP`) |
| `Duplicate SIM option: <name>` / `Duplicate SIMV option: <name>` / `Duplicate REC option: <name>` / `Duplicate TOP option: <name>` | an option given more than once; `<name>` is the lower-case option name |
| `adaptive= applies only to mode=fusion` | `adaptive=` on a search whose effective mode is `events` or `vectors` |
| `events_norm= applies only to mode=events or mode=fusion` | `events_norm=` on a search whose effective mode is `vectors` |
| `fusion_method= applies only to mode=fusion` | `fusion_method=` on a search whose effective mode is `events` or `vectors` |
| `exclude contains an empty ID` | `exclude=` list with an empty entry such as `a\|\|b`, or `exclude=""` |
| `exclude accepts at most 10000 IDs, got <n>` | `exclude=` list longer than 10000 entries (counted before duplicates are collapsed) |
| `Invalid diversify value: <v> (expected <field>:<n>)` | `diversify=` without a `:`, with an empty field, a field containing `,`, `:`, `=`, `<`, `>` or `!`, or a non-integer limit |
| `diversify limit <n> is out of range (1 to <m>)` | `diversify=` limit below 1 or above `similarity.max_top_k` |
| `Invalid max_seeds value: <v> (must be between 1 and 10000)` | `max_seeds=` that is not an integer from 1 to 10000 |
| `Invalid events_norm value: <v> (must be none or popularity)` | `events_norm=` value other than `none` or `popularity` |
| `Invalid fusion_method value: <v> (must be linear or rrf)` | `fusion_method=` value other than `linear` or `rrf` |
| `Invalid explore value: <v> (expected <ratio>:<max_popularity>)` | `explore=` that is not two finite decimal numbers separated by one `:` |
| `explore ratio <v> is out of range (0 to 1)` | `explore=` ratio below 0 or above 1 |
| `explore max_popularity <v> is out of range (0 or greater)` | `explore=` max_popularity below 0 |
| `explore max_popularity exceeds the finite float range` | `explore=` max_popularity above the largest float |
| `candidate_limit option is not supported` | `candidate_limit=` |
| `explain option is not supported` | `explain=` on `SIMV` or `TOP` |
| `Invalid filter condition: <pair>` | malformed `filter=` condition |
| `filter contains an empty condition` | `filter=` list with an empty condition, such as `a:1,,b:2` or a trailing `,` |
| `in() contains an empty value` | `in(...)` or `nin(...)` list with an empty member, such as `in(a\|\|b)` |
| `Unexpected text after quoted value` | a closing quote followed by anything but the end of the token, `,`, `\|` or `)` |
| `Unterminated quoted value` | a quote still open at the end of the line |
| `Invalid escape in quoted value` | a backslash in a quote followed by anything but `"` or `\` |
| `Quoted value is not allowed here` | a quote opened at a `METASET` key or a `filter=` field |
| `INFO takes no arguments` | `INFO` followed by any token |
| `CONFIG requires subcommand: HELP\|SHOW\|VERIFY` | `CONFIG` arity |
| `Unknown CONFIG subcommand: <S>` | unknown `CONFIG` subcommand |
| `CONFIG <S> takes at most 1 argument: [path]` | `CONFIG` subcommand followed by more than one path |
| `Configuration path not found: <path>` | `CONFIG HELP` on a path the schema does not define |
| `CONFIG VERIFY requires 1 argument: <filepath>` | `CONFIG VERIFY` with no argument |
| `Configuration file is not accessible` | `CONFIG VERIFY` path outside the allowed root, missing or unreadable |
| `Configuration validation failed: <reason>` | `CONFIG VERIFY` on a file that does not load. A value outside its schema range reads `Invalid <key>: <v> (must be <lo> to <hi>)` or `(must be <lo> or greater)`, and one outside its allowed words `Invalid <key> value: <v> (must be a, b or c)`; any other schema failure ends with ` (see CONFIG HELP <path> for the allowed values)` |
| `DUMP requires subcommand: SAVE\|LOAD\|VERIFY\|INFO\|STATUS` | `DUMP` arity |
| `Unknown DUMP subcommand: <S>` | unknown `DUMP` subcommand |
| `DUMP <S> takes at most 1 argument: <filepath>` | `DUMP` subcommand followed by more than one path |
| `DUMP STATUS takes no arguments` | `DUMP STATUS` followed by any token |
| `DUMP LOAD requires 1 argument: <filepath>` | `DUMP LOAD` with no argument |
| `DUMP VERIFY requires 1 argument: <filepath>` | `DUMP VERIFY` with no argument |
| `DUMP INFO requires 1 argument: <filepath>` | `DUMP INFO` with no argument |
| `Invalid filepath: must not contain whitespace or control characters` | snapshot path carrying a byte at or below `0x20`, or `0x7F` |
| `Invalid filepath: path traversal detected` | snapshot path with a `..` component, or one that resolves outside `snapshot.dir` |
| `Invalid filepath: names the dump directory itself, not a file` | snapshot path that resolves to `snapshot.dir` |
| `Invalid filepath: snapshot name must end in .nvec or .dmp` | `DUMP SAVE`, or `DUMP LOAD` with a WAL configured, on a name startup recovery would not scan |
| `Invalid filepath: <reason>` | snapshot path the filesystem cannot resolve |
| `Invalid dump directory: <reason>` | `snapshot.dir` cannot be resolved |
| `Failed to load snapshot from <path>: <reason>` | every `DUMP LOAD` failure, with an integrity detail appended in parentheses when there is one |
| `Context already holds a state for item: <id>` | reason of a `DUMP LOAD` failure: the snapshot carries the same item twice in one context |
| `Snapshot verification failed for <path>: <reason>` | every `DUMP VERIFY` failure, with the same optional detail |
| `Failed to read snapshot info from <path>: <reason>` | `DUMP INFO` could not read the header |
| `SNAPSHOT_BUSY Another snapshot is already in progress` | a second snapshot operation while one is running: a `DUMP LOAD` or `DUMP SAVE` of either mode during another save or load; which session held the slot goes to the `snapshot_refused` log line only |
| `Role change in progress` | `DUMP LOAD` on a primary while a `REPLICATION` command or a handover holds the role; nothing is loaded, so resend once `REPLICATION STATUS` shows the role change finished |
| `Failed to save snapshot to <path>: <reason>` | a lock-mode `DUMP SAVE` that could not write or publish the file |
| `SHUTDOWN Server is shutting down` | `DUMP SAVE`, `DUMP LOAD` or a `REPLICATION` command that arrives after shutdown has begun, and a role change that shutdown interrupts |
| `REPLICATION requires subcommand: STATUS\|FOLLOW\|PROMOTE\|HANDOVER` | `REPLICATION` arity |
| `Unknown REPLICATION subcommand: <S>` | unknown `REPLICATION` subcommand |
| `REPLICATION FOLLOW requires 2-3 arguments: <host> <port> [DISCARD]` | `REPLICATION FOLLOW` arity |
| `REPLICATION HANDOVER requires 3 arguments: <host> <port> <timeout_ms>` | `REPLICATION HANDOVER` arity |
| `REPLICATION STATUS takes no arguments` | `REPLICATION STATUS` followed by any token |
| `REPLICATION FOLLOW takes at most 3 arguments: <host> <port> [DISCARD]` | `REPLICATION FOLLOW` with more than three arguments |
| `REPLICATION PROMOTE takes at most 1 argument: [FORCE]` | `REPLICATION PROMOTE` with more than one argument |
| `REPLICATION HANDOVER takes at most 3 arguments: <host> <port> <timeout_ms>` | `REPLICATION HANDOVER` with more than three arguments |
| `Invalid REPLICATION FOLLOW option: <t>` | a word other than `DISCARD` after the port |
| `Invalid REPLICATION PROMOTE option: <t>` | a word other than `FORCE` |
| `Invalid host: <v> (must be 1 to 255 printable ASCII bytes)` | `REPLICATION FOLLOW` or `HANDOVER` host that is empty, longer than 255 bytes, or holds a byte outside printable ASCII |
| `Invalid port: <v> (must be 1 to 65535)` | port that is not a decimal from 1 to 65535 |
| `Invalid timeout_ms: <v> (must be 1 to 600000)` | `REPLICATION HANDOVER` timeout that is not a decimal from 1 to 600000 |
| `replication is not enabled` | `REPLICATION FOLLOW`, `PROMOTE` or `HANDOVER` on a server without `wal.enabled` and `wal.include_vectors` |
| `Role change in progress` | a `REPLICATION` command while another one is running |
| `cannot change role: <reason>` | `FOLLOW`, `PROMOTE` or `HANDOVER` refused because the server has latched a durability failure (`durability failed`), is in a lock-mode save (`snapshot in progress`) or is loading a snapshot as a primary (`loading`), or because `FOLLOW` could not write the state file |
| `cannot connect: <detail>` | `FOLLOW` could not reach the primary's replication listener |
| `follow refused: <code>` | the primary refused `FOLLOW`; `<code>` is one of the refuse codes in [Replication](/docs/replication#when-the-link-fails) |
| `cannot follow self` | `FOLLOW` naming this server's own listener |
| `already primary` | `PROMOTE` on a primary |
| `handover unresolved; promote <host>:<port> or use FORCE` | `PROMOTE` without `FORCE` on a node left unresolved by a handover |
| `cannot promote: loading` | `PROMOTE` on a replica that is installing a full sync or was interrupted in one |
| `cannot promote: <reason>` | `PROMOTE` whose WAL sync or state-file write failed |
| `not primary` | `HANDOVER` on a replica |
| `handover target is not a streaming replica` | `HANDOVER` naming no replica the primary lists with `state=streaming` at that address and port |
| `handover timed out; still primary` | the target did not acknowledge the final sequence within `<timeout_ms>` |
| `handover rejected: <code>; still primary` | the target refused to become primary; `<code>` is `not_following`, `position_mismatch`, `loading`, `durability_failed` or `window_exceeded` |
| `handover failed: <reason>; still primary` | the primary could not make its WAL durable or write its state file during the handover |
| `handover unresolved; this node is now a replica` | the target did not answer the promotion within the window; this node now follows it |
| `CACHE requires subcommand: STATS\|CLEAR\|ENABLE\|DISABLE` | `CACHE` arity |
| `Unknown CACHE subcommand: <S>` | unknown `CACHE` subcommand |
| `CACHE <S> takes no arguments` | `CACHE` subcommand followed by any token |
| `Cache controller is not initialized` | `CACHE STATS` or `CACHE CLEAR` on a server with no cache controller |
| `Runtime variable manager is not initialized` | `CACHE ENABLE` or `CACHE DISABLE` with no variable manager |
| `DEBUG requires 1 argument: ON\|OFF` | `DEBUG` arity |
| `Invalid DEBUG value: <A> (must be ON or OFF)` | `DEBUG` argument other than `ON` or `OFF` |
| `SET requires 2 arguments: <variable_name> <value>` | `SET` arity |
| `GET requires 1 argument: <variable_name>` | `GET` arity |
| `SHOW requires subcommand: VARIABLES` | `SHOW` arity |
| `Unknown SHOW subcommand: <S>` | `SHOW` followed by anything but `VARIABLES` |
| `SHOW VARIABLES takes at most 2 arguments: [LIKE <pattern>]` | `SHOW VARIABLES` followed by anything but one `LIKE <pattern>` |
| `Unknown variable: <name>` | unknown runtime variable |
| `Variable '<name>' is immutable (requires restart)` | write to an immutable variable |
| `Invalid <name> value: <v> (must be true, false, on, off, yes, no, 1 or 0)` | `SET` of a boolean variable to another spelling |
| `Invalid <name>: <v> (must be 0 to <max>)` | `SET` of `replication.wal_retain_mb`, `replication.max_lag_mb` or `memory.limit_mb` to a value that is not an integer or is outside its range, such as `Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)` |
| `Invalid <name>: <v> (must be 0 or greater)` | `SET` of `cache.ttl_sec` or `cache.min_query_cost_ms` to a value that is not a number or is negative |
| `Invalid logging.level value: <v> (must be trace, debug, info, warn or error)` | `SET logging.level` to an unknown level |

Error codes are partitioned by module:

| Range | Module |
|---|---|
| 1000–1999 | configuration |
| 2000–2999 | event processing |
| 3000–3999 | command parsing |
| 4000–4999 | vector and similarity |
| 5000–5999 | storage and snapshot |
| 6000–6999 | network and server |
| 7000–7999 | client |
| 8000–8999 | cache |

The TCP surface reports the message only. The [HTTP surface](/docs/http-api) maps the code to a status.

### Refusals by server state

A request refused because of a server state gets one token and one text, on every path that can reach it. The HTTP surface answers the same state with the same token and the status in the [HTTP API](/docs/http-api#refusals-by-server-state).

| State | Line |
|---|---|
| Role change in progress | `ERROR READONLY Role change in progress` |
| Replica | `ERROR READONLY Replica; writes go to the primary`, then the connection closes |
| Lock-mode snapshot | `ERROR READONLY Snapshot in progress` |
| Persistence failure | `ERROR PERSISTENCE Writes are refused until restart` |
| Memory limit | `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` |
| Snapshot load publishing | `ERROR LOADING Snapshot load in progress` |
| Shutdown | `ERROR SHUTDOWN Server is shutting down` |
| `DUMP LOAD` on a replica | `ERROR CONFLICT DUMP LOAD is not allowed on a replica` |
| Not authenticated | `ERROR NOAUTH Authentication required` |
| Wrong password | `ERROR WRONGPASS Invalid password` |
| Address outside `network.allow_cidrs` | `ERROR NOPERM Access denied by network.allow_cidrs`, sent at accept, then the connection closes |
| Connection limit | `ERROR SERVER_BUSY Too many connections (performance.max_connections)` |
| Per-address connection limit | `ERROR SERVER_BUSY Too many connections from this address (performance.max_connections_per_ip)` |
| Rate limit | `ERROR RATELIMIT Rate limit exceeded` |
| Snapshot operation already running | `ERROR SNAPSHOT_BUSY Another snapshot is already in progress` |

A connection refused at accept gets its line written once, without waiting, and is then closed. The line can be lost if the peer is not reading.

What a client can do after a refusal depends on the token:

| Token | What follows |
|---|---|
| `READONLY` | the request may be resent unchanged, because nothing was applied; it is the only token that allows this |
| `LOADING` | the refusal clears when the load finishes |
| `PERSISTENCE`, `SHUTDOWN` | the refusal does not clear without an operator or a restart |

## nvecd-cli

`nvecd-cli` is a REPL and a one-shot command runner over the same protocol. It connects over TCP, or over a Unix domain socket with `-s`. The socket is the way in for a deployment that has disabled the TCP listener.

```text
Usage: nvecd-cli [OPTIONS] [--] [COMMAND]
```

| Flag | Meaning |
|---|---|
| `-h`, `--host HOST` | server hostname or IPv4 address (default `127.0.0.1`) |
| `-p`, `--port PORT` | server port, 1 to 65535 (default `11017`) |
| `-s`, `--socket PATH` | path of the server's Unix domain socket (`api.unix_socket.path`); cannot be combined with `-h` or `-p` |
| `--retry N` | retry the connection N times when it is refused (default `0`) |
| `--wait-ready` | keep retrying until the server accepts, up to 100 attempts |
| `--password-file FILE` | read the `AUTH` password from a private file |
| `--password-env NAME` | read the `AUTH` password from an environment variable |
| `--raw` | print replies exactly as the server sent them |
| `--help` | print usage and exit |
| `--version` | print `nvecd-cli <version>` and exit |
| `--` | end of options; everything after it is the command |

An unknown flag is refused.

The CLI runs in one of two modes:

- One-shot: the first argument that is not a flag starts the command. Everything from there on is joined with single spaces and sent as one command, and the process exits.
- Interactive: with no command, the CLI enters interactive mode. `help` prints every command with its full option set, and `quit` or `exit` leaves (both are case-insensitive).

The help text and tab completion are generated from the server's command table. `AUTH` lines never enter the readline history.

Quote any argument containing `<`, `>`, `|`, `(` or `)`: `nvecd-cli SIM item1 10 'filter=price>10' 'exclude=a|b'`.

Retries and reply timeouts:

- `--retry N` waits 3 seconds between attempts.
- `--wait-ready` is `--retry 100` (about 5 minutes). When both are given, the later one applies.
- Each reply is awaited for 5 seconds. `DUMP SAVE`, `DUMP LOAD`, `DUMP VERIFY` and every `REPLICATION` subcommand except `STATUS` wait up to one hour.

### Exit status

| Status | Meaning |
|---|---|
| `0` | success; in interactive mode also `quit`, `exit` or end of input |
| `1` | the server answered with an `ERROR` reply |
| `2` | usage error: an unknown flag, a bad value, conflicting options, or an empty argument |
| `3` | connection or transport failure; in interactive mode, a lost connection whose reconnect fails |

Every error goes to stderr, and nothing but replies goes to stdout. A server error renders as `(error) <TOKEN> <text>`. A usage error is prefixed with `nvecd-cli:`.

```bash
$ nvecd-cli VECSET item42 0.1 0.2 0.3 0.4
(error) GONE Item is deleted: item42
$ nvecd-cli --port2 7
nvecd-cli: unknown option '--port2' (see nvecd-cli --help)
$ nvecd-cli -p 0 INFO
nvecd-cli: -p: Invalid port: 0 (must be 1 to 65535)
$ nvecd-cli --password-file a --password-env B INFO
nvecd-cli: --password-file and --password-env are mutually exclusive
```

### Output

Replies are rendered for reading:

| Reply | Printed as |
|---|---|
| a search reply | `(N results)` followed by `1) <id> (score: <score>)` lines, with the score exactly as the wire sends it (four decimals) |
| `GET <var>` | the value alone |
| an `OK <WORD>` status reply | the word without `OK ` |
| `OK DEBUG_ON`, `OK DEBUG_OFF` | `Debug mode enabled`, `Debug mode disabled` |

`--raw` skips the rendering and prints the reply exactly as received. With `--raw`, errors keep their wire form on stderr.

```bash
$ nvecd-cli --raw SIM item1 2
OK RESULTS 2
item7 1.0000
item3 0.0000
END
```

```bash
$ nvecd-cli -p 11017 INFO
INFO

# Server
version: 0.9.0
...

$ nvecd-cli -p 11017 BOGUS; echo "exit=$?"
(error) SYNTAX Unknown command: BOGUS
exit=1
```

An error response exits non-zero, which makes the one-shot form usable in scripts.

Retries apply only to a refused connection. A name that does not resolve, or any other connection error, fails immediately. Over a Unix socket a missing socket file is retried as well, because the server creates it after it starts.

```bash
$ nvecd-cli -s /var/run/nvecd.sock INFO
```

`--password-file` and `--password-env` are mutually exclusive.

The password file must:

- be a regular file owned by the current user
- have mode `0600` or stricter
- not exceed 4096 bytes
- contain no CR, LF or NUL

One trailing newline is stripped. The password is sent with `AUTH` immediately after connecting. A rejected password aborts before any command runs.

```bash
$ NVECD_PASSWORD=s3cret nvecd-cli --password-env NVECD_PASSWORD VECSET item1 0.1 0.2 0.3 0.4
VECSET
```

When standard input is not a terminal, `nvecd-cli` reads it line by line without a banner, a prompt, line editing or history, so stdout carries the replies alone.

When built with readline available, interactive mode has history and context-aware tab completion for command names, subcommands, `mode=` values, `events_norm=popularity` and `fusion_method=rrf`.

`# EXPLAIN` and `# DEBUG` blocks are printed line by line; `# EXPLORE` rows are numbered like results:

```bash
$ nvecd-cli -p 11017 REC carol 4 mode=events explore=0.5:0
(1 results)
1) tripod (score: 4750.0000)
# EXPLORE 2
1) cold1 (score: 0.6100)
2) cold2 (score: 0.5800)
```

## See also

- [HTTP API](/docs/http-api) - the same commands as JSON over HTTP
- [Client library](/docs/client-library) - the C and C++ client for this protocol
- [Configuration](/docs/configuration) - the keys behind the defaults these commands use
- [Getting started](/docs/getting-started) - a first session with these commands
