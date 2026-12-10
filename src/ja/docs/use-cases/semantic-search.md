---
title: nvecd の意味検索 - SIMV、近似インデックス、再現率
description: nvecd の SIMV で文書コーパスの意味検索を組みます。文書の投入、min_score による下限、メタデータの絞り込み、flat・hnsw・ivf の選び方を説明します。
---

# 意味検索

キーワードではなく意味で文書を探す検索ボックスと、読んでいる記事の下に出す「関連記事」を作ります。アプリケーションは、浮動小数点数の並びを返す埋め込みモデルや、埋め込みを返すホスト型の API でテキストを埋め込みに変換し、nvecd に送ります。どれを使ってもかまいません。異なるモデルのベクトルどうしは比べられないので、文書とクエリには同じモデルを使ってください。nvecd はベクトルを保存して検索します。埋め込みを作ることはしません。

## 最短の手順

文書ごとに埋め込みを送ります。

- `VECSET <doc> <f1> … <fN>`。検索を絞り込むときに使う項目があれば、`METASET` も送ります。

そのうえで次のように問い合わせます。

- `SIMV <k> [min_score=<x>] <f1> … <fN>`。利用者が入力したテキストの埋め込みで検索します。
- `SIM <doc> <k> mode=vectors`。保存済みの文書に関連する文書を返します。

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

3 件を求めて、返ったのは 2 件です。`doc_billing` は別の話題の文書で、スコアが `min_score` を下回ったためです。`doc_sorting` の関連文書も、同じストアから返ります。

```bash
nvecd-cli -p 11017 SIM doc_sorting 2 mode=vectors
```

```text
(2 results)
1) doc_indexing (score: 0.9921)
2) doc_billing (score: 0.2347)
```

このあとの節では、入力されたテキストの検索に `SIMV` を使う理由、関連の薄い結果を切る `min_score`、メタデータによる検索範囲の絞り込み、`similarity.index_type` の選択で再現率がどう変わるかを説明します。イベントはここでは登場しません。このページの内容に `EVENT` は不要で、共起インデックスは空のままです。

## `SIM` ではなく `SIMV` を使う理由

`SIM` はすでに保存されているアイテムを起点にします。そのアイテムを引き、ベクトルか共起の相手を取り出して、そこから検索します。検索ボックスにはその起点がありません。利用者が入力したのは文です。エンコーダがそれをベクトルに変え、そのベクトルはリクエストの間しか存在しません。

`SIMV` はクエリベクトルを直接受け取ります。

```nvecd
SIMV <top_k> [filter=<式>] [min_score=<浮動小数>] [exclude=<id>|<id>...] [diversify=<フィールド>:<n>] <f1> <f2> ... <fN>
```

オプションはベクトルの成分より前に置かなければなりません。オプションの解釈は `=` を含まない最初のトークンで打ち切られ、そこから先はすべて浮動小数として読まれます。

```bash
nvecd-cli -p 11017 SIMV 3 0.90 0.25 0.12 0.05 filter=lang=en
```

```nvecd
(error) ARG Invalid float: filter=lang=en
```

クエリベクトルはアイテムではないので、`SIM` と違い、クエリ自身が結果から除かれることはありません。クエリと同じベクトルを持つ文書も、ほかの候補と同じように先頭に返ります。

## コーパスの投入 {#indexing-the-corpus}

nvecd は埋め込みを作りません。アプリケーションがすでに使っているモデルで各文書をエンコードし、その結果を安定した識別子のもとに保存します。

```bash
nvecd-cli -p 11017 VECSET doc_sorting  0.91 0.22 0.10 0.04
nvecd-cli -p 11017 VECSET doc_indexing 0.86 0.31 0.15 0.07
nvecd-cli -p 11017 VECSET doc_billing  0.09 0.14 0.90 0.35
```

ストアは最初に受理したベクトルで次元を確定し、それ以降の `VECSET` はその次元数に一致していなければなりません。クエリベクトルも同じです。次元数が違うベクトルは、補完されずに拒否されます。

```nvecd
(error) ARG Query vector dimension mismatch: expected 4, got 3
```

`vectors.index_presize_dimension` は近似インデックス（ANN）を事前に確保するための値で、次元数を強制するものではありません。`vectors.distance_metric` は `cosine`（既定値）、`dot`、`l2` から選び、エンコーダが学習した前提に一致させます。コサイン類似度で学習したモデルを素の内積で順位づけると、長さの異なる文書に対して体系的に誤った答えが返ります。

検索を絞るために必要なものを付けます。

```bash
nvecd-cli -p 11017 METASET doc_sorting  lang:en,year:2024
nvecd-cli -p 11017 METASET doc_indexing lang:en,year:2021
nvecd-cli -p 11017 METASET doc_billing  lang:ja,year:2024
```

## 検索する {#querying}

```bash
nvecd-cli -p 11017 SIMV 3 0.90 0.25 0.12 0.05
```

```text
(3 results)
1) doc_sorting (score: 0.9992)
2) doc_indexing (score: 0.9964)
3) doc_billing (score: 0.2613)
```

プロトコル上の形式は `SIM` と同じです。件数の行に続いて、結果 1 件につき `<id> <スコア>` の 1 行が並び、スコアは小数点以下 4 桁です。

```nvecd
OK RESULTS 3
doc_sorting 0.9992
doc_indexing 0.9964
doc_billing 0.2613
END
```

## 関連度の下限としての `min_score` {#min_score-as-a-relevance-cutoff}

`SIMV` のスコアは距離尺度の素の値です。正規化は入らないので、`cosine` なら `[-1, 1]` に収まり、そのコーパスが扱うどの検索でも同じ意味を持ちます。ここで絶対的な閾値が使えるのはそのためです。統合検索の結果に同じ閾値を当てても意味を成しません。統合検索は結果セットごとに独自の範囲へ収め直すからです。

検索ボックスでは、どの文書にも当てはまらないクエリには 0 件を返したいところです。`top_k` だけでは、無関係な文書でも最大 `top_k` 件が返ります。`min_score` を使えば 0 件を返せます。

| `min_score` | 落とされる行 |
|---|---|
| 指定なし | ありません |
| `0` | スコアが負の行だけ |
| 正の値（`0.8` など） | その値を下回る行 |

```bash
nvecd-cli -p 11017 SIMV 3 min_score=0.8 0.90 0.25 0.12 0.05
```

```text
(2 results)
1) doc_sorting (score: 0.9992)
2) doc_indexing (score: 0.9964)
```

スコアが `min_score` と等しい行は残ります。下限は取得のあとに適用され、見つかった `top_k` 件から取り除くだけで、追加で取りに行くことはありません。値は実際のクエリを実際のコーパスに当てて決めてください。妥当な閾値はエンコーダの性質であって、nvecd の性質ではありません。

## フィルタで範囲を絞る {#scoping-with-a-filter}

```bash
nvecd-cli -p 11017 SIMV 3 'filter=lang=en,year>=2022' 0.90 0.25 0.12 0.05
```

```text
(1 results)
1) doc_sorting (score: 0.9992)
```

条件はカンマ区切りで AND で結合し、演算子は `=`、`:`、`!=`、`>`、`<`、`>=`、`<=`、`in(a|b|c)`、`nin(a|b|c)` を使えます。値は受け取る時点で型が決まるので、`year>=2022` は数値として、`lang=en` は文字列として比較されます。メタデータを持たない文書がフィルタに一致するのは、すべての条件が `!=` か `nin(...)` の場合だけです。

フィルタを判定する時点は、インデックスによって違います。

| インデックス | フィルタを判定する時点 | 選択性の高いフィルタの影響 |
|---|---|---|
| `flat` | 各行を採点する前 | どのみち全行を走査します |
| 近似インデックス（`hnsw`、`ivf`） | インデックスが返した候補に対して | 1 回あたりのコストが上がります。検索は `top_k` 件が残るかインデックスを汲み尽くすまで、取得件数を広げて再試行します |

## インデックスの選択と再現率 {#index-choice-and-recall}

`similarity.index_type` は、検索が候補をどう見つけるかを選びます。

| `similarity.index_type` | 候補の見つけ方 | 検索時の設定 | インデックスの形を決める設定 |
|---|---|---|---|
| `flat`（既定値） | コーパスを走査します。サンプリングを有効にしない限り厳密です | `similarity.sample_size` | なし |
| `hnsw` | 近傍グラフをたどります | `similarity.hnsw_ef_search` | `similarity.hnsw_m`、`similarity.hnsw_ef_construction` |
| `ivf` | `similarity.ivf_nlist` 個のセルのうち `similarity.ivf_nprobe` 個を探ります | `similarity.ivf_nprobe` | `similarity.ivf_nlist`、`similarity.ivf_train_threshold`、`similarity.ivf_seal_threshold` |

`flat` は厳密ですが、規模が大きくなると効く注意点が 1 つあります。`similarity.sample_size` の既定値は `0` なので、走査は全ベクトルを対象にし、コストはコーパスに比例して伸びます。`sample_size` に正の値を設定すると、サンプリングが有効になります。生存しているベクトルがその倍を超えると、フィルタのない走査は全件ではなく、その件数の無作為標本を対象にします。厳密なはずの経路の中で再現率が落ちるということです。`filter=` 付きのクエリは例外で、常に全行を走査します。

`hnsw` は近傍グラフを構築し、そこから答えます。検索時に調整するパラメータは `similarity.hnsw_ef_search` です。探索幅を広げるほどグラフを多くたどって真の近傍を多く拾い直しますが、1 回あたりの仕事量もそれに比例して増えます。`similarity.hnsw_m` と `similarity.hnsw_ef_construction` はグラフそのものを決める構築時のコストです。上げると挿入が遅くなり、グラフの連結はよくなります。インデックスは挿入を逐次受け付けるので、コーパスは作り直しなしに増やせます。

`ivf` はコーパスを `similarity.ivf_nlist` 個のセルに分割し、1 回の検索で `similarity.ivf_nprobe` 個を探ります。再現率は `ivf_nprobe` を上げると上がり、`ivf_nprobe` を固定したまま `ivf_nlist` を増やすと下がります。分割には学習が必要です。コーパスが `similarity.ivf_train_threshold` 件に達するまでインデックスは使われず、検索は全件走査の経路に落ちます。新しいベクトルはいったん書き込みバッファに入り、`similarity.ivf_seal_threshold` に従ってまとめて転置リストへ公開されます。バッファにあるベクトルにも検索は届きますが、セルの探索ではなくバッファの走査によって届きます。

再現率は、インデックスと同じくらいコーパスにも左右されます。[近似インデックスの再現率](/ja/benchmarks#近似インデックスの再現率)では、同じコーパスの全件走査と比べて再現率を計測しています。次元は 128 と 768、コーパスはクラスタのあるものと一様乱数のものの 2 種類で、両者の結果は大きく異なります。自分のコーパスで設定を確かめるには、`similarity.index_type: flat` のサーバー（`similarity.sample_size` が 0 なら厳密です）と、試したいインデックスのサーバーに同じクエリの標本を流し、結果の一覧を比べます。`hnsw` と `ivf` の構築は無作為なシードを使うので、再現率は構築のたびに変わります。設定を決める前に、再起動してからもう一度比べてください。詳しくは[インデックスが再構築されるとき](/ja/docs/vector-search#インデックスが再構築されるとき)を参照してください。

## `SIMV` に統合検索はありません

`SIMV` が受け取るオプションは `filter`、`min_score`、`exclude`、`diversify` の 4 つで、`mode=` はその中にありません。

```bash
nvecd-cli -p 11017 SIMV 3 mode=fusion 0.90 0.25 0.12 0.05
```

```nvecd
(error) SYNTAX Invalid SIMV option: mode=fusion
```

HTTP の `/simv` のリクエストにも `mode` フィールドはなく、レスポンスには常に `"mode":"vectors"` が入ります。理由は構造的なものです。統合検索はアイテムのベクトルの近傍と共起の相手を混ぜるもので、共起はアイテム識別子をキーにしています。クエリベクトルには識別子がなく、したがって共起の相手もないので、混ぜる相手が存在しません。

両方が欲しいアプリケーションは、`SIMV` で文書を見つけてから、その結果のひとつに対して `SIM <id> <k> mode=fusion` を実行して行動で広げられます。これは 1 回の統合された検索ではなく、2 回の往復と 2 つの順位です。

## アプリケーションから呼び出す例

HTTP API は同じ操作を JSON で扱えるので、検索サービスには行指向のプロトコルより向いています。`api.http.enabled: true` で公開します。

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

`encode` はアプリケーション自身の埋め込み呼び出しです。`POST /vecset` はベクトルとメタデータを 1 回のリクエストで受け取るので、文書の投入は往復 1 回で済みます。`POST /simv` は件数、クエリの次元、順位づけされた結果を返します。

```json
{"count":2,"dimension":4,"results":[{"id":"doc_sorting","score":0.9992},{"id":"doc_indexing","score":0.9964}],"status":"ok"}
```

JSON 応答のスコアは、TCP 側が出力するのと同じ小数点以下 4 桁に丸めた同じ値です。JSON の数値なので末尾の 0 は省かれ、TCP の `0.9000` は JSON では `0.9` になります。

## 制約

コーパスは各ノードのメモリに載ります。メモリに載らない規模は対象外で、シャーディングもノードをまたぐ検索もありません。読み取り用のレプリカはプライマリの先行書き込みログに追従するので、インデックスの登録はプライマリへ送りつつ、検索のトラフィックはレプリカに分散できます。[レプリケーション](/ja/docs/replication)を参照してください。

テキスト処理は一切ありません。トークナイザも、キーワードインデックスも、字句とベクトルを組み合わせた順位づけもありません。nvecd が順位づけるのはベクトルで、ベクトルより手前はすべてアプリケーションの領分です。

距離尺度、インデックスの実装、検索経路の詳細は[ベクトル検索](/ja/docs/vector-search)で説明しています。

## 関連ページ

- [ベクトル検索](/ja/docs/vector-search) - 距離尺度、インデックスの実装、検索経路の詳細
- [既存のデータを取り込む](/ja/docs/operations#既存のデータを取り込む) - 手元にある埋め込みのコーパスを送る方法
- [レプリケーション](/ja/docs/replication) - 検索のトラフィックをレプリカに分散する方法
- [TCP プロトコル](/ja/docs/protocol#simv) - `SIMV` のすべてのオプションとエラーメッセージ
- [設定](/ja/docs/configuration#vectors) - `vectors.*` と `similarity.*` のキーと、その既定値と範囲
- [HTTP API](/ja/docs/http-api) - 同じコマンドを HTTP の JSON で送る形式
- [ベンチマーク](/ja/benchmarks) - インデックスごとの再現率の計測
