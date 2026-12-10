---
title: "Fusion: vector search blended with behavioural signals"
description: "Blend co-occurrence from user behaviour with vector similarity in one ranked list: query modes, min-max or RRF normalization, weights and adaptive weighting."
---

# Fusion search

Fusion search combines the two signals nvecd maintains into one ranked list: co-occurrence from events and similarity from embeddings. Read this page when you choose a query mode, tune the blend weights, or need to predict the score a `SIM` or `REC` returns.

It covers the three query modes, the two ways the score lists are made comparable (min-max with `fusion_method=linear` and reciprocal rank with `fusion_method=rrf`), the blend formula and its weights, adaptive weighting, and what a caller gets when one side has nothing to contribute.

## The three modes

`SIM` selects a mode with `mode=`:

```nvecd
SIM item42 10 mode=events
SIM item42 10 mode=vectors
SIM item42 10 mode=fusion
```

| Mode | Ranks by | The queried item needs | Item without that data |
|---|---|---|---|
| `mode=events` | co-occurrence score alone | to have appeared in an event; a vector is optional | empty result when it has no co-occurrence neighbours, not an error |
| `mode=vectors` | the configured distance metric alone | a vector | empty result |
| `mode=fusion` (default) | both, merged | an event history, a vector, or both | see [When one side has nothing](#when-one-side-has-nothing) |

A `SIM` with no `mode=` is a fusion query. A deployment without vectors uses `mode=events` on every request. The signals themselves are described in [Events and co-occurrence](/docs/events-and-co-occurrence) and [Vector search](/docs/vector-search).

Fusion applies to `SIM` and `REC`. Both default to it and both accept `adaptive=`.

::: info SIMV has no fusion options
`SIMV` has no `mode=` or `adaptive=` option, and the parser rejects both. `SIMV` ranks against a raw query vector, so there is no item ID from which to look up co-occurrence neighbours.
:::

## Normalizing before merging

The two signals are not on the same scale:

| Signal | Range |
|---|---|
| co-occurrence score | a sum of products of event scores; each pair contributes up to 10000, and the sum grows without bound as contexts accumulate |
| cosine similarity | −1 to 1 |

Adding those directly would let the co-occurrence term dominate by several orders of magnitude, and the vector weight would have no observable effect.

With `fusion_method=linear`, the default, each list is therefore min-max normalized to 0–1 within itself before the merge:

```text
normalized = (score - min) / (max - min)
```

The result is *relative*. The weakest candidate in each list normalizes to exactly 0 and contributes nothing from that side. The strongest normalizes to 1, however strong it actually was. The merge consumes where each candidate's score sits between the weakest and the strongest in its own source, on a 0–1 scale. It does not consume the candidate's ordinal rank.

Two cases skip the spread and clamp the raw score into 0–1 instead:

- a list with one or zero candidates
- a list whose scores are all within `1e-4` of each other

Clamping preserves absolute confidence there. A lone candidate at 0.99 stays at 0.99 rather than being flattened to a fixed midpoint, and a cluster of weak matches stays weak.

## The blend

Fusion is additive, not an intersection. Both searches run over their full domain and their candidates are unioned. An item that is content-similar but has never co-occurred can still surface, and so can the reverse. Each side is queried for three times `top_k` candidates, capped at `similarity.max_top_k`, so the merge has enough material to reorder.

For each candidate ID appearing in either list:

```text
fused = vector_weight * normalized_vector_score
      + event_weight  * normalized_event_score
```

A candidate accumulates whatever each side gave it. A side that did not return that candidate contributes 0.

The weights are decided per *list*, not per item. Whether a source counts as contributing is one boolean per source, computed once from whether its list came back empty:

| Situation | Weights in force | Score from the side that did not return the item |
|---|---|---|
| both lists non-empty, item in both | `vector_weight` and `event_weight` | — |
| both lists non-empty, item in only one | `vector_weight` and `event_weight`, unchanged | 0 |
| one whole list empty | the surviving side gets 1 | — (see [When one side has nothing](#when-one-side-has-nothing)) |

An item present in only one of two non-empty lists is therefore not a one-sided query. `itemE` in the example below is that case: it takes 0.6 of its vector score and nothing more, not a full-weight vector score.

The weights come from `similarity.fusion_vector_weight` (the vector side, default 0.6) and `similarity.fusion_event_weight` (the co-occurrence side, default 0.4), rescaled to sum to 1:

```text
vector_weight = fusion_vector_weight / (fusion_vector_weight + fusion_event_weight)
event_weight  = fusion_event_weight  / (fusion_vector_weight + fusion_event_weight)
```

With the defaults the two already sum to 1, so the rescaling changes nothing. It matters when the pair is configured to something else. Only the ratio between them is meaningful, so `0.8` and `0.4` behave identically to `0.6` and `0.3`.

The merged list is sorted descending and truncated to `top_k`.

### A worked example

`SIM item42 3 mode=fusion` with the default weights. Co-occurrence returns:

| Item | Raw score | Normalized |
|---|---|---|
| itemB | 120 | 1.00 |
| itemC | 80 | 0.50 |
| itemD | 40 | 0.00 |

Vector search returns:

| Item | Raw score | Normalized |
|---|---|---|
| itemC | 0.92 | 1.00 |
| itemE | 0.80 | 0.25 |
| itemB | 0.76 | 0.00 |

Merging with `vector_weight = 0.6` and `event_weight = 0.4`:

| Item | Vector term | Event term | Fused |
|---|---|---|---|
| itemC | 0.6 × 1.00 = 0.60 | 0.4 × 0.50 = 0.20 | 0.80 |
| itemB | 0.6 × 0.00 = 0.00 | 0.4 × 1.00 = 0.40 | 0.40 |
| itemE | 0.6 × 0.25 = 0.15 | absent | 0.15 |
| itemD | absent | 0.4 × 0.00 = 0.00 | 0.00 |

<DocDiagram name="fusion" alt="The co-occurrence and vector lists of the worked example are min-max normalized separately, weighted 0.4 and 0.6, and summed into one ranking cut to top_k." />

The response is `itemC`, `itemB`, `itemE`.

- `itemC` wins because it is the only candidate strong on both sides: second by raw co-occurrence and first by vector similarity. Co-occurrence alone would have ranked `itemB` first.
- `itemE`, which co-occurrence never saw, still places third on vector similarity alone.
- `itemD` ranks fourth and is cut by `top_k=3`. It was the weakest co-occurrence candidate and normalized to 0.

## Rank-based fusion

`fusion_method=rrf` replaces the min-max step with a value that depends only on each candidate's position in its own list. `SIM` and `REC` accept it. `fusion_method=linear` selects the default explicitly.

```nvecd
SIM item42 10 mode=fusion fusion_method=rrf
REC u_alice 10 mode=fusion fusion_method=rrf
```

When both sources return candidates, each candidate in a list gets

```text
rr = 61 / (60 + r)
r  = 1 + the number of rows in the same list with a strictly higher score
```

and the fused score is

```text
fused = vector_weight * rr_vector + event_weight * rr_event
```

Everything except the per-list value is shared with the linear blend:

- A candidate missing from one list takes 0 from that side.
- The weights are resolved exactly as for `fusion_method=linear`, from `fusion_vector_weight` and `fusion_event_weight` or from adaptive fusion, and rescaled to sum to 1.
- The merge, the sort (score descending, ties by ascending ID) and the `explain=on` breakdown are the same.

The rank is a competition rank: rows with equal scores share a rank, and the next rank is skipped. Co-occurrence scores end in long runs of small equal values, such as twenty neighbours each seen once. Consecutive positions would rank those rows by the spelling of their IDs. Tied rows get the same value, as they do under min-max.

The constant 61 puts the top of each list at exactly 1, so `rrf` scores sit on the same 0–1 scale as `linear` scores. The ordering is the same as with the unscaled `1 / (60 + r)`. That form tops out at about 0.0164 and would leave lower rows indistinguishable at the four decimal places a response carries.

Score magnitude does not enter. Multiplying the top co-occurrence score by a thousand, without changing the order, changes no fused score. That is the reason to choose it. Under `linear`, one very large co-occurrence sum compresses every other event candidate towards 0. Under `rrf`, the second candidate is second whatever the gap.

### The window edge

Each source is fetched to the same depth as for `linear`: three times `top_k`, capped at `similarity.max_top_k`. With a window of `W` rows, `rr` runs from 1 at the first row to `61 / (60 + W)` at the last.

<DocDiagram name="rrf-window" alt="The rank value rr = 61 / (60 + r) plotted against row position for one source list with top_k 10 and a window of 30: it falls from 1 at the first row to about 0.68 at row 30, the last row of the window, then steps to 0 outside it, where W = min(3 × top_k, max_top_k). Min-max, drawn beside it, already reaches 0 at the weakest row of the window. With weights 0.6 and 0.4, a candidate returned by only one list ranks below every candidate both lists return while 0.6 < 61 / (60 + W), which holds for every top_k up to 13." />

| | `linear` (min-max) | `rrf` |
|---|---|---|
| first row of the window | 1 | 1 |
| last row of the window | 0 | `61 / (60 + W)`; about 0.68 with `top_k=10` (a 30-row window) |
| just outside the window | 0 | 0 |

A candidate at the bottom of an `rrf` window still takes about two thirds of that side's weight, and a candidate just outside it takes nothing. Min-max has no such step, because the weakest row of a window already maps to 0.

While the window is shallower than the constant 60, presence in both windows decides most of a candidate's score. Its position within each list moves it by about a third of that.

A candidate returned by only one side ranks below every candidate returned by both whenever the larger weight is below `61 / (60 + W)`. With the static weights 0.6 and 0.4 that holds for every `top_k` up to 13. A new item that is close in vector space but has no events therefore sinks under items both sides know. Two remedies exist:

- Adaptive fusion raises the vector weight when the query item or the [seeds](/docs/protocol#rec) have few neighbours, which counters the effect for those queries.
- An [exploration slot](/docs/use-cases/real-time-feed#exploration-slots) on `REC` is the other remedy.

A candidate's `rrf` score depends only on its two ranks. A larger `top_k` therefore leaves the score of a candidate already inside both windows unchanged, provided the vector side is an exact search. When `filter=` or `diversify=` leaves fewer rows than `top_k`, fusion still does not widen its fetch, under either method.

### The same example by rank

The lists from the worked example above, with `top_k=3` and the default weights:

| Item | Event rank | Vector rank | Event term | Vector term | Fused |
|---|---|---|---|---|---|
| itemC | 2 | 1 | 0.4 × 61/62 | 0.6 × 1 | 0.9935 |
| itemB | 1 | 3 | 0.4 × 1 | 0.6 × 61/63 | 0.9810 |
| itemE | absent | 2 | absent | 0.6 × 61/62 | 0.5903 |
| itemD | 3 | absent | 0.4 × 61/63 | absent | 0.3873 |

The order is the same as with min-max, but the scale is not. `itemB`, last on the vector side, keeps nearly all of its vector weight instead of none, and `itemD` keeps most of its event weight. The gap that separates the scores lies between candidates both sides returned and candidates only one side returned.

### Choosing a method

| | `linear` | `rrf` |
|---|---|---|
| Uses | the score gaps: a candidate far ahead in one source stays far ahead in the blend | only the order |
| Prefer it when | the raw scores are meaningful and their spread carries information | a few outliers dominate a source's scores, such as raw co-occurrence sums on a catalogue with a handful of very popular items |
| Window edge | none | a step at the last row; a larger `top_k`, cut down by the caller, softens it |

`fusion_method=` and `adaptive=` apply to `mode=fusion` only, because nothing is fused in the other modes:

| Option | `mode=fusion` | `mode=events`, `mode=vectors` | `SIMV` |
|---|---|---|---|
| `fusion_method=` | accepted | refused as `fusion_method= applies only to mode=fusion` | rejected |
| `adaptive=` | accepted | refused as `adaptive= applies only to mode=fusion` | rejected |

`TOP` rejects `fusion_method=` too.

The fused scores of both methods lie within 0–1 but are distributed differently. A `min_score` cutoff tuned under one needs to be chosen again under the other.

With `explain=on` under `rrf`, the breakdown fields carry these values:

| Field | Value |
|---|---|
| `event_score`, `vector_score` | the values that entered the merge |
| `event_score_normalized`, `vector_score_normalized` | the `rr` values |
| the score | still `event_weight × event_score_normalized + vector_weight × vector_score_normalized` |

The rank can be recovered as `61 / rr − 60`. At four decimal places that is exact down to about the 700th row.

## Adaptive fusion

A fixed blend weight suits a corpus of uniformly mature items. It does not suit one where a new item has an embedding but almost no event history. There the co-occurrence side is close to noise rather than merely weaker, and giving it a fixed 0.4 of the score degrades the result.

Adaptive fusion moves the weight with how much co-occurrence data the queried item actually has. Maturity is the number of the item's co-occurrence neighbours with a positive score. It is counted in the index, not among the candidates the query fetched, so a small `top_k` cannot make a mature item look new:

```text
ratio         = min(1, neighbor_count / adaptive_maturity_threshold)
vector_weight = adaptive_max_vector_weight - ratio * (adaptive_max_vector_weight - adaptive_min_vector_weight)
event_weight  = 1 - vector_weight
```

The defaults are `adaptive_min_vector_weight` 0.2, `adaptive_max_vector_weight` 0.9 and `adaptive_maturity_threshold` 50. With those defaults:

| Neighbours | Ratio | Vector weight | Event weight | Effect |
|---|---|---|---|---|
| 0 | 0 | 0.9 | 0.1 | judged almost entirely on its embedding |
| 10 | 0.2 | `0.9 − 0.2 × 0.7 = 0.76` | 0.24 | |
| 25 | 0.5 | 0.55 | 0.45 | |
| 50 or more | 1 | 0.2 | 0.8 | the established behavioural signal carries the ranking |

<DocDiagram name="cold-start" alt="A new item has an embedding but no events, so fusion ranks it on its vector alone. As the item's co-occurrence neighbours accumulate, the fusion weight shifts from the vector side towards the event side." />

The weight moves linearly with the ratio and stops at the bounds. `adaptive_min_vector_weight` and `adaptive_max_vector_weight` are the range the weight may travel. `adaptive_maturity_threshold` sets how quickly it travels: a lower threshold reaches full maturity sooner.

For the queries it applies to, adaptive fusion replaces `fusion_vector_weight` and `fusion_event_weight`. The two are not combined.

It is turned on globally with `similarity.adaptive_fusion`, and per query with `adaptive=`:

```nvecd
SIM item42 10 mode=fusion adaptive=on
SIM item42 10 mode=fusion adaptive=off
```

The per-query value wins in both directions:

| `similarity.adaptive_fusion` | `adaptive=` | Adaptive weights used |
|---|---|---|
| any | `on` | yes |
| any | `off` | no |
| enabled | omitted | yes |
| disabled | omitted | no |

`adaptive=` is accepted in `mode=fusion` only. In another mode it is refused as `adaptive= applies only to mode=fusion`.

## When one side has nothing

Two ordinary cases leave one *whole list* empty, rather than one item missing from one list: a cold-start item with a vector but no events, and an item with a long event history but no embedding. Fusion drops the empty side out of the blend entirely and gives the surviving side a weight of 1, instead of letting it contribute its configured fraction of the score.

| Co-occurrence list | Vector list | Result |
|---|---|---|
| non-empty | non-empty | the blend with the configured or adaptive weights |
| empty | non-empty | vector side alone, weight 1 |
| non-empty | empty | co-occurrence side alone, weight 1 |
| empty | empty | an empty result |

This holds under both `fusion_method=linear` and `fusion_method=rrf`: a lone source is never rescaled.

The score scale therefore matches the corresponding single-source query, so a `min_score` cutoff means the same thing whether a query fell back to one source or used both. Without this rule, a fusion result standing on the vector side alone would top out at 0.6 with the default weights, and a cutoff tuned against `mode=vectors` would silently reject everything.

Without `diversify=`, the fallback answer is identical to the `mode=<that source>` answer. With `diversify=`, the scores of the IDs both answers contain agree, but the rows can differ. Fusion applies the cap within the rows it fetched, while a single-source query widens its fetch until the cap leaves enough rows. On `REC`, a `mode=fusion` query whose seeds have no vectors falls back to events by the same rule.

Neither side turns a missing item into an error:

- The co-occurrence side returns a list, possibly empty, and never fails.
- A missing vector is the expected cold-start case. The query proceeds on the co-occurrence candidates alone.
- An ID that exists in neither store gets an empty result rather than an error.

An item that genuinely has no candidates on either side returns an empty result:

```nvecd
OK RESULTS 0
END
```

## See also

- [Events and co-occurrence](/docs/events-and-co-occurrence) - the co-occurrence signal and its `events_norm=` options
- [Vector search](/docs/vector-search) - the similarity signal and the distance metric
- [Query cache](/docs/caching) - how `fusion_method=` and the adaptive setting enter the cache key
- [Protocol](/docs/protocol) - the `SIM`, `REC` and `SIMV` command syntax
- [Configuration](/docs/configuration) - the `similarity` keys named on this page
