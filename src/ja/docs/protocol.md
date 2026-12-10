---
title: "TCP プロトコルリファレンス - nvecd のテキストコマンド"
description: "nvecd の TCP テキストプロトコルのリファレンスです。フレーミング、AUTH、EVENT・VECSET・SIM・SIMV・REC・TOP の各コマンド、filter の文法、エラー応答、nvecd-cli を扱います。"
---

# TCP プロトコル

nvecd は TCP ポート上で行区切りのテキストプロトコルを提供し、設定した場合は Unix ドメインソケット上でも同じものを提供します。このページは全コマンドのリファレンスです。引数の個数、オプショントークン、サーバーが返す正確なバイト列、そして必要な権限を扱います。

## 接続する

TCP リスナーは `api.tcp.bind`（既定値 `127.0.0.1`）の `api.tcp.port`（既定値 `11017`）にバインドします。

`api.tcp.enabled: false` にすると、リスナーを作りません。その場合、クライアントは Unix ソケットか HTTP サーバーから接続します。TCP、HTTP、Unix ソケットをすべて無効にした設定は拒否されます。

TCP で接続できるピアは `network.allow_cidrs` で決まります。

- 一致しないアドレスのピアには、`ERROR NOPERM Access denied by network.allow_cidrs` を 1 度だけ送って切断します。
- `network.allow_cidrs` が空のときは、すべてのアドレスを拒否します。到達可能な構成では、CIDR を最低 1 つ列挙します。
- 空のリストは、起動時に警告 `network_acl_empty` として 1 回ログに出ます。この設定による拒否のログ行には、理由 `allow_cidrs_empty` が付きます。

[設定](/ja/docs/configuration) を参照してください。

行単位で扱えるクライアントであれば何でも使えます。`nc` の場合は次のようになります。

```bash
$ printf 'VECSET item1 0.1 0.2 0.3 0.4\nSIM item1 5 mode=vectors\n' | nc 127.0.0.1 11017
OK VECSET
OK RESULTS 1
item2 0.9940
END
```

対話的に操作する場合は `telnet` を使います。

```bash
$ telnet 127.0.0.1 11017
Trying 127.0.0.1...
Connected to localhost.
Escape character is '^]'.
INFO
OK INFO
...
END
```

サーバーは接続時にバナーを送りません。クライアントが最初に受け取るバイト列は、最初のコマンドに対する応答です。

`api.unix_socket.path` を設定すると、同じプロトコルがそのソケット上でも提供されます。TCP リスナーとは次の 3 点が異なります。

- CIDR チェックを完全に省きます。ソケットファイルのファイルシステム権限が、そのままアクセス制御になります。
- IP 単位の接続数上限は適用されません。
- レート制限は適用されません。

```bash
$ printf 'INFO\n' | nc -U /var/run/nvecd.sock
```

同梱の[クライアントライブラリ](/ja/docs/client-library)と `nvecd-cli` はこのプロトコルで通信します。`nvecd-cli` については後述します。

## フレーミング

リクエストは `\n` または `\r\n` で終端された 1 行です。コマンドが複数行にまたがることはできません。行中の改行や NUL バイトは、黙って切り詰めずに拒否します。

複数のコマンドを 1 回の書き込みにパイプラインでまとめて送れます。サーバーは順番に応答します。

応答は CRLF で終端された行の並びで、末尾の CRLF はちょうど 1 個です。ハンドラ本体が素の `\n` で組み立てたテキストもソケットに出る前に正規化されるため、クライアントは常に `\r\n` で分割できます。

大文字小文字を区別するかどうかは、トークンが何を指すかで決まります。

- オプション名、真偽値の綴り、列挙値（`mode=`、`fusion_method=`、`events_norm=`）は ASCII の大文字小文字を区別しません。`MODE=EVENTS` や `explain=On` も受け付けます。
- アイテム ID、コンテキスト ID、メタデータのキーと値、フィルタのフィールドと値は区別します。

拒否した値は、クライアントが書いた綴りのままエラー文に出ます。たとえば `MODE=Vectorz` への応答は `Invalid mode value: Vectorz (must be events, vectors or fusion)` です。値を二重引用符で囲める 3 か所は [引用符](#引用符) を参照してください。

サーバーが受け取れないリクエストは、ハンドラに届く前に拒否します。

| 条件 | 応答 | 計上先 |
|---|---|---|
| `performance.max_query_bytes`（既定値 1 MiB）を超えるリクエスト | `ERROR TOOLARGE Request too large` | `failed_commands`、`requests_refused_buffer_limit` |
| 改行で終わらないまま上限を超えた行。改行を待たずにすぐ応答する | `ERROR TOOLARGE Request too large (no newline detected)` | `failed_commands`、`requests_refused_buffer_limit` |
| リアクタのプロセス全体のバッファ予算 `performance.reactor_max_total_buffered_bytes` を使い切った接続 | `ERROR TOOLARGE Request too large` | `failed_commands`、`requests_refused_buffer_limit` |
| ワーカープールがリクエストを受け付けられない | `ERROR SERVER_BUSY Worker pool is saturated` | `failed_commands`、`requests_refused_busy`。`request_rejected_busy` としてもログに出る |

どの拒否も、応答を送り出したあとに接続を閉じます。`failed_commands` には、その動詞が表すグループとして数えます。拒否をどの頻度でログに出すかは [パフォーマンス](/ja/docs/performance#info) を参照してください。

接続あたり 16 MiB のレスポンスバッファかリアクタの予算に収まらない応答は捨てます。それまでの応答を送り出したあとに接続を閉じ、その接続を `connections_closed_response_buffer_limit` に 1 回だけ数えます。リクエストが大きすぎる場合やワーカープールが満杯の場合の拒否で、その応答自体も収まらなかったときは、両方に数えます。

応答の枠は 1 行目だけで決まります。1 行目が次の表にある応答は、ちょうど `END` だけの行が現れるまで続きます。`END` という名前のアイテムの結果行 `END 0.5` のように、`END` で始まるだけの行では終わりません。

| 1 行目 | 本文（このあとに `END`） | 使うコマンド |
|---|---|---|
| `OK RESULTS <n>` | `<id> <score>` の行が `<n>` 行、続いて `# EXPLAIN`、`# EXPLORE`、`# DEBUG` の各ブロック（あるもののみ） | `SIM`、`SIMV`、`REC`、`TOP` |
| `OK VARIABLES <n>` | `<name>: <value> (mutable\|immutable)` の行が `<n>` 行 | `GET`、`SHOW VARIABLES` |
| `OK CTXGET <n>` | `<id> <score> <timestamp>` の行が `<n>` 行 | `CTXGET` |
| `OK CACHE_STATS` | `key: value` の行 | `CACHE STATS` |
| `OK INFO` | `key: value` の行をまとめたセクション | `INFO` |
| `OK DUMP_INFO <filepath>` | `key: value` の行 | `DUMP INFO` |
| `OK DUMP_STATUS` | `key: value` の行 | `DUMP STATUS` |
| `OK REPLICATION_STATUS` | `key: value` の行 | `REPLICATION STATUS` |
| `+OK` | ヘルプ、設定、検証結果のテキスト | `CONFIG HELP`、`CONFIG SHOW`、`CONFIG VERIFY` |

それ以外の応答はすべてちょうど 1 行です。

| 行 | 使うコマンド |
|---|---|
| `OK EVENT`、`OK VECSET`、`OK VECDEL`、`OK METASET`、`OK ITEMDEL`、`OK CTXDEL` | 書き込み系 |
| `OK SET` | `SET` |
| `OK AUTH`、`OK AUTH no_password_required` | `AUTH` |
| `OK DEBUG_ON`、`OK DEBUG_OFF` | `DEBUG` |
| `OK CACHE_CLEARED`、`OK CACHE_ENABLED`、`OK CACHE_DISABLED` | `CACHE CLEAR`、`CACHE ENABLE`、`CACHE DISABLE` |
| `OK DUMP_SAVED <filepath>`、`OK DUMP_SAVE_STARTED <filepath>`、`OK DUMP_LOADED <filepath>`、`OK DUMP_VERIFIED <filepath>` | `DUMP SAVE`、`DUMP LOAD`、`DUMP VERIFY` |
| `OK REPLICATION_FOLLOWING ...`、`OK REPLICATION_PROMOTED ...`、`OK REPLICATION_HANDED_OVER ...` | `REPLICATION FOLLOW`、`REPLICATION PROMOTE`、`REPLICATION HANDOVER` |
| `ERROR <TOKEN> <text>` | すべての失敗 |

したがってクライアントは、送ったコマンドも接続の `DEBUG` 状態も知らずに応答の終わりを見つけられます。

スコアは小数点以下ちょうど 4 桁で出力されます（`0.9940`）。HTTP API も同じ精度に丸めるため、同一のクエリに対して両者は同じ数値を報告します。

## 認証と権限

各コマンドは、読み取り、書き込み、管理の 3 段階の権限のいずれかを持ちます。

| `security.requirepass` | 未認証の接続 | `AUTH` が成功した後 |
|---|---|---|
| 空 | 3 段階すべてが開放されている | 3 段階すべてが開放されている |
| 設定あり | 読み取りコマンドだけ。書き込みコマンドと管理コマンドは `ERROR NOAUTH Authentication required` で拒否される | 3 段階すべてが開放されている |

| 権限 | コマンド |
|---|---|
| 読み取り | `SIM`、`SIMV`、`REC`、`TOP`、`CTXGET`、`INFO`、`CONFIG HELP`、`CONFIG SHOW`、`CACHE STATS`、`DEBUG ON`、`DEBUG OFF`、`GET`、`SHOW VARIABLES`、`REPLICATION STATUS` |
| 書き込み | `EVENT`、`VECSET`、`VECDEL`、`METASET`、`ITEMDEL`、`CTXDEL`、`SET`、`CACHE CLEAR`、`CACHE ENABLE`、`CACHE DISABLE` |
| 管理 | `DUMP SAVE`、`DUMP LOAD`、`DUMP VERIFY`、`DUMP INFO`、`DUMP STATUS`、`CONFIG VERIFY`、`REPLICATION FOLLOW`、`REPLICATION PROMOTE`、`REPLICATION HANDOVER` |

`CTXGET` は読み取りコマンドなので、`security.requirepass` を設定していても `AUTH` なしで使えます。返されるコンテキストの状態（アイテムごとのスコアと時刻）は、`explain=on` の `REC` がシードとして示す状態と同じなので、読み取りの範囲に収まります。

認証は接続単位です。再接続には引き継がれません。

`NOAUTH` と `WRONGPASS` による拒否は、そのトークンを `code` に入れた `request_rejected_auth` としてログに出ます。拒否をどの頻度でログに出すかは [パフォーマンス](/ja/docs/performance#info) を参照してください。

### `AUTH <password>`

`security.requirepass` が設定されているとき、接続を認証して、書き込みコマンドと管理コマンドを受け付けさせます。接続したら 1 回送ります。

```nvecd
AUTH <password>
```

パスワードは、`AUTH` の直後にある空白またはタブ 1 個より後ろのすべてのバイトです。キーワードの前の空白は無視します。パスワードは不透明なバイト列として扱い、トリムも分割も大文字化もしません。空白を含むパスワードも、設定どおりに認証できます。比較は定数時間で行います。

```nvecd
> AUTH s3cret
OK AUTH

> AUTH wrong
ERROR WRONGPASS Invalid password
```

パスワードが設定されていないサーバーでは、`AUTH` は成功し、その旨を返します。

```nvecd
> AUTH anything
OK AUTH no_password_required
```

## 書き込みコマンド

このグループのコマンドは、すべて書き込み権限が必要です。

| コマンド | 引数 | 成功時の応答 |
|---|---|---|
| `EVENT` | `<ctx>`、続いて `ADD <id> <score>`、`SET <id> <score>`、`DEL <id>` のいずれか、最後に省略可能な `timestamp=` | `OK EVENT` |
| `VECSET` | `<id>` とベクトルの浮動小数点数 | `OK VECSET` |
| `VECDEL` | `<id>` | `OK VECDEL` |
| `METASET` | `<id>` と、省略可能な組のトークン | `OK METASET` |
| `ITEMDEL` | `<id>` | `OK ITEMDEL` |
| `CTXDEL` | `<ctx>` | `OK CTXDEL` |

::: warning 応答がなくても失敗とは限らない

応答が届かなかった書き込みは、適用されていることがあります。クライアントがタイムアウトした場合や、接続が切れた場合が該当します。サーバーはコマンドを読み終えた時点で適用し、応答を届けられなくても取り消しません。したがってタイムアウトは、失敗ではなく結果が不明であることを意味します。

次にどうするかは動詞によります。

- `SET` と `DEL`：同じ `timestamp=` を付けて送り直します。状態を変えない再送なので、何度送っても結果は同じです。
- `ADD`：最初の 1 件が `events.dedup_window_sec` の重複除去ウィンドウの中にあれば、再送は重複として捨てられます。ウィンドウの外では二重に数えられます。ウィンドウが 0 の場合やウィンドウを過ぎた場合は、望むスコアで `SET` を送るか、先に `CTXGET` でコンテキストを読みます。

:::

### `EVENT`

```nvecd
EVENT <ctx> ADD <id> <score> [timestamp=<epoch_sec>]
EVENT <ctx> SET <id> <score> [timestamp=<epoch_sec>]
EVENT <ctx> DEL <id> [timestamp=<epoch_sec>]
```

コンテキスト `<ctx>` がアイテム `<id>` について持つ状態に、イベント（閲覧・購入・クリックなど、ユーザーの行動の報告）を適用します。`ADD` と `SET` はスコアを取り、`DEL` は取りません。サブコマンドのキーワードは大文字小文字を区別しません。

| 引数 | 規則 |
|---|---|
| スコア | 0〜100 の整数（両端を含む） |
| `timestamp=` | 10 進数字だけで書いた符号なしの epoch 秒。符号、小数部、2^64−1 を超える値は拒否される。HTTP API が受け付ける範囲と同じ |
| `timestamp=` を省略、または `0` | サーバーの時計でタイムスタンプを付ける。`SET` と `DEL` は、状態のタイムスタンプのほうが新しければそれを使う |

`ADD`、`SET`、`DEL` のどれも `OK EVENT` を返します。何も変えない重複除去済みの再送でも同じです。

```nvecd
> EVENT user_a ADD item1 100
OK EVENT

> EVENT user_a SET item2 90 timestamp=1730000000
OK EVENT

> EVENT user_a DEL item2
OK EVENT
```

コンテキストはアイテムごとに 1 つの状態を持ち、動詞ごとに次のように変わります。

| 動詞 | コンテキスト内のアイテムの新しいスコア |
|---|---|
| `ADD n` | 現在のスコアに `n` を加えた値。100 で頭打ち |
| `SET n` | `n` |
| `DEL` | 0。アイテムは「見た」扱いのままコンテキストに残り、シグナルは持たない |

`events.context_buffer_size` は、コンテキストが保持する相異なるアイテムの数です。その数だけ状態を持つコンテキストは満杯です。

状態を変えない、または新しさだけを変えるイベントがあります。次の表の「変化なし」は、重複と同じように `OK EVENT` で応答し、WAL に書かず、共起にも人気にも影響しないことを指します。

| イベント | 効果 |
|---|---|
| スコアが状態と同じで、タイムスタンプが保存済みの値以前 | 変化なし |
| スコア 0 の状態を持たない満杯のコンテキストに、新しいアイテムのスコア 0 の状態が届いた | 変化なし |
| アイテムの状態のタイムスタンプより古い `SET` や `DEL` | 変化なし |
| 0 以外の `events.max_contexts` に達しているときの、まだ無いコンテキストへの `DEL`・`SET 0`・`ADD 0` | 変化なし。`total_events` に数えられず状態も作らないので、そのアイテムは `CTXGET` にも `exclude_seen` にも現れない。再生でも同じように判定する |
| スコアが同じでタイムスタンプが新しい。`timestamp=` を省略して、状態のタイムスタンプがサーバーの時計より未来でない場合も含む | 状態の新しさだけを更新する |

したがって、同じ `timestamp=` を付けた `SET` や `DEL` の再送は冪等です。それぞれの遷移が共起インデックスと人気に何をするかは [イベントと共起](/ja/docs/events-and-co-occurrence) で説明します。

2 つの識別子は、どちらも検証されます。

- どちらも空であってはなりません。
- どちらも、`0x20` 以下のバイトや `0x7F` の削除バイトを含んではなりません。ID にそうしたバイトが入ると、TCP と HTTP の一方から送った ID が、もう一方のフレーミングを壊せてしまうためです。
- `0x80` 以上のバイトはそのまま通すので、マルチバイトの UTF-8 識別子は使えます。

空白区切りのコマンドではどちらの違反も送れないため、この拒否が起きるのは JSON で送った場合だけです。

`ITEMDEL` で削除したアイテムへのイベントには `OK EVENT` を返したうえで、そのイベントを捨てます。何も保存せず、WAL にも書かず、`INFO` では `total_events` ではなく `deleted_item_events_dropped` に数えます。削除済みアイテムへの閲覧通知が遅れて届いても、送ったクライアントにとってはエラーになりません。

### `VECSET`

```nvecd
VECSET <id> <f1> <f2> ... <fN>
```

`<id>` のベクトルを登録または置換します。次元は浮動小数点トークンの個数です。ストアがすでに使っている次元と一致しなければならず、その次元は最初に保存されたベクトルが確定させます。`vectors.index_presize_dimension` は、近似インデックス（ANN）の事前サイズを決めるだけです。4096 を超える次元は `Vector dimension exceeds maximum of 4096` で拒否されます。

`<id>` は `EVENT` のアイテム ID と同じ識別子の規則に従います。空白区切りのコマンドでは違反を送れないため、拒否が起きるのは JSON で送った場合だけで、そこでは 400 になり、何も保存もログ記録もされません。

```nvecd
> VECSET item1 0.1 0.2 0.3 0.4
OK VECSET

> VECSET item1 0.1 0.2 0.3
ERROR ARG Vector dimension mismatch: expected 4, got 3
```

`ITEMDEL` で削除した ID は再登録できません。

```nvecd
> VECSET removed 0.1 0.2 0.3 0.4
ERROR GONE Item is deleted: removed
```

TCP の `VECSET` ではメタデータを渡せません。メタデータには `METASET` を使います。

### `VECDEL`

```nvecd
VECDEL <id>
```

ベクトルとその近似インデックスのエントリを削除します。アイテムのメタデータは残ります。メタデータはベクトルではなくアイテムに属するためです。同じ ID を後で `VECSET` し直すと、メタデータはそのまま残っています。すべてを消すコマンドは `ITEMDEL` です。

`VECDEL` は冪等です。ベクトルを持たない ID にも `OK VECDEL` を返し、WAL には何も書きません。

```nvecd
> VECDEL item2
OK VECDEL

> VECDEL nope
OK VECDEL
```

### `METASET`

```nvecd
METASET <id> [<key:value[,key:value...]>]
```

`<id>` のメタデータマップを置き換えます。アイテムにベクトルは要りません。イベントだけで知られているアイテムにもメタデータを付けられ、そのアイテムには、どの検索モードでも `filter=` と `diversify=` が効きます。

組は 1 つのトークンで、`key:value` または `key=value` のエントリを `,` で区切って並べます。各エントリがメタデータの 1 エントリになります。値を [引用符](#引用符) で囲まない限り、トークンに空白は含められません。

| 組のトークン | 結果 |
|---|---|
| なし。`METASET <id>` だけ | そのアイテムのメタデータを消去する。マップが空集合に置き換わる |
| 比較演算子を使ったエントリ、または `in(...)`、`nin(...)` の値 | 保存できる値として扱わず、拒否する |
| `k:1,,j:2` のような空のエントリ | `metadata contains an empty pair` |
| 同じキーを 1 コマンドに 2 回書いた | `Duplicate metadata key: <key>` |

値は綴りから型が決まります。

| 値の綴り | 保存される型 |
|---|---|
| 小文字の `true` または `false` | 真偽値 |
| 引用符も小数点もない整数 | 整数 |
| 有限の 10 進リテラル（符号、数字、省略可能な小数部と指数部）。64 ビットに収まらない整数も含む | 倍精度浮動小数点 |
| それ以外。`nan`、`inf`、16 進表記も含む | 文字列 |
| 引用符で囲んだ値 | 常に文字列 |

```nvecd
> METASET item1 category:books,price:12,active:true
OK METASET

> METASET item1 zip:"007",title:"red shoes"
OK METASET

> METASET item1
OK METASET

> METASET removed category:books
ERROR GONE Item is deleted: removed
```

メタデータは絞り込み結果に広く影響するため、`METASET` が成功するとクエリキャッシュ全体が消去されます。

### `ITEMDEL`

```nvecd
ITEMDEL <id>
```

アイテムをすべてのストアから恒久的に削除します。対象は次のとおりです。

- すべてのコンテキストにあるそのアイテムの状態
- 共起インデックスの行と、そのアイテムを指すすべての共起のペア
- 人気スコア
- ベクトルと、その近似インデックスのエントリ
- メタデータ

ほかのアイテムを持たなかったコンテキストは一緒に消えます。削除後の ID は削除済みリストに残り、元に戻す手段はありません。

```nvecd
> ITEMDEL tripod
OK ITEMDEL
```

応答は nvecd がその ID を知っていたかどうかに関係なく同じです。未知の ID も削除済みリストに記録されるので、アプリケーションはデータより先に削除を送れます。同じ ID への `ITEMDEL` の繰り返しは何もしません。クエリキャッシュが消去されるのは、コマンドが実際に何かを取り除いたときだけです。

削除後、各コマンドはその ID を次のように扱います。

| コマンド | 削除済み ID に対する結果 |
|---|---|
| `EVENT` | `OK EVENT`。イベントは捨てられ、`deleted_item_events_dropped` に数える |
| `VECSET`、`METASET` | `ERROR GONE Item is deleted: <id>` |
| `VECDEL` | `OK VECDEL`、変化なし |
| `SIM <id>`、その ID を起点にする `REC` | どのモードでも空の結果 |
| `ITEMDEL` | `OK ITEMDEL`。変化なし |

登録系の書き込みをはっきり失敗させるのは、削除済みアイテムを送り直す定期同期ジョブがあれば、それはジョブ側の不具合だからです。書き込みを拒否すれば、アイテムが気付かれずに復活することはありません。イベントを黙って捨てるのは、削除を知りようのないクライアントから遅れて届くものだからです。

ストアは順に消去されるため、同時に実行されている検索がアイテムを途中まで削除された状態で見ることがあります。たとえば状態は消えているのにベクトルはまだ残っている状態です。その間に書き込みでアイテムが復活することはありません。どのストアに触れるよりも前に、ID が削除済みリストに入るためです。

削除済みリストはスナップショットに含まれます。`ITEMDEL` より前に取ったスナップショットを読み込むとアイテムが戻ります。その対処は [永続化](/ja/docs/persistence#itemdel-後の復元) で説明します。

### `CTXDEL`

```nvecd
CTXDEL <ctx>
```

コンテキストを忘れます。コンテキストが保持するすべての状態の寄与を共起と人気から引き、そのあとで状態とコンテキストを消します。コンテキスト識別子は `EVENT` のコンテキストと同じ規則に従います。

```nvecd
> CTXDEL user_a
OK CTXDEL
```

応答は、サーバーがそのコンテキストを知っていたかどうかに関係なく同じです。

- 未知のコンテキストは WAL に書かないので、`CTXDEL` を繰り返しても何も起きません。
- 既知のコンテキストは、適用の前に WAL に記録します。そのコンテキストが持っていたアイテムのキャッシュ済みの結果は、無効になります。

`CTXDEL` は書き込みコマンドです。書き込み権限が必要で、`lock` モードの保存がストアを占有している間は拒否されます。

引かれるのは、コンテキストの状態表がまだ保持している分です。次のものは、正確には取り消せません。

- `events.context_buffer_size` や `events.max_contexts` で、すでに捨てられた状態
- `events.max_neighbors_per_item` や `events.min_support` で刈り込まれたペア
- 負のシグナル
- 古い形式のスナップショットから読み込んだ値

該当するものは [イベントと共起](/ja/docs/events-and-co-occurrence#取り消し) に挙げています。

コストはコンテキストの状態数の 2 乗で増えます。状態が 100 件なら約 5,000 ペア、上限の 10,000 件なら約 5,000 万ペアです。実行中は、ほかの書き込みが待たされます。

HTTP では `POST /ctxdel` を使います。

## 読み取りコマンド

### `CTXGET`

```nvecd
CTXGET <ctx>
```

コンテキストが現在保持している状態を返します。`CTXGET` には読み取り権限が必要です。

1 行目は `OK CTXGET <n>`、続いて `<id> <score> <timestamp>` の行が `n` 行、最後が `END` です。状態は最後に変更された順で、古いものが先に並びます。`DEL` が残すスコア 0 の状態も載ります。未知のコンテキストには `OK CTXGET 0` と `END` を返します。

```nvecd
> CTXGET user_a
OK CTXGET 2
item1 100 1730000000
item2 0 1730000100
END
```

識別子に空白や改行は含められないので、行が `END` の行と衝突することはありません。

読み取りは何も変えません。並び順は動かず、WAL には書かれず、クエリキャッシュを通らず、イベントとしても数えられません。

コマンドグループは `ctxget` で、`INFO` と `/metrics` が報告します。スナップショットの読み込みの反映中は、検索コマンドと同じく `ERROR LOADING Snapshot load in progress` で拒否されます。HTTP では `GET /ctxget` を使います。

件数を見れば、コンテキストが満杯か、つまり `events.context_buffer_size` 件の状態を持っているかが分かります。満杯のコンテキストは、新しいアイテムの状態を保存するイベントごとに、状態を 1 件押し出します。どの状態が押し出されるか、そして新しいアイテムのスコア 0 の状態を保存するかどうかは、コンテキストがスコア 0 の状態を持っているかで変わります。

| 満杯のコンテキスト | 新しいアイテムが押し出す状態 | 新しいアイテムへの `DEL`・`SET 0`・`ADD 0` |
|---|---|---|
| スコア 0 の状態を持つ | スコア 0 の状態のうち、変更が最も古いもの | ほかの状態と同じように保存する |
| スコア 0 の状態を持たない | 先頭の状態。応答の最初の行にあたる | 何も保存せず、何も押し出さない |

## 検索コマンド

4 つの検索コマンドはどれも読み取り権限が必要で、`OK RESULTS <n>` のブロックで応答します。

| コマンド | クエリ | 必須の引数 |
|---|---|---|
| `SIM` | 既存のアイテム | `<id> <top_k>` |
| `SIMV` | クエリベクトル | `<top_k>`。ベクトルの浮動小数点数はすべてのオプションの後ろ |
| `REC` | コンテキストの状態 | `<ctx> <top_k>` |
| `TOP` | なし。人気だけで決まる | `<top_k>` |

取れるオプションはコマンドごとに違います。コマンドが取らないオプションは拒否され、`Invalid SIM option: <t>`、`Invalid SIMV option: <t>`、`Invalid REC option: <t>`、`Invalid TOP option: <t>` のいずれかになります。`SIMV` と `TOP` の `explain=` だけは、代わりに `explain option is not supported` で拒否されます。

| オプション | `SIM` | `SIMV` | `REC` | `TOP` |
|---|---|---|---|---|
| `mode=`、`adaptive=` | 可 | 拒否 | 可 | 拒否 |
| `events_norm=`、`fusion_method=` | 可 | 拒否 | 可 | 拒否 |
| `filter=` | 可 | 可 | 可 | 可 |
| `min_score=` | 可 | 可 | 可 | 拒否 |
| `exclude=` | 可 | 可 | 可 | 可 |
| `diversify=` | 可 | 可 | 可 | 可 |
| `explain=` | 可 | 拒否 | 可 | 拒否 |
| `max_seeds=`、`exclude_seen=`、`explore=` | 拒否 | 拒否 | 可 | 拒否 |

### `SIM`

```nvecd
SIM <id> <top_k> [mode=events|vectors|fusion] [adaptive=on|off] [filter=<expr>] [min_score=<float>]
                 [exclude=<id>|<id>...] [diversify=<field>:<n>] [explain=on|off]
                 [events_norm=none|popularity] [fusion_method=linear|rrf]
```

`<id>` に似たアイテムを検索します。`SIM <id> <top_k>` だけで呼ぶと `fusion` モードで動き、共起と内容の類似度を統合します。`mode=` を指定すると片方のソースだけを使います。応答は、`<id> <score>` の行が並ぶ `OK RESULTS <n>` ブロックです。

```nvecd
> SIM item1 5 mode=vectors
OK RESULTS 1
item2 0.9940
END

> SIM item1 5 mode=fusion adaptive=on min_score=0.5
OK RESULTS 1
item2 0.9947
END
```

`top_k` は正の整数で、`similarity.max_top_k` を超えてはなりません。オプションは `top_k` の後ろであれば任意の順に書けます。認識できないトークンは無視されるのではなく拒否されます。

| オプション | 値 | 既定値 |
|---|---|---|
| `mode=` | `events`、`vectors`、`fusion` | `fusion` |
| `adaptive=` | 真偽値の綴り | サーバーの `similarity.adaptive_fusion` |
| `filter=` | フィルタ式（後述） | フィルタなし |
| `min_score=` | 有限の浮動小数点数 | 足切りなし |
| `exclude=` | `\|` で区切ったアイテム ID | 除外なし |
| `diversify=` | `<field>:<n>` | 上限なし |
| `explain=` | 真偽値の綴り | `off` |
| `events_norm=` | `none`、`popularity` | `none` |
| `fusion_method=` | `linear`、`rrf` | `linear` |

真偽値のオプションは、`true`、`false`、`on`、`off`、`yes`、`no`、`1`、`0` のいずれかを、ASCII の大文字小文字を問わず受け付けます。それ以外は `Invalid <name> value: <v> (must be true, false, on, off, yes, no, 1 or 0)` です。

同じオプションを複数回書くと `Duplicate SIM option: <name>` になります。名前は小文字で、たとえば `Duplicate SIM option: exclude` です。`SIMV`、`REC`、`TOP` も、それぞれ自分のコマンド名で同じように報告します。

`min_score=` は検索の後に適用されるので、結果を減らすだけで増やすことはありません。指定しなければどの行も除かないため、スコアが負の行も返ります。`min_score=0` なら、スコアが 0 以上の行を残します。

`events_norm=popularity` は、候補を順位付けする前に、各共起スコアを、それが結ぶ 2 つのアイテムの人気で割ります。何とでも共起するアイテムが、量だけで特定の共起の相手より上に来ることはなくなります。式は [イベントと共起](/ja/docs/events-and-co-occurrence) にあります。変わるのは `events` モードと、`fusion` のイベント側です。

`fusion_method=rrf` は、[統合検索](/ja/docs/fusion) で説明するとおり、2 つのリストを正規化スコアではなく順位で混ぜます。変わるのは `mode=fusion` だけです。

実効モードが無視するオプションは、構文エラーです。実効モードとは検索が実際に動くモードで、`mode=` を省略したときは `fusion` として扱います。複数が該当するときは、`adaptive=`、`events_norm=`、`fusion_method=` の順で、最初の失敗を報告します。

| 指定したオプション | 拒否される実効モード | 文言 |
|---|---|---|
| `adaptive=` | `events`、`vectors` | `adaptive= applies only to mode=fusion` |
| `events_norm=` | `vectors` | `events_norm= applies only to mode=events or mode=fusion` |
| `fusion_method=` | `events`、`vectors` | `fusion_method= applies only to mode=fusion` |

`mode=events events_norm=popularity` と `mode=fusion fusion_method=rrf` は有効です。`mode=events fusion_method=rrf` と `mode=vectors adaptive=on` は有効ではありません。`SIMV` と `TOP` は、どちらのオプションも `Invalid SIMV option: <t>`、`Invalid TOP option: <t>` として拒否します。`SIM` は `explore=` を `Invalid SIM option: <t>` として拒否します。

`candidate_limit=` は認識したうえで明示的に拒否されます。これを使うクライアントは、件数に上限のない答えを受け取らず、はっきり失敗します。

```nvecd
> SIM item1 5 candidate_limit=100
ERROR SYNTAX candidate_limit option is not supported
```

その他の未知のトークンは構文エラーです。

```nvecd
> SIM item1 5 bogus=1
ERROR SYNTAX Invalid SIM option: bogus=1

> SIM item1 5 mode=events fusion_method=rrf
ERROR SYNTAX fusion_method= applies only to mode=fusion

> SIM item1 5 exclude=a exclude=b
ERROR SYNTAX Duplicate SIM option: exclude
```

ベクトルも共起の相手も持たない ID は、nvecd が一度も見ていない ID や削除済みの ID も含めて、エラーではなく、どのモードでも `OK RESULTS 0` を返します。

```nvecd
> SIM nosuch 5
OK RESULTS 0
END
```

ベクトルを持たない ID の扱いは、モードによって違います。

| モード | ベクトルのない ID |
|---|---|
| `mode=events` | 関係しない。このモードはベクトルストアを参照しない |
| `mode=vectors` | 検索にその ID のベクトルが必要 |
| `mode=fusion` | 共起の候補だけで順位を付ける |

HTTP のルートでは同じ選択を `mode` で指定し、空の `results` 配列を付けた `200` を返します。

3 つのモードについては [ベクトル検索](/ja/docs/vector-search) と [統合検索](/ja/docs/fusion) で説明します。

### `SIMV`

```nvecd
SIMV <top_k> [filter=<expr>] [min_score=<float>] [exclude=<id>|<id>...] [diversify=<field>:<n>] <f1> <f2> ... <fN>
```

既存の ID ではなくクエリベクトルで検索します。すべてのオプショントークンはベクトルより前に置きます。パーサーは `=` を含まない最初のトークンでオプションの解釈をやめ、それ以降を浮動小数点数として読みます。`SIMV` は `mode=` も `adaptive=` も受け付けず、常にベクトル検索を行います。

```nvecd
> SIMV 3 0.1 0.2 0.3 0.4
OK RESULTS 2
item1 1.0000
item2 0.9940
END

> SIMV 3 filter=active:true 0.1 0.2 0.3 0.4
OK RESULTS 1
item1 1.0000
END
```

クエリベクトルの次元はストアの次元と一致しなければなりません。

```nvecd
> SIMV 3 1 2 3
ERROR ARG Query vector dimension mismatch: expected 4, got 3
```

`SIMV` は単一ソースでスコアの内訳がないため、`explain=` を拒否します。

```nvecd
> SIMV 3 explain=on 0.1 0.2 0.3 0.4
ERROR SYNTAX explain option is not supported
```

### `REC`

```nvecd
REC <ctx> <top_k> [mode=events|vectors|fusion] [adaptive=on|off] [filter=<expr>] [min_score=<float>]
                  [max_seeds=<n>] [exclude_seen=on|off] [exclude=<id>|<id>...] [diversify=<field>:<n>] [explain=on|off]
                  [events_norm=none|popularity] [fusion_method=linear|rrf] [explore=<ratio>:<max_popularity>]
```

コンテキストが保持するアイテムの状態をクエリとして、そのコンテキスト向けのレコメンドを返します。よく使う呼び出しは `REC <ctx> <top_k>` で、コンテキストがすでに保持しているアイテムに関連するアイテムを返し、コンテキスト自身が保持するアイテムは除きます。応答の書式は `SIM` と同じです。リクエストに `explore=` があれば、`# EXPLORE` ブロックが加わります。

`mode=`、`adaptive=`、`filter=`、`min_score=`、`events_norm=`、`fusion_method=` は、実効モードが無視するオプションの拒否も含めて、`SIM` と同じように働きます。`REC` だけが取るオプションは次のとおりです。

| オプション | 値 | 既定値 |
|---|---|---|
| `max_seeds=` | 1〜10000 の整数 | すべてのシード |
| `exclude_seen=` | 真偽値の綴り | `on` |
| `explore=` | `<ratio>:<max_popularity>` | 探索行なし |

シードとは、`REC` が検索の起点にするコンテキストのアイテムです。シードの選び方と重み付けは、次の 4 段階です。

1. 現在のスコアが正のアイテムが、シードになります。`DEL` が残すスコア 0 のアイテムは、シードになりません。
2. 各シードの重みは、そのスコアを `events.temporal_half_life_sec` で減衰させた値です。基準は、コンテキストの状態のうち最も新しいタイムスタンプで、スコア 0 の状態も含みます。減衰の係数は `events.seed_recency_floor` を下回りません。この半減期は、`events.temporal_cooccurrence` の設定に関係なく適用されます。
3. シードはタイムスタンプの新しい順に並べます。同じタイムスタンプなら、より最近変更された状態が先です。`max_seeds=<n>` は先頭の `n` 個を残します。順序はイベントの `timestamp=` で決まるので、過去の時刻を付けた一括取り込みが、最近の行動をシードから押し出すことはありません。
4. 残した重みは、合計が 1 になるよう正規化します。

すべてのイベントに同じタイムスタンプを付けた一括取り込みでは、取り込んだ状態がどれも同じ新しさを持ちます。その後に最初のイベントが届くと、経過した時間ぶんがまとめて割り引かれたうえで、重みが比べられます。取り込みのタイムスタンプがどれだけ過去かによって、取り込みが実際の行動と比べてどれだけの重みを持つかが決まります。

下限を設けると、この重みの比が一定以下に下がらなくなります。`seed_recency_floor: 0.25`、半減期 1 日のとき、コンテキストの最新の状態より 2 日以上前の時刻を付けた取り込みは、それがどれだけ古くても `score × 0.25` の重みになります。下限は取り込みに限らず、すべての状態に適用されます。この設定での例を示します。すべての状態のスコアは 100 です。

| コンテキスト | 重み | 合計に占める割合 |
|---|---|---|
| 同じ時刻を付けた取り込み 3 件と、その 13 日後の実際の行動 1 件 | 25、25、25、100 | 1/7、1/7、1/7、4/7 |
| 同じ構成で、行動が 60 日後 | 25、25、25、100 | 1/7、1/7、1/7、4/7 |
| 2 日より古い行動 99 件と、新しい行動 1 件 | 古い行動は各 25、新しい行動は 100 | 新しい行動は 100 / (100 + 99 × 25)、約 3.9% |

<DocDiagram name="seed-recency-floor" alt="半減期 1 日の新しさの係数は 1 から下がり、seed_recency_floor の 0.25 で止まる。そのため 13 日前と 60 日前の取り込みは同じ重みになり、取り込み 3 件と実際の行動 1 件の配分は 1/7、1/7、1/7、4/7、古い行動 99 件に対する新しい行動 1 件の配分は 3.9%" />

既定の `1e-6` では、最後の行の新しい行動が、ほぼ全体の重みを取ります。`1` にすると新しさが効かなくなり、シードの重みはスコアだけで決まります。コンテキストの最新の状態と同じタイムスタンプの状態は減衰しないので、下限の影響を受けません。

取り込みには、明示した古い `timestamp=` を付けてください。付けないと、サーバーは現在の時刻を付け、取り込みが実際の行動と同じ重みになります。

各モードは、候補を次のように採点します。

| モード | 候補のスコア |
|---|---|
| `events` | すべてのシードについて、シードの重みと、そのシードと候補の共起スコアの積を足した値。各シードの共起の相手の一覧全体を対象に足すので、候補のスコアは `top_k` に左右されない |
| `vectors` | ベクトルを持つシードが 1 つなら、`SIM` と同じくそのベクトルをそのまま使う。複数あれば、それらのベクトルの重み付き平均（距離尺度が cosine なら、各ベクトルを先に単位長にそろえる）をクエリにして、`SIMV` と同じように検索する |
| `fusion` | 両方のリストを `SIM` と同じソースごとの深さで切り、同じ方法で混ぜる。`adaptive=on` の成熟度は、シードの正のスコアを持つ共起の相手の数を同じ重みで足して求める |

`exclude_seen=` は、コンテキスト自身のアイテムを返してよいかを決めます。

- `exclude_seen=on` では、コンテキストが状態を持つすべてのアイテムを結果から除外します。スコア 0 のアイテムも含みます。
- `off` では、それらのアイテムも返りえます。あるシードが、別のシードの共起の相手として戻ってくることもあります。

```nvecd
> EVENT user_d ADD camera 100 timestamp=1767225600
OK EVENT

> EVENT user_d ADD tripod 95 timestamp=1767225600
OK EVENT

> EVENT user_c ADD camera 100 timestamp=1767225600
OK EVENT

> EVENT user_c ADD lens 100 timestamp=1767225600
OK EVENT

> REC user_c 10 mode=events
OK RESULTS 1
tripod 4750.0000
END

> REC user_c 10 mode=events exclude_seen=off
OK RESULTS 3
camera 5000.0000
lens 5000.0000
tripod 4750.0000
END
```

C さんの 2 つのアイテムは同じタイムスタンプで重み 100 なので、どちらも重み 0.5 のシードです。`tripod` は D さんのコンテキストで `camera` と 100 × 95 = 9500 で共起し、スコアは 0.5 × 9500 = 4750 です。2 つのシードどうしは C さんのコンテキストで 100 × 100 = 10000 で共起するので、`exclude_seen=off` ではそれぞれが相手の共起の相手として 0.5 × 10000 = 5000 で返ります。

次の場合は、エラーではなく `OK RESULTS 0` を返します。

- 未知のコンテキスト
- シードのないコンテキスト
- 候補のない検索
- ベクトルを持つシードがない `mode=vectors`

既定の `mode=fusion` では、ベクトルを持たないシードについては、イベント側だけで答えます。空の答えを受け取ったアプリケーションは、`TOP` に切り替えられます。

次の 3 つがすべて成り立つとき、`REC` は 3 つのモードすべてで、同じオプションを付けた `SIM <item>` とまったく同じ結果を返します。

- コンテキストにアイテムが 1 つだけある
- `exclude_seen` が `on` である
- そのアイテムでの `SIM` が成功する

`exclude_seen=off` では、そのアイテム自身がベクトルの近傍として返ることがあります。

### `TOP`

```nvecd
TOP <top_k> [filter=<expr>] [exclude=<id>|<id>...] [diversify=<field>:<n>]
```

人気の高いアイテムを、スコアの降順、同点なら ID の昇順で返します。

アイテムの人気は、すべてのコンテキストにわたって、各コンテキストがそのアイテムに現在付けているスコアを合計した値です。人気はイベントではなく状態に従います。

- `SET 80` のあとに `SET 20` を送ると、20 になります。
- `DEL` は、そのコンテキストでのアイテムのスコアを 0 に戻します。
- `CTXDEL` は、コンテキスト全体の分を取り除きます。

```nvecd
> TOP 2
OK RESULTS 2
camera 300.0000
lens 180.0000
END
```

人気は共起インデックスと一緒に減衰します。減衰のたびにすべてのスコアに `events.decay_factor` を掛け、スコアが `1e-6` 以下になったアイテムは外れます。`events.decay_interval_sec: 0` ではスコアは古びません。刈り込みは人気に影響しません。

どのコンテキストでも正のスコアを持たないアイテム（ベクトルしか持たないアイテムなど）は、現れません。浮動小数点の範囲を超えるスコアは、浮動小数点の最大値として報告し、並び順は元の値で決めます。

`TOP` は `min_score=`、`mode=`、`adaptive=` を取りません。これらには `Invalid TOP option: <token>` を返します。`explain=` は `explain option is not supported` で拒否します。結果はキャッシュされません。

### `exclude=`

`SIM`、`SIMV`、`REC`、`TOP` は `exclude=<id>|<id>|...` を取ります。結果に含めてはならないアイテム ID の並びです。

除外は、上位 `k` 件を選んだ後ではなく、候補を集める段階で行います。そのため、候補が尽きない限り、結果は `top_k` 行そろいます。重複はまとめます。

| 並び | 結果 |
|---|---|
| 空。等号の後ろに何も書かない `exclude=` | 何も除外しない。オプションを付けないリクエストと同じに扱う |
| 空の要素。`a\|\|b`、先頭の `\|`、末尾の `\|` | `exclude contains an empty ID` |
| `exclude=""` | `exclude contains an empty ID` |
| 10000 個を超える ID。重複をまとめる前の個数で数える | `exclude accepts at most 10000 IDs, got <n>`。並びに入れられる ID は最大 10000 個 |

`|`、空白、`"` を含む ID は、[引用符](#引用符) で囲んで書きます。`exclude="a|b"|c` は、`a|b` と `c` の 2 つの ID を除外します。

HTTP API は、この並びを JSON 配列で受け取り、同じ上限を同じメッセージで適用します。リクエスト全体は引き続き `performance.max_query_bytes` で制限されるので、ID がとても長ければ、個数より先にその上限に達します。

空でない `exclude=` を付けた `SIM` と `SIMV` は、クエリキャッシュを読みも書きもしません。

### `diversify=`

`diversify=<field>:<n>` は、メタデータフィールドの同じ値を持つ結果の数に上限を設けます。検索は候補をスコア順にたどり、`<field>` が同じ値のアイテムを `n` 個残した後は、その値のアイテムを読み飛ばします。そのフィールドを持たないアイテムは、読み飛ばしません。

値の比較は、`filter=` の等価比較と同じです。

- 整数の `1` と倍精度の `1.0` は、同じ値です。
- 文字列の `"1"` は、別の値です。
- 真偽値は、真偽値とだけ等しくなります。

多様化で変わるのは残る行で、スコアは変わりません。候補の大半を 1 つのグループが占めると、結果が `top_k` 行に満たないことがあります。

- 単一ソースの検索は、あきらめる前に、候補の取得数を `similarity.max_top_k` まで広げます。
- 統合検索は広げません。取得数を広げると正規化が変わり、スコアも変わるためです。

`<n>` は 1 から `similarity.max_top_k` までです。フィールドはメタデータのキーの規則に従うので、`diversify=` は常に最後の `:` で分割します。

### `explain=`

`SIM` または `REC` に `explain=on` を付けると、各スコアを成分に分けたブロックが応答の `END` 行の前に付きます。結果の行は変わりません。

```nvecd
> SIM item1 2 explain=on
OK RESULTS 2
item7 1.0000
item3 0.0000
# EXPLAIN 2
item7 event_score=10000.0000 event_score_normalized=1.0000 vector_score=0.9940 vector_score_normalized=1.0000 event_weight=0.4000 vector_weight=0.6000
item3 vector_score=0.6667 vector_score_normalized=0.0000 event_weight=0.4000 vector_weight=0.6000
END
```

このブロックは `explain=on` を付けたリクエストが成功したときに必ず付きます。結果が 0 件なら `# EXPLAIN 0` になり、`ERROR` には付きません。`explore=` を付けた `REC` では `# EXPLAIN` の後ろに `# EXPLORE` ブロックが続き、`DEBUG ON` の接続ではその後ろ、`END` の前に `# DEBUG` が付きます。

ブロックは結果の行ごとに 1 行で、順序も同じです。

- その行についてソースが候補を出さなかった成分は省きます。
- `event_score_normalized` と `vector_score_normalized` は統合に使った値です。単一ソースの結果では生のスコアと同じです。
- 重みは適応的な重み付けを反映した実効値です。
- `REC` では `seeds=` がイベントスコアに寄与したシードを、寄与の大きい順（同点なら ID の昇順）に並べます。イベント側の寄与がない行には付きません。
- シードはフィルタに合わなくても並びます。フィルタが適用されるのは候補で、シードではないためです。
- `seeds=` はシード ID を `|` でつないだものです。`|`、`"`、`\`、`,` を含む ID や空の ID は、[引用符](#引用符) のエスケープを使って引用符付きで書かれるため、並びはいつでも元に分割できます。HTTP では配列で返します。

`min_score=` で落ちた行はブロックからも消えます。`explain=on` のリクエストはクエリキャッシュを読みも書きもしません。`SIMV` と `TOP` はこのオプションを拒否します。

### `explore=`

`REC` の `explore=<ratio>:<max_popularity>` は、探索のための枠を確保します。答えのうち最大 `min(top_k, floor(top_k × ratio + 0.5))` 行を、ベクトルを持ち人気が `max_popularity` 以下のアイテムに割り当てます。どのアイテムを選ぶかは、コンテキストとの類似度で決まります。候補の集め方、枠の埋め方、人気が何を表し何を表さないかは [リアルタイムフィード](/ja/docs/use-cases/real-time-feed#探索枠) で説明しています。

| 部分 | 範囲 |
|---|---|
| `ratio` | 0 から 1 |
| `max_popularity` | 0 以上 |

2 つの値は両方とも必須で、1 つの `:` で区切ります。`0:0` も有効です。

探索行は専用のブロックで返ります。

```nvecd
> REC user_c 4 mode=events explore=0.5:0
OK RESULTS 1
tripod 4750.0000
# EXPLORE 2
cold1 0.6100
cold2 0.5800
END
```

- `OK RESULTS <n>` が数えるのは主結果の行だけです。`# EXPLORE <e>` は探索行の数で、各行は結果行と同じ `<id> <score>` の形です。
- 探索行のスコアはコンテキストのクエリベクトルとの類似度で、`mode=vectors` の行と同じ尺度です。行はこのスコアの高い順に並び、同点は ID の昇順です。
- このブロックは、`explore=` を付けた `REC` が成功したときに必ず付きます。埋まった枠がなければ `# EXPLORE 0` です。
- 枠は、ベクトルを持つアイテムから、コンテキストのクエリベクトルとの類似度で埋めます。クエリベクトルはシードのベクトルから作ります。したがって、ベクトルを持たない構成や、ベクトルを持つシードがないコンテキストでは、常に `# EXPLORE 0` になります。
- 未知のコンテキストやシードのないコンテキストは、`OK RESULTS 0` の後に `# EXPLORE 0` と `END` を返します。
- オプションのないリクエストにはブロックが付きません。`ERROR` にも付きません。
- ブロックの順序は、結果行、`# EXPLAIN`（`explain=on` のとき）、`# EXPLORE`、`# DEBUG`（`DEBUG ON` の接続）で、最後に `END` が来ます。`# EXPLAIN` は主結果の行だけを対象とし、探索行には内訳が付きません。
- `min_score=` は主結果の行だけに適用され、探索行を落とすことはありません。2 つは尺度が異なるためです。

<DocDiagram name="search-reply-layout" alt="検索の応答: OK RESULTS の行、主結果の行、省略可能な # EXPLAIN・# EXPLORE・# DEBUG のブロック、最後に END" />

このブロックを解釈しないクライアントも、応答の終わりは `END` で見つけられます。

### `filter=` の文法

フィルタ式はカンマ区切りの条件の並びで、そのすべてが一致する必要があります。各条件は `<field><operator><value>` です。

- TCP では、式全体が空白で区切られた 1 つのトークンなので、空白を含められません。HTTP の `filter` 文字列では、空白もフィールドや値の一部としてそのまま扱われます。
- フィールドも値も、空であってはなりません。
- 値の型は `METASET` と同じ規則で決まります。[引用符](#引用符) で囲んだ値は、常に文字列です。
- `a:1,,b:2` や先頭・末尾の `,` のような空の条件は、`filter contains an empty condition` です。
- 等号の後ろに何も書かない `filter=` は、フィルタなしです。

| 演算子 | 意味 | 例 |
|---|---|---|
| `=` | 等しい | `filter=category=books` |
| `:` | 等しい（`=` の別名） | `filter=category:books` |
| `!=` | 等しくない | `filter=category!=books` |
| `>` | より大きい | `filter=price>10` |
| `<` | より小さい | `filter=price<10` |
| `>=` | 以上 | `filter=price>=20` |
| `<=` | 以下 | `filter=price<=5` |
| `in(a\|b\|c)` | 列挙のいずれか | `filter=category=in(books\|music)` |
| `nin(a\|b\|c)` | 列挙のどれでもない | `filter=category=nin(books\|music)` |

`in(...)` と `nin(...)` は、`=` または `:` の後ろの値として書き、要素を `|` で区切ります。`in(a||b)` のような空の要素や、要素のない `in()` は、`in() contains an empty value` です。`in("")` は、空文字列そのものを 1 つの要素とします。`nin(...)` は、各要素に対する `!=` をすべて満たすことを意味します。

条件は `,` で AND 結合します。OR 結合もグループ化もないので、集合は `in(...)` で表します。

```nvecd
> SIM item1 5 mode=vectors filter=active:true,price>10
OK RESULTS 1
item2 0.9940
END

> SIM item1 5 mode=vectors filter=bogus
ERROR ARG Invalid filter condition: bogus
```

メタデータを持たないアイテムは、空のメタデータマップとして評価します。`!=` と `nin(...)` 以外のすべての条件に失敗します。この 2 つは、欠けたフィールドをどの値とも異なるものとして扱います。そのため、フィルタがこの 2 つだけでできていない限り、結果は `METASET` または HTTP の `/metaset` と `/vecset` を通ったアイテムに絞り込まれます。

### 引用符

引用符で囲むと、引用符なしの文法が予約している空白、`,`、`|`、`(`、`)`、`"` を値に含められます。囲めるのは値だけで、位置は次の 4 種類に限られます。キーとフィールドは囲めません。

| 位置 | 引用符 | 先頭の `"` の扱い | 例 |
|---|---|---|---|
| `METASET` のキー | 不可 | `Quoted value is not allowed here` | `"zip":007` |
| `METASET` の値 | 可 | 引用符を開く | `zip:"007"` |
| `filter=` のフィールド | 不可 | `Quoted value is not allowed here` | `filter="title"=x` |
| `filter=` の値 | 可 | 引用符を開く | `filter=title="red shoes"` |
| `in(...)` と `nin(...)` の要素 | 可 | 引用符を開く | `filter=tag=in("a b"\|c)` |
| `exclude=` の要素 | 可 | 引用符を開く | `exclude="a\|b"\|c` |
| 位置引数の ID | 不可 | 普通のバイトとして ID に残る | `sku:"42"` |
| その他のオプションの値 | 不可 | 普通のバイトとして値に残る | `mode="events"` は `Invalid mode value: "events" (must be events, vectors or fusion)` |

```nvecd
> METASET item1 zip:"007",title:"red shoes"
OK METASET

> SIM item1 5 filter=title="red shoes" exclude="a|b"|c
OK RESULTS 0
END
```

- `"` が引用符を開くのは、値の先頭のバイトであるとき、または直前のバイトが `:`、`=`、`|`、`,`、`(` のいずれかであるときです。それ以外の `"` は普通のバイトです。
- 引用符の内側では空白でトークンが分かれず、`,`、`|`、`(` も意味を持ちません。エスケープは `\"` と `\\` だけで、次のエスケープされていない `"` で閉じます。それ以外のバックスラッシュの並びは `Invalid escape in quoted value` です。
- 閉じ引用符の後ろは、トークンの終わりか、`,`、`|`、`)` が続きます。それ以外は `Unexpected text after quoted value` で、引用符の内側で行が終わると `Unterminated quoted value` です。
- 引用符で囲んだ値は常に文字列です。`zip:"007"` は文字列 `007` を保存し、`price="10"` は整数の 10 ではなく文字列 `10` に一致します。`""` は空文字列で、`in("")` は要素として受け付けますが、`exclude=""` は空の ID なので `exclude contains an empty ID` で拒否されます。

クライアントが送るのは引用符付きの形で、保存される値は引用符を外した形です。`# EXPLAIN` の `seeds=` に載る ID にも同じエスケープが使われます。

## 管理コマンド

| コマンド | 成功時の応答 | 権限 |
|---|---|---|
| `INFO` | `OK INFO` のブロック | 読み取り |
| `CONFIG HELP`、`CONFIG SHOW` | `+OK` の行、ヘルプまたは設定、`END` | 読み取り |
| `CONFIG VERIFY` | `+OK` の行、検証結果、`END` | 管理 |
| `DUMP SAVE` | `OK DUMP_SAVED <filepath>` または `OK DUMP_SAVE_STARTED <filepath>` | 管理 |
| `DUMP LOAD`、`DUMP VERIFY` | `OK DUMP_LOADED <filepath>`、`OK DUMP_VERIFIED <filepath>` | 管理 |
| `DUMP INFO`、`DUMP STATUS` | `OK DUMP_INFO <filepath>` のブロック、`OK DUMP_STATUS` のブロック | 管理 |
| `REPLICATION STATUS` | `OK REPLICATION_STATUS` のブロック | 読み取り |
| `REPLICATION FOLLOW`、`REPLICATION PROMOTE`、`REPLICATION HANDOVER` | `OK REPLICATION_FOLLOWING ...`、`OK REPLICATION_PROMOTED ...`、`OK REPLICATION_HANDED_OVER ...` | 管理 |
| `CACHE STATS` | `OK CACHE_STATS` のブロック | 読み取り |
| `CACHE CLEAR`、`CACHE ENABLE`、`CACHE DISABLE` | `OK CACHE_CLEARED`、`OK CACHE_ENABLED`、`OK CACHE_DISABLED` | 書き込み |
| `DEBUG ON`、`DEBUG OFF` | `OK DEBUG_ON`、`OK DEBUG_OFF` | 読み取り |
| `GET`、`SHOW VARIABLES` | `OK VARIABLES <n>` のブロック | 読み取り |
| `SET` | `OK SET` | 書き込み |

ブロックとは、1 行目、`key: value` または行の並び、`END` の順に並ぶ応答です。[フレーミング](#フレーミング) の表に挙げています。

### `INFO`

```nvecd
INFO
```

サーバー、トラフィック、メモリ、キャッシュ、データの各カウンタを `END` 終端のブロックで報告します。

```nvecd
> INFO
OK INFO

# Server
version: 0.9.0
uptime_seconds: 0

# Stats
total_commands_processed: 1
failed_commands: 0
total_connections_received: 1
active_connections: 1
http_connections_received: 0
http_active_connections: 0
connections_refused_limit: 0
connections_refused_acl: 0
connections_refused_per_ip: 0
connections_closed_response_buffer_limit: 0
requests_refused_acl: 0
requests_refused_rate_limit: 0
requests_refused_buffer_limit: 0
requests_refused_busy: 0
requests_refused_auth: 0
busy_workers: 1
queued_connections: 0
http_busy_workers: 0
event_commands: 0
sim_commands: 0
vecset_commands: 0
wal_replay_records_skipped: 0

# Commandstats
cmdstat_event: calls=0,failed=0
cmdstat_sim: calls=0,failed=0
cmdstat_vecset: calls=0,failed=0
cmdstat_vecdel: calls=0,failed=0
cmdstat_metaset: calls=0,failed=0
cmdstat_itemdel: calls=0,failed=0
cmdstat_ctxdel: calls=0,failed=0
cmdstat_ctxget: calls=0,failed=0
cmdstat_rec: calls=0,failed=0
cmdstat_top: calls=0,failed=0
cmdstat_info: calls=1,failed=0
cmdstat_config: calls=0,failed=0
cmdstat_dump: calls=0,failed=0
cmdstat_cache: calls=0,failed=0
cmdstat_replication: calls=0,failed=0
cmdstat_other: calls=0,failed=0

# Memory
used_memory_bytes: 1880
used_memory_human: 1.84KB
vector_matrix_bytes: 0
events_bytes: 960
vectors_bytes: 416
cooccurrence_bytes: 296
metadata_bytes: 208
ann_index_bytes: 0
ann_stash_bytes: 0
memory_limit_bytes: 0
memory_limited: 0
memory_health: healthy
process_rss_bytes: 12189696
process_rss_human: 11.6MB
process_rss_peak_bytes: 12189696
process_rss_peak_human: 11.6MB
total_system_memory_bytes: 137438953472
total_system_memory_human: 128GB
available_system_memory_bytes: 76718260224
available_system_memory_human: 71.4GB
system_memory_usage_ratio: 0.4418

# Cache
cache_enabled: 1
cache_entries: 0
cache_memory_bytes: 0
total_queries: 0
cache_hits: 0
cache_misses: 0
cache_hit_rate: 0.0000
evictions: 0
total_time_saved_ms: 0.00

# Data
tracked_ids: 0
contexts: 0
vectors: 0
dimension: 0
metadata_items: 0
total_events: 0
deleted_items: 0
deleted_item_events_dropped: 0

# Maintenance
decay_runs: 0
decay_last_duration_ms: 0
decay_last_timestamp: 0
cooccurrence_pairs: 0
cooccurrence_sweep_passes: 0
cooccurrence_sweep_removed: 0
contexts_evicted: 0
context_states_evicted: 0
snapshot_last_size_bytes: 0
snapshot_last_duration_ms: 0

# Replication
role: primary
replication_history_id: 
wal_sequence: 0
wal_durable_sequence: 0
replication_source: 
replication_link_state: none
replication_applied_sequence: 0
replication_lag_records: 0
replication_lag_ms: 0
replication_replicas: 0
replication_config_mismatch: 0
replication_records_skipped: 0
replication_full_syncs: 0
replication_connections_refused_limit: 0
replication_connections_refused_acl: 0
replication_handshakes_refused: 0
replication_handover_state: none
replication_last_handover_result: 
END
```

フラグは `0` または `1` で出力します。HTTP の `/info` も同じキー名を使います。

| 行 | 意味 |
|---|---|
| `used_memory_bytes` | イベント、ベクトル、共起、メタデータの各ストアが保持するメモリ。`events_bytes`、`vectors_bytes`、`cooccurrence_bytes`、`metadata_bytes` の合計 |
| `used_memory_human` | `used_memory_bytes` を単位付きのバイト数表記にした値（`1.63KB`、`0B`） |
| `vector_matrix_bytes` | ベクトル行列だけの大きさ（`vectors × dimension × 4`） |
| `metadata_bytes` | メタデータストアが保持するメモリ。`used_memory_bytes` に含まれる |
| `ann_index_bytes` | 近似インデックス自身のメモリ。インデックスがなければ 0 |
| `ann_stash_bytes` | 近似インデックスのうち、置き換えられたベクトルの古い行を次の再構築まで持っている部分。インデックスがなければ 0 |
| `memory_limit_bytes` | `memory.limit_mb` をバイトにした値。上限がなければ 0 |
| `memory_limited` | その上限でデータを増やす書き込みを拒否している間は 1 |
| `process_rss_*` | プロセスの常駐メモリとそのピーク。プラットフォームへの問い合わせが失敗したときは行ごと省き、0 としては出力しない |
| `*_system_memory_*`、`system_memory_usage_ratio` | マシン全体のメモリ。プラットフォームへの問い合わせが失敗したときは行ごと省き、0 としては出力しない |
| `cmdstat_<group>` | コマンドグループごとの呼び出し数と失敗数。呼び出し数の合計は `total_commands_processed` に、失敗数の合計は `failed_commands` に一致する。HTTP の `/info` と `/metrics` も同じグループを報告する |
| `wal_replay_records_skipped` | 復旧が復元できなかった WAL レコードの累計。[永続化](/ja/docs/persistence) で説明する |
| `deleted_items` | 削除済みリストにある ID の数 |
| `deleted_item_events_dropped` | アイテムが削除済みリストにあったために捨てたイベントの数。サーバーの起動時または直前の `DUMP LOAD` から数える。リストと違い、この数はスナップショットに保存されない |
| `metadata_items` | メタデータのマップを保存しているアイテムの数。`METASET` を組なしで実行してマップを空にしたアイテムも、`ITEMDEL` で消すまで数えます |
| `total_events` | コンテキストの状態を変えたイベントの数。何も変えなかったイベントと、重複除去ウィンドウで捨てたイベントは含まない |

`# Cache` セクションの行は常にそろっていて、キャッシュが付いていなければすべて 0 です。同名の行は `CACHE STATS` にもあるので、2 つの場合は `cache_enabled` で見分けます。

`# Maintenance` セクションは、共起インデックスとスナップショットのバックグラウンド処理を報告します。HTTP の `/info` は同じ値を `maintenance` オブジェクトで、`/metrics` は `nvecd_decay_*`、`nvecd_cooccurrence_*`、`nvecd_context*`、`nvecd_snapshot_last_*` の系列で報告します。INFO のキーとメトリクスの対応は [HTTP API](/ja/docs/http-api#メトリクス) の表にあります。

| 行 | 意味 |
|---|---|
| `decay_runs` | 起動以降に適用した、係数が 1 未満の減衰の回数。停止後の追い付きは 1 回と数え、WAL から再生した減衰も数えます |
| `decay_last_duration_ms` | 直近の減衰が共起インデックスを排他的にロックしていた時間。読み手が待たされた最長の時間にあたる |
| `decay_last_timestamp` | 減衰のスケジュールが最後に進んだ Unix 時刻。最初の tick は減衰せずにこの時刻だけを設定し、それより前は 0 |
| `cooccurrence_pairs` | 保存されている有向の共起のペアの数。掃除がまだ消していない閾値未満のペアも含むので、アイテム 2 つの組は 2 と数えます |
| `cooccurrence_sweep_passes` | バックグラウンドの掃除が共起インデックスを 1 周し終えた回数 |
| `cooccurrence_sweep_removed` | 掃除が消した共起のペアの数 |
| `contexts_evicted` | `events.max_contexts` で追い出したコンテキストの数 |
| `context_states_evicted` | `events.context_buffer_size` で捨てた状態の数 |
| `snapshot_last_size_bytes` | 直近に成功したスナップショットの大きさ。まだなければ 0 |
| `snapshot_last_duration_ms` | そのスナップショットにかかった時間 |

書き込みの合間に掃除が 1 周を終えられないと、`cooccurrence_sweep_passes` が進まないまま `cooccurrence_pairs` が増え続けます。閾値未満の値は結果に返らないので、検索結果には影響せず、遅れるのはメモリの回収だけです。

`# Replication` セクションは `REPLICATION STATUS` が返すものと同じ内容で、プライマリでは接続中のレプリカごとに `replica<N>:` の行が付きます。レプリケーションの無いサーバーは、リンクの無いプライマリとして、WAL のシーケンス（WAL が無ければ 0）とともに報告します。各キーは [レプリケーション](/ja/docs/replication#監視) で説明します。

### `CONFIG`

```nvecd
CONFIG HELP [path]
CONFIG SHOW [path]
CONFIG VERIFY <filepath>
```

設定キーのヘルプを表示し、稼働中の設定を表示し、設定ファイルを適用せずに検証します。

`CONFIG HELP` はパスなしで設定セクションの一覧を、パスありでそのキーの型、既定値、許容値、説明を表示します。

```nvecd
> CONFIG HELP similarity.index_type
+OK
similarity.index_type

Type: string (enum)
Default: "flat"
Allowed values:
  - "hnsw"
  - "ivf"
  - "flat"
Description: ANN index type: hnsw, ivf, or flat (brute-force)
END
```

`CONFIG SHOW` は稼働中の設定を YAML で表示し、1 セクションに絞ることもできます。`security.requirepass` と `replication.password` は `***` に伏せられ、その隣に派生値の `security.auth_enabled` フラグが表示されます。

```nvecd
> CONFIG SHOW cache
+OK
compression_enabled: true
enabled: true
eviction_batch_size: 10
max_memory_mb: 32
min_query_cost_ms: 10.0
ttl_sec: 3600
END
```

`CONFIG VERIFY` は、設定ファイルを適用せずに読み込んで検証します。引数がなければ `CONFIG VERIFY requires 1 argument: <filepath>` です。

パスは、稼働中の設定ファイルがあったディレクトリの内側で解決します。設定ファイルなしで起動したサーバーでは、スナップショットディレクトリの内側で解決します。そのルートの外に解決されるパス、存在しないパス、開けないパスは、すべて同じメッセージで拒否します。そのため応答からは、ルートの外にあるファイルの有無を知ることはできません。

```nvecd
> CONFIG VERIFY /etc/passwd
ERROR NOPERM Configuration file is not accessible
```

### `DUMP`

```nvecd
DUMP SAVE [filepath]
DUMP LOAD <filepath>
DUMP VERIFY <filepath>
DUMP INFO <filepath>
DUMP STATUS
```

スナップショットファイルを保存、読み込み、検証、参照します。よく使う呼び出しは、パスなしの `DUMP SAVE` で、`snapshot.default_filename` にスナップショットを書き込みます。5 つのサブコマンドをひととおり試す例は、この後にあります。

相対パスの `<filepath>` は `snapshot.dir` を基準に解決し、絶対パスはそのまま使います。どちらも `snapshot.dir` の内側のファイルを指す必要があり、解決すると外に出るパスは `ERROR ARG Invalid filepath: path traversal detected` で拒否します。

パスを省略できるのは `DUMP SAVE` だけです。省略すると `snapshot.default_filename` に書き込み、このファイル名も同じ検証を通ります。パスのない `LOAD`、`VERIFY`、`INFO` は、`DUMP <S> requires 1 argument: <filepath>` で拒否します。

`DUMP LOAD`、`DUMP VERIFY`、`DUMP INFO` は、下層で起きたことを、解決済みのパスを含む 1 つのメッセージにまとめます。ファイルが存在しない場合と壊れている場合は、メッセージの文面ではなく理由で見分けます。

`DUMP SAVE` の応答は `snapshot.mode` によって異なります。応答の時点でファイルが完成しているかどうかが変わります。

| `snapshot.mode` | 応答 | 応答が届いた時点のファイル |
|---|---|---|
| `fork` | `OK DUMP_SAVE_STARTED <filepath>` | まだ読めない |
| `lock` | `OK DUMP_SAVED <filepath>` | 完成している |

`snapshot.mode: fork` の場合です。

```nvecd
> DUMP SAVE
OK DUMP_SAVE_STARTED /var/lib/nvecd/snapshots/nvecd.nvec
```

`snapshot.mode: lock` の場合です。

```nvecd
> DUMP SAVE
OK DUMP_SAVED /var/lib/nvecd/snapshots/nvecd.nvec
```

`DUMP STATUS` は、バックグラウンドの書き込みプロセスを報告します。fork によるスナップショットは、すべてここを通ります。`fork` モードの `DUMP SAVE`、スナップショットスケジューラのスナップショット、減衰保守のスナップショットです。`snapshot.mode: lock` でも、自動スナップショットや保守スナップショットが表示されることがあります。`lock` モードの `DUMP SAVE` が表示されることはありません。

まだ何も動いていないときのフィールドは `status: idle` だけです。ほかの 3 つの状態ではパスと時刻が付き、失敗時はさらにメッセージが付きます。

```nvecd
> DUMP STATUS
OK DUMP_STATUS
status: completed
filepath: /var/lib/nvecd/snapshots/nvecd.nvec
start_time: 1788427643
end_time: 1788427643
file_size: 465
END
```

| `status` | パスと時刻に加わるフィールド |
|---|---|
| idle（`status: idle`） | なし。`status` だけ |
| `in_progress` | `pid` |
| `completed` | `file_size`。公開されたファイルのバイト数で、fork の保存では、親が子の終了を確認した時点で読む |
| `failed` | `error` |

`start_time` と `end_time` は Unix 秒です。

::: tip バックグラウンド保存の待ち方

`fork` モードの `DUMP SAVE` は、ファイルができる前に応答を返します。バックグラウンドの保存が終わったことを知るには、次の手順を踏みます。

1. `status` が `completed` になり、`filepath` がリクエストしたファイルを指すまで、`DUMP STATUS` をポーリングします。
2. `file_size` を読みます。

`failed` なら、`error` に理由があります。スナップショットが 1 度でも成功していれば、`INFO` の `snapshot_last_size_bytes` も同じ大きさを報告します。

:::

`DUMP LOAD` は、稼働中のストアをスナップショットの内容で置き換え、近似インデックスを再構築し、キャッシュを消去します。WAL を設定している場合は、そのスナップショットを復旧の基点にし、読み込み前の WAL の末尾を破棄します。WAL がない場合、再起動時の復旧は通常どおり、更新時刻が最も新しいスナップショットを選びます。

`DUMP VERIFY` は、読み込まずに整合性を検査します。

`DUMP INFO` は、ヘッダを読みます。`version` はサーバーのバージョンではなく、スナップショットファイル形式のバージョンです。`timestamp` は、スナップショットを書いた時刻を Unix 秒で表します。

空のサーバーから始めた例です。

```nvecd
> VECSET item1 0.1 0.2 0.3 0.4
OK VECSET

> EVENT user_a ADD item1 100
OK EVENT

> DUMP SAVE nvecd.nvec
OK DUMP_SAVE_STARTED /var/lib/nvecd/snapshots/nvecd.nvec

> DUMP INFO nvecd.nvec
OK DUMP_INFO /var/lib/nvecd/snapshots/nvecd.nvec
version: 3
stores: 6
flags: 16
file_size: 465
timestamp: 1795872917
has_statistics: false
END

> DUMP VERIFY nvecd.nvec
OK DUMP_VERIFIED /var/lib/nvecd/snapshots/nvecd.nvec

> DUMP LOAD nvecd.nvec
OK DUMP_LOADED /var/lib/nvecd/snapshots/nvecd.nvec
```

スナップショットや永続化の失敗の間は、一部のコマンドが拒否されます。

| サーバーの状態 | 拒否されるコマンド | 応答 |
|---|---|---|
| `lock` モードの保存がストアを占有している | `EVENT`、`VECSET`、`VECDEL`、`METASET`、`ITEMDEL`、`CTXDEL` | `ERROR READONLY Snapshot in progress` |
| 読み込みの結果を反映中 | 上の 6 つの書き込みと、`SIM`、`SIMV`、`REC`、`TOP`、`CTXGET` | `ERROR LOADING Snapshot load in progress` |
| フェイルストップ。受け付けた書き込みの WAL への追記に失敗し、書き込み停止状態になった | 上と同じ 6 つの書き込み。再起動するまで続く | `ERROR PERSISTENCE Writes are refused until restart` |

診断コマンドと管理コマンドは動き続け、競合はそれぞれが報告します。仕組みは [永続化](/ja/docs/persistence) で扱います。

### `REPLICATION`

```nvecd
REPLICATION STATUS
REPLICATION FOLLOW <host> <port> [DISCARD]
REPLICATION PROMOTE [FORCE]
REPLICATION HANDOVER <host> <port> <timeout_ms>
```

プライマリとレプリカの組の中で、このノードの役割を操作します。各サブコマンドをいつ使い、その後に何が起きるかは [レプリケーション](/ja/docs/replication) で説明します。

| サブコマンド | 応答 |
|---|---|
| `STATUS` | `OK REPLICATION_STATUS` の後に、`INFO` で説明する `# Replication` セクションと `END` |
| `FOLLOW <host> <port> [DISCARD]` | `OK REPLICATION_FOLLOWING source=<host>:<port> sync=<continue\|fullsync>`。ノードは、レプリケーションのリスナーが `<host>:<port>` にあるプライマリのレプリカになる |
| `PROMOTE [FORCE]` | `OK REPLICATION_PROMOTED replication_history_id=<id> first_sequence=<n>`。レプリカが新しい履歴のプライマリになる |
| `HANDOVER <host> <port> <timeout_ms>` | `OK REPLICATION_HANDED_OVER final_sequence=<n> primary=<host>:<port> follow_blocked=<true\|false>`。`follow_blocked` は必ず付き、このノードが新しいプライマリのバージョンをフォローできないときに `true` になる（ハンドオーバー自体は成功している） |

`STATUS` は読み取りコマンドで、残りの 3 つは管理コマンドです。

引数は、他の何より先に検査します。

| 引数 | 受け付ける値 | 拒否時の文言 |
|---|---|---|
| `<host>` | 空白を含まない 1 から 255 バイトの印字可能な ASCII | `Invalid host: <v> (must be 1 to 255 printable ASCII bytes)` |
| `<port>` | 1 から 65535 の 10 進数 | `Invalid port: <v> (must be 1 to 65535)` |
| `<timeout_ms>` | 1 から 600000 の 10 進数 | `Invalid timeout_ms: <v> (must be 1 to 600000)` |
| `DISCARD`、`FORCE` | その語そのもの。大文字小文字は問わない | 語を置くべき位置に別の語があると、`Invalid REPLICATION FOLLOW option: <t>` または `Invalid REPLICATION PROMOTE option: <t>` |

余分な引数は、そのサブコマンド固有の引数の個数の文言で拒否します。

`wal.enabled` と `wal.include_vectors` が有効でないノードは、`STATUS` に、リンクも `replica<N>:` の行もないプライマリを返します。`FOLLOW`、`PROMOTE`、`HANDOVER` には `ERROR CONFLICT replication is not enabled` を返します。

役割の変更が実行中に別の変更を送ると、`ERROR CONFLICT Role change in progress` で拒否します。その他の拒否は [エラー応答](#エラー応答) に一覧があります。

### `CACHE`

```nvecd
CACHE STATS
CACHE CLEAR
CACHE ENABLE
CACHE DISABLE
```

クエリキャッシュのカウンターを表示し、キャッシュを空にし、有効と無効を切り替えます。

`CACHE ENABLE` と `CACHE DISABLE` は、実行時変数 `cache.enabled` を設定する短縮形です。この 2 つは `CACHE CLEAR` と同じく、書き込み権限が必要です。

4 つのいずれも、依存先が欠けているときに黙って縮退せず、失敗します。

| コマンド | 依存先 | 依存先がないときの応答 |
|---|---|---|
| `CACHE STATS`、`CACHE CLEAR` | キャッシュコントローラ | `Cache controller is not initialized` |
| `CACHE ENABLE`、`CACHE DISABLE` | 実行時変数マネージャ。コントローラは参照しない | `Runtime variable manager is not initialized` |

```nvecd
> CACHE CLEAR
OK CACHE_CLEARED

> CACHE DISABLE
OK CACHE_DISABLED

> CACHE ENABLE
OK CACHE_ENABLED
```

`CACHE STATS` は `END` 終端のブロックです。

```nvecd
> CACHE STATS
OK CACHE_STATS
cache_enabled: 1
cache_entries: 0
cache_memory_bytes: 0
cache_memory_mb: 0.00
min_query_cost_ms: 10.00
ttl_sec: 3600
compression_enabled: 1
eviction_batch_size: 10
max_memory_mb: 32
total_queries: 9
cache_hits: 0
cache_misses: 9
cache_misses_invalidated: 0
cache_misses_not_found: 9
cache_hit_rate: 0.0000
evictions: 0
ttl_expirations: 0
avg_hit_latency_ms: 0.000
avg_miss_latency_ms: 0.000
total_time_saved_ms: 0.00
END
```

フラグは `0` または `1` で出力します。`cache_memory_mb` は `cache_memory_bytes` をメガバイトにした値で、`max_memory_mb` は設定された上限 `cache.max_memory_mb` です。

`INFO` の `# Cache` セクションの行は、これらのうち同名のものです。`GET /cache/stats` は、すべてを同じキーで返します。各カウンタの意味は [キャッシュ](/ja/docs/caching) で説明します。

### `DEBUG`

```nvecd
DEBUG ON
DEBUG OFF
```

その接続の検索応答に、所要時間と候補数のブロックを追加します。

デバッグモードは、有効にした接続だけに効き、サーバー全体には効きません。接続を閉じると解除されます。

```nvecd
> DEBUG ON
OK DEBUG_ON
```

有効な間は、`SIM`、`SIMV`、`REC`、`TOP` のすべての応答が、`END` 行の前に追加のブロックが付きます。

```nvecd
> SIM item1 3 mode=vectors
OK RESULTS 0
# DEBUG 4
mode: vectors
query_time_us: 2
candidates: 0
results: 0
END
```

`# DEBUG 4` は、続くフィールドの数を表します。

| フィールド | 意味 |
|---|---|
| `mode` | 検索モード。`SIMV` では `vectors`、`TOP` では `popularity` |
| `query_time_us` | 検索にかかった時間。キャッシュヒット時は `0`。この計測が対象とするのは、ヒットが置き換えた検索そのものだから |
| `candidates` | `min_score=` を適用する前の結果数 |
| `results` | `min_score=` を適用した後の結果数 |

`explore=` を付けた `REC` では、`candidates` と `results` は、探索枠を取った後に残る主結果の行を数えます。`# EXPLORE` の行は数えません。

`DEBUG OFF` で無効に戻します。

```nvecd
> DEBUG OFF
OK DEBUG_OFF
```

### 実行時変数

```nvecd
SET <variable> <value>
GET <variable>
SHOW VARIABLES [LIKE <pattern>]
```

`SET` は実行時変数を変更し、`GET` は 1 つを読み、`SHOW VARIABLES` は一覧を返します。実行中のサーバーの設定値はすべて読み取れ、そのうち 8 つは再起動なしで変更できます。

`SET` は `OK SET` を返します。`GET` は、その変数 1 行だけの `SHOW VARIABLES` 形式の応答を返します。未知の変数への `GET` と `SET` は、`ERROR NOTFOUND` を返します。

変更できる変数は、次の 8 つだけです。

- `logging.level`
- `logging.json`
- `cache.enabled`
- `cache.min_query_cost_ms`
- `cache.ttl_sec`
- `replication.wal_retain_mb`
- `replication.max_lag_mb`
- `memory.limit_mb`

既知のその他の変数は、読み取れますが、書き込みは拒否されます。

```nvecd
> SET cache.ttl_sec 600
OK SET

> GET cache.enabled
OK VARIABLES 1
cache.enabled: true (mutable)
END

> SET vectors.index_presize_dimension 8
ERROR ARG Variable 'vectors.index_presize_dimension' is immutable (requires restart)

> GET nosuch
ERROR NOTFOUND Unknown variable: nosuch
```

値は、変数の型で検査します。

| 変数の型 | 受け付ける値 | 拒否時の文言 |
|---|---|---|
| 真偽値 | `true`／`false`、`on`／`off`、`yes`／`no`、`1`／`0`。ASCII の大文字小文字は問わない。保存されるのは `true` または `false` の正規形 | [エラー応答](#エラー応答) にある真偽値用の文言 |
| 整数 | 範囲内の 10 進数の数字 | 整数でない値も、範囲外の値と同じ文言になる。たとえば `Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)` |
| `cache.ttl_sec`、`cache.min_query_cost_ms` | 0 以上の値 | `(must be 0 or greater)` |
| `logging.level` | 許される語のどれか | 許される語を並べる |

`SHOW VARIABLES` は `OK VARIABLES <n>` に続けて、変数ごとに `<name>: <value> (mutable|immutable)` の行を名前順に返し、最後に `END` を返します。

`LIKE` は、名前全体と照合します。

- `%` は、空を含む任意の文字列に一致します。
- `_` は、ちょうど 1 文字に一致します。
- エスケープ文字はありません。
- 英字は、ASCII の大文字小文字を区別せずに照合します。

`cache.%` は `cache.` の変数を、`%ttl%` は名前に `ttl` を含むすべての変数を列挙します。`cache` のようにワイルドカードを含まないパターンは、ちょうどその名前の変数にだけ一致します。

```nvecd
> SHOW VARIABLES LIKE cache.%
OK VARIABLES 6
cache.compression_enabled: true (immutable)
cache.enabled: true (mutable)
cache.eviction_batch_size: 10 (immutable)
cache.max_memory_mb: 32 (immutable)
cache.min_query_cost_ms: 10 (mutable)
cache.ttl_sec: 600 (mutable)
END

> SHOW VARIABLES LIKE cache
OK VARIABLES 0
END
```

変数の一覧と可変性は [設定](/ja/docs/configuration) にあります。

## エラー応答

すべての失敗は、`ERROR <TOKEN> <text>` の 1 行です。トークンはエラーの種類を表します。テキストは人が読むためのもので、変わることがあります。クライアントは、トークンで分岐します。

拒否は、次のように数えます。

- 拒否されたコマンドは、レート制限で拒否されたものも含めて、その動詞のグループで `total_commands_processed` と `failed_commands` の両方に数えます。運用者がアラートを設定する失敗率が 1 を超えることはありません。
- ハンドラに届く前に `Request too large`、`Request too large (no newline detected)`、`Worker pool is saturated` で拒否されたリクエストも、同じくその動詞のグループで数えます。
- こうした拒否は、レート制限によるものも、パスワードがないか間違っていたための拒否も、理由ごとの `requests_refused_*` の行にも数えます（[パフォーマンス](/ja/docs/performance#info) を参照してください）。

トークンは次の表のものに限られ、すべてのエラーはそのうち 1 つだけを持ちます。

| トークン | 意味 |
|---|---|
| `ARG` | 値が不正 |
| `SYNTAX` | リクエストの構文が不正。未知のコマンド・オプション・フィールド、引数の数の誤りや必須部分の欠落、重複、効果のないオプション、空のリスト要素、引用符の誤りなど |
| `NOTFOUND` | 指定したものが存在しない |
| `GONE` | 恒久的に削除された ID への書き込み |
| `NOAUTH` | 認証が必要 |
| `WRONGPASS` | パスワードが違う |
| `NOPERM` | 許可されていない。ネットワーク ACL、またはサーバーが使ってはならないパス |
| `CONFLICT` | ノードの現在のレプリケーションの役割と衝突する |
| `SNAPSHOT_BUSY` | スナップショットの操作がすでに実行中 |
| `CORRUPT` | 指定したファイル（スナップショット、設定）が使えない |
| `TOOLARGE` | リクエストがサイズの上限を超えた |
| `RATELIMIT` | レート制限に達した |
| `LOADING` | スナップショットを読み込み中 |
| `READONLY` | 書き込みを一時的に拒否している。レプリカ、役割の変更中、lock モードのスナップショット |
| `PERSISTENCE` | 永続化に失敗した。再起動まで書き込みを拒否する |
| `NOMEMORY` | メモリ上限に達した |
| `SERVER_BUSY` | 接続数またはワーカーの余力が尽きた |
| `SHUTDOWN` | サーバーがシャットダウン中 |
| `INTERNAL` | それ以外 |

各トークンの HTTP ステータスは [HTTP API](/ja/docs/http-api#エラーコード) にあります。

以下の表は、メッセージの文言ごとに並べています。

- 行が大文字のトークン（`NOAUTH`、`WRONGPASS`、`NOPERM`、`LOADING`、`READONLY`、`PERSISTENCE`、`NOMEMORY`、`SERVER_BUSY`、`SHUTDOWN`、`SNAPSHOT_BUSY`、`RATELIMIT`、`CONFLICT`）で始まる場合は、その語がトークンです。
- それ以外の行は、前の表のうち原因に合うトークンに続けて送られます。引数の数やオプションの誤りは `SYNTAX`、値の誤りは `ARG`、サイズの上限は `TOOLARGE` のようになります。

| メッセージ | 原因 |
|---|---|
| `Empty command` | 空白やタブだけの行（何も含まない空行は応答なしで読み飛ばす） |
| `Command must be a single line` | CR または LF が行中にある |
| `Command must not contain embedded NUL bytes` | リクエストに NUL バイトがある |
| `Unknown command: <NAME>` | 先頭トークンが未知 |
| `Request too large` | `performance.max_query_bytes` 超過、またはリアクタの共有バッファ予算の枯渇 |
| `Request too large (no newline detected)` | 改行が届く前に上限に達した |
| `Worker pool is saturated` | ワーカープールがリクエストを受け付けられなかった |
| `Rate limit exceeded` | TCP クライアントのアドレスが `api.rate_limiting` の上限を超えた。Unix ソケット接続は対象外 |
| `Internal server error` | 処理中のリクエストが予期しない例外を送出した |
| `NOAUTH Authentication required` | 未認証接続での書き込み／管理コマンド |
| `WRONGPASS Invalid password` | `AUTH` のパスワード誤り |
| `NOPERM Access denied by network.allow_cidrs` | `network.allow_cidrs` の外のアドレスからの接続。接続の受け付け時に 1 度だけ送り、サーバーは接続を閉じる |
| `SERVER_BUSY Too many connections (performance.max_connections)` | `performance.max_connections` を超える接続。TCP・Unix ソケット・HTTP の接続を合わせて数える。1 度だけ、可能な範囲で送り、サーバーは接続を閉じる |
| `SERVER_BUSY Too many connections from this address (performance.max_connections_per_ip)` | 1 つのアドレスからの接続が `performance.max_connections_per_ip` を超えた場合。そのアドレスの TCP と HTTP の接続を合わせて数える。同じ方法で送って閉じる |
| `LOADING Snapshot load in progress` | `DUMP LOAD` が反映中 |
| `READONLY Snapshot in progress` | `lock` モードの `DUMP SAVE` がストアを占有している間の `EVENT`、`VECSET`、`VECDEL`、`METASET`、`ITEMDEL`、`CTXDEL` |
| `PERSISTENCE Writes are refused until restart` | WAL 追記の失敗後の同じ書き込み。再起動でしか解除されない |
| `READONLY Replica; writes go to the primary` | レプリカでの同じ 6 つの書き込み。サーバーは応答の後に接続を閉じる。書き込みはプライマリへ再送できる |
| `READONLY Role change in progress` | `REPLICATION` コマンドかハンドオーバーが役割の変更を実行している間の、同じ 6 つの書き込み、`DUMP SAVE`、`DUMP LOAD`。何も適用されていないので再送できる |
| `CONFLICT DUMP LOAD is not allowed on a replica` | レプリカでの `DUMP LOAD` |
| `NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` | 常駐メモリ量が `memory.limit_mb` 以上の間の `EVENT ADD`、`EVENT SET`、`VECSET`、`METASET`。削除と読み取りは処理される |
| `AUTH requires 1 argument: <password>` | 区切りの後に何もない `AUTH` |
| `EVENT requires at least 3 arguments: <ctx> <type> <id> [<score>]` | `EVENT` の引数個数 |
| `EVENT ADD requires 4-5 arguments: <ctx> ADD <id> <score> [timestamp=<value>]` | `EVENT ADD` の引数個数 |
| `EVENT SET requires 4-5 arguments: <ctx> SET <id> <score> [timestamp=<value>]` | `EVENT SET` の引数個数 |
| `EVENT DEL requires 3-4 arguments: <ctx> DEL <id> [timestamp=<value>]` | `EVENT DEL` の引数個数 |
| `Invalid type value: <T> (must be ADD, SET or DEL)` | `EVENT` の type が、大文字小文字を問わず `ADD`、`SET`、`DEL` のどれでもない（綴りはクライアントが書いたまま） |
| `Score must be in range [0, 100], got <n>` | イベントスコアが範囲外 |
| `Invalid integer: <t>` | 10 進の整数として読めない整数トークン（小数のスコアや `top_k` など） |
| `Invalid timestamp value: <v>` | `timestamp=` が 64 ビットに収まる符号なし 10 進数字でない |
| `Invalid EVENT option: <t>` | スコアの後（`DEL` では ID の後）のトークンが `timestamp=` でない |
| `Context cannot be empty` ／ `ID cannot be empty` | `EVENT` のコンテキストまたはアイテム ID が空 |
| `Context must not contain whitespace or control characters` | `EVENT`、`CTXDEL`、`REC` のコンテキストに `0x20` 以下のバイトか `0x7F` が含まれる |
| `ID must not contain whitespace or control characters` | 同じ規則を、`EVENT` のアイテム ID、`VECSET`、`VECDEL`、`METASET`、`ITEMDEL`、`SIM` の ID、`exclude=` の各要素に適用 |
| `VECSET requires at least 2 arguments: <id> <floats>` | `VECSET` の引数個数 |
| `Invalid float: <t>` | 数値として読めない浮動小数点トークン（末尾に余分な文字が付いたもの（16 進表記を含む）、`nan` や `inf` などの非有限の綴り、浮動小数点の範囲を超える大きさ） |
| `ID cannot be empty` | アイテム ID が空の `VECSET` |
| `Vector cannot be empty` | 成分のない `VECSET` |
| `Vector dimension exceeds maximum of <n>` | ストアの上限を超える `VECSET` |
| `Vector dimension mismatch: expected <n>, got <m>` | `VECSET` の次元 |
| `Vector norm must be finite` | 成分は有限だがノルムが浮動小数点の範囲を超える `VECSET` |
| `Query vector cannot be empty` | 成分のない `SIMV` |
| `Query vector components must be finite` | `SIMV` のクエリベクトルに非有限の成分がある |
| `Query vector norm must be finite and non-zero` | `SIMV` のクエリベクトルのノルムが使えない |
| `Query vector dimension mismatch: expected <n>, got <m>` | `SIMV` の次元 |
| `VECDEL requires 1 argument: <id>` | `VECDEL` の引数個数 |
| `ITEMDEL requires 1 argument: <id>` | `ITEMDEL` の引数個数 |
| `CTXDEL requires 1 argument: <ctx>` | `CTXDEL` の引数個数 |
| `CTXGET requires 1 argument: <ctx>` | `CTXGET` の引数個数 |
| `Item is deleted: <id>` | `ITEMDEL` で削除した ID への `VECSET` または `METASET` |
| `METASET requires at least 1 argument: <id> [<key:value[,key:value...]>]` | ID のない `METASET` |
| `METASET takes at most 2 arguments: <id> [<key:value[,key:value...]>]` | ID と組のトークン 1 個を超える `METASET`（値の中の引用符なしの空白など） |
| `METASET accepts only key:value pairs, got <key> with a comparison or in(...) value` | `>`、`<`、`>=`、`<=`、`!=`、`in(...)` を使った `METASET` の組 |
| `metadata contains an empty pair` | `k:1,,j:2` のように空のエントリを含む `METASET` の組の並び |
| `Duplicate metadata key: <key>` | 同じキーを 2 回書いた `METASET` |
| `Metadata keys must be non-empty with no whitespace, control character, ',' or filter operator (: = < > !)` | `filter=` の条件で指定できない `METASET` のキー |
| `SIM requires at least 2 arguments: <id> <top_k>` | `SIM` の引数個数 |
| `SIMV requires at least 2 arguments: <top_k> <floats>` | `SIMV` の引数個数（`top_k` の後ろのトークンがすべてオプションだった場合を含む） |
| `REC requires at least 2 arguments: <ctx> <top_k>` | `REC` の引数個数 |
| `TOP requires at least 1 argument: <top_k>` | `TOP` の引数個数 |
| `top_k must be positive, got <n>` | `top_k` が正でない |
| `top_k <n> exceeds maximum allowed: <m>` | `top_k` が `similarity.max_top_k` 超過（値の大きさを問わない） |
| `Invalid mode value: <v> (must be events, vectors or fusion)` | モードが未知 |
| `Invalid <name> value: <v> (must be true, false, on, off, yes, no, 1 or 0)` | `adaptive=`、`exclude_seen=`、`explain=` の値が真偽値の綴りでない |
| `Invalid SIM option: <t>` ／ `Invalid SIMV option: <t>` ／ `Invalid REC option: <t>` ／ `Invalid TOP option: <t>` | オプショントークンが未知、またはそのコマンドが取らないオプション（`TOP` の `min_score=`・`mode=`・`adaptive=`、`REC` 以外の `max_seeds=`・`exclude_seen=`・`explore=`、`SIMV` と `TOP` の `events_norm=`・`fusion_method=`） |
| `Duplicate SIM option: <name>` ／ `Duplicate SIMV option: <name>` ／ `Duplicate REC option: <name>` ／ `Duplicate TOP option: <name>` | 同じオプションを複数回書いた。`<name>` は小文字のオプション名 |
| `adaptive= applies only to mode=fusion` | 実効モードが `events` または `vectors` の検索での `adaptive=` |
| `events_norm= applies only to mode=events or mode=fusion` | 実効モードが `vectors` の検索での `events_norm=` |
| `fusion_method= applies only to mode=fusion` | 実効モードが `events` または `vectors` の検索での `fusion_method=` |
| `exclude contains an empty ID` | `a\|\|b` のように空の要素を含む `exclude=` の並び、または `exclude=""` |
| `exclude accepts at most 10000 IDs, got <n>` | 10000 件を超える `exclude=` の並び（重複をまとめる前の件数で数える） |
| `Invalid diversify value: <v> (expected <field>:<n>)` | `diversify=` に `:` がない、フィールドが空、フィールドに `,`・`:`・`=`・`<`・`>`・`!` を含む、または上限が整数でない |
| `diversify limit <n> is out of range (1 to <m>)` | `diversify=` の上限が 1 未満、または `similarity.max_top_k` 超過 |
| `Invalid max_seeds value: <v> (must be between 1 and 10000)` | `max_seeds=` が 1 から 10000 の整数でない |
| `Invalid events_norm value: <v> (must be none or popularity)` | `events_norm=` の値が `none` でも `popularity` でもない |
| `Invalid fusion_method value: <v> (must be linear or rrf)` | `fusion_method=` の値が `linear` でも `rrf` でもない |
| `Invalid explore value: <v> (expected <ratio>:<max_popularity>)` | `explore=` が 1 つの `:` で区切った 2 つの有限な 10 進数でない |
| `explore ratio <v> is out of range (0 to 1)` | `explore=` の ratio が 0 未満、または 1 超過 |
| `explore max_popularity <v> is out of range (0 or greater)` | `explore=` の max_popularity が 0 未満 |
| `explore max_popularity exceeds the finite float range` | `explore=` の max_popularity が float の最大値を超える |
| `candidate_limit option is not supported` | `candidate_limit=` |
| `explain option is not supported` | `SIMV` または `TOP` の `explain=` |
| `Invalid filter condition: <pair>` | `filter=` の条件が不正 |
| `filter contains an empty condition` | `a:1,,b:2` や末尾の `,` のように空の条件を含む `filter=` の並び |
| `in() contains an empty value` | `in(a\|\|b)` のように空の要素を含む `in(...)` または `nin(...)` |
| `Unexpected text after quoted value` | 閉じ引用符の後ろが、トークンの終わり、`,`、`\|`、`)` のいずれでもない |
| `Unterminated quoted value` | 行の終わりで引用符が閉じていない |
| `Invalid escape in quoted value` | 引用符の中のバックスラッシュの後ろが `"` でも `\` でもない |
| `Quoted value is not allowed here` | `METASET` のキーまたは `filter=` のフィールドの位置で引用符を開いた |
| `INFO takes no arguments` | 後ろにトークンが続く `INFO` |
| `CONFIG requires subcommand: HELP\|SHOW\|VERIFY` | `CONFIG` の引数個数 |
| `Unknown CONFIG subcommand: <S>` | `CONFIG` のサブコマンドが未知 |
| `CONFIG <S> takes at most 1 argument: [path]` | パスが 2 つ以上続く `CONFIG` サブコマンド |
| `Configuration path not found: <path>` | スキーマが定義していないパスへの `CONFIG HELP` |
| `CONFIG VERIFY requires 1 argument: <filepath>` | 引数のない `CONFIG VERIFY` |
| `Configuration file is not accessible` | `CONFIG VERIFY` のパスが許可ルート外、存在しない、または読めない |
| `Configuration validation failed: <reason>` | 読み込めないファイルへの `CONFIG VERIFY`。スキーマの範囲を外れた値は `Invalid <key>: <v> (must be <lo> to <hi>)` または `(must be <lo> or greater)`、許される語を外れた値は `Invalid <key> value: <v> (must be a, b or c)` で、それ以外のスキーマ違反は末尾に ` (see CONFIG HELP <path> for the allowed values)` が付く |
| `DUMP requires subcommand: SAVE\|LOAD\|VERIFY\|INFO\|STATUS` | `DUMP` の引数個数 |
| `Unknown DUMP subcommand: <S>` | `DUMP` のサブコマンドが未知 |
| `DUMP <S> takes at most 1 argument: <filepath>` | パスが 2 つ以上続く `DUMP` サブコマンド |
| `DUMP STATUS takes no arguments` | 後ろにトークンが続く `DUMP STATUS` |
| `DUMP LOAD requires 1 argument: <filepath>` | 引数のない `DUMP LOAD` |
| `DUMP VERIFY requires 1 argument: <filepath>` | 引数のない `DUMP VERIFY` |
| `DUMP INFO requires 1 argument: <filepath>` | 引数のない `DUMP INFO` |
| `Invalid filepath: must not contain whitespace or control characters` | `0x20` 以下または `0x7F` のバイトを含むスナップショットパス |
| `Invalid filepath: path traversal detected` | `..` の要素を含む、または解決すると `snapshot.dir` の外に出るスナップショットパス |
| `Invalid filepath: names the dump directory itself, not a file` | 解決すると `snapshot.dir` そのものになるスナップショットパス |
| `Invalid filepath: snapshot name must end in .nvec or .dmp` | `DUMP SAVE`、または WAL を設定した状態の `DUMP LOAD` で、起動時の復旧が対象にしない名前 |
| `Invalid filepath: <reason>` | ファイルシステムが解決できないスナップショットパス |
| `Invalid dump directory: <reason>` | `snapshot.dir` を解決できない |
| `Failed to load snapshot from <path>: <reason>` | `DUMP LOAD` のすべての失敗。整合性の詳細がある場合は括弧で追記される |
| `Context already holds a state for item: <id>` | `DUMP LOAD` の失敗の理由。スナップショットが 1 つのコンテキストに同じアイテムを 2 回持っている |
| `Snapshot verification failed for <path>: <reason>` | `DUMP VERIFY` のすべての失敗。同じ詳細が付くことがある |
| `Failed to read snapshot info from <path>: <reason>` | `DUMP INFO` がヘッダを読めなかった |
| `SNAPSHOT_BUSY Another snapshot is already in progress` | スナップショット操作の実行中に来た 2 つ目の操作。実行中の保存や読み込みの間に来た、どちらのモードの `DUMP LOAD` と `DUMP SAVE` も対象。どのセッションが枠を持っていたかは `snapshot_refused` のログ行にだけ出る |
| `Role change in progress` | `REPLICATION` コマンドかハンドオーバーが役割の変更を実行している間に、プライマリで出した `DUMP LOAD`。何も読み込まないので、`REPLICATION STATUS` で役割の切り替えが終わったのを確かめてから再送する |
| `Failed to save snapshot to <path>: <reason>` | ファイルを書き込めなかった、または公開できなかった `lock` モードの `DUMP SAVE` |
| `SHUTDOWN Server is shutting down` | シャットダウン開始後に来た `DUMP SAVE`、`DUMP LOAD`、`REPLICATION` コマンドと、シャットダウンに中断された役割の変更 |
| `REPLICATION requires subcommand: STATUS\|FOLLOW\|PROMOTE\|HANDOVER` | `REPLICATION` の引数個数 |
| `Unknown REPLICATION subcommand: <S>` | 未知の `REPLICATION` サブコマンド |
| `REPLICATION FOLLOW requires 2-3 arguments: <host> <port> [DISCARD]` | `REPLICATION FOLLOW` の引数個数 |
| `REPLICATION HANDOVER requires 3 arguments: <host> <port> <timeout_ms>` | `REPLICATION HANDOVER` の引数個数 |
| `REPLICATION STATUS takes no arguments` | 後ろにトークンのある `REPLICATION STATUS` |
| `REPLICATION FOLLOW takes at most 3 arguments: <host> <port> [DISCARD]` | 引数が 3 個を超える `REPLICATION FOLLOW` |
| `REPLICATION PROMOTE takes at most 1 argument: [FORCE]` | 引数が 1 個を超える `REPLICATION PROMOTE` |
| `REPLICATION HANDOVER takes at most 3 arguments: <host> <port> <timeout_ms>` | 引数が 3 個を超える `REPLICATION HANDOVER` |
| `Invalid REPLICATION FOLLOW option: <t>` | ポートの後ろが `DISCARD` 以外の語 |
| `Invalid REPLICATION PROMOTE option: <t>` | `FORCE` 以外の語 |
| `Invalid host: <v> (must be 1 to 255 printable ASCII bytes)` | 空、255 バイト超、または印字可能な ASCII 以外のバイトを含む `REPLICATION FOLLOW`・`HANDOVER` のホスト |
| `Invalid port: <v> (must be 1 to 65535)` | 1 から 65535 の 10 進数でないポート |
| `Invalid timeout_ms: <v> (must be 1 to 600000)` | 1 から 600000 の 10 進数でない `REPLICATION HANDOVER` のタイムアウト |
| `replication is not enabled` | `wal.enabled` と `wal.include_vectors` が有効でないサーバーでの `REPLICATION FOLLOW`、`PROMOTE`、`HANDOVER` |
| `Role change in progress` | 別の `REPLICATION` コマンドの実行中に送った `REPLICATION` コマンド |
| `cannot change role: <reason>` | WAL への書き込みに失敗して書き込み停止状態になっている（`durability failed`）、`lock` モードで保存している（`snapshot in progress`）、プライマリとしてスナップショットを読み込んでいる（`loading`）ために拒否された `FOLLOW`・`PROMOTE`・`HANDOVER`、または状態ファイルを書けなかった `FOLLOW` |
| `cannot connect: <detail>` | `FOLLOW` がプライマリのレプリケーション用リスナーに届かなかった |
| `follow refused: <code>` | プライマリが `FOLLOW` を拒否した。`<code>` は [レプリケーション](/ja/docs/replication#リンクが失敗したとき) の拒否コードのいずれか |
| `cannot follow self` | このサーバー自身のリスナーを指定した `FOLLOW` |
| `already primary` | プライマリでの `PROMOTE` |
| `handover unresolved; promote <host>:<port> or use FORCE` | ハンドオーバーの結果が未確定のまま残ったノードでの、`FORCE` なしの `PROMOTE` |
| `cannot promote: loading` | 全体同期を取り込んでいる、または取り込みが中断されたレプリカでの `PROMOTE` |
| `cannot promote: <reason>` | WAL の同期か状態ファイルの書き込みに失敗した `PROMOTE` |
| `not primary` | レプリカでの `HANDOVER` |
| `handover target is not a streaming replica` | そのアドレスとポートに `state=streaming` のレプリカをプライマリが持っていない `HANDOVER` |
| `handover timed out; still primary` | 移行先が `<timeout_ms>` の間に最終シーケンスを確認応答しなかった |
| `handover rejected: <code>; still primary` | 移行先がプライマリになるのを拒否した。`<code>` は `not_following`、`position_mismatch`、`loading`、`durability_failed`、`window_exceeded` のいずれか |
| `handover failed: <reason>; still primary` | ハンドオーバーの途中で、プライマリが WAL を永続化できなかったか、状態ファイルを書けなかった |
| `handover unresolved; this node is now a replica` | 移行先が時間内に昇格へ応答しなかった。このノードは移行先をフォローしている |
| `CACHE requires subcommand: STATS\|CLEAR\|ENABLE\|DISABLE` | `CACHE` の引数個数 |
| `Unknown CACHE subcommand: <S>` | `CACHE` のサブコマンドが未知 |
| `CACHE <S> takes no arguments` | 後ろにトークンが続く `CACHE` サブコマンド |
| `Cache controller is not initialized` | キャッシュコントローラのないサーバーでの `CACHE STATS` または `CACHE CLEAR` |
| `Runtime variable manager is not initialized` | 変数マネージャがない状態での `CACHE ENABLE` または `CACHE DISABLE` |
| `DEBUG requires 1 argument: ON\|OFF` | `DEBUG` の引数個数 |
| `Invalid DEBUG value: <A> (must be ON or OFF)` | `DEBUG` の引数が `ON` でも `OFF` でもない |
| `SET requires 2 arguments: <variable_name> <value>` | `SET` の引数個数 |
| `GET requires 1 argument: <variable_name>` | `GET` の引数個数 |
| `SHOW requires subcommand: VARIABLES` | `SHOW` の引数個数 |
| `Unknown SHOW subcommand: <S>` | `SHOW` の後が `VARIABLES` でない |
| `SHOW VARIABLES takes at most 2 arguments: [LIKE <pattern>]` | 後ろが 1 つの `LIKE <pattern>` でない `SHOW VARIABLES` |
| `Unknown variable: <name>` | 実行時変数が未知 |
| `Variable '<name>' is immutable (requires restart)` | 変更不可の変数への書き込み |
| `Invalid <name> value: <v> (must be true, false, on, off, yes, no, 1 or 0)` | 真偽値の変数への、それ以外の綴りでの `SET` |
| `Invalid <name>: <v> (must be 0 to <max>)` | 整数でない値、または範囲外の値での `replication.wal_retain_mb`、`replication.max_lag_mb`、`memory.limit_mb` の `SET`。たとえば `Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)` |
| `Invalid <name>: <v> (must be 0 or greater)` | 数値でない値、または負の値での `cache.ttl_sec`、`cache.min_query_cost_ms` の `SET` |
| `Invalid logging.level value: <v> (must be trace, debug, info, warn or error)` | 未知のレベルでの `SET logging.level` |

エラーコードは、モジュールごとに区切られています。

| 範囲 | モジュール |
|---|---|
| 1000–1999 | 設定 |
| 2000–2999 | イベント処理 |
| 3000–3999 | コマンド解析 |
| 4000–4999 | ベクトルと類似度 |
| 5000–5999 | ストレージとスナップショット |
| 6000–6999 | ネットワークとサーバー |
| 7000–7999 | クライアント |
| 8000–8999 | キャッシュ |

TCP プロトコルが報告するのはメッセージだけです。[HTTP API](/ja/docs/http-api) は、コードをステータスに対応付けます。

### サーバーの状態ごとの拒否

サーバーの各状態は、そこに至るどの経路でも、1 つのトークンと 1 つのテキストで拒否されます。HTTP API も同じ状態に同じトークンで応答します。ステータスは [HTTP API](/ja/docs/http-api#サーバーの状態ごとの拒否) にあります。

| 状態 | 行 |
|---|---|
| 役割の変更中 | `ERROR READONLY Role change in progress` |
| レプリカ | `ERROR READONLY Replica; writes go to the primary`。その後に接続を閉じる |
| `lock` モードのスナップショット | `ERROR READONLY Snapshot in progress` |
| 永続化の失敗 | `ERROR PERSISTENCE Writes are refused until restart` |
| メモリ上限 | `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` |
| スナップショットの読み込みの反映中 | `ERROR LOADING Snapshot load in progress` |
| シャットダウン | `ERROR SHUTDOWN Server is shutting down` |
| レプリカでの `DUMP LOAD` | `ERROR CONFLICT DUMP LOAD is not allowed on a replica` |
| 未認証 | `ERROR NOAUTH Authentication required` |
| パスワード誤り | `ERROR WRONGPASS Invalid password` |
| `network.allow_cidrs` の外のアドレス | `ERROR NOPERM Access denied by network.allow_cidrs`。受け付け時に送り、その後に接続を閉じる |
| 接続数の上限 | `ERROR SERVER_BUSY Too many connections (performance.max_connections)` |
| アドレスごとの接続数の上限 | `ERROR SERVER_BUSY Too many connections from this address (performance.max_connections_per_ip)` |
| レート制限 | `ERROR RATELIMIT Rate limit exceeded` |
| スナップショット操作の実行中 | `ERROR SNAPSHOT_BUSY Another snapshot is already in progress` |

受け付け時に拒否した接続には、応答の行を 1 度だけ、送信完了を待たずに書いてから閉じます。相手が読んでいなければ、行は失われることがあります。

拒否の後にクライアントが取れる行動は、トークンで決まります。

| トークン | その後 |
|---|---|
| `READONLY` | 何も適用されていないので、リクエストをそのまま再送してよい。これを許すのはこのトークンだけ |
| `LOADING` | 読み込みが終われば、拒否は解消する |
| `PERSISTENCE`、`SHUTDOWN` | 運用者の操作か再起動がなければ、拒否は解消しない |

## nvecd-cli

`nvecd-cli` は、同じプロトコルで通信する REPL であり、単発コマンドの実行ツールでもあります。接続は TCP のほか、`-s` で Unix ドメインソケットでも行えます。TCP リスナーを無効にした構成では、`-s` が入口になります。

```text
Usage: nvecd-cli [OPTIONS] [--] [COMMAND]
```

| フラグ | 意味 |
|---|---|
| `-h`, `--host HOST` | サーバーのホスト名または IPv4 アドレス（既定値 `127.0.0.1`） |
| `-p`, `--port PORT` | サーバーのポート。1 から 65535（既定値 `11017`） |
| `-s`, `--socket PATH` | サーバーの Unix ドメインソケットのパス（`api.unix_socket.path`）。`-h`、`-p` とは併用できない |
| `--retry N` | 接続を拒否されたとき N 回再試行する（既定値 `0`） |
| `--wait-ready` | サーバーが受け付けるまで最大 100 回再試行する |
| `--password-file FILE` | `AUTH` のパスワードを専用ファイルから読む |
| `--password-env NAME` | `AUTH` のパスワードを環境変数から読む |
| `--raw` | 応答をサーバーが送ったとおりに表示する |
| `--help` | 使い方を表示して終了する |
| `--version` | `nvecd-cli <version>` を表示して終了する |
| `--` | オプションの終わり。以降はすべてコマンド |

未知のフラグは拒否されます。

CLI は 2 つのモードで動きます。

- 単発：フラグでない最初の引数からコマンドが始まります。そこから先をすべて半角空白 1 個でつないで 1 つのコマンドとして送り、プロセスは終了します。
- 対話：コマンドを与えないと対話モードに入ります。`help` ですべてのコマンドとその全オプションを表示し、`quit` または `exit` で抜けます（どちらも大文字小文字を区別しません）。

ヘルプとタブ補完は、サーバーのコマンド表から生成されます。`AUTH` の行は readline の履歴に入りません。

`<`、`>`、`|`、`(`、`)` を含む引数は、引用符で囲んでください。`nvecd-cli SIM item1 10 'filter=price>10' 'exclude=a|b'`

再試行と応答のタイムアウトは次のとおりです。

- `--retry N` は、試行の間に 3 秒待ちます。
- `--wait-ready` は `--retry 100`（約 5 分）と同じです。両方を指定した場合は、後に書いたほうが有効です。
- 応答は 5 秒待ちます。ただし `DUMP SAVE`、`DUMP LOAD`、`DUMP VERIFY` と、`STATUS` を除くすべての `REPLICATION` サブコマンドは、最大 1 時間待ちます。

### 終了ステータス

| ステータス | 意味 |
|---|---|
| `0` | 成功。対話モードでは `quit`、`exit`、入力の終端も含む |
| `1` | サーバーが `ERROR` 応答を返した |
| `2` | 使い方の誤り。未知のフラグ、不正な値、矛盾するオプション、空の引数 |
| `3` | 接続または転送の失敗。対話モードでは、接続が切れて再接続にも失敗した場合 |

エラーはすべて stderr に出力され、stdout には応答だけが出ます。サーバーのエラーは `(error) <TOKEN> <text>` と表示されます。使い方の誤りには、`nvecd-cli:` が先頭に付きます。

```bash
$ nvecd-cli VECSET item42 0.1 0.2 0.3 0.4
(error) GONE Item is deleted: item42
$ nvecd-cli --port2 7
nvecd-cli: unknown option '--port2' (see nvecd-cli --help)
$ nvecd-cli -p 0 INFO
nvecd-cli: -p: Invalid port: 0 (must be 1 to 65535)
$ nvecd-cli --password-file a --password-env B INFO
nvecd-cli: --password-file and --password-env are mutually exclusive
```

### 出力

応答は、読みやすい形に整形されます。

| 応答 | 表示 |
|---|---|
| 検索の応答 | `(N results)` に続けて `1) <id> (score: <score>)` の行。スコアはプロトコル上で送られた値のまま（小数 4 桁） |
| `GET <var>` | 値だけ |
| `OK <WORD>` のステータス応答 | `OK ` を除いた語 |
| `OK DEBUG_ON`、`OK DEBUG_OFF` | `Debug mode enabled`、`Debug mode disabled` |

`--raw` は整形せず、応答を受信したとおりに表示します。`--raw` でも、エラーは stderr に生の応答の表記のまま出ます。

```bash
$ nvecd-cli --raw SIM item1 2
OK RESULTS 2
item7 1.0000
item3 0.0000
END
```

```bash
$ nvecd-cli -p 11017 INFO
INFO

# Server
version: 0.9.0
...

$ nvecd-cli -p 11017 BOGUS; echo "exit=$?"
(error) SYNTAX Unknown command: BOGUS
exit=1
```

エラー応答は非ゼロで終了するので、単発実行はスクリプトで使えます。

再試行が効くのは、接続を拒否された場合だけです。名前解決に失敗した場合や、その他の接続エラーは、すぐに失敗します。Unix ソケットでは、ソケットファイルがまだ存在しない場合も再試行します。サーバーは起動した後でファイルを作るためです。

```bash
$ nvecd-cli -s /var/run/nvecd.sock INFO
```

`--password-file` と `--password-env` は同時に指定できません。

パスワードファイルは、次の条件を満たす必要があります。

- 実行ユーザーが所有する通常ファイルである
- モードが `0600` か、それより厳しい（所有者以外に権限がない）
- 4096 バイトを超えない
- CR、LF、NUL を含まない

末尾の改行 1 個は取り除かれます。パスワードは接続直後に `AUTH` で送られます。拒否された場合は、コマンドを 1 つも実行せずに中断します。

```bash
$ NVECD_PASSWORD=s3cret nvecd-cli --password-env NVECD_PASSWORD VECSET item1 0.1 0.2 0.3 0.4
VECSET
```

標準入力が端末でない場合、`nvecd-cli` はバナー・プロンプト・行編集・履歴なしで 1 行ずつ読み込み、標準出力には応答だけを書きます。

readline が利用できる環境でビルドした場合、対話モードには履歴と、コマンド名・サブコマンド・`mode=` の値・`events_norm=popularity`・`fusion_method=rrf` に対する文脈依存のタブ補完が付きます。

`# EXPLAIN` と `# DEBUG` のブロックは 1 行ずつそのまま、`# EXPLORE` の行は結果と同じく番号付きで表示されます。

```bash
$ nvecd-cli -p 11017 REC user_c 4 mode=events explore=0.5:0
(1 results)
1) tripod (score: 4750.0000)
# EXPLORE 2
1) cold1 (score: 0.6100)
2) cold2 (score: 0.5800)
```

## 関連ページ

- [HTTP API](/ja/docs/http-api) - 同じコマンドを HTTP の JSON で使う方法
- [クライアントライブラリ](/ja/docs/client-library) - このプロトコルの C と C++ のクライアント
- [設定](/ja/docs/configuration) - これらのコマンドが使うデフォルト値を決めるキー
- [クイックスタート](/ja/docs/getting-started) - これらのコマンドを使う最初のセッション
