---
title: "nvecd within a session: recommendations from the current visit"
description: "Recommend from what a visitor does in the current visit with REC on a session context: seed weighting by recency, max_seeds, exclude_seen and the TOP fallback."
---

# Within a session

"Because you viewed this", "you might also like" on the next page of the same visit, for a visitor who may not be logged in. Each view or click goes into the visitor's session, and the next page asks nvecd for recommendations from that session. If the application has a session ID for each visit, this is the guide. It needs no embedding model.

## The short version

Send one event per action, keyed by the session ID:

- `EVENT <session> ADD <item> <score> timestamp=<seconds>` for each view or cart addition.

Then ask:

- `REC <session> <k> mode=events` for that session's recommendations.
- `TOP <k>` when the session has no history yet, because `REC` then answers with no results.

```bash
nvecd-cli -p 11017 EVENT sess_101 ADD tent 100 timestamp=1788390000
nvecd-cli -p 11017 EVENT sess_101 ADD sleeping_bag 100 timestamp=1788390000
nvecd-cli -p 11017 EVENT sess_102 ADD tent 60 timestamp=1788390000
nvecd-cli -p 11017 EVENT sess_102 ADD stove 60 timestamp=1788390000
nvecd-cli -p 11017 EVENT sess_103 ADD lantern 80 timestamp=1788390000
nvecd-cli -p 11017 EVENT sess_103 ADD stove 80 timestamp=1788390000
nvecd-cli -p 11017 EVENT sess_200 ADD tent 60 timestamp=1788400000
nvecd-cli -p 11017 EVENT sess_200 ADD lantern 60 timestamp=1788400600
nvecd-cli -p 11017 REC sess_200 5 mode=events
```

```text
(2 results)
1) stove (score: 5003.3696)
2) sleeping_bag (score: 4987.9663)
```

Earlier visits put the sleeping bag with the tent, and the stove with both the tent and the lantern. The current visitor, `sess_200`, viewed the tent and then the lantern. Both of those point at the stove, so the stove comes first. The tent and the lantern are left out because the visitor has already seen them.

A session that has sent no events yet gets no results, and `TOP` answers instead:

```bash
nvecd-cli -p 11017 REC sess_999 5
nvecd-cli -p 11017 TOP 3
```

```text
(0 results)
(3 results)
1) tent (score: 220.0000)
2) lantern (score: 140.0000)
3) stove (score: 140.0000)
```

The rest of this guide covers how `REC` turns a session into a query, how to make the latest action count more, what the visitor already saw, and what to do when the visit ends. It assumes the co-occurrence model from the [recommendations guide](/docs/use-cases/recommendations).

## How REC uses the session

`REC` uses the items the session holds as the query. Each of them is a seed:

1. An item is a seed when its current score is positive. An item at score 0, which is what `DEL` leaves, is not.
2. A seed's weight is its score, decayed by `events.temporal_half_life_sec` relative to the newest state in the session. The decay never falls below `events.seed_recency_floor`.
3. Seeds are ordered by timestamp, newest first, and `max_seeds=<n>` keeps the first `n`.
4. The kept weights are normalized to sum to 1.

Under `mode=events`, a candidate's score is the sum, over every seed, of the seed's weight times its co-occurrence score with the candidate. `explain=on` names the seeds behind each row:

```bash
nvecd-cli -p 11017 REC sess_200 5 mode=events explain=on
```

```text
(2 results)
1) stove (score: 5003.3696)
2) sleeping_bag (score: 4987.9663)
# EXPLAIN 2
stove event_score=5003.3696 event_score_normalized=5003.3696 event_weight=1.0000 vector_weight=0.0000 seeds=lantern|tent
sleeping_bag event_score=4987.9663 event_score_normalized=4987.9663 event_weight=1.0000 vector_weight=0.0000 seeds=tent
```

<DocDiagram name="rec-seed-weighting" alt="How REC scores sess_200: tent and lantern become seeds, are weighted by recency and normalized to 0.4988 and 0.5012, and their pair rows sum to stove 5003.37 and sleeping_bag 4987.97. With max_seeds=1 only lantern is kept, at weight 1, and stove scores 6400." />

The lantern is the newest seed. The tent was viewed 600 seconds earlier, so its weight is decayed slightly, and after normalization the two weigh 0.5012 and 0.4988. The stove scores 0.4988 × 3600 through the tent plus 0.5012 × 6400 through the lantern. The sleeping bag goes with the tent only, so it scores 0.4988 × 10000.

## Making the latest action count more

The default half-life is one day (`86400` seconds), so seeds from one visit weigh almost the same. Two settings make the latest action count more:

| Setting | Effect |
|---|---|
| `max_seeds=<n>` on the query | Only the `n` newest items are seeds |
| A shorter `events.temporal_half_life_sec` | Older items in the session weigh less, down to `events.seed_recency_floor` |

With `max_seeds=1`, only the lantern, the item viewed last, is a seed. The sleeping bag, which goes only with the tent, drops out:

```bash
nvecd-cli -p 11017 REC sess_200 5 mode=events max_seeds=1
```

```text
(1 results)
1) stove (score: 6400.0000)
```

`events.temporal_half_life_sec` also sets the half-life of temporal decay when `events.temporal_cooccurrence` is on, so a short value changes pair scores as well in that case. Send `timestamp=` with each event: the seed order and the recency weight are read from it, and without it the server stamps the event with its own clock.

## What the visitor already saw

With `exclude_seen=on`, the default, the answer leaves out every item the session holds a state for. That includes an item removed with `DEL`, so `EVENT <session> DEL <item>` is how a dismissed recommendation stays out of the answer. `exclude_seen=off` lets those items come back.

## When the visit ends

Leave the session in place. Its states keep the pairs they formed, and those pairs are what later sessions are recommended from.

| Setting | What it bounds |
|---|---|
| `events.context_buffer_size` (default `50`) | Items one session holds; a new item at a full session drops a state at score 0 first, otherwise the one changed longest ago |
| `events.max_contexts` (default `0`, unlimited) | Sessions kept; the one written longest ago is evicted |
| `events.retract_on_evict` (default `false`) | Whether a dropped state takes its contribution with it |

Set `events.max_contexts` whenever session IDs are not drawn from a closed set. With `retract_on_evict: false`, an evicted session's pairs stay and fade with decay.

Do not end visits with `CTXDEL`. It subtracts the session's contribution from the graph, so the graph would forget what every visit taught it. `CTXDEL` is for deleting a visitor's data on request.

## Limits

- One `REC` reads one context. A visitor's session and their longer history are separate queries; an application that wants both can send each action to two contexts, a session and a user, and each forms its own pairs.
- Pairs are unordered. A view of A before B counts the same as B before A. Only the seed weighting looks at time, and there is no next-item prediction.
- A session made only of items nobody else has acted on gets no results. Fall back to `TOP`, or add vectors and use the default `mode=fusion`.

## See also

- [Protocol](/docs/protocol#rec) - every `REC` option, including `max_seeds` and `exclude_seen`
- [Trending now](/docs/use-cases/trending) - the `TOP` fallback list
- [Real-time feed](/docs/use-cases/real-time-feed) - negative signals and exploration slots
- [Configuration](/docs/configuration#events) - every `events.*` key with its default and range
- [HTTP API](/docs/http-api) - the same commands as JSON over HTTP
