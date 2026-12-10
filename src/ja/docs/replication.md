---
title: "nvecd のレプリケーション: 構成、ハンドオーバー、障害時の昇格"
description: プライマリとレプリカの構成、レプリカの追いつき方、プライマリの役割を計画的に移す手順と障害時に移す手順、遅延とリンクの状態の監視を説明します。
---

# レプリケーション

プライマリの nvecd ノードは、先行書き込みログ（WAL）を 1 台以上のレプリカへ流します。各レプリカは同じレコードを同じ順に適用し、自分の WAL とスナップショットを持ち、読み取りを自分の複製から返します。書き込みを受けるのはプライマリだけです。

このページは、複数のノードを運用する人に向けたものです。組の構成、レプリカの追いつき方、プライマリの役割を計画的に移す手順と障害時に移す手順、運用中に見るべき値を扱います。

<DocDiagram name="replication-topology" alt="プライマリがレプリケーション用ポートを通じて 2 台のレプリカへ WAL を流しています。クライアントはプライマリへ書き込み、3 台すべてから読み取ります。" />

## 仕組み

レプリケーションに加わるノードは、ベクトル本体を含めた WAL を有効にします。レプリカは WAL からデータを組み立て直すためです。プライマリは、クライアント向けの TCP・HTTP ポートとは別に、レプリケーション専用のリスナーを開きます。レプリカはそこへ接続し、自分が持つ履歴を伝えます。プライマリは次の 3 通りのいずれかで応じます。

| 応じ方 | 条件 | 結果 |
|---|---|---|
| 継続 | レプリカの位置がまだプライマリの履歴の上にあり、その後のレコードがディスクに残っている | プライマリが次のレコードから流す |
| 全体同期 | レプリカが何も持っていないか、必要なレコードがすでに切り詰められている | プライマリがスナップショットを送り、レプリカがそれを取り込んでから、スナップショットのチェックポイントの後ろから流し始める |
| 拒否 | パスワードが違う、プライマリの知らない履歴を持っている、位置がプライマリの履歴の終わりを越えている、などの理由で、レプリカはそのままではこのプライマリに付けない | レプリカは再試行を続け、理由を報告する |

流し始めた後は、次のように進みます。

1. プライマリは、各レコードを自分の WAL で永続化してから送ります。
2. レプリカは、そのレコードを自分の WAL に追記し、ストアに適用します。
3. レプリカは、到達した位置を確認応答（ACK）として返します。

どちらの側も、`replication.timeout_ms`（既定 10000、1000 から 600000）の 4 分の 1 ごとに少なくとも 1 フレームを送ります。タイムアウトの間まったくフレームが届かないリンクは、切断して接続し直します。

::: warning 非同期レプリケーション
レプリケーションは非同期です。クライアントへの書き込みの応答は、プライマリが適用した時点で返り、どのレプリカも待ちません。プライマリが応答したもののどのレプリカにも届いていなかった書き込みは、プライマリが失われてレプリカを昇格させると失われます。後述の計画的なハンドオーバーでは何も失われません。書き込みを止め、移行先がすべてのレコードを持つのを待ってから役割を移すためです。
:::

レプリカは自分では減衰の保守を実行しません。プライマリの減衰はほかの変更と同じく WAL に書かれるので、レプリカの共起スコアはプライマリと同じ値になります。

## プライマリとレプリカの構成

どちらのノードにも、ベクトル本体を含めた WAL が要ります。レプリケーションのリスナーも両方で開きます。

- プライマリは、レプリカを受け入れるためにリスナーが必要です。
- レプリカは、ハンドオーバーの後に元のプライマリをレプリカとして受け入れるためにリスナーが必要です。ハンドオーバーも、移行先をこのリスナーのポートで探します。

```yaml
wal:
  enabled: true
  include_vectors: true
  dir: /var/lib/nvecd/wal

network:
  allow_cidrs: ["10.0.0.0/24"]   # クライアントと他のノード

replication:
  initial_role: primary          # 2 台目では replica
  password: "change-me"          # すべてのノードで同じ値
  listen:
    enabled: true
    bind: 10.0.0.11              # このノード自身のアドレス
    port: 11019
```

`replication.listen.bind` の既定は `127.0.0.1` で、ほかのノードからは届きません。リスナーが受け入れるのは `network.allow_cidrs` に含まれる接続元だけで、一覧が空なら何も受け入れません。そのため、ほかのノードのアドレスを含めておきます。

`initial_role` を読むのは初回起動時、つまり `<wal.dir>/replication.state` がまだ無い間だけです。それ以降は状態ファイルが役割を決め、役割は後述の `REPLICATION` コマンドでしか変わりません。

`listen.enabled` が true のときは、`initial_role` を明示し、WAL の 2 つの設定をどちらも true にする必要があります。そうしていなければ、起動時に `config_load_failed` の行を出して設定が拒否されます。

```text
{"time":"<time>","level":"error","event":"config_load_failed","path":"/etc/nvecd/config.yaml","error":"replication.initial_role must be set when replication.listen.enabled is true"}
{"time":"<time>","level":"error","event":"config_load_failed","path":"/etc/nvecd/config.yaml","error":"replication.listen.enabled requires wal.enabled and wal.include_vectors to be true"}
```

`wal.dir` はノード自身が作ります。作れないときは `Error: wal.dir <dir>: <reason>` を出し、終了ステータス 1 で起動が止まります。

両方のノードを起動したら、レプリカをプライマリに向けます。

```bash
nvecd-cli -h 10.0.0.12 REPLICATION FOLLOW 10.0.0.11 11019
```

```nvecd
OK REPLICATION_FOLLOWING source=10.0.0.11:11019 sync=fullsync
```

`sync` は、役割を変える前に送った問い合わせへのプライマリの答えです。空のレプリカなら `fullsync`、すでにプライマリの履歴の上にあるレプリカなら `continue` になります。空のレプリカに `DISCARD` は要りません。接続先は状態ファイルに保存されるので、再起動したレプリカは自分で接続し直します。

問い合わせが失敗したときは何も変わらず、コマンドが理由を返します。

| 応答 | 意味 |
|---|---|
| `ERROR INTERNAL cannot connect: <detail>` | プライマリのレプリケーション用ポートが応答しなかった |
| `ERROR CONFLICT follow refused: <code>` | プライマリがこのレプリカを拒否した。コードは[リンクが失敗したとき](#%E3%83%AA%E3%83%B3%E3%82%AF%E3%81%8B%E3%82%99%E5%A4%B1%E6%95%97%E3%81%97%E3%81%9F%E3%81%A8%E3%81%8D)に一覧がある |
| `ERROR ARG cannot follow self` | 指定したアドレスがこのノード自身のリスナーだった |
| `ERROR CONFLICT cannot change role: <reason>` | このノードが今は役割を変えられない。`durability failed`、`snapshot in progress`（`lock` モードの `DUMP SAVE` が実行中）、`loading`（`DUMP LOAD` が実行中）のいずれか。または状態ファイルを書けなかった。役割の変更中にシャットダウンが始まった場合は、代わりに `ERROR SHUTDOWN Server is shutting down` を返す |

プライマリに `FOLLOW` を送ると、そのプライマリ自身のレプリカは切断されます。それらは、それぞれをプライマリに向けるまで `not_primary` で拒否されます。

一度も同期を終えていないレプリカは、返せるデータを持っていません。最初の全体同期を取り込むまでは `loading` を報告します。

| 面 | `loading` の間の応答 |
|---|---|
| `GET /health/ready` | 503 |
| TCP の検索 | `ERROR LOADING Snapshot load in progress` |
| HTTP の `/sim`、`/simv`、`/rec`、`/top`、`/ctxget` | 503。本文は `{"code":"LOADING","error":"Snapshot load in progress"}` で、`Retry-After: 1` が付く |

### 書き込みを受けてはならないノードの起動

`--standby` を付けると、状態ファイルの内容にかかわらず、接続先を持たないレプリカとしてノードが起動します。

```bash
nvecd --standby /etc/nvecd/config.yaml
```

ノードは状態ファイルの履歴を残し、接続先と未完了のハンドオーバーを消します。書き込みは受けません。`PROMOTE` か、このノードへのハンドオーバーで昇格するまではレプリカのままです。`REPLICATION FOLLOW` を送ると、フォローするプライマリが決まります。

障害を起こしたプライマリを、古い履歴のまま書き込みを受けさせずに戻すときに使います（[計画外のフェイルオーバー](#%E8%A8%88%E7%94%BB%E5%A4%96%E3%81%AE%E3%83%95%E3%82%A7%E3%82%A4%E3%83%AB%E3%82%AA%E3%83%BC%E3%83%8F%E3%82%99%E3%83%BC)を参照）。リスナーと同じ WAL の設定が必要です。無いときは `Error: --standby requires wal.enabled and wal.include_vectors to be true` で起動が止まります。

### WAL があってリスナーのないノード

ノードにできることは、WAL とリスナーの設定で決まります。

| ベクトル本体を含む WAL | `replication.listen.enabled` | レプリケーション |
|---|---|---|
| あり | true | すべて。レプリカを受け入れ、プライマリをフォローし、すべての `REPLICATION` コマンドを実行する |
| あり | false | すべての `REPLICATION` コマンドを受け付け、プライマリを `FOLLOW` できる。自分ではレプリカを受け入れない |
| なし（WAL が無効、または `wal.include_vectors` が false） | 任意 | できない。`REPLICATION STATUS` は成功する。`FOLLOW`、`PROMOTE`、`HANDOVER` は `ERROR CONFLICT replication is not enabled` を返す |

WAL があってリスナーのないノードは、レプリカのための WAL を残しません。そのため、そこでは `replication.wal_retain_mb` は効きません。このノードが一度も誰もフォローしていないプライマリである間は、レプリケーションの状態をメモリ上に持ち、状態ファイルを書かず、`replication_history_id` は空です。最初の `FOLLOW` で状態ファイルが書かれます。

レプリケーションできないノードの `REPLICATION STATUS` は、`INFO` と同じく、リンクもレプリカの行も無いプライマリとして報告します。

## 途中からの再開と全体同期

<DocDiagram name="replication-catch-up" alt="再接続したレプリカは、次のレコードがプライマリの WAL に残っていればそこから継続します。空のレプリカ、必要なレコードが切り詰められたレプリカ、DISCARD を付けて向けたレプリカは全体同期を受け、スナップショットの後にそのチェックポイントから流れます。プライマリの知らない履歴や食い違った履歴を持つレプリカは拒否されます。" />

再起動やネットワークの切断から戻ったレプリカは、次のレコードがプライマリの WAL セグメントにまだ残っていれば、止まったところから継続します。残っていなければ全体同期になります。継続できる期間は、プライマリの 2 つの設定で決まります。

| 設定 | 既定 | 効果 |
|---|---|---|
| `replication.wal_retain_mb` | 1024 | スナップショットのチェックポイントを過ぎた WAL を、この量だけディスクに残す。少しの間離れていたレプリカは、スナップショットを受け取らずに継続できる。効くのは `listen.enabled` が true のときだけ。最新のセグメントは削除されない |
| `replication.max_lag_mb` | 4096（0 = 無制限） | 接続中の 1 台のレプリカが切り詰めを引き止めてよい WAL の量の上限。これ以上遅れたレプリカは切断され、再接続したときに継続するか全体同期を受ける |

どちらも実行時に `SET` で変更できます。

全体同期では、最新のスナップショット以降に書かれた WAL が十分に少なければ、そのスナップショットを使います。そうでなければ、プライマリが先に新しいスナップショットを取ります。

| 条件 | 全体同期で送るスナップショット |
|---|---|
| 使えるスナップショットが無い | 新しく取ったもの |
| `max_lag_mb` が 0 より大きく、最新のスナップショット以降の WAL がその半分以下 | 最新のスナップショット |
| `max_lag_mb` が 0 より大きく、それ以降の WAL がその半分を超える | 新しく取ったもの |
| `max_lag_mb` が 0 で、それ以降の WAL が `wal_retain_mb` 以下 | 最新のスナップショット |
| `max_lag_mb` が 0 で、それ以降の WAL が `wal_retain_mb` を超える | 新しく取ったもの |
| `max_lag_mb` と `wal_retain_mb` がどちらも 0 | 最新のスナップショット。後ろに続く WAL の量は問わない |

::: warning 全体同期はレプリカのデータを置き換える
全体同期はレプリカのデータセット全体を置き換えます。レプリカはスナップショットを自分のスナップショットディレクトリの一時ファイルに受け取り、検証します。取り込みでは、レプリカは同期が必要な状態だと記録し、現在のデータセットと WAL を捨ててから、スナップショットを読み込みます。読み取りに応じるかどうかは段階によって違います。

| 段階 | データを持つレプリカ | 空のレプリカ、または前回の同期を終えられなかったレプリカ |
|---|---|---|
| 転送と検証 | 手元のデータを返し続ける | `loading` |
| 取り込み | `loading` で、読み取りに応じない。以前のデータはもう無い | `loading` |
| 取り込みの失敗 | データを持たない。後の全体同期が成功するまで `loading` | データを持たない。後の全体同期が成功するまで `loading` |
:::

### 履歴と DISCARD

昇格のたびに新しい履歴 ID が始まります。どのノードの状態ファイルにも、その ID が、履歴の始まったシーケンスとともに記録されます。レプリカがプライマリから継続できるのは、次の両方が成り立つときだけです。

- レプリカの最後の履歴を、プライマリが知っている。
- レプリカの位置が、その履歴の終わりを越えていない。

次の 2 つは拒否されます。

- `unknown_history`: プライマリが一度も持ったことのない履歴のデータをレプリカが持っている。たとえば、単独でプライマリだったノード。
- `diverged`: プライマリがその履歴を離れた位置より後で、レプリカが書き込みを受けていた。たとえば、レプリカが昇格した後も書き込みを受け続けた元のプライマリ。

`REPLICATION FOLLOW <host> <port> DISCARD` は、どちらも全体同期に変えます。レプリカ自身のデータは捨てられ、プライマリのデータに置き換わります。

DISCARD は、それを付けた 1 回の `FOLLOW` に対する同意です。レプリカがプライマリの履歴を引き継いだ時点、つまり継続が受け入れられたときか全体同期の取り込みが終わったときに消えます。それより前の再接続には、DISCARD が付いたままです。それより後の再接続で見つかった食い違いは、運用者がもう一度 `DISCARD` を付けるまで拒否されます。

`DUMP LOAD` と履歴の関係は次のとおりです。

| 状況 | 結果 |
|---|---|
| プライマリでの `DUMP LOAD` | データを置き換え、新しい履歴を始める。接続中のレプリカは切断され、再接続は `FOLLOW ... DISCARD` を受けるまで `unknown_history` で拒否される |
| レプリカでの `DUMP LOAD` | `ERROR CONFLICT DUMP LOAD is not allowed on a replica` で拒否される |
| `FOLLOW`、`PROMOTE`、`HANDOVER` のいずれかが実行中のときの、プライマリでの `DUMP LOAD` | `ERROR READONLY Role change in progress` で拒否される |
| `DUMP LOAD` がファイルを読んでいる途中で、役割の変更が始まった | `ERROR CONFLICT Role change in progress` で拒否される |

プライマリと異なる次元のベクトルを持つレプリカは、`dimension` で拒否されます。空のレプリカは、設定上の次元が何であっても比較されません。

## 計画的なハンドオーバー

<DocDiagram name="replication-handover" alt="プライマリが書き込みを止め、移行先が最終シーケンスを確認応答するまで待ちます。その後、移行先に昇格を求め、移行先をフォローします。元のプライマリへの書き込みが拒否される時間は、最長で timeout_ms に 1 秒を足した長さです。" />

`REPLICATION HANDOVER <host> <port> <timeout_ms>` は、確認応答済みの書き込みを失わずに、プライマリの役割をレプリカの 1 台へ移します。現在のプライマリに送ってください。

`<host> <port>` は、移行先を 2 つの値で指定します。プライマリから見た接続元のアドレスと、移行先自身のレプリケーション用リスナーのポートです。移行先は IPv4 で接続していて、ちょうどそのポートでリスナーを開いている必要があります。

手順は 4 つです。

1. 移行先が streaming であることを確かめる。
2. プライマリにハンドオーバーを送る。
3. クライアントの通信を移す。
4. 他のレプリカを新しいプライマリに向ける。

### 1. 移行先が streaming であることを確かめる {#handover-confirm}

プライマリが移行先を streaming と表示しているのを確かめます。そうなる前の `HANDOVER` は拒否されます。`<host>` と `<port>` はこの行から取ります。ポートは表示のまま使い、ホストには表示のアドレスに解決される名前かアドレスを使います。

```bash
nvecd-cli -h 10.0.0.11 REPLICATION STATUS
```

```nvecd
replica0: addr=10.0.0.12:11019,state=streaming,acked_sequence=48211,lag_records=0,lag_ms=0
```

### 2. ハンドオーバーを送る {#handover-send}

プライマリにハンドオーバーを送ります。

```bash
nvecd-cli -h 10.0.0.11 REPLICATION HANDOVER 10.0.0.12 11019 5000
```

```nvecd
OK REPLICATION_HANDED_OVER final_sequence=48230 primary=10.0.0.12:11019 follow_blocked=false
```

元のプライマリは、次の段階を順に進めます。

1. 書き込みの受け付けを止め、処理中の書き込みが終わるのを待ち、WAL を永続化して、最後のシーケンスを `final_sequence` として記録します。
2. 移行先がそのシーケンスを確認応答するまで、最長 `timeout_ms` 待ちます。
3. 自分を移行先のレプリカとして記録し、`timeout_ms` の残りを期限として移行先に昇格を求めます。
4. 成功すると移行先をフォローします。拒否されると、プライマリとして記録し直します。
5. `OK` を返す前に、新しいプライマリへ問い合わせを送ります。そのため、応答が最長で `replication.timeout_ms` 遅れることがあります。

元のプライマリへの書き込みは、2 つの段階で拒否されます。どちらの拒否も再送できます（[役割の切り替え中のクライアント](#役割の切り替え中のクライアント)を参照）。

| 段階 | 拒否 |
|---|---|
| この手順から結果が決まるまで。最長で `timeout_ms` に 1 秒を足した間 | `ERROR READONLY Role change in progress` |
| その後 | `ERROR READONLY Replica; writes go to the primary` |

新しいプライマリが、元のプライマリではフォローできない新しいバージョンで動いているとき、応答に `follow_blocked=true` が付きます。そうでなければ `follow_blocked=false` です。`true` でもハンドオーバー自体は成功しています。フォローするには、元のプライマリを更新します。

### 3. クライアントの通信を移す {#handover-clients}

`GET /health/primary` で振り分ける仮想 IP やプロキシは、自動で追従します。それ以外は、ここで向け先を変えます。

### 4. 他のレプリカを新しいプライマリに向ける {#handover-repoint}

ハンドオーバーが成功すると、元のプライマリの他のレプリカはすべて切断されます。それらは、それぞれに `FOLLOW` を送るまで `not_primary` で拒否されます。

```bash
nvecd-cli -h 10.0.0.13 REPLICATION FOLLOW 10.0.0.12 11019
```

### OK 以外の応答

`OK` 以外の応答は次のいずれかです。

| 応答 | その後の状態 | 対処 |
|---|---|---|
| `ERROR CONFLICT handover target is not a streaming replica` | 変化なし。プライマリのまま | `REPLICATION STATUS` で移行先の行を確かめる。`state=streaming` で、ポートが `<port>` と等しく、`<host>` がそのアドレスに解決される必要がある |
| `ERROR INTERNAL handover timed out; still primary` | プライマリのまま。書き込みを再開する | 移行先が `timeout_ms` の間に `final_sequence` へ届かなかった。`lag_records` を確かめ、長いタイムアウトでやり直す |
| `ERROR CONFLICT handover rejected: <code>; still primary` | プライマリのまま。書き込みを再開する | 移行先が拒否した（`not_following`、`position_mismatch`、`loading`、`durability_failed`、`window_exceeded`）。移行先を直し、再び `state=streaming` になるのを待ってやり直す |
| `ERROR CONFLICT handover failed: <reason>; still primary` | プライマリのままだが、再起動まで書き込みは `PERSISTENCE Writes are refused until restart` で拒否され、`/health/primary` は `durability_failed` を報告する | WAL の同期か状態ファイルの書き込みに失敗した。ディスクを直し、再起動してからやり直す |
| `ERROR INTERNAL handover unresolved; this node is now a replica` | 移行先のレプリカ。`replication_handover_state: unresolved` | 下記を参照 |
| `ERROR CONFLICT Role change in progress` | 変化なし | 別の `REPLICATION` コマンドが実行中。終わってからやり直す |
| `ERROR CONFLICT not primary` | 変化なし | `HANDOVER` をレプリカに送った。プライマリに送る |
| `ERROR CONFLICT cannot change role: <reason>` | 変化なし | `durability failed`、`snapshot in progress`（`lock` モードの `DUMP SAVE` が実行中）、`loading`（`DUMP LOAD` が実行中）のいずれか。終わってからやり直す。`durability failed` は再起動が要る。役割の変更中にシャットダウンが始まった場合は `ERROR SHUTDOWN Server is shutting down` を返す |
| `ERROR ARG Invalid host: <v> (must be 1 to 255 printable ASCII bytes)`、`ERROR ARG Invalid port: <v> (must be 1 to 65535)`、`ERROR ARG Invalid timeout_ms: <v> (must be 1 to 600000)` | 変化なし | 引数が範囲外。文言は拒否した値をそのまま含む |
| `ERROR CONFLICT replication is not enabled` | 変化なし | ベクトル本体を含む WAL が無いノードでの `FOLLOW`、`PROMOTE`、`HANDOVER` |

**unresolved** は、移行先に昇格を求めたものの、時間内に答えが返らなかった状態です。元のプライマリはすでに移行先のレプリカになっていて、フォローを試み続けます。対処は移行先の状態で決まります。

| 移行先 | 起きること | 対処 |
|---|---|---|
| プライマリになった | 元のプライマリのリンクが `streaming` に達し、unresolved は自動で消える | 移行先で `REPLICATION STATUS` を実行し、`role: primary` を確かめる |
| プライマリにならなかった | プライマリのノードが無い | どちらかを意図して昇格させる。移行先では `REPLICATION PROMOTE`、元のプライマリでは `REPLICATION PROMOTE FORCE` |

元のプライマリでの単なる `PROMOTE` は、`ERROR CONFLICT handover unresolved; promote <host>:<port> or use FORCE` で拒否されます。すでに役割を引き継いだかもしれない移行先と並んで、元のプライマリが 2 台目のプライマリになるのを防ぐためです。`FORCE` は、移行先がプライマリではなく、これからもならないと確かめてから使います。

元のプライマリの `REPLICATION STATUS` は、結果を `replication_last_handover_result` で報告します。たとえば `ok final_sequence=48230 primary=10.0.0.12:11019 follow_blocked=false`、`timed_out`、`not_streaming_replica`、`rejected: position_mismatch`、`failed: <detail>`、`unresolved` です。

## 計画外のフェイルオーバー

<DocDiagram name="replication-failover" alt="手順 1: 元のプライマリは 48230 まで応答済みですが、レプリカが適用したのは 48211 までです。48212 から 48230 はクライアントに応答済みでも、新しいプライマリには届きません。昇格の前に、元のプライマリが再びクライアントに届かないようにします。手順 2: REPLICATION PROMOTE で 48212 から新しい履歴が始まり、このノードが書き込みを受け、ほかのレプリカはこれを FOLLOW します。元のプライマリが応答を続けると、プライマリが 2 台になるのを防ぐものはありません。手順 3: 元のプライマリを --standby で起動し、REPLICATION FOLLOW を送ります。48211 より後の書き込みを受けていなければ受け入れられ、追いつきます。48211 より後の書き込みを持っていれば、分岐したとして拒否されます。その書き込みを捨てて全体同期を受けるのは、DISCARD を付けた REPLICATION FOLLOW を送ったときだけです。" />

::: danger プライマリの 2 台化
**プライマリが 2 台になることは防げません。** 元のプライマリがまだ動いていてクライアントから届く状態でレプリカを昇格させると、両方が書き込みを受け、統合できない 2 つの履歴ができます。昇格させる前に、元のプライマリが止まっているか、クライアントから切り離されていることを確かめます。元のプライマリがまだ生きているなら、ハンドオーバーを使います。
:::

プライマリが失われたら、次の手順で進めます。

1. 元のプライマリを隔離する。
2. 昇格させるレプリカを選ぶ。
3. 昇格させる。
4. 他のレプリカを新しいプライマリに向ける。
5. 元のプライマリをレプリカとして戻す。

### 1. 元のプライマリを隔離する {#failover-fence}

元のプライマリがプライマリとして戻らないようにします。状態ファイルはプライマリのままなので、サービスマネージャーが再起動すると、古い履歴のまま書き込みを受ける状態に戻ります。自動再起動を止めるか、`--standby` で起動するようにユニットを変えます。

### 2. 昇格させるレプリカを選ぶ {#failover-choose}

各レプリカの `REPLICATION STATUS` で、`replication_applied_sequence` が最も大きいものを選びます。他のレプリカを昇格させると失う書き込みが増えます。また、昇格したレプリカより先まで適用していたレプリカは、フォローするときに `diverged` で拒否されます。

### 3. 昇格させる {#failover-promote}

```bash
nvecd-cli -h 10.0.0.12 REPLICATION PROMOTE
```

```nvecd
OK REPLICATION_PROMOTED replication_history_id=4f1c9a0e7b2d4c6f8a1e3b5d7c9f0a2e first_sequence=48212
```

レプリカはリンクを止め、WAL を永続化して、最後に適用したレコードの次から新しい履歴を始めます。そのレコードより後に元のプライマリが応答した書き込みは、新しいプライマリにはありません。

`PROMOTE` は次の場合に拒否されます。

| 応答 | 条件 |
|---|---|
| `ERROR CONFLICT cannot promote: loading` | レプリカが全体同期を受け取っている間か取り込んでいる間、または同期を終えられなかった後。完全なデータセットを持っていない |
| `ERROR CONFLICT already primary` | ノードがプライマリである |
| `ERROR CONFLICT cannot change role: <reason>` | [プライマリとレプリカの構成](#%E3%83%95%E3%82%9A%E3%83%A9%E3%82%A4%E3%83%9E%E3%83%AA%E3%81%A8%E3%83%AC%E3%83%95%E3%82%9A%E3%83%AA%E3%82%AB%E3%81%AE%E6%A7%8B%E6%88%90)の `FOLLOW` の項で挙げた理由 |
| `ERROR CONFLICT cannot promote: <reason>` | WAL の同期か状態ファイルの書き込みに失敗した |

`loading` での拒否には例外があります。一度も同期しておらず履歴も持たないレプリカです。この場合、`PROMOTE` は空のデータセットで `first_sequence=1` のプライマリにします。設定を変えずに新しいノードをプライマリとして始める方法がこれです。

### 4. 他のレプリカを新しいプライマリに向ける {#failover-repoint}

残りの各レプリカで `REPLICATION FOLLOW 10.0.0.12 11019` を実行します。新しいプライマリの `first_sequence` の 1 つ前より先まで適用していたレプリカは、`ERROR CONFLICT follow refused: diverged` で拒否されます。`FOLLOW ... DISCARD` は、それらのレコードを捨てて全体同期を受けます。

### 5. 元のプライマリを戻す {#failover-rejoin}

書き込みを受けないように元のプライマリを `--standby` で起動し、新しいプライマリに向けます。

```bash
nvecd --standby /etc/nvecd/config.yaml
nvecd-cli -h 10.0.0.11 REPLICATION FOLLOW 10.0.0.12 11019
```

結果は、新しいプライマリが昇格したレコードより後に、元のプライマリが書き込みを受けていたかどうかで決まります。

| 昇格の位置より後の元のプライマリ | `FOLLOW` の結果 |
|---|---|
| 書き込みを受けておらず、新しいプライマリが次のレコードをまだ持っている | `DISCARD` なしで受け入れられ、継続する |
| 書き込みを受けておらず、次のレコードがもう無い | `DISCARD` なしで受け入れられ、全体同期（`sync=fullsync`）を受ける |
| 書き込みを受けていた | その書き込みは元のプライマリにしか無いので、`ERROR CONFLICT follow refused: diverged` で拒否される |

最後の場合は、`DISCARD` を付けてやり直します。それらの書き込みを捨てて、全体同期を受けます。

```bash
nvecd-cli -h 10.0.0.11 REPLICATION FOLLOW 10.0.0.12 11019 DISCARD
```

## 役割の切り替え中のクライアント

受けられないノードに届いた書き込みは、何も適用される前に拒否されます。拒否された書き込みは、そのまま再送できます。

| 拒否 | 条件 | HTTP |
|---|---|---|
| `READONLY Replica; writes go to the primary` | ノードがレプリカである | 503、`Retry-After: 1` |
| `READONLY Role change in progress` | このノードで `FOLLOW`、`PROMOTE`、`HANDOVER` のいずれかが実行中 | 503、`Retry-After: 1` |
| `DUMP LOAD is not allowed on a replica` | レプリカでの `DUMP LOAD` | 409 |

TCP では、拒否は `ERROR <TOKEN> <text>` で返ります。レプリケーションのコマンドで使うトークンは次のとおりです。

| トークン | 対象 |
|---|---|
| `CONFLICT` | 拒否されたコマンドや状態。別の役割の変更と衝突した場合は `ERROR CONFLICT cannot change role: <reason>` |
| `SHUTDOWN` | 役割の変更中に始まったシャットダウン |
| `ARG` | `Invalid host`、`Invalid port`、`Invalid timeout_ms` と、`cannot follow self` |
| `INTERNAL` | `cannot connect`、`handover timed out`、`handover unresolved` |

レプリカでも、読み取り、`DUMP SAVE`、`REPLICATION STATUS` は処理されます。

`READONLY Replica` で拒否した後、レプリカは接続を閉じます。TCP でも HTTP の keep-alive でも同じです。そのため、仮想 IP やプライマリに追従するプロキシの後ろにいるクライアントは、次の接続で新しいプライマリに届きます。Unix ソケットを使うクライアントは同じノードに接続し直します。そのノードはレプリカのままなので、運用者が向け先を変えるまで拒否され続けます。

C++ と C のクライアントが再試行するのは、`READONLY` クラスの拒否だけです。レプリカ、役割の変更、lock モードのスナップショットがこれに当たります。再試行するのは、クライアント設定の `readonly_retry_ms` が 0 より大きいときです。既定は 0 で、拒否をすぐ返します。再試行は次のように進みます。

1. クライアントが切断します。
2. 50 ms から始めて 500 ms まで倍にしていく間隔で待ちます。
3. 接続し直し、直前の `AUTH` と `DEBUG ON` を繰り返します。
4. コマンドを再送します。

`LOADING`、`PERSISTENCE` とそのほかの拒否は、すぐ返します。期限を過ぎると、呼び出しは `ErrorCode::kReadOnly`（C API では `NVECDCLIENT_ERR_READ_ONLY`）で失敗します。メッセージはサーバーの文面に ` (retried for <n> ms)` を続けたものです。`<n>` は経過時間をミリ秒の整数で表した値です。[クライアントライブラリ](/ja/docs/client-library)を参照してください。

## 監視

`REPLICATION STATUS`（TCP）と `GET /replication/status`（HTTP）は、ノードのレプリケーションの状態を報告します。`INFO` の `# Replication` セクションにも同じキーが載ります。

```nvecd
OK REPLICATION_STATUS

# Replication
role: replica
replication_history_id: 4f1c9a0e7b2d4c6f8a1e3b5d7c9f0a2e
wal_sequence: 48230
wal_durable_sequence: 48230
replication_source: 10.0.0.11:11019
replication_link_state: streaming
replication_applied_sequence: 48230
replication_lag_records: 0
replication_lag_ms: 0
replication_replicas: 0
replication_config_mismatch: 0
replication_records_skipped: 0
replication_full_syncs: 1
replication_connections_refused_limit: 0
replication_connections_refused_acl: 0
replication_handshakes_refused: 0
replication_handover_state: none
replication_last_handover_result: 
END
```

| キー | 意味 |
|---|---|
| `role` | `primary` か `replica` |
| `replication_history_id` | 現在の履歴。16 進 32 文字。WAL だけのプライマリが状態をメモリ上に持っている間は空 |
| `replication_source` | レプリカがフォローしているプライマリ。`host:port` |
| `replication_link_state` | レプリカのリンク。[リンクが失敗したとき](#%E3%83%AA%E3%83%B3%E3%82%AF%E3%81%8B%E3%82%99%E5%A4%B1%E6%95%97%E3%81%97%E3%81%9F%E3%81%A8%E3%81%8D)を参照。プライマリでは `none` |
| `replication_applied_sequence` | レプリカが最後に適用したレコード |
| `replication_lag_records` | プライマリが永続化したが、このレプリカがまだ適用していないレコードの数 |
| `replication_lag_ms` | プライマリが報告した永続化済みのレコードをこのレプリカが最後にすべて持っていた時点からのミリ秒。追いついて流れている間は 0 |
| `replication_replicas` | このプライマリに接続しているレプリカの数 |
| `replication_config_mismatch` | 接続中の相手とイベント設定が異なる間は 1 |
| `replication_records_skipped` | 起動時の再生がレコードを飛ばすのと同じ理由で飛ばした、複製されたレコードの数 |
| `replication_full_syncs` | プロセスの起動以降に受けた（レプリカ）か、送った（プライマリ）全体同期の数。ハンドオーバーでは増えない |
| `replication_connections_refused_limit` | 16 の接続枠が埋まっていたため、レプリケーションのリスナーが受け付けの時点でコード `capacity` で拒否した接続の数 |
| `replication_connections_refused_acl` | `network.allow_cidrs` が接続元を許可しないため、レプリケーションのリスナーが受け付けの時点でコード `acl` で拒否した接続の数 |
| `replication_handshakes_refused` | 相手の hello を読んだあと、レプリケーションのリスナーが `refuse` フレームで断ったハンドシェイクの数。`acl` と `capacity` 以外のすべての拒否のコードが対象（下の拒否のコードを参照）。受け付けの時点で拒否した接続はここに数えない |
| `replication_handover_state` | `none`、`in_progress`、`unresolved` のいずれか |
| `replication_last_handover_result` | このノードでの最後の `HANDOVER`。一度も実行していなければ空 |

プライマリは、接続中のレプリカごとに 1 行を足します。

```nvecd
replica0: addr=10.0.0.12:11019,state=streaming,acked_sequence=48230,lag_records=0,lag_ms=0
```

`addr` は、レプリカのアドレスと、そのレプリカ自身のレプリケーション用リスナーのポートです。リスナーが無ければポートは `0` です。`state` は、全体同期を送っている間は `syncing`、レコードが流れ始めると `streaming` です。プライマリが新しいスナップショットを取るのを待っているレプリカは、まだ一覧に載らず、`replication_replicas` にも数えられません。

遅延は各ノード自身の単調時計で測り、ノード間で時計を比べることはありません。レプリカの `replication_lag_ms` はリンクが切れている間も増え続けます。そのため、どれだけ遅れているかだけでなく、どれだけの間遅れているかも示します。プライマリでは、各レプリカの `lag_ms` は、そのレプリカが永続化済みのレコードをすべて確認応答した最後の時点から数えます。

`/metrics` エンドポイントは、同じ状態を `nvecd_replication_role`（1 = プライマリ）、`nvecd_replication_link_up`（streaming の間は 1）、`nvecd_replication_lag_records`、`nvecd_replication_lag_seconds`、`nvecd_replication_applied_sequence`、`nvecd_replication_replicas`、`nvecd_replication_config_mismatch`、`nvecd_replication_handover_unresolved`、`nvecd_replication_records_skipped_total`、`nvecd_replication_full_syncs_total`、`nvecd_replication_connections_refused_limit_total`、`nvecd_replication_connections_refused_acl_total`、`nvecd_replication_handshakes_refused_total` として出し、あわせて `nvecd_wal_sequence` と `nvecd_wal_durable_sequence` も出します。[HTTP API](/ja/docs/http-api) を参照してください。

振り分けには 2 つのヘルスエンドポイントを使います。

| エンドポイント | 200 | 503 |
|---|---|---|
| `GET /health/primary` | 書き込みを受けているノード | それ以外のノード。`reason` に `replica`、`role_change_in_progress`、`durability_failed` のいずれかが入る |
| `GET /health/ready` | ノードが `loading` でない間。データを持つレプリカは、全体同期の転送中も 200 を返し、取り込みが始まるまで以前のデータを返す | ノードが `loading` の間。全体同期を取り込んでいるレプリカも含む |

書き込み用の仮想 IP やロードバランサーは `GET /health/primary` に向けます。

### イベント設定は一致させる

複製されたイベントのレコードは、レプリカ自身の `events` 設定で適用されます。ノード間でこの設定が異なると、同じレコードから異なる共起スコアができます。

ノードは、レコードの適用結果を変える設定の指紋を比べます。

- `context_buffer_size`、`max_contexts`、`retract_on_evict`
- `max_neighbors_per_item`、`min_support`
- `temporal_cooccurrence`、`temporal_half_life_sec`
- `negative_signals`、`negative_weight`

指紋は、ビルドがイベントに適用する規則も含みます。状態とコンテキストが場所を空ける順序、スコア 0 のイベントが場所を空けさせないこと、状態より古い `SET` や `DEL` が何も変えないことです。違う規則を適用する 2 つのビルドは、不一致を報告します。

違いがあってもレプリケーションは止まりません。両方のノードが `replication_config_mismatch` をログに出し、`replication_config_mismatch: 1` と報告します。この値は次のときに消えます。

| ノード | 消えるとき |
|---|---|
| プライマリ | そのレプリカが切断したとき |
| レプリカ | 再接続で設定が一致したとき、またはフォローをやめたとき |

指紋が違う間に適用したレコードによって、コンテキストの中身が両側で食い違うことがあります。そのようなレプリカは、次の手順で同期し直します。

1. レプリカを止めます。
2. `replication.state` を含む `wal.dir` と、`snapshot.dir` を空にします。
3. `--standby` を付けて起動します。状態ファイルがないと役割は再び `initial_role` で決まるので、`--standby` で空のノードが書き込みを受けないようにします。
4. そのノードで `REPLICATION FOLLOW <host> <port>` を実行します。データも履歴も持たないノードは全体同期を受け、応答に `sync=fullsync` が出ます。

## リンクが失敗したとき

レプリカの `replication_link_state` は次のいずれかです。

| 状態 | 意味 | レプリカが次にすること |
|---|---|---|
| `connecting` | 接続先へ接続している | ハンドシェイク |
| `syncing` | 全体同期を受け取り、取り込んでいる | 取り込んだら流し始める |
| `streaming` | レコードを適用している | — |
| `disconnected` | 接続が切れたか、開けなかった | 1 秒後に接続し直す。間隔は 30 秒まで延びる |
| `refused_<code>` | プライマリがハンドシェイクを拒否した。または受け付け時に接続を拒否した（`acl`、`capacity`） | 同じ間隔で接続し直し、原因が直るまで拒否され続ける |
| `failed_snapshot_verify` | 受け取った全体同期のスナップショットが整合性検査に通らなかった | 捨てて、30 秒後に新しい全体同期を求める |
| `failed_snapshot_load` | 検証済みのスナップショットを取り込めなかった | データを持たず `loading` のまま、30 秒後に新しい全体同期を求める |
| `failed_durability` | 自分の WAL か状態ファイルに書けなかったか、レコードを適用できなかった | リンクを止め、再起動まで書き込みを拒否する。[永続化](/ja/docs/persistence)を参照 |
| `none` | 接続先が無い。プライマリか、`--standby` で起動したレプリカ | — |

拒否のコードは次のとおりです。

| コード | 意味 |
|---|---|
| `auth` | `replication.password` が違う |
| `not_primary` | 接続先自身がレプリカ |
| `busy` | 接続先が役割を変えている途中 |
| `version` | 2 つのビルドに共通する WAL・スナップショット・プロトコルのバージョンが無い |
| `dimension` | [履歴と DISCARD](#履歴と-discard) を参照 |
| `unknown_history` | [履歴と DISCARD](#履歴と-discard) を参照 |
| `diverged` | [履歴と DISCARD](#履歴と-discard) を参照 |
| `self` | アドレスがレプリカ自身のリスナー。`FOLLOW` では `ERROR ARG cannot follow self` として報告する |
| `malformed` | プライマリがレプリカのハンドシェイクを解読できなかった |
| `acl` | レプリカのアドレスが、プライマリの `network.allow_cidrs` の外にある |
| `capacity` | プライマリの接続の枠を使い切った |

プライマリのレプリケーションリスナーは、`acl` と `capacity` を接続の受け付け時に、待たずに 1 度だけ送ってから接続を閉じます。レプリカは失敗を報告する前にそのフレームを読むため、状態は `refused_acl` または `refused_capacity` になります。フレームを読む前にプライマリが接続を閉じた場合は、拒否ではなく接続の失敗（`disconnected`）として表れます。

最後の全体同期を終えられなかったレプリカは、再起動後に `loading` で始まり、途中のデータを捨てて、最初から同期し直します。

## セキュリティ

`replication.password` はノードごとに 1 つの値で、両方の向きに使います。

- プライマリとしては、空でない限り、接続してくるレプリカにこの値を求めます。
- レプリカとしては、フォローするプライマリにこの値を送ります。

組になるすべてのノードに同じ値を設定します。環境変数 `NVECD_REPLICATION_PASSWORD` はファイルの値を上書きするため、パスワードを設定ファイルに書かずに済みます。変数が未設定または空のときは、ファイルの値のままです。ログに出力されるのは変数の名前だけで、値は出力されません。

::: warning レプリケーションは暗号化されない
パスワードとすべてのレコードは平文で流れます。レプリケーション用ポートに TLS はありません。プライベートネットワークの中か、トンネルの中に置きます。
:::

レプリケーションのリスナーは、クライアント用ポートと同じ `network.allow_cidrs` で接続元を許可し、一覧が空なら何も許可しません。`network.monitoring_allow_cidrs` は適用されません。

- 一覧に無い接続元には、コード `acl` の `refuse` フレームを待たずに 1 度だけ送ってから閉じます。この拒否は `connection_rejected_acl` としてログに出ます（拒否をどの頻度でログに出すかは [性能](/ja/docs/performance#info) を参照してください）。
- 接続の枠を超えた接続元には、同じ方法で `capacity` を送ります。
- リスナーは、クライアントの接続数の上限とは別に、最大 16 接続（`capacity` が報告する枠）を受け付けます。
- `replication.timeout_ms` の間にハンドシェイクを送らない接続元は切断します。

受け付けの時点での 2 種類の拒否は、`replication_connections_refused_acl` と `replication_connections_refused_limit` に数えます。相手の hello を読んだあとに断ったハンドシェイクは、`replication_handshakes_refused` に数えます。

`REPLICATION FOLLOW`、`PROMOTE`、`HANDOVER` は管理コマンドです。`security.requirepass` を設定していると、TCP では `AUTH`、HTTP では認証情報が要ります。`REPLICATION STATUS` は読み取りコマンドです。

## HTTP

| ルート | ボディ | 応答 |
|---|---|---|
| `GET /replication/status` | — | 状態のキーを JSON で返し、`{addr, state, acked_sequence, lag_records, lag_ms}` の配列 `replicas` を含む |
| `POST /replication/follow` | `{"host": "...", "port": 11019, "discard": false}` | `{"source":{"host":"10.0.0.11","port":11019},"status":"ok","sync":"continue"}` |
| `POST /replication/promote` | `{"force": false}` か空 | `{"first_sequence":48212,"replication_history_id":"4f1c9a0e7b2d4c6f8a1e3b5d7c9f0a2e","status":"ok"}` |
| `POST /replication/handover` | `{"host": "...", "port": 11019, "timeout_ms": 5000}` | `{"final_sequence":48230,"follow_blocked":false,"primary":{"host":"10.0.0.12","port":11019},"status":"ok"}` |

`sync` は `continue` か `fullsync` です。`follow_blocked` はハンドオーバーの応答に必ず含まれ、このノードが新しいプライマリのバージョンをフォローできないときに `true` になります。

`GET /replication/status` は `"status":"ok"` と、`GET /info` の `replication` と同じキーを返し、レプリケーションの無いノードでも `200` を返します。

```json
{"replicas":[{"acked_sequence":48230,"addr":"10.0.0.12:11019","lag_ms":0,"lag_records":0,"state":"streaming"}],"replication_applied_sequence":0,"replication_config_mismatch":false,"replication_connections_refused_acl":0,"replication_connections_refused_limit":0,"replication_full_syncs":0,"replication_handover_state":"none","replication_handshakes_refused":0,"replication_history_id":"4f1c9a0e7b2d4c6f8a1e3b5d7c9f0a2e","replication_lag_ms":0,"replication_lag_records":0,"replication_last_handover_result":"","replication_link_state":"none","replication_records_skipped":0,"replication_replicas":1,"replication_source":"","role":"primary","status":"ok","wal_durable_sequence":48230,"wal_sequence":48230}
```

エラーは、TCP と同じ文言で `{"code":"<TOKEN>","error":"<text>"}` を返します。

| HTTP ステータス | トークン | 対象 |
|---|---|---|
| 409 | `CONFLICT` | 拒否と不正な状態。follow、promote、handover での `replication is not enabled` を含む |
| 502 | `INTERNAL` | `cannot connect` |
| 400 | `ARG` | `cannot follow self` と不正な引数 |
| 504 | `INTERNAL` | `handover timed out` と `handover unresolved` |

不正な引数のエラーには、JSON のメンバーが書かれたとおりの値が入ります。文字列のポート `"80"` は `Invalid port: "80" (must be 1 to 65535)` になります。[HTTP API](/ja/docs/http-api) を参照してください。

## 制約と対象外のこと

| 制約 | 内容 |
|---|---|
| プライマリは 1 台 | すべての書き込みはプライマリへ送ります。マルチプライマリのモードも、競合の解決もありません |
| 非同期のみ | 同期モードはありません |
| 自動フェイルオーバーは無い | nvecd はプライマリを選出せず、障害も検知しません。昇格は運用者のコマンドで行います。[計画外のフェイルオーバー](#%E8%A8%88%E7%94%BB%E5%A4%96%E3%81%AE%E3%83%95%E3%82%A7%E3%82%A4%E3%83%AB%E3%82%AA%E3%83%BC%E3%83%8F%E3%82%99%E3%83%BC)を参照してください |
| 多段のレプリケーションは無い | レプリカがフォローするのはプライマリで、別のレプリカではありません |
| ハンドオーバーの移行先は IPv4 | `HANDOVER` は移行先を IPv4 アドレスで照合します |
| 暗号化は無い | [セキュリティ](#セキュリティ)を参照してください |
| メモリの上限はノードごと | `memory.limit_mb` は、設定したノードでデータを増やす書き込みを拒否します。レプリカは自分の上限にかかわらず複製されたレコードを適用するので、レプリカにはプライマリ以上のメモリを用意します。書き込みを拒否しているプライマリは `NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` を返します。[性能](/ja/docs/performance#%E3%83%A1%E3%83%A2%E3%83%AA%E3%81%AE%E3%82%B5%E3%82%A4%E3%82%B7%E3%82%99%E3%83%B3%E3%82%AF%E3%82%99)を参照してください |

## 関連ページ

- [永続化](/ja/docs/persistence) - レプリケーションが土台にするスナップショット、先行書き込みログ、再起動時の復旧
- [設定](/ja/docs/configuration) - レプリケーション、WAL、ネットワークの設定
- [HTTP API](/ja/docs/http-api) - レプリケーションのルートとメトリクスのエンドポイント
- [クライアントライブラリ](/ja/docs/client-library) - 役割の切り替え中に C++ と C のクライアントが行う再試行
