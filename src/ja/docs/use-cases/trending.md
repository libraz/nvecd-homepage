---
title: 急上昇・売れ筋のリストを作る - TOP と減衰
description: nvecd の TOP で、急上昇や売れ筋のリストを作る方法です。ユーザーの行動から数える人気、「いま」の幅を決める減衰、カテゴリでの絞り込み、カテゴリごとの件数の上限を説明します。
---

# いま人気のアイテム

「いま人気」「今週よく見られている」「このカテゴリの売れ筋」のように、トップページやカテゴリページに出す、どの訪問者にも同じリストです。履歴のまだない訪問者に見せるのも、このリストです。アプリケーションがすでにユーザーの行動（閲覧・購入・クリックなど）を nvecd に送っているなら、クエリ 1 回で出せます。埋め込みモデルは要りません。

## 最短の手順

ほかのレコメンドと同じように、ユーザーの行動を送ります。

- `EVENT <user> ADD <item> <score>`。閲覧、カートへの追加、購入のたびに送ります。
- `METASET <item> <key>:<value>`。カテゴリなど、リストの絞り込みや、同じカテゴリに偏らないようにするための属性を送ります。

そのうえで次のように問い合わせます。

- `TOP <k>` で、人気の高いアイテムを取ります。
- `TOP <k> filter=<expr>` で 1 つのカテゴリに絞るか、`TOP <k> diversify=<field>:<n>` で同じカテゴリのアイテムの数に上限を付けます。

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

jacket は 2 つのコンテキストが 100 と 80 で持っているので、人気は 180 です。boots は 1 回の行動としては最も強いものの、持っているコンテキストが 1 つだけなので上位 3 件に入りません。リストの先頭 2 件は同じカテゴリです。`diversify=category:1` でカテゴリごとに 1 件までにすると、coat の代わりに boots が入ります。

```bash
nvecd-cli -p 11017 TOP 3 diversify=category:1
```

```text
(3 results)
1) jacket (score: 180.0000)
2) scarf (score: 120.0000)
3) boots (score: 100.0000)
```

`filter=` を付けると、同じリストがカテゴリページ用になります。

```bash
nvecd-cli -p 11017 TOP 3 filter=category=shoes
```

```text
(1 results)
1) boots (score: 100.0000)
```

履歴のない訪問者には `REC` が結果を返さないので、アプリケーションは代わりに `TOP` のリストを表示します。

```bash
nvecd-cli -p 11017 REC new_session 5
```

```text
(0 results)
```

このあとの節では、人気が何を数えるか、減衰が「いま」の幅をどう決めるか、絞り込みと偏りの抑制、人気リストの制約を説明します。共起の考え方は[レコメンドのガイド](/ja/docs/use-cases/recommendations)を前提にしています。

## 人気が数えるもの

アイテムの人気は、各コンテキストがそのアイテムについていま持っているスコアを、すべてのコンテキストで足したものです。数えるのはイベントではなく状態（コンテキストの中のアイテムのスコア）です。

| 1 つのコンテキストでのイベント | そのコンテキストが人気に加える分 |
|---|---|
| `ADD 60` のあと `ADD 30` | 90 |
| `SET 80` のあと `SET 20` | 20 |
| `DEL` | 0 |
| そのコンテキストへの `CTXDEL` | 取り除かれる |

1 つのコンテキストはアイテムごとに状態を 1 つ持ち、スコアの上限は 100 です。そのため、イベントを何件送っても、1 つのコンテキストがアイテムに加えられるのは最大 100 です。同じ人気のアイテムは、ID の昇順に並びます。正のスコアで持っているコンテキストがないアイテムは、ベクトルだけを持つアイテムも含めて、リストに出ません。

## 減衰が「いま」の幅を決める

人気も共起と同じ減衰で薄れていきます。`events.decay_interval_sec` 秒ごとに各スコアに `events.decay_factor` を掛け、`1e-6` 以下になったアイテムはリストから外れます。

| `decay_factor` | `decay_interval_sec` | スコアが半分になるまで |
|---|---|---|
| `0.99`（既定） | `3600`（既定） | 約 69 時間 |
| `0.9` | `3600` | 約 6.6 時間 |
| 任意 | `0` | 半分にならない。リストは全期間の累計になる |

どちらのキーも起動時に読み込まれ、稼働中には変更できません。このスケジュールは再起動をまたいで続き、何回分か止まっていたサーバーは、起動時にその回数分をまとめて適用します。刈り込みは人気には影響しません。

`SIM` と `REC` が読む共起インデックスも、同じ減衰で古くなります。数時間で入れ替わるリストと、何か月も続く関連づけを、1 台のサーバーで同時に持つことはできません。両者で必要な速さが違うなら、人気リスト用に 2 台目のサーバーを動かしてください。

コンテキストが捨てられたときに何が残るかは、`events.retract_on_evict` で決まります。既定の `false` では、`events.context_buffer_size` や `events.max_contexts` で捨てられた状態の分は人気に残り、減衰で薄れていきます。`true` では、状態を捨てるときにその分を差し引きます。

## 絞り込みと偏りの抑制

`TOP` には 3 つのオプションがあります。

| オプション | 効果 |
|---|---|
| `filter=<expr>` | メタデータが条件に合うアイテムだけを返す。例: `filter=category=shoes` |
| `exclude=<id>\|<id>...` | 指定したアイテムを除く。例: 訪問者が購入済みのもの |
| `diversify=<field>:<n>` | `<field>` の値ごとに最大 `n` 件までにする |

除外と絞り込みは候補を集める途中で行うので、候補が尽きない限り、結果は `top_k` 件になります。`diversify=` は、1 つのグループが多くを占めていると件数が減ることがあります。`TOP` は `min_score=`、`mode=`、`adaptive=` を `Invalid TOP option: <token>` で拒否し、`explain=` を `explain option is not supported` で拒否します。結果はキャッシュされません。HTTP では同じクエリを `POST /top` で送ります。

## 制約

- 決まった時間枠はありません。減衰は指数的なので、「直近 24 時間ちょうど」は表せません。時間枠で正確に数えたい場合は、アプリケーション側で数えてください。
- 自動化されたトラフィックを検知する仕組みはありません。1 つのコンテキストがアイテムに加えられるのは最大 100 ですが、多数のコンテキストを使えば押し上げられます。
- リストはどの訪問者にも同じです。訪問者ごとのリストは `REC` で作ります。[セッション内のレコメンド](/ja/docs/use-cases/sessions)と[レコメンド](/ja/docs/use-cases/recommendations)を参照してください。

## 関連ページ

- [TCP プロトコル](/ja/docs/protocol#top) - `TOP` のすべてのオプションとエラーメッセージ
- [イベントと共起](/ja/docs/events-and-co-occurrence#減衰) - 減衰のスケジュールの詳細
- [リアルタイムフィード](/ja/docs/use-cases/real-time-feed) - 個人向けフィードでの人気の正規化
- [設定](/ja/docs/configuration#events) - `events.*` のすべてのキーと、その既定値と範囲
- [HTTP API](/ja/docs/http-api) - 同じコマンドを HTTP の JSON で送る形式
