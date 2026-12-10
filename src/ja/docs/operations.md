---
title: nvecd の運用 - 実行時設定・ヘルスチェック・監視
description: 稼働中の nvecd を運用するための手引きです。実行時変数、死活・準備完了・書き込み先の各プローブ、アクセス制御、メモリ上限、スナップショットによるバックアップ、停止手順を扱います。
---

# 運用

nvecd サーバーを運用する人に向けたページです。稼働中のサーバーに対する作業として、設定の変更、トラフィックの切り替え、アクセス制限、監視、バックアップ、停止を扱います。各節から詳細なリファレンスへリンクしています。

## 設定ファイルと実行時の変更

nvecd は起動時に設定ファイルを 1 つ読み込みます。稼働中に変更できる変数は 8 個です。それ以外のキーは起動時にしか読まれません。変更するには、ファイルを編集して検証し、プロセスを再起動します。設定を再読み込みするシグナルはありません。

実行時の変更は設定ファイルに書き戻されないため、再起動するとファイルの値に戻ります。恒久的な変更はファイルにも反映してください。

再起動の前に、設定ファイルを検証します。

```bash
nvecd -t -c /etc/nvecd/config.yaml
```

ファイルの読み込みと検証に成功すると、終了ステータスは 0 です。出力は `Configuration file is valid` に続いて、`CONFIG SHOW` と同じ形式の設定が並びます。秘密の値は `***` と表示されます。読み込みか検証に失敗すると、終了ステータスは 1 です。

クライアント接続からは `CONFIG VERIFY <filepath>` で同じ検証を実行できます。このコマンドはファイルを適用しません。

## 既存のデータを取り込む

新しく nvecd を立ち上げるときは、アプリケーションがすでに持っているデータから始めることがほとんどです。過去の注文や閲覧の記録と、商品カタログや文書コーパスの埋め込みです。どちらも通常の書き込みコマンドで取り込みます。専用の取り込み形式はありません。

### 過去のイベント

過去のユーザーの行動（閲覧・購入・クリックなど）は、それぞれ元の時刻を `timestamp=` に入れた `EVENT` として送ります。タイムスタンプは、コンテキストの中でどの状態（アイテムのスコア）が新しいか、`REC` がどのシードを優先するか、`temporal_cooccurrence` が各ペアをどう重みづけるかを決めます。`timestamp=` を付けないと、イベントには取り込んだ時刻が入り、履歴全体が同じ一瞬の出来事に見えてしまいます。

```bash
nvecd-cli -p 11017 EVENT user_1042 SET camera 100 timestamp=1764547200
nvecd-cli -p 11017 EVENT user_1042 SET lens 100 timestamp=1764633600
```

- 各コンテキストのイベントは古い順に送ります。コンテキストが上限（`events.context_buffer_size`、既定 50）に達すると、変更がいちばん古い状態から落ちます。新しい履歴を残すには、それが最後に届く必要があります。
- `ADD` をすべて再生するより、コンテキストとアイテムの組ごとに、履歴を合計したスコアを持つ `SET` を 1 つ送るほうを勧めます。同じコンテキスト・アイテム・スコアの `ADD` が 2 つあり、タイムスタンプの差が `events.dedup_window_sec`（既定 60）以内なら、1 回としか数えられません。また、`SET` と `DEL` だけの取り込みは、途中で止まっても最初から流し直せます。何も二重に数えられない条件は [何も変えないイベント](/ja/docs/events-and-co-occurrence#何も変えないイベント) にあります。
- 減衰のスケジューラーはタイムスタンプを読みません。取り込んだペアはすべて満額の重みで入り、書き込まれた時点から古くなり始めます。そのため、昨年の購入も昨日の購入と同じだけ効きます。履歴を古さで重みづけたいときは、直近の期間だけを取り込むか、古いイベントのスコアを下げてから送ります。

### 既存のベクトル

ベクトルは `VECSET <id> <f1> ... <fN>` で 1 本ずつ送り、クエリで絞り込みに使うメタデータは `METASET` で送ります。最初に書き込んだベクトルの長さが、そのサーバーの次元になります。nvecd は渡されたベクトルを保存するだけで、ベクトルを計算することはありません。

### 大量の書き込みを送る

| 経路 | まとめ方 | 注意点 |
|---|---|---|
| TCP | パイプライン。応答を読む前に複数のコマンドを書き込めます。サーバーは順番どおりに応答します | 大量の取り込みではいちばん速い経路です。書き込みながら応答も読み続けてください。全部を書き終えてから読むクライアントは、接続ごとの 16 MiB の応答バッファを使い切り、サーバーに接続を切られます |
| HTTP `POST /events` | 1 リクエストに最大 1000 件のイベント | 要素ごとに適用され、WAL にも要素ごとに記録されます。応答には `accepted`、`rejected` と、要素ごとの結果が入ります。[`POST /events`](/ja/docs/http-api#post-events) を参照してください |
| HTTP `POST /vecset` | 1 リクエストに 1 本 | ベクトルをまとめて送るルートはありません |
| `nvecd-cli` | まとめません。標準入力から 1 行ずつコマンドを読み、送って応答を待ちます | `nvecd-cli -p 11017 < load.txt`。拒否された行は標準エラーに出力され、処理はそのまま続きます。拒否された件数は終了ステータスに反映されません |

応答はすべて確認してください。拒否された書き込みにはエラーが返り、取り込みはそのまま次へ進みます。`memory.limit_mb` に達している間は、`EVENT ADD`、`EVENT SET`、`VECSET`、`METASET` が `NOMEMORY` で拒否されます（[メモリ上限](#メモリ上限)）。

### 取り込みのあと

WAL が有効なら、取り込んだ書き込みはすべてログのレコードにもなります。取り込みが終わったら `DUMP SAVE` でスナップショットを取ってください。再起動時に取り込み全体を再生せず、1 つのファイルを読むだけで済みます（[ローテーションと切り詰め](/ja/docs/persistence#ローテーションと切り詰め)）。届いたデータは、まず `INFO` の `contexts` と `total_events` で確かめられます。

## 実行時変数

`SHOW VARIABLES` は、すべての変数を値と変更可否つきで一覧します。`GET` は変数を 1 つ読み、`SET` は 1 つ書き換えます。`SET` は書き込みコマンドなので、`security.requirepass` を設定している場合は `AUTH` が必要です。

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

> SET logging.level debug
OK SET
```

| 変更できる変数 | 変更の効果 |
| --- | --- |
| `logging.level` | 次のログレコードから反映されます |
| `logging.json` | レコードの形式が切り替わります |
| `cache.enabled` | クエリキャッシュを有効または無効にします。`CACHE ENABLE` と `CACHE DISABLE` も同じ変数を設定します |
| `cache.min_query_cost_ms` | キャッシュする検索の下限コストが変わります |
| `cache.ttl_sec` | エントリの有効期間が変わります |
| `replication.wal_retain_mb` | 再接続するレプリカのために保持する先行書き込みログ（WAL）の量が変わります |
| `replication.max_lag_mb` | レプリカが切断されるまでに許される遅延量が変わります |
| `memory.limit_mb` | メモリ上限が変わります。0 で無効になります |

ほかの変数は読み取れますが、書き込みは拒否されます。

```nvecd
> SET vectors.index_presize_dimension 8
ERROR ARG Variable 'vectors.index_presize_dimension' is immutable (requires restart)
```

受け付ける値の表記と範囲は[設定](/ja/docs/configuration#実行中に設定を変更する)にあります。

## 起動と終了ステータス

| 終了ステータス | 原因 |
| --- | --- |
| 0 | `--help`、`--version`、または有効なファイルに対する `-t` の実行 |
| 1 | サーバーの起動中に起きた失敗。標準エラーに `Error: <message>` と出力されます。読み込みか検証に失敗したファイルに対する `-t` の実行も 1 です |
| 2 | 使い方の誤り（未知のオプション、パスの欠落、2 つ目の設定ファイル）。`nvecd: <reason> (see nvecd --help)` と出力されます |

リスナーは最後に開きます。スナップショットの読み込みと先行書き込みログ（WAL）のリプレイは、サーバーが接続を受け付ける前に終わります。そのため、応答するポートは復旧済みのデータをすでに提供しています。この時点でログに `server_started` が出力されます。

同梱の systemd ユニットは `Restart=on-failure` と `RestartSec=5` を設定しています。0 以外のステータスで終了したサーバーは、原因が設定エラーであっても 5 秒後に再び起動されます。`systemctl restart` の前に `nvecd -t` を実行してください。サービスが再起動を繰り返すときは `journalctl -u nvecd` を確認します。

設定ファイルを指定せずに起動したサーバーは、組み込みのデフォルト値で動作し、ローカルのクライアントだけを受け付けます。

## 死活、準備完了、書き込み先の判定

HTTP API は 5 つのプローブを提供します。どれもパスワードを必要とせず、コマンドとして集計されません。利用するには `api.http.enabled: true` が必要です。

<DocDiagram name="health-endpoints" alt="プロセスの監視役は GET /health/live を確認し、プロセスが動いている間は 200 が返ります。読み取り用のロードバランサーは GET /health/ready を確認し、準備完了なら 200、スナップショットの読み込み中は reason が loading の 503 が返ります。書き込み用のロードバランサーや仮想 IP は GET /health/primary を確認し、書き込みを受け付けるノードだけが 200 を返し、それ以外は reason が replica、role_change_in_progress、durability_failed のいずれかの 503 を返します。5 つのプローブと /metrics が、network.monitoring_allow_cidrs で許可される 6 つのルートです。" />

| プローブ | 応答 | 用途 |
| --- | --- | --- |
| `GET /health` | タイムスタンプつきの `200` | 到達できるかどうかの確認 |
| `GET /health/live` | プロセスが動いている間は `200` | 停止したプロセスの再起動 |
| `GET /health/ready` | 準備完了なら `200`。スナップショットの読み込み中は `"reason":"loading"` つきの `503` | 読み取りトラフィックからのノードの切り離し |
| `GET /health/detail` | 常に `200`。最上位の `status` は `healthy`、スナップショットの読み込み中は `degraded` | ダッシュボードに出すコンポーネント別の件数 |
| `GET /health/primary` | 書き込みを受け付けるノードでは `200`。それ以外は reason が `replica`、`role_change_in_progress`、`durability_failed` のいずれかの `503` | レプリカ構成での書き込み先の振り分け |

```bash
curl -fsS http://127.0.0.1:8080/health/live
curl -fsS http://127.0.0.1:8080/health/ready
curl -fsS http://127.0.0.1:8080/health/primary
```

スナップショットの読み込み中になるのは、`DUMP LOAD` の実行中と、レプリカが全体同期を取り込んでいる間です。起動時の復旧はこの期間に含まれません。復旧が終わるまでリスナーが開かないためです。復旧中のプローブはポートにつながらないので、liveness プローブには、手元のデータでの復旧時間より長い猶予期間を与えてください。コンテナイメージの猶予は 5 分です（[Docker デプロイ](/ja/docs/docker-deployment#health-check)を参照）。

メモリ上限に達したノードや、lock モードで保存中のノードも、`/health/primary` には `200` を返します。データを増やす書き込みは拒否しますが、書き込みを受け付けられるノードはそのノードだけです。

::: warning プローブも接続数の上限に数えられます
プローブの接続は、ほかの接続と同じく `performance.max_connections` に数えられます。上限に達している間はプローブに `503` が返るため、監視用の接続を含めて `max_connections` を見積もってください。
:::

HTTP を使わない構成では、同じ状態を TCP で確認します。読み込み中に届いたコマンドは `ERROR LOADING Snapshot load in progress` で拒否されます。ロールは `REPLICATION STATUS` で確認できます。

## アクセス制御

サーバーに到達できる相手は、3 つの設定で決まります。それぞれの詳細は[設定](/ja/docs/configuration)にあります。

| 設定 | デフォルト | 制限する対象 |
| --- | --- | --- |
| `network.allow_cidrs` | `["127.0.0.1/32"]` | TCP リスナー、HTTP API、レプリケーションリスナーに接続できる送信元アドレス。空のリストを明示すると、すべてのアドレスを拒否します |
| `network.monitoring_allow_cidrs` | `[]` | 5 つのプローブと `GET /metrics` だけに接続できる送信元アドレス |
| `security.requirepass` | `""`（認証なし） | 書き込みコマンドと管理コマンド。TCP では `AUTH`、HTTP では `Authorization: Bearer <password>` か `Basic` 認証で通ります |

アドレスの検査は、リストが許可しないアドレスをすべて拒否します。リストに書けるのは IPv4 の範囲だけで、IPv6 で接続したクライアントはどれにも一致しません。バインドアドレスの `api.tcp.bind`、`api.http.bind`、`replication.listen.bind` に書けるのも IPv4 のアドレスだけで、`0.0.0.0` はすべてのインターフェースで待ち受けます。空の値、`localhost` のようなホスト名、IPv6 アドレスを書くと、設定の読み込みが失敗します。Unix ソケットにはこの検査は適用されません。ループバック以外のクライアントを受け付けるには、次の両方が必要です。

- `allow_cidrs` にそのクライアントのアドレス範囲を追加します。
- `api.tcp.bind` と `api.http.bind` を、そのクライアントから到達できるアドレスにします。

パスワードが制限するのは変更で、読み取りは制限しません。`requirepass` を設定しても、読み取りコマンドとプローブは開いたままです。`SIM`、`SIMV`、`REC`、`TOP`、`CTXGET`、`INFO`、`CONFIG SHOW` などの読み取りコマンドは `AUTH` なしで応答します。信頼できないネットワークからデータを読まれないようにするのは、アドレスのリストの役目です。

パスワードは、ファイルに書かずに環境変数で渡せます。起動ログには変数名だけが記録され、値は記録されません。

| 環境変数 | 上書きする設定 |
| --- | --- |
| `NVECD_SECURITY_REQUIREPASS` | `security.requirepass` |
| `NVECD_REPLICATION_PASSWORD` | `replication.password` |

::: warning どのポートにも TLS はありません
TCP プロトコル、HTTP API、レプリケーションストリームは、パスワードを含めて平文で流れます。すべてのポートをプライベートネットワーク内に置くか、TLS を終端するプロキシやトンネルを前段に置いてください。
:::

`api.rate_limiting` は、クライアントのアドレスごとにトークンバケットを設け、TCP と HTTP のリクエストに適用します。デフォルトでは無効です。

| 接続 | 上限を超えたリクエスト |
| --- | --- |
| HTTP | `429` が返ります |
| TCP | `ERROR RATELIMIT Rate limit exceeded` が返ります。接続は開いたままです |
| Unix ソケット | レート制限はかかりません |

## 監視

TCP の `INFO` と HTTP の `GET /info` は同じカウンターを返します。`GET /metrics` は同じ値を Prometheus のテキスト形式で提供します。

```bash
nvecd-cli INFO
curl http://localhost:8080/metrics
```

検索やデータの読み取りを許可しない監視ホストは、`network.monitoring_allow_cidrs` に追加します。

```yaml
network:
  allow_cidrs:
    - "10.0.1.0/24"
  monitoring_allow_cidrs:
    - "10.0.9.5/32"
```

| 確認したいこと | `INFO` のキー | メトリクス |
| --- | --- | --- |
| エラー率が上がっていないか | `total_commands_processed` に対する `failed_commands` | `nvecd_commands_failed_total`、`nvecd_commands_total` |
| 接続が拒否されていないか | `connections_refused_limit`、`connections_refused_acl`、`connections_refused_per_ip` | `nvecd_connections_refused_limit_total`、`nvecd_connections_refused_acl_total`、`nvecd_connections_refused_per_ip_total` |
| リクエストがワーカーを待っていないか | `busy_workers`、`queued_connections`、`requests_refused_busy` | `nvecd_busy_workers`、`nvecd_queued_connections`、`nvecd_requests_refused_busy_total` |
| データのどの部分が増えているか | `events_bytes`、`vectors_bytes`、`cooccurrence_bytes`、`metadata_bytes`（合計が `used_memory_bytes`）。`vectors`、`contexts`、`metadata_items` | `nvecd_memory_bytes`、`nvecd_vectors`、`nvecd_contexts`、`nvecd_metadata_items` |
| メモリ上限で書き込みが拒否されていないか | `memory_limited` | `nvecd_memory_limited` |
| キャッシュがメモリに見合う効果を出しているか | `cache_hit_rate`、`cache_memory_bytes` | `nvecd_cache_hit_ratio`、`nvecd_cache_memory_bytes` |
| 直近のスナップショットは成功したか、サイズはどれだけか | `snapshot_last_size_bytes`、`snapshot_last_duration_ms` | `nvecd_snapshot_last_size_bytes`、`nvecd_snapshot_last_duration_seconds` |
| レプリカはどれだけ遅れているか | `replication_lag_records`、`replication_lag_ms`、`replication_link_state` | `nvecd_replication_lag_records`、`nvecd_replication_lag_seconds`、`nvecd_replication_link_up` |

| 増えているカウンター | 意味 |
| --- | --- |
| `connections_refused_limit` | 負荷に対して `performance.max_connections` が小さすぎます |
| `connections_refused_acl` | 許可リストにないアドレスから接続が来ています |
| `requests_refused_busy` | 負荷に対して `performance.thread_pool_size` が小さすぎます |

各カウンターの意味は[パフォーマンス](/ja/docs/performance#info)に、すべてのメトリクスと `INFO` のキーの対応は [HTTP API](/ja/docs/http-api#メトリクス) にあります。

拒否のログ出力には間引きがあります。リスナーは拒否の種類ごとに、1 アドレスにつき 60 秒に 1 回までしかログを書きません。1 つの期間でログに出すアドレスも 10 個までです。カウンターは正確な値を保つため、アラートはカウンターに設定し、ログの行はアドレスの特定に使ってください。

## メモリ上限

`memory.limit_mb`（デフォルトは 0 で無効）は、プロセスの常駐メモリ（RSS）に上限を設けます。サーバーは自身の RSS を 1 秒に 1 回測ります。RSS が上限以上になってから上限の 95% 以下に下がるまでの間、リクエストは次のように扱われます。

| リクエスト | 上限に達している間 |
| --- | --- |
| データを増やす書き込み（`EVENT ADD`、`EVENT SET`、`VECSET`、`METASET`） | `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb`（HTTP では `507`）で拒否されます |
| 削除、読み取り、スナップショット | 処理されます |
| レプリカに届いたレプリケーションのレコード | レプリカ自身の上限にかかわらず適用されます |

```nvecd
> SET memory.limit_mb 24576
OK SET
```

検査は 1 秒ごとの測定なので、直前の 1 秒間の書き込みで RSS が上限を超えることがあります。上限は、マシンがプロセスに割り当てられるメモリより低く設定してください。

データを削除しても、常駐メモリはアロケーターがシステムに返した分しか減りません。制限状態から確実に抜ける方法は、上限を引き上げることです。

書き込みの多いサーバーでは、スナップショットもモードに応じてメモリを使います。

| スナップショットのモード | メモリのコスト | 保存中の書き込み |
| --- | --- | --- |
| fork | 子プロセスの実行中に書き込みで変更されたページがすべてコピーされます。その分の余裕を残してください | 処理されます |
| `lock` | コピーオンライトのコストはありません | 保存の間は拒否されます |

## バックアップ

バックアップとして保管するものは、完了したスナップショットファイルです。スナップショットは単体で完結したイメージで、整合性をオフラインで検証できます。WAL はバックアップになりません。WAL はスナップショットのたびに切り詰められ、直近のスナップショット以降の区間しか記録していません。

`snapshot.interval_sec`（デフォルトは 0 で無効）を設定すると、その間隔ごとに fork スナップショットが `auto_YYYYMMDD_HHMMSS.nvec` という名前で作成されます。`snapshot.retain`（デフォルトは 3）は、そのうち保持する数の上限です。保持数の管理は `auto_*.nvec` だけを対象にします。`DUMP SAVE` で別の名前をつけて書いたファイルは削除されません。

名前をつけたバックアップを取り、ホストの外へコピーする手順は次のとおりです。

1. `nvecd-cli DUMP SAVE backup.nvec` を実行します。`fork` モードでは、応答の `OK DUMP_SAVE_STARTED <path>` は保存の開始を表し、完了を表しません。
2. `nvecd-cli DUMP STATUS` が、そのパスについて `status: completed` を返すまで繰り返し確認します。`failed` の場合は `error` に理由が入ります。
3. `nvecd-cli DUMP VERIFY backup.nvec` を実行してから、ファイルを `snapshot.dir` の外へコピーします。

コピーするのはスナップショットファイルだけです。隣にある `.walseq` サイドカーは、書き出したマシンの WAL に結びついています。

スナップショットの操作は、同時に 1 つしか実行されません。別の操作の実行中に届いた `DUMP SAVE` や `DUMP LOAD` は、待たされずに `ERROR SNAPSHOT_BUSY Another snapshot is already in progress` で拒否されます。

::: warning スナップショットなしで WAL を有効にするとディスクが埋まります
WAL の領域が回収されるのは、スナップショットが完了したときと、レプリカがフル同期を受けたときだけです。WAL を有効にしてスナップショットを一度も取らない構成では、セグメントが際限なく増えます。`wal.enabled` を true にするときは、`snapshot.interval_sec` も設定してください。0 のままだと、サーバーは起動時に警告 `wal_without_snapshots` をログに出します。
:::

`DUMP LOAD` による復元、再起動時にリプレイされる範囲、fsync の方針ごとの耐久性の範囲は、[永続化](/ja/docs/persistence)で説明しています。

## 拒否されたリクエストの意味

サーバーの状態ごとに、TCP では 1 つのトークンと 1 つの文言で拒否が返ります。HTTP でも同じトークンが使われます。

| 応答 | 状態 | 解消される条件 |
| --- | --- | --- |
| `ERROR READONLY Snapshot in progress` | lock モードの保存が実行中 | 保存の完了 |
| `ERROR READONLY Replica; writes go to the primary` | 書き込みがレプリカに届いた。このあと接続は閉じられます | 書き込みをプライマリに送る |
| `ERROR READONLY Role change in progress` | ハンドオーバーか昇格が実行中 | ロール変更の完了 |
| `ERROR LOADING Snapshot load in progress` | `DUMP LOAD` か全体同期の内容を公開している途中 | 読み込みの完了 |
| `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` | RSS が `memory.limit_mb` に達している | RSS が上限の 95% まで下がるか、上限を引き上げる |
| `ERROR SERVER_BUSY Too many connections (performance.max_connections)` | 接続数の上限に達している | いずれかの接続が閉じる |
| `ERROR RATELIMIT Rate limit exceeded` | クライアントのバケットが空 | バケットの補充 |
| `ERROR PERSISTENCE Writes are refused until restart` | WAL への追記か、耐久性を確保する処理が失敗した | 原因（多くはディスク）を取り除いたあとの再起動 |
| `ERROR SHUTDOWN Server is shutting down` | シャットダウンが始まっている | 解消されません。リクエストを別のノードに送ります |

クライアントがそのまま再送してよいトークンは `READONLY` だけです。何も適用されていないためです。`PERSISTENCE` はフェイルストップの状態で、サーバーは再起動されるまですべての書き込みを拒否します。すべての状態と HTTP ステータスは、[TCP プロトコル](/ja/docs/protocol#サーバーの状態ごとの拒否)と [HTTP API](/ja/docs/http-api#サーバーの状態ごとの拒否) にあります。

## ログ

`logging.file` はデフォルトで空です。この場合、ログは標準出力に書かれ、journal やコンテナランタイムが収集します。`logging.json: true`（デフォルト）では、各行が 1 つの JSON オブジェクトになり、先頭に `time`、`level`、`event` が並びます。

`logging.level` と `logging.json` は実行時に変更できますが、`logging.file` は変更できません。ログファイルは追記モードで一度だけ開かれ、プロセスが終了するまで保持されます。ファイルを開き直すシグナルはありません。ログをローテーションするには、次のどちらかを行います。

- 標準出力に書き、収集側でローテーションします。
- ファイルを移動してから、サーバーを再起動します。

## 停止と再起動

`SIGINT` と `SIGTERM` は、正常なシャットダウンを要求します。サーバーはほかのシグナルを処理しないため、`SIGHUP` を送ると、次の手順を経ずにプロセスが終了します。

1. スケジューラーが止まり、新しいスナップショットや減衰処理は始まらなくなります。
2. 実行中の fork スナップショットを、シャットダウンの猶予時間の範囲で待ちます。
3. HTTP サーバーとリスナーが、接続の受け付けを止めます。
4. 読み取り済みのリクエストは処理を終え、応答が送信されます。この待ち時間の上限は `performance.shutdown_timeout_ms`（デフォルトは 5000）です。
5. 最後に WAL を閉じ、未書き込みのレコードをフラッシュします。

シャットダウンはスナップショットを書きません。次の起動で何が復旧されるかは、WAL の設定で決まります。

| `wal.enabled` | 次の起動で復旧されるもの |
| --- | --- |
| `true` | 最新のチェックポイントつきスナップショットと、それ以降のログのリプレイ |
| `false` | 最後に完了したスナップショットだけ。それ以降の変更は失われます |

WAL が無効の場合は、計画停止の前に `DUMP SAVE` を実行し、`DUMP STATUS` が `completed` を返すまで待ってください。

レプリカ構成では、プライマリを停止する前に `REPLICATION HANDOVER` でプライマリのロールを移します。ハンドオーバーでは、応答済みの書き込みは失われません。ハンドオーバーとフェイルオーバーは[レプリケーション](/ja/docs/replication)で説明しています。

## 関連ページ

- [設定](/ja/docs/configuration) - すべてのキーとデフォルト値、範囲
- [永続化](/ja/docs/persistence) - スナップショット、WAL、再起動時の復旧
- [レプリケーション](/ja/docs/replication) - プライマリとレプリカの構成、ハンドオーバー、フェイルオーバー
- [パフォーマンス](/ja/docs/performance) - サイジング、チューニング、カウンターの読み方
- [Docker デプロイ](/ja/docs/docker-deployment) - 公開イメージでの実行
