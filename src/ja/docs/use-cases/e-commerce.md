---
title: EC サイトの商品レコメンド - 購買行動と埋め込みの統合
description: 買い物客の行動と商品の埋め込みを混ぜる商品レコメンドを nvecd で組みます。アイテムごとのデータ量に応じた重みづけと、メタデータによる絞り込みも扱います。
---

# EC サイト

商品ページの「似ている商品」と「よく一緒に購入されている商品」を、1 回の問い合わせで出します。まだ誰も買っていない新商品にも出せます。商品の埋め込みがすでにある場合や、商品写真や説明文からモデルで作れる場合は、このガイドが当てはまります。購入や閲覧の記録しかない場合は、[レコメンド](/ja/docs/use-cases/recommendations)から始めてください。

## 最短の手順

3 種類の書き込みを送ります。

- `EVENT <shopper> ADD <product> <score>`。買い物客の行動（閲覧・カート追加・購入）を 1 回ごとに送り、強い行動ほど高いスコアにします。
- `VECSET <product> <f1> … <fN>`。商品の埋め込みを送ります。
- `METASET <product> <key>:<value>`。在庫など、結果を絞り込むときに使う項目を送ります。

そのうえで `SIM <product> <k>` で問い合わせます。既定のモード `fusion` は、買い物客の行動と埋め込みの両方で順位を付けます。結果を絞るには `filter=` を付けます。

```bash
nvecd-cli -p 11017 EVENT user_a ADD lamp 85
nvecd-cli -p 11017 EVENT user_a ADD bulb 100
nvecd-cli -p 11017 VECSET lamp 0.82 0.31 0.11 0.05
nvecd-cli -p 11017 VECSET bulb 0.40 0.70 0.20 0.10
nvecd-cli -p 11017 VECSET shade 0.75 0.35 0.15 0.05
nvecd-cli -p 11017 VECSET desk_lamp 0.80 0.33 0.12 0.06
nvecd-cli -p 11017 METASET lamp in_stock:true
nvecd-cli -p 11017 METASET bulb in_stock:true
nvecd-cli -p 11017 METASET shade in_stock:false
nvecd-cli -p 11017 METASET desk_lamp in_stock:true
nvecd-cli -p 11017 SIM lamp 5 filter=in_stock=true
```

```text
(2 results)
1) desk_lamp (score: 0.6000)
2) bulb (score: 0.4000)
```

`desk_lamp` にはまだイベントがなく、埋め込みから出てきています。`bulb` は、lamp と同じカートに入れた買い物客がいたので出てきています。`shade` も lamp に似ていますが、在庫切れなのでフィルタで外れます。

まだ誰も買っていない商品にも答えが返ります。`SIM desk_lamp 5 mode=events` の結果は 0 件ですが、既定のモードなら埋め込みから答えます。

```bash
nvecd-cli -p 11017 SIM desk_lamp 5 filter=in_stock=true
```

```text
(2 results)
1) lamp (score: 0.9994)
2) bulb (score: 0.7930)
```

このあとの節では、買い物客の行動の種類ごとのスコア、商品ベクトルの保存、統合検索が候補にスコアを付ける方法、商品ごとのデータ量に合わせて配分を変える適応的な統合、メタデータによる絞り込みを説明します。共起の仕組みは[レコメンドのガイド](/ja/docs/use-cases/recommendations)を前提にします。

## 閲覧・カート追加・購入を別の重みで記録する {#engagement-is-not-one-signal}

閲覧もカート追加も購入も、どれも買い物客の行動です。1 つのイベント型にまとめてしまうと、その差が消えます。`EVENT` は `[0, 100]` の整数スコアを取り、組の共起への寄与は 2 つのスコアの積です。そのため段の差は均されず、増幅されます。

```bash
nvecd-cli -p 11017 EVENT user_a ADD lamp 60    # 商品ページの閲覧
nvecd-cli -p 11017 EVENT user_a ADD lamp 85    # カートに追加
nvecd-cli -p 11017 EVENT user_a ADD bulb 100   # 購入
```

コンテキストはアイテムごとにスコア（状態）を 1 つだけ持ち、`ADD` を繰り返すとスコアは足し合わされて 100 で頭打ちになります。この 3 件のあと、A さんのコンテキストでは `lamp` が 100（60 + 85 が 100 で頭打ち）、`bulb` が 100 になり、`lamp` と `bulb` の組は `100 × 100` を加えます。A さんが lamp を閲覧しただけなら `60 × 100`、閲覧どうしの組なら `60 × 60` です。この段は設定のどこにも書かれていません。スコアそのものが段です。

この種の流れてくるイベントには `ADD` を使います。ほしい物リストのように買い物客が切り替える状態には `SET` を使います。`SET` は同じ `timestamp=` で流し直しても結果が変わりません。ただし、コンテキストの状態数が `context_buffer_size` 未満で、その間に `max_contexts` で追い出されても `CTXDEL` で消されてもいないことが条件です。

## 商品ベクトルの保存 {#storing-product-vectors}

nvecd は埋め込みを作りません。カタログがすでに使っているモデルで各商品をエンコードし、その結果を送ります。モデルは、商品写真に対する画像エンコーダ、タイトルと説明文に対するテキストエンコーダ、あるいはその連結などです。

```bash
nvecd-cli -p 11017 VECSET lamp 0.82 0.31 0.11 0.05
```

ストアは最初に受理したベクトルで次元を確定し、それ以降の `VECSET` はその幅に一致していなければなりません。`vectors.index_presize_dimension` は 近似インデックス（ANN）を事前に確保するための値で、幅を強制するものではありません。最初のベクトルが 768 次元なら、キーの値にかかわらずストアは 768 次元の検索を扱います。このガイドの例は 1 行に収まるように 4 次元にしてあります。

`vectors.distance_metric` は近さの測り方を選びます。`cosine`（既定値）、`dot`、`l2` があります。エンコーダが学習した前提に合わせてください。

HTTP なら同じ書き込みにメタデータを載せられるので、商品ごとの往復が 1 回で済みます。HTTP サーバーは既定で無効なので、`api.http.enabled: true` にして有効化します。

```bash
curl -s -X POST http://127.0.0.1:8080/vecset \
  -H 'Content-Type: application/json' \
  -d '{"id":"lamp","vector":[0.82,0.31,0.11,0.05],"metadata":{"category":"lighting","in_stock":true,"price":39.9}}'
```

```json
{"dimension":4,"status":"ok"}
```

TCP では `METASET` が同じ役割で、カンマ区切りの組を取ります。

```bash
nvecd-cli -p 11017 METASET lamp category:lighting,in_stock:true
```

## 統合検索 {#fusion}

`mode=fusion` は 2 つの検索を実行し、結果を統合します。候補のスコアは、どちらの側が候補を返したかで決まります。

| 候補を返した側 | スコア |
|---|---|
| 両方 | それぞれの結果セットの中でmin-max 正規化により `[0, 1]` に収めてから、`vector_weight × ベクトルのスコア + event_weight × イベントのスコア` として混ぜます |
| 片側だけ | その側だけを、正規化せずに重み 1 で使います |

`vector_weight` と `event_weight` は、`similarity.fusion_vector_weight` と `similarity.fusion_event_weight` を、比率を保ったまま合計が 1 になるよう調整した値です。

統合は和集合です。ベクトル検索は共起の相手ではなく、ストア全体を対象にします。そのため、一度も一緒に買われていない、内容が似ている商品も候補に入ります。ベクトルを持たないが一緒に買われた商品も、同じように候補に入ります。

## 適応的な統合 {#adaptive-weighting}

固定の配分は成熟したカタログには合いますが、新規出品には合いません。昨日登録された商品には購買履歴がほとんどありません。まったくなければベクトル側だけが使われます。ところが一緒に買われた記録が少しでもできると、固定の `event_weight` は、そのまばらなイベントのスコアに成熟した商品と同じ割合を配分します。

`similarity.adaptive_fusion` を有効にすると、配分は検索対象のアイテムが実際に持つイベントの量に追随します。重みは、アイテムが持つ正のスコアの共起の相手の数から補間されます。

```text
ratio = min(1, 共起の相手の数 / adaptive_maturity_threshold)
vector_weight = adaptive_max_vector_weight - ratio × (adaptive_max_vector_weight - adaptive_min_vector_weight)
event_weight  = 1 - vector_weight
```

後の「ひととおり動かす」の設定（`adaptive_min_vector_weight` が 0.2、`adaptive_max_vector_weight` が 0.9、`adaptive_maturity_threshold` が 50）では、重みは次のように動きます。

| 検索対象のアイテム | 共起の相手の数 | `ratio` | `vector_weight` | `event_weight` |
|---|---|---|---|---|
| 新しい（下の `lamp` など） | 2 | 0.04 | 0.872 | 0.128 |
| 中間 | 25 | 0.5 | 0.55 | 0.45 |
| 成熟 | 50 以上 | 1 | 0.2 | 0.8 |

新しいアイテムは `adaptive_max_vector_weight` の近くにあり、主にベクトルで順位づけられます。十分に観測されたアイテムは `adaptive_min_vector_weight` に近づき、主に行動で順位づけられます。共起の相手の数は切り詰められた結果リストではなく、共起インデックスから直接読みます。そのため、`top_k` が小さいせいで成熟したアイテムが新しく見えることはありません。

検索ごとに `adaptive=on` と `adaptive=off` で設定値を上書きできます。

## ひととおり動かす

```yaml
events:
  context_buffer_size: 100
  decay_interval_sec: 86400
  decay_factor: 0.98

vectors:
  index_presize_dimension: 768
  distance_metric: "cosine"

similarity:
  fusion_vector_weight: 0.6
  fusion_event_weight: 0.4
  adaptive_fusion: true
  adaptive_min_vector_weight: 0.2
  adaptive_max_vector_weight: 0.9
  adaptive_maturity_threshold: 50
```

4 商品のカタログを投入します。`shade` が新規出品で、ベクトルとメタデータはありますが、まだ誰も閲覧も購入もしていません。

```bash
nvecd-cli -p 11017 VECSET lamp  0.82 0.31 0.11 0.05
nvecd-cli -p 11017 VECSET bulb  0.79 0.35 0.14 0.04
nvecd-cli -p 11017 VECSET shade 0.71 0.44 0.20 0.09
nvecd-cli -p 11017 VECSET desk  0.12 0.20 0.88 0.40

nvecd-cli -p 11017 METASET lamp  category:lighting,in_stock:true
nvecd-cli -p 11017 METASET bulb  category:lighting,in_stock:true
nvecd-cli -p 11017 METASET shade category:lighting,in_stock:false
nvecd-cli -p 11017 METASET desk  category:furniture,in_stock:true

nvecd-cli -p 11017 EVENT user_a ADD lamp 60
nvecd-cli -p 11017 EVENT user_a ADD lamp 85
nvecd-cli -p 11017 EVENT user_a ADD bulb 100
nvecd-cli -p 11017 EVENT user_b ADD lamp 100
nvecd-cli -p 11017 EVENT user_b ADD desk 60
```

まずシグナルごとに見ます。行動から見ると次のとおりです。

```bash
nvecd-cli -p 11017 SIM lamp 5 mode=events
```

```text
(2 results)
1) bulb (score: 10000.0000)
2) desk (score: 6000.0000)
```

内容から見ると次のとおりです。

```bash
nvecd-cli -p 11017 SIM lamp 5 mode=vectors
```

```text
(3 results)
1) bulb (score: 0.9978)
2) shade (score: 0.9750)
3) desk (score: 0.3150)
```

行動だけでは `shade` は出てきませんが、内容で見ると 2 位です。適応的な統合を有効にした統合検索では次のようになります。

```bash
nvecd-cli -p 11017 SIM lamp 5 mode=fusion
```

```text
(3 results)
1) bulb (score: 1.0000)
2) shade (score: 0.8429)
3) desk (score: 0.0000)
```

`lamp` の共起の相手は 2 件で、成熟の閾値は 50 なので、比は `0.04` になり、`vector_weight` は `0.872` に落ち着きます。同じ検索を固定の重みで実行すると、その効果がわかります。

```bash
nvecd-cli -p 11017 SIM lamp 5 mode=fusion adaptive=off
```

```text
(3 results)
1) bulb (score: 1.0000)
2) shade (score: 0.5800)
3) desk (score: 0.0000)
```

`shade` は固定の `0.6 / 0.4` では `0.58`、適応的な統合では `0.8429` です。適応的な重みは `lamp` のイベント側が薄いことを見て取り、代わりにベクトルに重きを置いています。

新しい商品そのものを起点にする検索も、ベクトルを持った時点から動きます。

```bash
nvecd-cli -p 11017 SIM shade 5 mode=fusion
```

```text
(3 results)
1) bulb (score: 0.9865)
2) lamp (score: 0.9750)
3) desk (score: 0.4486)
```

`shade` にはイベントが 1 件もないので、候補を返すのはベクトル側だけです。その側だけが重み 1 で使われ、尺度もそのまま残ります。上の値はmin-max 正規化した値ではなく、`mode=vectors` が返すコサイン類似度そのものです。残ったほうのシグナルが、欠けたほうの重みの分だけ縮むことも、`[0, 1]` に引き伸ばされることもありません。

## カタログの絞り込み

在庫切れの商品を挙げたり、カテゴリの境界を越えたりするレコメンドは、店舗側から見れば不具合です。`filter=` はアイテムのメタデータで結果を絞ります。

```bash
nvecd-cli -p 11017 SIM lamp 5 mode=fusion filter=category=lighting,in_stock=true
```

```text
(1 results)
1) bulb (score: 0.9981)
```

条件はカンマ区切りで、AND で結合します。使える演算子は `=`、`:`（`=` の別名）、`!=`、`>`、`<`、`>=`、`<=`、`in(a|b|c)`、`nin(a|b|c)` なので、`price<50` も `category=in(lighting|decor)` も書けます。値は受け取る時点で型が決まります。

| 書いた値 | 型 |
|---|---|
| `true`、`false` | 真偽値 |
| 整数や浮動小数として読めるもの | 数値 |
| それ以外 | 文字列 |

メタデータを持たないアイテムがフィルタに一致するのは、すべての条件が `!=` か `nin(...)` のときだけです。メタデータはベクトルに依存しないので、イベントしかない商品でも `METASET` を通せば絞り込みの対象になります。

フィルタを付けたことで、`bulb` のスコアは `1` から `0.9981` に変わりました。正規化は、絞り込みを通過した候補の上で計算されます。そのためスコアは 1 つの結果セットの中での相対値で、検索をまたいで比較できません。結果は順位として扱い、別の検索で見た数値を閾値にしないでください。

## 制約

nvecd は各ノードのメモリに 1 つのデータセットを持ちます。シャーディングもノードをまたぐ検索もありません。読み取り用のレプリカはプライマリの先行書き込みログに追従するので、イベントはプライマリへ送りつつ、レコメンドの読み取りはレプリカに分散できます。レプリカは自分が適用したレコードの状態で答えるので、プライマリより少し遅れます。[レプリケーション](/ja/docs/replication)を参照してください。

検索のコストはカタログの規模と設定で決まり、このページの内容では決まりません。実際に計測された値は[ベンチマーク](/ja/benchmarks)にあります。

重みづけの規則、正規化、片側だけになったときの動きは[統合検索](/ja/docs/fusion)で詳しく説明しています。

## 関連ページ

- [統合検索](/ja/docs/fusion) - 重みづけの規則、正規化、片側だけになったときの動き
- [既存のデータを取り込む](/ja/docs/operations#既存のデータを取り込む) - 注文履歴と商品ベクトルを初日から入れる方法
- [レプリケーション](/ja/docs/replication) - レコメンドの読み取りをレプリカに分散する方法
- [TCP プロトコル](/ja/docs/protocol) - `EVENT`、`VECSET`、`METASET`、`SIM` のオプション一覧
- [設定](/ja/docs/configuration) - ここで使ったすべてのキーと、その既定値と範囲
- [HTTP API](/ja/docs/http-api) - 同じコマンドを HTTP の JSON で送る形式
- [ベンチマーク](/ja/benchmarks) - 計測した内容と機材
