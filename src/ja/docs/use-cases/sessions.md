---
title: セッション内レコメンド - いまの訪問の行動から選ぶ
description: nvecd の REC をセッションのコンテキストに使い、訪問者がいまの訪問でした行動からレコメンドを返す方法です。新しさによるシードの重み、max_seeds、exclude_seen、TOP への切り替えを説明します。
---

# セッション内のレコメンド

「この商品を見た方に」「こちらもおすすめ」のように、同じ訪問の次のページで、未ログインの訪問者にも出すレコメンドです。ユーザーの行動（閲覧・購入・クリックなど）が起きるたびに、訪問者のセッションへイベントを送り、次のページでそのセッションへのレコメンドを nvecd に問い合わせます。訪問ごとにセッション ID を持っているアプリケーションなら、このガイドが当てはまります。埋め込みモデルは要りません。

## 最短の手順

行動 1 回ごとに、セッション ID をキーにしてイベントを送ります。

- `EVENT <session> ADD <item> <score> timestamp=<seconds>`。閲覧やカートへの追加のたびに送ります。

そのうえで次のように問い合わせます。

- `REC <session> <k> mode=events` で、そのセッションへのレコメンドを取ります。
- `TOP <k>` は、セッションにまだ履歴がないときに使います。その場合 `REC` は結果を返さないためです。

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

過去の訪問では、sleeping_bag が tent と一緒に選ばれ、stove が tent とも lantern とも一緒に選ばれています。いまの訪問者 `sess_200` は tent を見てから lantern を見ました。どちらも stove につながるので、stove が先頭に来ます。tent と lantern は訪問者がすでに見たので、結果から除かれます。

まだイベントを 1 件も送っていないセッションには結果が返らないので、代わりに `TOP` で答えます。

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

このあとの節では、`REC` がセッションをどうクエリにするか、最後の行動を重くする方法、訪問者がすでに見たもの、訪問が終わったときの扱いを説明します。共起の考え方は[レコメンドのガイド](/ja/docs/use-cases/recommendations)を前提にしています。

## REC はセッションをどう使うか

`REC` は、セッションが持っているアイテムをクエリにします。それぞれのアイテムがシードになります。シードはクエリの出発点になるアイテムです。

1. いまのスコアが正のアイテムがシードになります。`DEL` を送ったあとのようにスコアが 0 のアイテムはシードになりません。
2. シードの重みはそのスコアで、セッションの中で最も新しい状態（アイテムのスコア）を基準に、`events.temporal_half_life_sec` で減衰させます。減衰は `events.seed_recency_floor` より下がりません。
3. シードはタイムスタンプの新しい順に並び、`max_seeds=<n>` を付けると先頭の `n` 個だけを使います。
4. 残った重みは、合計が 1 になるように正規化します。

`mode=events` では、候補のスコアは、各シードの重みとそのシードと候補の共起スコアの積を、すべてのシードについて足したものです。`explain=on` を付けると、各行のシードが表示されます。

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

<DocDiagram name="rec-seed-weighting" alt="REC が sess_200 を採点する流れ。tent と lantern がシードになり、新しさで重みを付けて正規化すると 0.4988 と 0.5012 になります。ペアの行を足し合わせると stove が 5003.37、sleeping_bag が 4987.97 です。max_seeds=1 では lantern だけが重み 1 で残り、stove は 6400 になります。" />

最も新しいシードは lantern です。tent はその 600 秒前に見られたので重みが少しだけ減り、正規化すると 2 つの重みは 0.5012 と 0.4988 になります。stove のスコアは、tent 経由の 0.4988 × 3600 と lantern 経由の 0.5012 × 6400 の和です。sleeping_bag は tent としかつながっていないので、0.4988 × 10000 になります。

## 最後の行動を重くする

半減期の既定は 1 日（`86400` 秒）なので、1 回の訪問の中のシードはほぼ同じ重みになります。最後の行動を重くする設定は 2 つあります。

| 設定 | 効果 |
|---|---|
| クエリに付ける `max_seeds=<n>` | 新しい順に `n` 個のアイテムだけがシードになる |
| `events.temporal_half_life_sec` を短くする | セッション内の古いアイテムほど軽くなる。下限は `events.seed_recency_floor` |

`max_seeds=1` にすると、最後に見た lantern だけがシードになります。tent としかつながっていない sleeping_bag は結果から消えます。

```bash
nvecd-cli -p 11017 REC sess_200 5 mode=events max_seeds=1
```

```text
(1 results)
1) stove (score: 6400.0000)
```

`events.temporal_cooccurrence` を有効にしている場合、`events.temporal_half_life_sec` はペアの時間減衰の半減期も決めます。その場合、短い値はペアのスコアも変えます。イベントには `timestamp=` を付けてください。シードの順序と新しさの重みはこの値から読み取ります。付けないと、サーバーが自分の時計で時刻を記録します。

## 訪問者がすでに見たもの

既定の `exclude_seen=on` では、セッションが状態を持っているアイテムはすべて結果から除かれます。`DEL` で取り消したアイテムも含まれます。そのため、却下されたレコメンドを結果に出さないようにするには `EVENT <session> DEL <item>` を送ります。`exclude_seen=off` にすると、それらのアイテムも結果に戻ります。

## 訪問が終わったとき

セッションはそのまま残してください。セッションの状態が作ったペアは残り、あとのセッションへのレコメンドはそのペアから作られます。

| 設定 | 上限を設ける対象 |
|---|---|
| `events.context_buffer_size`（既定 `50`） | 1 つのセッションが持つアイテムの数。満杯のセッションに新しいアイテムが来ると、スコア 0 の状態を先に、なければ最も長く変更されていない状態を捨てる |
| `events.max_contexts`（既定 `0`、上限なし） | 残すセッションの数。最も長く書き込まれていないものから捨てる |
| `events.retract_on_evict`（既定 `false`） | 捨てた状態の寄与を一緒に取り消すかどうか |

セッション ID が閉じた集合でない場合は、必ず `events.max_contexts` を設定してください。`retract_on_evict: false` では、捨てたセッションのペアは残り、減衰で薄れていきます。

訪問の終わりに `CTXDEL` を送らないでください。`CTXDEL` はセッションの寄与を共起インデックスから差し引くので、その訪問で生まれた結びつきが消えてしまいます。`CTXDEL` は、訪問者の求めに応じてデータを削除するためのものです。

## 制約

- 1 回の `REC` が読むのは 1 つのコンテキストです。訪問者のいまのセッションと、それより長い履歴は別のクエリになります。両方を使いたい場合は、行動ごとにセッションとユーザーの 2 つのコンテキストへ送ることができ、それぞれが別々にペアを作ります。
- ペアに順序はありません。A を見てから B を見ても、B を見てから A を見ても、同じに数えます。時間を見るのはシードの重みづけだけで、次に見るアイテムを予測する機能はありません。
- ほかの誰も行動していないアイテムだけでできたセッションには、結果が返りません。`TOP` に切り替えるか、ベクトルを加えて既定の `mode=fusion` を使ってください。

## 関連ページ

- [TCP プロトコル](/ja/docs/protocol#rec) - `max_seeds` と `exclude_seen` を含む、`REC` のすべてのオプション
- [いま人気のアイテム](/ja/docs/use-cases/trending) - `TOP` で出す代わりのリスト
- [リアルタイムフィード](/ja/docs/use-cases/real-time-feed) - 負のシグナルと探索枠
- [設定](/ja/docs/configuration#events) - `events.*` のすべてのキーと、その既定値と範囲
- [HTTP API](/ja/docs/http-api) - 同じコマンドを HTTP の JSON で送る形式
