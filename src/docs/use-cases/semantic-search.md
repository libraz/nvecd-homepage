---
title: "nvecd semantic search: SIMV retrieval, ANN indexes, recall"
description: "Build semantic search over a corpus in nvecd with SIMV: index documents, set a min_score cutoff, filter by metadata, and choose flat, hnsw or ivf."
---

# Semantic search

A search box that finds documents by meaning rather than by keyword, and "related articles" under the one being read. The application turns each text into an embedding with any embedding model or hosted embedding API that returns a list of floats, and sends it to nvecd. Use the same model for documents and queries, because vectors from different models are not comparable. nvecd stores and searches the vectors. It does not produce them.

## The short version

Send each document's embedding:

- `VECSET <doc> <f1> … <fN>`, plus `METASET` for any field the search filters on.

Then ask:

- `SIMV <k> [min_score=<x>] <f1> … <fN>` with the embedding of the text the user typed.
- `SIM <doc> <k> mode=vectors` for the documents related to one already stored.

```bash
nvecd-cli -p 11017 VECSET doc_sorting  0.91 0.22 0.10 0.04
nvecd-cli -p 11017 VECSET doc_indexing 0.86 0.31 0.15 0.07
nvecd-cli -p 11017 VECSET doc_billing  0.09 0.14 0.90 0.35
nvecd-cli -p 11017 SIMV 3 min_score=0.8 0.90 0.25 0.12 0.05
```

```text
(2 results)
1) doc_sorting (score: 0.9992)
2) doc_indexing (score: 0.9964)
```

The query asked for three results and got two. `doc_billing` is about something else, and its score is below `min_score`. The related documents of `doc_sorting` come from the same store:

```bash
nvecd-cli -p 11017 SIM doc_sorting 2 mode=vectors
```

```text
(2 results)
1) doc_indexing (score: 0.9921)
2) doc_billing (score: 0.2347)
```

The rest of this guide covers why a typed query needs `SIMV`, `min_score` as a relevance cutoff, scoping with a metadata filter, and how `similarity.index_type` sets the recall a query gets. Events play no part here. Nothing on this page needs `EVENT`, and the co-occurrence index stays empty.

## Why `SIMV` and not `SIM`

`SIM` starts from an item that is already stored. It looks the item up, takes its vector or its co-occurrence neighbours, and searches from there. A search box has no such item. The user typed a sentence, an encoder turned it into a vector, and that vector exists only for the duration of the request.

`SIMV` takes the query vector directly:

```nvecd
SIMV <top_k> [filter=<expr>] [min_score=<float>] [exclude=<id>|<id>...] [diversify=<field>:<n>] <f1> <f2> ... <fN>
```

The options must come before the vector components. Option parsing stops at the first token without an `=`, and everything from there on is read as a float:

```bash
nvecd-cli -p 11017 SIMV 3 0.90 0.25 0.12 0.05 filter=lang=en
```

```nvecd
(error) ARG Invalid float: filter=lang=en
```

The query vector is not an item, so nothing is excluded from the result on identity grounds. A stored document whose vector equals the query is returned like any other candidate, at the top of the ranking.

## Indexing the corpus {#indexing-the-corpus}

nvecd does not produce embeddings. Encode each document with the model the application already uses and store the result under a stable identifier:

```bash
nvecd-cli -p 11017 VECSET doc_sorting  0.91 0.22 0.10 0.04
nvecd-cli -p 11017 VECSET doc_indexing 0.86 0.31 0.15 0.07
nvecd-cli -p 11017 VECSET doc_billing  0.09 0.14 0.90 0.35
```

The store fixes its dimension on the first vector it accepts, and every later `VECSET` must match. Query vectors must match it too. A mismatch is rejected, not padded:

```nvecd
(error) ARG Query vector dimension mismatch: expected 4, got 3
```

`vectors.index_presize_dimension` pre-sizes the ANN index; it does not enforce a width. `vectors.distance_metric` selects `cosine` (the default), `dot` or `l2`, and must match what the encoder was trained for. A model trained for cosine similarity but ranked by raw dot product gives systematically wrong answers on documents of differing length.

Attach whatever the search needs to scope on:

```bash
nvecd-cli -p 11017 METASET doc_sorting  lang:en,year:2024
nvecd-cli -p 11017 METASET doc_indexing lang:en,year:2021
nvecd-cli -p 11017 METASET doc_billing  lang:ja,year:2024
```

## Querying {#querying}

```bash
nvecd-cli -p 11017 SIMV 3 0.90 0.25 0.12 0.05
```

```text
(3 results)
1) doc_sorting (score: 0.9992)
2) doc_indexing (score: 0.9964)
3) doc_billing (score: 0.2613)
```

The wire form is the same as `SIM`: a count line, then one `<id> <score>` line per result, with scores at four decimal places.

```nvecd
OK RESULTS 3
doc_sorting 0.9992
doc_indexing 0.9964
doc_billing 0.2613
END
```

## `min_score` as a relevance cutoff {#min_score-as-a-relevance-cutoff}

`SIMV` scores are raw metric values. Nothing normalises them, so under `cosine` they land in `[-1, 1]` and mean the same thing in every query the corpus ever serves. That is what makes an absolute threshold usable here. The same threshold on a fusion query would not be, because fusion rescales each result set to its own range.

A search box wants an empty result for a query that matches nothing, and `top_k` alone does not give that: it returns up to `top_k` documents, however irrelevant. `min_score` does:

| `min_score` | Rows cut |
|---|---|
| Not given | None |
| `0` | Only rows whose score is negative |
| A positive value, such as `0.8` | Rows scoring below it |

```bash
nvecd-cli -p 11017 SIMV 3 min_score=0.8 0.90 0.25 0.12 0.05
```

```text
(2 results)
1) doc_sorting (score: 0.9992)
2) doc_indexing (score: 0.9964)
```

The comparison is inclusive. The cutoff is applied after retrieval: it removes results from the `top_k` that were found, and it does not cause more of them to be fetched. Choose the value by sampling real queries against the real corpus. The right threshold is a property of the encoder, not of nvecd.

## Scoping with a filter {#scoping-with-a-filter}

```bash
nvecd-cli -p 11017 SIMV 3 'filter=lang=en,year>=2022' 0.90 0.25 0.12 0.05
```

```text
(1 results)
1) doc_sorting (score: 0.9992)
```

Conditions are comma-separated and combined with AND, over the operators `=`, `:`, `!=`, `>`, `<`, `>=`, `<=`, `in(a|b|c)` and `nin(a|b|c)`. Values are typed on the way in, so `year>=2022` compares numbers and `lang=en` compares strings. A document with no metadata matches a filter only when every condition is `!=` or `nin(...)`.

Where the filter is checked depends on the index:

| Index | When the filter is checked | Effect of a highly selective filter |
|---|---|---|
| `flat` | On each row, before scoring it | Every row is scanned anyway |
| An ANN index (`hnsw`, `ivf`) | On the candidates the index returns | Costs more per query: the search widens its fetch and retries until it has `top_k` surviving results or the index is exhausted |

## Index choice and recall {#index-choice-and-recall}

`similarity.index_type` selects how a query finds its candidates:

| `similarity.index_type` | How a query finds candidates | Query-time setting | Settings that shape the index |
|---|---|---|---|
| `flat` (default) | Scans the corpus; exact unless sampling is turned on | `similarity.sample_size` | None |
| `hnsw` | Walks a navigable graph | `similarity.hnsw_ef_search` | `similarity.hnsw_m`, `similarity.hnsw_ef_construction` |
| `ivf` | Probes `similarity.ivf_nprobe` of `similarity.ivf_nlist` cells | `similarity.ivf_nprobe` | `similarity.ivf_nlist`, `similarity.ivf_train_threshold`, `similarity.ivf_seal_threshold` |

`flat` is exact, with one caveat that matters at scale. `similarity.sample_size` defaults to `0`, so the scan covers every vector and its cost grows linearly with the corpus. A positive `sample_size` opts in to sampling. Once the corpus holds more than twice that many live vectors, an unfiltered scan covers a random sample of that size instead of everything. That is a recall loss inside the supposedly exact path. A query with `filter=` is exempt and always scans every row.

`hnsw` builds a navigable graph and answers from it. `similarity.hnsw_ef_search` is the query-time knob: a larger search width explores more of the graph and recovers more of the true neighbours, at proportionally more work per query. `similarity.hnsw_m` and `similarity.hnsw_ef_construction` govern the graph itself and are build-time costs. Raising them makes insertion slower and the graph better connected. The index accepts insertions incrementally, so a corpus can grow without a rebuild.

`ivf` partitions the corpus into `similarity.ivf_nlist` cells and probes `similarity.ivf_nprobe` of them per query. Recall rises with `ivf_nprobe`, and falls as `ivf_nlist` grows for a fixed `ivf_nprobe`. The partition has to be trained. Until the corpus reaches `similarity.ivf_train_threshold` vectors the index is not ready, and queries fall back to the exhaustive path. New vectors land in a write buffer and are published into the inverted lists in batches governed by `similarity.ivf_seal_threshold`. A query still reaches buffered vectors, but by scanning the buffer rather than through the cell probes.

Recall depends on the corpus as much as on the index. [Approximate index recall](/benchmarks#approximate-index-recall) measures it against an exhaustive scan of the same corpus, at 128 and 768 dimensions, on a clustered and on a uniform random corpus, and the two give very different answers. To check a setting on your own corpus, run a sample of queries against a server with `similarity.index_type: flat` (exact while `similarity.sample_size` is 0) and against one with the index under test, and compare the result lists. An `hnsw` or `ivf` build is seeded at random, so its recall varies from build to build; repeat the comparison after a restart before settling on a setting. See [When the index is rebuilt](/docs/vector-search#when-the-index-is-rebuilt).

## Fusion is not available for `SIMV`

`SIMV` accepts four options, `filter`, `min_score`, `exclude` and `diversify`. `mode=` is not among them:

```bash
nvecd-cli -p 11017 SIMV 3 mode=fusion 0.90 0.25 0.12 0.05
```

```nvecd
(error) SYNTAX Invalid SIMV option: mode=fusion
```

The HTTP `/simv` request has no `mode` field either, and its response always reports `"mode":"vectors"`. The reason is structural. Fusion blends an item's vector neighbours with its co-occurrence neighbours, and co-occurrence is keyed on an item identifier. A query vector has no identifier and therefore no co-occurrence neighbours, so there is no second signal to blend.

An application that wants both can run `SIMV` to find the documents, then `SIM <id> <k> mode=fusion` on a result to expand it with behaviour. That is two round trips and two rankings, not one blended query.

## A worked integration

The HTTP API carries the same operations as JSON, which suits a search service better than the line protocol. Set `api.http.enabled: true` to expose it.

```python
import json
import urllib.request

BASE = "http://127.0.0.1:8080"


def post(path, payload):
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request) as response:
        return json.load(response)


def index_document(doc_id, vector, metadata):
    post("/vecset", {"id": doc_id, "vector": vector, "metadata": metadata})


def search(query_vector, top_k=10, min_score=0.0, metadata_filter=None):
    body = {"vector": query_vector, "top_k": top_k, "min_score": min_score}
    if metadata_filter is not None:
        body["filter"] = metadata_filter
    return post("/simv", body)["results"]


index_document("doc_pricing", [0.88, 0.28, 0.13, 0.06], {"lang": "en", "year": 2023})

for hit in search(encode("how to sort a large file"), top_k=3, min_score=0.8, metadata_filter="lang=en"):
    print(hit["id"], hit["score"])
```

`encode` is the application's own embedding call. `POST /vecset` takes the vector and its metadata in one request, so indexing a document is a single round trip. `POST /simv` answers with the count, the query dimension and the ranked hits:

```json
{"count":2,"dimension":4,"results":[{"id":"doc_sorting","score":0.9992},{"id":"doc_indexing","score":0.9964}],"status":"ok"}
```

Scores in the JSON response carry the value the TCP surface renders, rounded to the same four decimal places. As JSON numbers they drop trailing zeros, so `0.9000` over TCP is `0.9` in JSON.

## Limits

The corpus lives in the memory of each node. A dataset larger than RAM is out of scope, and there is no sharding and no cross-node query. Read replicas follow the primary's write-ahead log, so query traffic can be spread across them while indexing goes to the primary. See [Replication](/docs/replication).

There is no text processing of any kind: no tokenizer, no keyword index, no hybrid lexical-and-vector ranking. nvecd ranks vectors, and everything upstream of the vector belongs to the application.

The metrics, the index implementations and the exact search paths are described in full in [Vector search](/docs/vector-search).

## See also

- [Vector search](/docs/vector-search) - the metrics, the index implementations and the exact search paths
- [Loading existing data](/docs/operations#loading-existing-data) - sending an existing corpus of embeddings
- [Replication](/docs/replication) - spreading query traffic across read replicas
- [Protocol](/docs/protocol#simv) - every `SIMV` option and its error messages
- [Configuration](/docs/configuration#vectors) - the `vectors.*` and `similarity.*` keys with their defaults and ranges
- [HTTP API](/docs/http-api) - the same commands as JSON over HTTP
- [Benchmarks](/benchmarks) - recall measured for each index type
