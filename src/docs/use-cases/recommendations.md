---
title: Recommendations without training, from co-occurrence
description: 'Build "bought together" recommendations in nvecd from interaction events alone, with no model to train: context keys, scoring, SIM and REC, and decay.'
---

# Recommendations

"Customers who bought this also bought", "people who watched this also watched", "readers of this article also read". If the application records what its users view, buy or click, this is the guide. It needs no embedding model, no item text and no training step. User and item IDs are enough.

## The short version

Send one event per user action:

- `EVENT <user> ADD <item> <score>`, with a higher score for a stronger action, such as 100 for a purchase and 60 for a view.

Then ask:

- `SIM <item> <k> mode=events` for the items chosen together with an item.
- `REC <user> <k> mode=events` for the items to show one user, from what that user already chose.
- `TOP <k>` for the most popular items, for a user with no history yet.

```bash
nvecd-cli -p 11017 EVENT user_alice ADD lamp 100
nvecd-cli -p 11017 EVENT user_alice ADD bulb 100
nvecd-cli -p 11017 EVENT user_bob ADD lamp 60
nvecd-cli -p 11017 EVENT user_bob ADD shade 60
nvecd-cli -p 11017 EVENT user_carol ADD shade 100
nvecd-cli -p 11017 SIM lamp 5 mode=events
```

```text
(2 results)
1) bulb (score: 10000.0000)
2) shade (score: 3600.0000)
```

Alice bought the lamp and the bulb together, so the bulb ranks first for the lamp. Bob only viewed the lamp and the shade, so that pair scores lower. Carol bought the shade, and the shade goes with the lamp, so the lamp is recommended to her:

```bash
nvecd-cli -p 11017 REC user_carol 5 mode=events
```

```text
(1 results)
1) lamp (score: 3600.0000)
```

The rest of this guide covers the model behind these scores, how to choose the grouping key and the scores, how to read `SIM` and `REC` results, `TOP` for users with no history, and the decay and pruning that age old associations out. It is the smallest complete nvecd system, and the other use-case guides assume its vocabulary.

## The model

An `EVENT` records that one item was acted on inside one context. Two items that appear in the same context become co-occurrence neighbours. The strength of that association is the product of the two item scores, summed over every context the pair appears in. `SIM` returns an item's neighbours, highest score first.

That is the whole model. The index exists from the second event onwards; there is nothing to train and nothing to rebuild.

## Choosing a context key

The context is the grouping unit: it decides what "together" means. It is an opaque string, so any grouping the application can name works:

| Context key | Association it produces |
|---|---|
| `user_<id>` | Items the same person acted on, over their recent history |
| `session_<id>` | Items acted on in one visit |
| `order_<id>` | Items bought in one transaction |
| `playlist_<id>` | Items a curator put side by side |

A context holds one state per item, up to `events.context_buffer_size` items. Only items the context currently holds co-occur, so that limit is the window over which "together" is defined. When a new item arrives at a full context, one state is dropped first:

1. a state at score 0, if the context holds one;
2. otherwise the state of the item changed longest ago.

The same limit gives different windows for different keys. A per-user context with the default of 50 associates an item with the 50 items that user touched most recently. A per-order context associates it with the rest of that order and nothing else.

| Context width | Associations | Data needed |
|---|---|---|
| Narrow, such as one order | Sharper | More events before the graph is usable |
| Wide, such as one user's history | Less sharp | A usable graph sooner |

`events.max_contexts` caps how many contexts are retained, evicting the one written least recently first. It defaults to `0`, which is unlimited. A context that is no longer needed is removed with `CTXDEL <ctx>`, which also takes its contribution out of the graph.

Context and item identifiers must be non-empty and must not contain whitespace or control characters. Bytes at or above `0x80` are accepted, so UTF-8 identifiers work.

## Scoring an interaction

The score is an integer in the inclusive range `[0, 100]`. A pair contributes the product of the two scores, so the scale is quadratic rather than linear: two purchases at `100` contribute `10000` to their edge, while two page views at `60` contribute `3600`. A score of `0` creates no edge at all.

A workable ladder for a catalogue application:

| Interaction | Score |
|---|---|
| Purchase | 100 |
| Add to cart | 85 |
| Add to wishlist | 70 |
| Product page view | 60 |
| Impression in a list | 40 |

The absolute numbers matter less than the gaps between them. Choose the gaps so that the ranking they produce is the ranking the application wants.

## ADD, SET and DEL

`EVENT` takes one of three types, each a change to the item's score in that context:

| Type | Meaning | Effect on the item's score in the context |
|---|---|---|
| `ADD` | A stream event: a click, a view, a purchase | Added to the current score, saturating at 100; a repeat within `events.dedup_window_sec` is dropped |
| `SET` | A state event: a rating, a bookmark, a like | Replaces the score; re-sending the same value with the same `timestamp=` is a no-op |
| `DEL` | A removal: an unlike, a removed bookmark | Sets the score to `0`, which takes back what the item contributed |

`SET` is what makes a client safe to retry. Sending `EVENT dave SET camera 90` twice, with the same `timestamp=`, leaves the index in the same state as sending it once, so a resend after a timeout cannot inflate a score.

Seeding a context from a list of favourites with `SET` can likewise be run twice without effect, as long as all of these hold:

- every event carries its own `timestamp=`;
- no two events for the same item share one;
- the list fits in `context_buffer_size`;
- in between, the context has been neither evicted by `max_contexts` nor removed by `CTXDEL`.

## A worked session

Start the server with the shipped example configuration:

```bash
./build/bin/nvecd -c examples/config.yaml
```

Record what three shoppers did. Each shopper is a context; each purchase is an event.

```bash
nvecd-cli -p 11017 EVENT alice ADD camera 100
nvecd-cli -p 11017 EVENT alice ADD lens 80
nvecd-cli -p 11017 EVENT bob   ADD camera 100
nvecd-cli -p 11017 EVENT bob   ADD tripod 95
nvecd-cli -p 11017 EVENT carol ADD lens 80
nvecd-cli -p 11017 EVENT carol ADD tripod 95
```

`nvecd-cli` prints each accepted command without the `OK ` of the wire reply `OK EVENT`:

```nvecd
EVENT
```

Now ask what goes with `camera`:

```bash
nvecd-cli -p 11017 SIM camera 10 mode=events
```

```text
(2 results)
1) tripod (score: 9500.0000)
2) lens (score: 8000.0000)
```

`tripod` scores `9500` because bob bought it alongside `camera` at `100 × 95`. `lens` scores `8000` from alice's `100 × 80`. Carol's pair contributed to the `lens`–`tripod` edge, not to either of `camera`'s.

## Reading the result

`nvecd-cli` renders the response for a terminal. The wire form is a count line followed by one line per result:

```nvecd
OK RESULTS 2
tripod 9500.0000
lens 8000.0000
END
```

Scores in `mode=events` are the raw sums of the products. They are unbounded and grow as more contexts hold the same pair. They are comparable only within one result set: `9500` says nothing on its own.

A raw sum also favours items that many contexts hold. `events_norm=popularity` divides each edge by `sqrt(max(P_i, 1) × max(P_j, 1))`. `P` is the item's popularity: the sum of the scores contexts hold for it.

```bash
nvecd-cli -p 11017 SIM camera 10 mode=events events_norm=popularity
```

In this session `camera` has popularity 200, `tripod` 190 and `lens` 160. `tripod` scores `9500 / sqrt(200 × 190) ≈ 48.73` and `lens` scores `8000 / sqrt(200 × 160) ≈ 44.72`, so the order is unchanged here. On a catalogue with best-sellers it changes: an item bought with everything stops outranking one bought specifically with `camera`. [Events and co-occurrence](/docs/events-and-co-occurrence#popularity-normalization) describes the value and its scale.

Omitting `mode=` selects fusion, which is the default mode. What a fusion query returns depends on which sides have candidates:

| Candidates from | Fusion score |
|---|---|
| Events only, as with no vectors in the store | The events-mode answer, raw sums included: a lone source is taken at weight one and is not normalised |
| Both events and vectors | Min-max normalised to `[0, 1]` |

With no vectors in this session, the default mode gives the events-mode answer:

```bash
nvecd-cli -p 11017 SIM camera 10
```

```text
(2 results)
1) tripod (score: 9500.0000)
2) lens (score: 8000.0000)
```

Adding vectors to the store therefore changes the scale of this query from raw sums to `[0, 1]`, and a cutoff tuned against these numbers stops meaning anything. An events-mode query with a raw cutoff stays predictable either way:

```bash
nvecd-cli -p 11017 SIM camera 10 mode=events min_score=9000
```

## Ageing associations out

Co-occurrence scores grow without bound as contexts are added unless something removes weight. Two independent mechanisms do that:

| Mechanism | Keys | Default | Effect |
|---|---|---|---|
| Global decay | `events.decay_factor`, `events.decay_interval_sec` | `0.99` every hour | Multiplies every score in the index by the factor once per interval; the schedule carries across restarts |
| Pruning by score | `events.min_support` | Disabled | Removes edges whose score falls below the threshold |
| Pruning by rank | `events.max_neighbors_per_item` | Disabled | Keeps only the strongest neighbours of each item |

Slower decay suits stable preferences; faster decay suits catalogues where relevance turns over quickly. Pruning drops what has already decayed into irrelevance. Leaving it disabled is fine while `cooccurrence_bytes` in `INFO` stays well inside the memory budget. Set it when that value, or `cooccurrence_pairs` (each pair is counted once per direction), keeps growing after the catalogue has stopped growing. The [real-time feed guide](/docs/use-cases/real-time-feed) has the settings that keep a high-write workload bounded.

## What co-occurrence alone cannot do

An item nobody has interacted with has no neighbours. A query for it returns an empty result rather than an error:

```bash
nvecd-cli -p 11017 SIM sprocket 10 mode=events
```

```text
(0 results)
```

The same holds in every mode. An item that has neither a vector nor a co-occurrence neighbour, or that nvecd has never seen, gets an empty result, and HTTP answers `200` with `"count":0`. A deployment without vectors can send `mode=events` (HTTP: `"mode": "events"`) on every `SIM` and `REC` to skip the vector store.

There is no fallback: no amount of tuning makes an unobserved item recommendable from events. That is the cold-start limit, and it is the reason to add vectors.

Metadata filtering works without vectors. `METASET` attaches metadata to any item that `ITEMDEL` has not deleted, including one known only from its events:

```bash
nvecd-cli -p 11017 METASET sprocket category:tools
```

```nvecd
METASET
```

`filter=` then applies to events-only results as it does to vector results. An item that has never been given metadata, by `METASET` or by the `metadata` field of HTTP `POST /vecset`, has none. It fails every condition except `!=` and `nin(...)`.

## Recommending for a session

`SIM` answers "what goes with this item". `REC` answers "what goes with what this user has been doing", using the items the context holds as the query. [Within a session](/docs/use-cases/sessions) explains how those items are weighted:

```bash
nvecd-cli -p 11017 REC alice 5 mode=events
```

By default the answer excludes the items the context holds, including those removed with `DEL`, so the user is not recommended what they just viewed. A context with no usable history answers with no results rather than an error. `TOP` is the fallback for that case: it ranks items by popularity, the sum of the scores every context currently holds for them.

```bash
nvecd-cli -p 11017 TOP 5
```

Items with few interactions rank low in that answer, and items with none do not appear at all. With vectors in the store, `explore=<ratio>:<max_popularity>` reserves part of a `REC` answer for items whose popularity is at most `max_popularity`, chosen by similarity to the context. The [real-time feed guide](/docs/use-cases/real-time-feed#exploration-slots) describes the pool, its limits and what the application still decides.

A removed listing goes away with `ITEMDEL`. It purges the item from every context and from the graph, and keeps late events for it from bringing it back. [Protocol](/docs/protocol) has the full option list for all three commands.

## When vectors start to pay

Add vectors once the cold-start limit above becomes a real cost: a catalogue with continuous new listings that cannot wait for interaction data. A vector adds three things:

- The item is recommendable on its content from the moment its vector is stored.
- `mode=fusion` blends the two signals per query, by min-max value or, with `fusion_method=rrf`, by rank.
- A new item is in reach of a `REC` exploration slot before anyone has interacted with it.

The [e-commerce guide](/docs/use-cases/e-commerce) covers that, including weighting that follows how much event data each item has.

Adding vectors does not change anything written above. Events keep working exactly as they did, and `mode=events` keeps answering from them alone.

The scoring rules, decay and pruning are described in full in [Events and co-occurrence](/docs/events-and-co-occurrence).

## See also

- [Events and co-occurrence](/docs/events-and-co-occurrence) - scoring rules, decay and pruning in full
- [Loading existing data](/docs/operations#loading-existing-data) - replaying past orders and views with their timestamps
- [Protocol](/docs/protocol) - the full option list for `EVENT`, `SIM` and `REC`
- [E-commerce](/docs/use-cases/e-commerce) - adding product vectors and fusion
- [Real-time feed](/docs/use-cases/real-time-feed) - settings that bound a high-write workload
- [Within a session](/docs/use-cases/sessions) - `REC` for visitors keyed by a session ID
- [Configuration](/docs/configuration#events) - every `events.*` key with its default and range
- [HTTP API](/docs/http-api) - the same commands as JSON over HTTP
