---
title: nvecd events and co-occurrence scoring, decay and retention
description: Learn how nvecd turns EVENT commands into co-occurrence scores, and how popularity normalization, decay, retraction and retention bounds shape them.
---

# Events and co-occurrence

nvecd derives item-to-item association from behaviour. Items that appear in the same context are treated as related, and the strength of that relation is a score built from what each context currently holds. This page is for anyone who sends `EVENT` commands or tunes the event keys. It covers what a context is, what the three event verbs mean, how the pairwise score is computed, normalized by popularity, decayed and taken back, and what the retention bounds discard.

<DocDiagram name="co-occurrence" alt="Items that appear in the same context each hold a score, and the product of the two scores is added to a symmetric edge stored in both directions. A pair seen in more contexts accumulates a higher score, a pair recorded far apart in time is weighted down by the half-life, and the retention bounds trim the matrix on every write. SIM with mode=events reads an item's row of that matrix." />

Command syntax is listed in full in [protocol](/docs/protocol). Every key named here is described alongside its range in [configuration](/docs/configuration).

## Contexts

A context is the grouping key of an `EVENT` command: its first argument. Every event carries one. Two items co-occur when the same context holds a state for both of them.

A context holds at most one state per item. A state is the item's current score plus the timestamp of the newest event applied to it. The co-occurrence index is derived from those states, so a context contributes what it holds now, not the events that led there.

A context is an opaque identifier. Choose it by what "related" means for the workload:

| Context | Groups |
|---|---|
| a user ID | the items one person interacted with |
| a session ID | the items seen in one visit |
| an order ID | the items bought together |

Narrower contexts produce sharper associations from fewer events. Wider ones fill the index faster but blur unrelated interests together.

Contexts do not nest and are not enumerated at query time. The co-occurrence index they feed is global, so `SIM` never takes a context argument.

An identifier may not be empty and may not contain a space, a control character or `0x7F`. Bytes at or above `0x80` are accepted, so UTF-8 identifiers work. The same rule applies to item IDs.

## The three verbs

```nvecd
EVENT user1 ADD item42 80
EVENT user1 SET item42 100
EVENT user1 DEL item42
```

Each returns `OK EVENT`. All three accept a trailing `timestamp=<unix_seconds>`. Without it, the server stamps the event with its own clock.

Every verb is a transition of the item's state in that context. `old` is the item's current score there, or 0 when the context holds no state for it:

| Verb | New score | Use |
|---|---|---|
| `ADD n` | `min(100, old + n)` | a click, a view, a play; repeats build up and saturate at 100 |
| `SET n` | `n` | a rating, a like, a bookmark; overwrites |
| `DEL` | `0` | an unlike, a removed bookmark, a dismissed recommendation |

Scores on `ADD` and `SET` are integers in the inclusive range 0–100, checked both at parse time and in the event store.

`DEL` carries no score slot. It does not remove the state. It leaves a state at score 0 in the context, and that state:

- still counts as seen, so `REC` with `exclude_seen` keeps the item out of the results,
- takes part in no pair,
- is not a seed.

`SET <ctx> <item> 0` and `ADD <ctx> <item> 0` on a new item leave the same state at score 0. To forget a whole context, use `CTXDEL`.

Each verb treats the event's timestamp differently:

| Verb | Timestamp the state keeps | Event older than the state |
|---|---|---|
| `ADD` | the later of the state's and the event's, so an `ADD` that arrives late never makes a state look older | applied |
| `SET`, `DEL` | the event's | changes nothing; see [Events that change nothing](#events-that-change-nothing) |

Arrival order decides the final state only in some cases:

| Events a context receives | Final state |
|---|---|
| only `ADD` events (which stop at 100) and `SET 100` | the same in any arrival order: the sum saturates at the same value in any order, and the timestamp is the latest of the events |
| any other `SET` | the one with the later timestamp wins; with the same timestamp, the last one to arrive |

Two limits apply to the first row. The `ADD` window of `dedup_window_sec` drops a repeat by the difference between the two events' timestamps. The state that `context_buffer_size` pushes out depends on the scores and on which states were changed last.

In a full context, a state at score 0 is the first to make room for the next new item (see [The state list](#the-state-list)). A full context that holds no state at score 0 therefore has no room for a new state at score 0. There, `DEL`, `SET 0` and `ADD 0` on an item that has no state change nothing:

- they leave no state, so `exclude_seen` does not cover the item,
- they send no negative signal,
- they are counted as deduplicated events.

To know whether an item is held before deleting it, read the context with `CTXGET`.

### Reading a context

`CTXGET <ctx>` returns the states a context holds, each with its item, score and timestamp. They are ordered by the time of the last change, oldest first. The next new item pushes out the first state at score 0, or the first state when none is at score 0.

Reading does not change that order, does not use the query cache and is not written to the write-ahead log. A context the server does not know answers with zero states. The HTTP form is `GET /ctxget?ctx=<ctx>`. Both forms are described in [protocol](/docs/protocol#ctxget) and [http-api](/docs/http-api#get-ctxget).

### Events that change nothing

An event that leaves the item's state exactly as it is changes nothing. Every such event is handled like any other deduplicated event:

- it is answered `OK EVENT`,
- it is not stored and not written to the write-ahead log,
- it is not counted in the `total_events` that `INFO` reports.

These events change nothing:

| Event | When |
|---|---|
| any verb | the score is the same and the timestamp is no later than the stored one |
| `ADD 0` | the item has a state |
| `SET` or `DEL` | its timestamp is older than the item's state; it also sends no negative signal |
| a state at score 0 for a new item | the context is full and holds no state at score 0, since that state would be the one pushed out |
| `DEL`, `SET 0` or `ADD 0` for a context that does not exist | a nonzero `max_contexts` is reached |

The first row makes re-sending a `SET` or a `DEL` with the same `timestamp=` idempotent, whatever the time between the two.

An event for an item that `ITEMDEL` deleted is handled the same way: it is answered `OK EVENT` and then dropped, with nothing stored and nothing written to the write-ahead log. `INFO` counts it in `deleted_item_events_dropped` rather than in `total_events`.

The `max_contexts` case creates no state, so the item appears in neither `CTXGET` nor `exclude_seen`, and replay judges it the same way.

Replaying a seeding run that carries its own timestamps changes nothing, event by event, when four conditions hold:

- the run uses `SET` and `DEL` only; an `ADD` is recognised as a repeat only inside `dedup_window_sec`,
- no two events of the run for the same item carry the same timestamp; with a tie, a replay stopped part-way can leave the value that arrived first, and a replay run to the end leaves the same states,
- the context holds fewer than `context_buffer_size` states, which `CTXGET` counts,
- the context has not been evicted by `max_contexts` or removed by `CTXDEL` since the first run.

Each replayed event then meets a state at least as new as itself. The states and the index stay as one run left them, wherever the replay stops.

A replay that crosses the list's limit does not give the same result. An item that was pushed out re-enters as a new state and pushes out another, which may be one from live activity. With `retract_on_evict` off, the contribution of the first copy is also still in the index, so the replay counts it twice.

An event that carries the same score and a newer timestamp is stored and logged. Its effects:

- It moves the state's recency, which decides the state's place in the context's list and its weight as a `REC` seed.
- It does not change the score, so it does not move the state's position in the decay schedule.
- With `temporal_cooccurrence` disabled, it changes no co-occurrence or popularity value.

An event without `timestamp=` is never older than the state it meets. The server stamps a `SET` or `DEL` with its clock, or with the state's timestamp when that is later. A repeated `SET` without a timestamp is therefore an event of this kind. The exception is a state whose timestamp is ahead of the server's clock: there the repeat changes nothing. To make an item count as freshly engaged again, send `DEL` and then `SET`.

## The path an event takes

<DocDiagram name="event-path" alt="An EVENT command passes five steps. Admit parses the TCP line or HTTP body, admits the write and serializes it, so one write applies at a time. Prepare resolves the timestamp from timestamp= or the server clock, computes the new score and decides whether anything changes; an ADD repeated within the window, or an equal state, is answered OK EVENT and counted, and nothing is logged or applied. Log appends the resolved score, verb and timestamp to the write-ahead log before memory changes, when wal.enabled is on; a failed append leaves every store untouched. Apply updates the context, re-scores the item's pairs and trims the touched items. Reply invalidates the cache entries naming the item and returns OK EVENT. Replay from the write-ahead log enters at the apply step and does not log the record again." />

An accepted event is applied to its context's state list, and the change is then scored. The new state is compared with the state it replaces. Each other state in the context contributes the difference to the pair it forms with the item.

The state list and the resulting transition are captured under the same lock. Two events arriving concurrently in one context therefore each see a distinct prior view, and no pair is lost or double-counted.

Scoring is incremental: only the pairs of the changed item are touched, and states that did not change are not re-paired.

### The state list

Each context owns a list of item states, ordered by when each was last changed, oldest first. `context_buffer_size` (default 50) is the number of distinct items a context keeps. Memory is allocated as states arrive, so a context with three items holds three states regardless of the limit.

A changed state moves to the end of the list. An event for an item the context already holds never drops anything. When the list is full and an event arrives for a new item, the list drops one state:

1. the state at score 0 changed longest ago; states at score 0 go first because they take part in no pair,
2. when no state is at score 0, the state at the front, the one changed longest ago.

A new item's state at score 0 that arrives at a full list without a state at score 0 would itself be the one dropped. That event changes nothing (see [Events that change nothing](#events-that-change-nothing)).

A dropped state no longer takes part in later scoring. What happens to the contribution it already made depends on `retract_on_evict`, described under [Retention bounds](#retention-bounds).

`context_buffer_size` bounds how many items a pair can be drawn from within one context. It therefore also bounds the cost of one event: scoring compares the changed item with every other state in the list.

### Deduplication

`ADD` repeats inside a time window are dropped before the transition is computed. The window works like this:

- A bounded LRU cache of `dedup_cache_size` entries (default 10000) is keyed by `(context, item, score)`.
- Each entry holds the latest timestamp among the accepted events for that triple.
- A repeat of the same triple within `dedup_window_sec` is counted and dropped.
- A deduplicated repeat does not refresh the entry, so a burst of repeats cannot extend the window.

Setting `dedup_cache_size` to 0 disables the `ADD` window, and so does setting `dedup_window_sec` to 0. Without the window, a repeated `ADD` is applied each time and raises the score until it saturates at 100.

Idempotency of `SET` and `DEL` does not use the cache. It follows from the state list, as described above, and holds with `dedup_cache_size` at 0.

After a restart from a snapshot the cache starts empty, because a snapshot holds states and not the events that produced them. An `ADD` re-sent shortly after a restart is therefore not deduplicated by the window. Events replayed from the write-ahead log seed the cache as they are applied.

A deduplicated event is still an accepted command. It is not written to the write-ahead log, and it changes no state and no score.

## How the pairwise score is computed

A context contributes to the edge between items `i` and `j` when it holds a state for both, with scores `s_i` and `s_j`:

```text
contribution = s_i * s_j
```

The edge in the index is the sum of the contributions of every context. It is stored in both directions, so the matrix is symmetric and both directions always carry the same number. With the 0–100 score bound, one context contributes at most 10000 to a pair. A pair with a zero contribution creates no edge.

An event changes a context's contributions by the difference between the new state and the one it replaces. Setting an item from 40 to 70 adds `(70 - 40) * s_j` to each of its pairs. Setting it to the value it already has adds nothing.

An item's popularity, which `TOP` ranks by, is built the same way: the sum of its current scores over every context.

With `temporal_cooccurrence` enabled, a contribution is additionally weighted by the distance between the two states' timestamps:

```text
contribution = s_i * s_j * max(2^(-|t_i - t_j| / temporal_half_life_sec), 1e-6)
```

The quantity being decayed is the interval *within the pair*, not how old either state is. Two states a half-life apart contribute half as much as two simultaneous ones. Two states that are both a year old and were recorded seconds apart decay by nothing at all. `temporal_half_life_sec` answers "how far apart may two actions be and still count as one behaviour", not "how long should an association last". The latter is the decay scheduler's job, described under [Decay](#decay).

The weighting is computed per pair from the two timestamps alone. The floor of `1e-6` keeps a widely separated pair from vanishing into exactly zero. The default half-life is 86400 seconds.

`SIM ... mode=events` returns the neighbours of the queried item sorted by this score, descending, with non-positive scores excluded. An item the index does not know is not an error in this mode: the answer is an empty result.

## Popularity normalization

A raw co-occurrence sum favours items that appear everywhere. An item present in thousands of contexts co-occurs a little with almost everything. Its sum then outgrows the sum of an item that co-occurs with the query item in nearly every context it appears in.

`events_norm=popularity` divides each edge by the popularity of both of its items:

```nvecd
SIM item42 10 mode=events events_norm=popularity
REC u_alice 10 mode=events events_norm=popularity
```

```text
norm(i, j) = C_ij / sqrt(max(P_i, 1) * max(P_j, 1))
```

- `C_ij` is the effective value of the edge. As without the option, only positive edges are used.
- `P` is an item's effective popularity, the same value `TOP` ranks by. An item with no popularity entry, or one at or below `1e-6`, counts as 0 and therefore divides by `max(P, 1) = 1`.

The value is computed in double precision and returned as a float. Results are ordered by the returned float, descending, with ties broken by ascending item ID. The `top_k` boundary is drawn on the same float.

`events_norm=none`, the default, returns the raw sums. Where the option is accepted:

| Command | `events_norm` |
|---|---|
| `SIM`, `REC` in `mode=events` | accepted |
| `SIM`, `REC` in `mode=fusion` | accepted; it changes the event list before the fusion step, so it applies under both fusion methods |
| `SIM`, `REC` in `mode=vectors` | refused as `events_norm= applies only to mode=events or mode=fusion` |
| `SIMV`, `TOP` | rejected |

Take a hub `H` that appears in 50 contexts and shares 3 of them with `item42`, and a niche item `N` that appears in 2 contexts and shares both with it. Every state is at score 100:

| Item | `C` | `P` | Raw rank | `C / sqrt(P)` |
|---|---|---|---|---|
| `H` | 30000 | 5000 | 1 | 424.3 |
| `N` | 20000 | 200 | 2 | 1414.2 |

In a `SIM` the query item's own popularity divides every candidate equally. The order is therefore decided by `C_ij / sqrt(max(P_j, 1))`, the last column. Dividing by the query item's popularity as well keeps `SIM` and `REC` on one formula. On a `REC` with several seeds, it also keeps the row of a popular seed from dominating the sum.

### What the value measures

When the states of a pair are at the same decay position:

```text
norm(i, j) = cos_w(i, j) * sqrt(m_i * m_j)
```

- `cos_w` is the cosine of the two items' context vectors, weighted by score.
- `m_x` is the item's mean score weighted by contribution, between 1 and 100.

When every state has the same score `s`, `norm(i, j)` is `s` times the number of shared contexts divided by the square root of the product of the two context counts. That is the cosine of the two context sets, times `s`.

Two consequences follow. First, the value is a ranking scale, not a 0–1 similarity, with an upper bound of 100 for pairs at the same decay position. Second, it keeps a bias towards strong reactions. At equal overlap, an item engaged at score 100 ranks above one engaged at score 1 by these factors:

| Measure | Factor |
|---|---|
| raw sum | a hundred times |
| `events_norm=popularity` | ten times |
| exact cosine | equal |

A pair whose states are at different decay positions can exceed 100. The edge of a pair is placed at its newer state, while the popularity of an item last engaged long ago has already decayed. An old item paired with fresh states therefore divides by a smaller number than an item of the same generation. With `explain=on`, an `event_score` above 100 identifies such a row.

### The floor of 1

`max(P, 1)` stops the denominator at 1, the amount a single state at the smallest positive score adds to popularity before decay. An item whose popularity is below 1 is not divided. A nearly unknown item therefore cannot spike to a large value, and `norm(i, j) ≤ C_ij` always holds.

The floor is an absolute value on a scale that decays. Every decay cycle shrinks all popularity values, so the share of items below the floor grows after each cycle and shrinks again as events arrive. The ranking among those items is then the raw ranking.

### Interaction with the rest of the index

- `max_neighbors_per_item` keeps each item's strongest edges by absolute raw score, which are the hub edges. An edge to a niche item that would rank high after normalization can already have been trimmed, and nothing reports which. Raise `max_neighbors_per_item` on a deployment that relies on the option.
- Items carried over from a version 1 snapshot have edges but no popularity, as [persistence](/docs/persistence) describes. They are not divided, while items that received events since are, and an [exploration slot](/docs/use-cases/real-time-feed#exploration-slots) counts them all as unpopular. Use neither option on such data, or send the events again; each item is corrected as new events for it arrive.
- `min_score` applies to the returned value, so a cutoff tuned on raw sums has to be chosen again. A raw cutoff left in place usually drops every row.
- With `explain=on`, `event_score` is the normalized value, the one that entered fusion, and the `seeds` of a `REC` are ordered by their normalized contribution.
- The cost is one popularity lookup, one square root and one division per edge read.

The query cache keys on the option and on a popularity generation; see [caching](/docs/caching#the-cache-key).

## Decay

Two independent mechanisms reduce old associations. They measure different things, and they are easy to confuse.

<DocDiagram name="two-decays" alt="Global decay multiplies every score in the whole index by decay_factor every decay_interval_sec, lazily, and answers how long an association lasts. Temporal decay weights each pair by the gap between its two timestamps, halving per temporal_half_life_sec, and answers how far apart two actions may be and still count as one behaviour." />

| | `temporal_cooccurrence` | Decay scheduler |
|---|---|---|
| Measures | the gap between the two states' timestamps of one pair | absolute age |
| Scope | each pair, from its two timestamps | the whole index |
| Rate | halves per `temporal_half_life_sec` (default 86400) | multiplies by `decay_factor` (default 0.99) every `decay_interval_sec` seconds (default 3600) |
| Answers | how far apart two actions may be and still count as one behaviour | how long an association lasts |

`temporal_cooccurrence` weights each pair as described in [How the pairwise score is computed](#how-the-pairwise-score-is-computed). It does not know or care how old the pair is in absolute terms. Absolute ageing is the scheduler's job.

The decay scheduler ages the whole index. Each cycle multiplies every score, co-occurrence and popularity alike, by `decay_factor`. The multiplication is lazy: the index advances a single decay position in constant time, whatever its size, and a value is brought up to date when it is next read or written. Readers and writers are not held up by a decay pass, and the cost does not grow with the number of edges.

A background sweep reclaims what decay leaves behind. It runs in short slices every 200 ms and removes:

- every edge whose effective absolute value has fallen below `min_support`, or below `1e-6` when `min_support` is 0,
- the popularity entries that fell to `1e-6` or below,
- items left with no neighbours.

The sweep pauses while a background snapshot is being written and while writes are refused. Search results never include a value below the threshold, so the sweep affects memory use and not answers. `INFO` reports its progress as `cooccurrence_sweep_passes` and `cooccurrence_sweep_removed`.

The size-based bound `max_neighbors_per_item` is applied to the rows a write touches, and once more after a snapshot is loaded. It is not part of the decay pass.

The schedule survives restarts. The index records the time of the newest decay, and the snapshot and the write-ahead log carry it. On start the scheduler:

1. reads that time,
2. when `n` whole intervals have elapsed since then, applies `decay_factor` to the power of `n` in one step,
3. schedules the next decay one interval after the last one it accounts for.

<DocDiagram name="decay-catch-up" alt="A timeline from the last recorded decay through three and a half hours of downtime at an interval of 3600 seconds: on start three intervals are applied at once as decay_factor to the third power, and the next decay falls 30 minutes later. A wall clock earlier than the last decay, or more than 366 days ahead of it, makes the scheduler refuse to decay." />

A server that was down for three and a half hours with `decay_interval_sec: 3600` therefore decays three intervals' worth immediately on start, and the next decay falls half an hour later. A restart changes nothing about how much an association has aged.

When no decay has ever been applied, the scheduler records the current time without decaying anything, and the schedule counts from there. Every later tick applies the same rule, so a tick skipped while writes were refused is made up at the next one.

The scheduler refuses to decay when the clock cannot be trusted:

| Wall clock, against the recorded time of the last decay | Result |
|---|---|
| earlier | decay refused |
| more than 366 days ahead | decay refused |

On a refusal it logs the error event `decay_clock_untrusted` with the two times and tries again at the next tick, so a corrected clock resumes decay without intervention. A catch-up long enough to bring the factor to zero clears the index, which is the correct limit of a long enough stop.

The two decay keys:

| Setting | Effect |
|---|---|
| `decay_interval_sec` at 0 | disables the scheduler; scores keep their value indefinitely and nothing ages out, but the background sweep still runs |
| `decay_factor` not finite, or outside 0–1 inclusive | rejected at config load, so the server does not start with it |
| `decay_factor` at exactly 0 | clears the entire index on the next cycle |

## Negative signals

With `negative_signals` enabled, a `DEL` does more than stop contributing. This applies to a `DEL` that changes the state of an item whose score was positive, or of an item the context had not seen. For each other state `p` in the context with a positive score, `p.score * negative_weight` (default 0.5) is subtracted from both directions of the pair between the deleted item and `p`.

This subtraction is a penalty on top of taking back the item's own contribution. Nothing later undoes it.

A score driven to zero or below:

- is kept in the matrix but excluded from search results, which return only positive scores,
- stays subtractable, so repeated removals push it further down,
- survives a snapshot round trip, so a restart does not silently reset the baseline a negative signal established,
- moves back toward zero with decay along with everything else, and is removed by the sweep once its absolute value drops below the threshold.

## Retraction

Because the index is defined by the states of the contexts, a state can be taken back. A `DEL` subtracts the contribution of the state it zeroes from every pair and from the popularity of the item, as of the moment that contribution was added. The item is left with exactly what the other states give it. Setting an item to 0 and setting it back to its value in a loop leaves no trace in the index.

What one `DEL` changes, across this section, [Negative signals](#negative-signals) and [The three verbs](#the-three-verbs):

| What changes | The change | When | Undone later? |
|---|---|---|---|
| the item's state in the context | its score becomes 0; the state stays and counts as seen, so `exclude_seen` keeps the item out of `REC` | whenever the `DEL` changes the state | a later `ADD` or `SET` gives it a score again |
| the context's seeds | the item stops being a seed for `REC` | same | when its score is positive again |
| the item's pairs and popularity | the state's own contribution is subtracted, as of when it was added | the state had a positive score | a later positive score adds a new contribution |
| the pairs with each other positive state `p` | `p.score * negative_weight` is subtracted from both directions | `negative_signals` is on, and the item had a positive score or no state | never; it only fades with decay |
| cached results | entries referencing the item are erased | whenever the `DEL` changes the state | — |

`CTXDEL <ctx>` takes back an entire context. It subtracts the contribution of every state the context holds, then removes the context and its states. The HTTP form is `POST /ctxdel` with `{"ctx": "<ctx>"}`. For both forms:

- the answer is success, `OK CTXDEL` over TCP, whether or not the context existed, so a repeated `CTXDEL` does nothing,
- a known context is written to the write-ahead log first; an unknown one is not written,
- cached search results that involve the context's items are invalidated.

::: warning CTXDEL cost
The cost of `CTXDEL` grows with the square of the number of states in the context, because every pair of states is retracted once. 100 states mean 4,950 pairs, and a context at the `context_buffer_size` limit of 10,000 means about 50 million. Other writes wait while it runs; reads continue between steps. Keep `context_buffer_size` modest on a deployment that deletes contexts.
:::

Retraction is exact for what the state table still holds, and approximate where the table no longer reaches:

| Case | What retraction does |
|---|---|
| an edge removed by `max_neighbors_per_item` or `min_support` | Nothing is left to subtract. A retraction never drives an edge below zero, so it takes back nothing on such a pair. It can take away a part of what other contexts added to the same edge after the trim. |
| a state dropped by `context_buffer_size` or `max_contexts`, `retract_on_evict` off | The state keeps the contribution it made. It is no longer in the table to be taken back, so it only fades with decay, and with `decay_interval_sec` at 0 it stays. |
| the same, `retract_on_evict` on | The contribution is taken back when the state is dropped. `CTXDEL` of every remaining context then empties the index, within the other approximations in this table. |
| `temporal_cooccurrence` on | A retraction recomputes the weight of each pair from the half-life in force now. After `temporal_half_life_sec` or `temporal_cooccurrence` changes across a restart, the amount subtracted for a state loaded before the change differs from what was added. The result is approximate, stops at zero and never goes negative. |
| a negative signal | It is a penalty rather than a contribution and is not taken back. |
| edges and popularity loaded from a snapshot written by an older version | They are not tracked. Changing or deleting a state loaded from such a snapshot does not subtract the carried-over amount. Only the contributions added after the load can be taken back. |

## Retention bounds

::: warning Bounds discard data permanently
Three bounds cap what the index and the event store retain. All three default to unlimited or to a fixed size, and all three discard data permanently when they bite.
:::

<DocDiagram name="retention-bounds" alt="Where each bound cuts: max_neighbors_per_item and min_support trim edges in the co-occurrence index, context_buffer_size drops a state from a context, and max_contexts evicts a whole context. With retract_on_evict off a dropped state's contribution stays in the index and fades with decay; with it on the contribution is subtracted in the same write." />

| Bound | Caps | Discards |
|---|---|---|
| `max_neighbors_per_item` | the neighbour list of one item | the neighbours past the cap, by absolute score |
| `min_support` | the weakest edges | every edge whose absolute score is below the threshold |
| `max_contexts` | the number of contexts in the event store | the context written least recently |

`max_neighbors_per_item` and `min_support` both judge an edge by its *absolute* score. An edge pushed negative by a removal is therefore trimmed on magnitude rather than sign. Both run inside the same write lock as the update that triggered them, once for each ID that update touched. Trimming is part of the write, not a later sweep.

`max_neighbors_per_item` caps the neighbour list of a single item. When an item exceeds it, its neighbours are sorted by absolute score and everything past the cap is erased, from that item and from the reverse direction on each dropped neighbour. The dropped pairs are gone. A later query cannot return them, and they reappear only if the two items are scored together again.

A write grows both endpoints of every new edge, so both are checked. A popular hub is trimmed even when the item that just arrived is small. This is the main lever on co-occurrence memory, which grows with the number of distinct pairs, not with the number of events.

`min_support` erases any edge whose absolute score is below the threshold, in both directions. It removes weak associations such as a pair seen once at a low score, which makes it a noise filter rather than only a memory bound.

Every write prunes the items it touched, so a contribution that leaves a pair below the threshold is erased in the same write and cannot accumulate. A pair is retained only when:

- one contribution clears `min_support` on its own, or
- a contribution lands on an existing edge that the sum lifts above it.

A pair whose every contribution falls short never forms, however often it is scored: `5 × 5 = 25` against a `min_support` of 30, for example. Set it too high and legitimate long-tail associations never appear at all. Decay then lowers surviving edges until they too drop below it.

`max_contexts` caps how many contexts the event store keeps. When a new context arrives and the cap is reached, the context written least recently is evicted: the one whose newest state change is oldest. Reads do not count. The limit accepts values up to 100,000,000, and 0 (the default) means unlimited.

An event at score 0 (`DEL`, `SET 0`, `ADD 0`) for a context that does not exist evicts nothing. While the cap is reached it changes nothing: it is answered `OK EVENT`, is not counted in `total_events` and is not written to the write-ahead log. It creates no state, so the item appears in neither `CTXGET` nor `exclude_seen`, and replay judges such an event the same way.

The evicted context starts from an empty list. Its next event pairs with nothing, so the association between its older and newer items is never formed. What becomes of the scores the context already contributed is decided by `retract_on_evict`, below. A deployment that mints a context per visitor should set a limit, because the number of contexts otherwise grows without bound.

### What a dropped state leaves behind

`context_buffer_size` drops a state, and `max_contexts` drops every state of a context. The key `events.retract_on_evict` chooses what happens to the contribution those states already made:

| | Off (the default) | On |
|---|---|---|
| Contribution of a dropped state | stays in the index and only fades with decay, so the index keeps what it learned after the state was dropped | subtracted in the same write that drops it, as if the state had been set to 0 first: the pairs with the other states it was compared with, and its share of the item's popularity |
| With `decay_interval_sec` at 0 | nothing fades, so the dropped contribution stays for good | the contribution is already gone |
| What `DEL` and `CTXDEL` take back | only what the context still holds | everything, for a context at the limit as for any other; a state the table no longer holds is absent from the index too, and a context that is reset leaves nothing behind |
Off suits a deployment that treats co-occurrence as accumulated knowledge. With it on, the approximations listed under [Retraction](#retraction) apply to this subtraction as they do to `DEL`.

With `retract_on_evict` on, the subtraction adds write cost:

| Drop | Cost |
|---|---|
| a context pushes out another one | a number of pair updates that grows with the square of the states the evicted context held, as for `CTXDEL`; other writes wait for it |
| a state is dropped within a context | one extra update of its pairs in the write that dropped it |

Reads are held up only between steps. With `max_contexts` below the number of live contexts and a large `context_buffer_size`, the first write of a new context pays this cost. [performance](/docs/performance#the-cost-of-retract-on-evict) gives measured figures.

The same applies when a snapshot is loaded under smaller limits than it was written with. The load keeps every state while it reads, then drops what the limits no longer allow, in this order:

1. the oldest contexts,
2. from each context, its states at score 0, the one changed longest ago first,
3. while the context is still over the limit, the states changed longest ago.

With `retract_on_evict` on, the load subtracts what they contributed, so the table and the index agree after the load. With it off, the load only drops them.

Watching these `INFO` fields against the configured bounds shows whether a bound is biting:

| Field | Reports |
|---|---|
| `tracked_ids` | the number of items holding at least one neighbour |
| `contexts` | the number of contexts holding states |
| `contexts_evicted` | in the `# Maintenance` section, the contexts evicted by `max_contexts` |
| `context_states_evicted` | in the `# Maintenance` section, the states dropped by `context_buffer_size` |
| `cooccurrence_bytes` | the memory of the co-occurrence index, which `used_memory_bytes` includes |

## See also

- [Protocol](/docs/protocol) - the full syntax of `EVENT`, `CTXGET`, `CTXDEL`, `SIM` and `REC`.
- [Configuration](/docs/configuration) - every `events.*` key named here, with its range.
- [Fusion](/docs/fusion) - how the event list is merged with the vector list in `mode=fusion`.
- [Caching](/docs/caching) - which writes invalidate cached results.
- [Performance](/docs/performance) - measured cost of `retract_on_evict`.
