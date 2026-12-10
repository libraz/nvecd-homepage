---
title: Trending and best-seller lists with TOP and time decay
description: "Build a trending or best-seller list in nvecd with TOP: popularity from user actions, decay that defines now, category filters and per-category caps."
---

# Trending now

"Trending now", "popular this week", "best sellers in this category". This is a list on a home page or a category page that is the same for every visitor, and it is what a visitor with no history yet should see. If the application already sends user actions to nvecd, the list costs one query. It needs no embedding model.

## The short version

Send the user actions, as for any recommendation:

- `EVENT <user> ADD <item> <score>` for each view, cart addition or purchase.
- `METASET <item> <key>:<value>` for the fields the list is filtered or varied on, such as a category.

Then ask:

- `TOP <k>` for the most popular items.
- `TOP <k> filter=<expr>` for one category, or `TOP <k> diversify=<field>:<n>` to cap how many items share one category.

```bash
nvecd-cli -p 11017 EVENT s1 ADD jacket 100
nvecd-cli -p 11017 EVENT s1 ADD scarf 60
nvecd-cli -p 11017 EVENT s2 ADD jacket 80
nvecd-cli -p 11017 EVENT s2 ADD boots 100
nvecd-cli -p 11017 EVENT s3 ADD scarf 60
nvecd-cli -p 11017 EVENT s3 ADD coat 90
nvecd-cli -p 11017 EVENT s4 ADD coat 70
nvecd-cli -p 11017 METASET jacket category:outerwear
nvecd-cli -p 11017 METASET coat category:outerwear
nvecd-cli -p 11017 METASET boots category:shoes
nvecd-cli -p 11017 METASET scarf category:accessories
nvecd-cli -p 11017 TOP 3
```

```text
(3 results)
1) jacket (score: 180.0000)
2) coat (score: 160.0000)
3) scarf (score: 120.0000)
```

Two contexts hold the jacket, at 100 and 80, so its popularity is 180. The boots got the single strongest action, but only one context holds them, so they miss the top three. Two items from one category lead the list. `diversify=category:1` keeps one item per category, so the coat gives way to the boots:

```bash
nvecd-cli -p 11017 TOP 3 diversify=category:1
```

```text
(3 results)
1) jacket (score: 180.0000)
2) scarf (score: 120.0000)
3) boots (score: 100.0000)
```

`filter=` turns the same list into a category page:

```bash
nvecd-cli -p 11017 TOP 3 filter=category=shoes
```

```text
(1 results)
1) boots (score: 100.0000)
```

A visitor with no history gets no results from `REC`, and the application shows the `TOP` list instead:

```bash
nvecd-cli -p 11017 REC new_session 5
```

```text
(0 results)
```

The rest of this guide covers what popularity counts, how decay decides what "now" means, scoping and variety, and the limits of a popularity list. It assumes the co-occurrence model from the [recommendations guide](/docs/use-cases/recommendations).

## What popularity counts

An item's popularity is the sum, across all contexts, of the score each context currently holds for it. It follows the states, not the events:

| Event in one context | That context's share of the item's popularity |
|---|---|
| `ADD 60`, then `ADD 30` | 90 |
| `SET 80`, then `SET 20` | 20 |
| `DEL` | 0 |
| `CTXDEL` on the context | Removed |

A context holds one state per item, and a score is capped at 100. One context therefore adds at most 100 to any item, however many events it sends. Ties are broken by ascending item ID. An item that no context holds at a positive score, such as one that only has a vector, never appears.

## How decay decides what "now" means

Popularity ages with the co-occurrence graph. Every `events.decay_interval_sec` seconds, each score is multiplied by `events.decay_factor`, and an item whose score falls to `1e-6` or below drops out of the list.

| `decay_factor` | `decay_interval_sec` | A score halves after about |
|---|---|---|
| `0.99` (default) | `3600` (default) | 69 hours |
| `0.9` | `3600` | 6.6 hours |
| any | `0` | Never: the list is all-time |

Both keys are read at startup; they are not runtime variables. The schedule survives a restart, and a server that was down for several intervals applies the missed ones when it starts. Pruning does not touch popularity.

The same decay ages the co-occurrence graph that `SIM` and `REC` read. One server cannot keep a list that forgets within hours next to associations that last for months. Run a second server for the trending list when the two need different speeds.

What a context leaves behind when it is dropped depends on `events.retract_on_evict`. With `false`, the default, a state dropped by `events.context_buffer_size` or `events.max_contexts` keeps its share, which then fades with decay. With `true`, the share is subtracted when the state is dropped.

## Scoping and variety

`TOP` takes three options:

| Option | Effect |
|---|---|
| `filter=<expr>` | Only items whose metadata matches, such as `filter=category=shoes` |
| `exclude=<id>\|<id>...` | Leaves the listed items out, such as what the visitor already bought |
| `diversify=<field>:<n>` | At most `n` items per value of `<field>` |

Exclusion and filtering happen while candidates are collected, so the answer still holds `top_k` rows unless the candidates run out. `diversify=` can leave fewer rows when one group dominates. `TOP` refuses `min_score=`, `mode=` and `adaptive=` with `Invalid TOP option: <token>`, and `explain=` with `explain option is not supported`. Its results are not cached. Over HTTP the same query is `POST /top`.

## Limits

- There is no fixed time window. "The last 24 hours" exactly is not expressible; decay is exponential. An application that needs exact windowed counts keeps them itself.
- Nothing detects automated traffic. One context adds at most 100 to an item, but many contexts can still lift it.
- The list is the same for every visitor. A personal list is `REC`; see [Within a session](/docs/use-cases/sessions) and [Recommendations](/docs/use-cases/recommendations).

## See also

- [Protocol](/docs/protocol#top) - every `TOP` option and its error messages
- [Events and co-occurrence](/docs/events-and-co-occurrence#decay) - the decay schedule in full
- [Real-time feed](/docs/use-cases/real-time-feed) - popularity normalization in personal feeds
- [Configuration](/docs/configuration#events) - every `events.*` key with its default and range
- [HTTP API](/docs/http-api) - the same commands as JSON over HTTP
