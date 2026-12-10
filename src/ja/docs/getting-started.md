---
title: nvecd を初めて動かす - イベント・ベクトル・統合検索を順に試す
description: ビルドからスナップショット保存まで nvecd を 1 セッションで操作します。イベントの記録、ベクトルの登録、3 つの検索モード、メタデータの絞り込み、INFO の読み方を扱います。
---

# クイックスタート

このページの手順を終えると、数個のアイテムからなる小さなカタログについて 3 つの問いに答える nvecd サーバーが手元で動きます。一緒に選ばれるアイテムはどれか、内容が似ているアイテムはどれか、その両方を 1 つの順位にするとどうなるか、の 3 つです。nvecd を初めて動かす人のためのページで、空のサーバーからスナップショットの保存までを 1 つのセッションで通します。少数のイベント、3 つの検索モード、クエリベクトル、メタデータによる絞り込み、サーバーの統計を順に扱います。

以下のコマンドはすべて同じサーバーに対して、この順番で実行してください。各コマンドの網羅的な構文は [TCP プロトコル](/ja/docs/protocol) にあります。このページでは答えの意味を説明します。

<DocDiagram name="deployment-topology" alt="アプリケーションは、nvecd-cli、libnvecdclient、または TCP プロトコルか HTTP API の任意のクライアントを通じて、TCP のポート 11017 か、HTTP API を有効にしている場合は HTTP のポート 8080 に接続します。EVENT で行動を報告し、VECSET で埋め込みを保存し、SIM、SIMV、REC、TOP で近いアイテムを問い合わせます。1 つの nvecd プロセスが両方のシグナルを保持します。イベントの到着と同時に更新される共起インデックス、保存した埋め込みを flat・HNSW・IVF のいずれかで引く近似インデックス、イベント・ベクトル・両者の統合のどれかで順位を付けてアイテムとスコアを返す類似度エンジンです。ローカルディスクには、両方のシグナルを 1 ファイルに収めたスナップショットと、再起動時に再生する任意の先行書き込みログを置きます。任意で、WAL をポート 11019 から読み取りに応答するレプリカへ流せます。どのノードも全データをメモリに保持します。" />

::: tip Docker やパッケージを使う場合
Docker を使う場合は、ビルドの代わりに [Docker デプロイ](/ja/docs/docker-deployment) の手順でコンテナイメージを実行します。パッケージを使う場合は、ビルドの代わりに [インストール](/ja/docs/installation#パッケージからインストールする) の手順で nvecd を導入します。
:::

## 1. ビルド {#build}

```bash
git clone https://github.com/libraz/nvecd.git
cd nvecd
make
```

バイナリは `build/bin/` に生成されます。サーバーの `nvecd` とクライアントの `nvecd-cli` です。システムパッケージ、ビルドオプション、バイナリのインストールは [インストール](/ja/docs/installation) を参照してください。

## 2. サーバーの起動 {#start-the-server}

`examples/config.yaml` はすべての項目が既定値です。最初に動かす前に、スナップショットの保存先を 1 つだけ変えます。

既定値の `/var/lib/nvecd/snapshots` には一般ユーザーでは書き込めません。そのままだと、サーバーは起動時に `Error: snapshot.dir /var/lib/nvecd/snapshots: Permission denied` を出力して止まります。書き込める場所に変えてください。ディレクトリが存在しなければサーバーが作成します。

```bash
mkdir -p /tmp/nvecd-data
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml
```

起動の経過は、ログに次の順で出ます。

| ログの行 | 出るとき |
|---|---|
| `listener_started` | リスナーが開いたとき（リスナーごとに 1 行） |
| `listener_start_failed` | リスナーを開けなかったとき |
| `server_started` | サーバーが接続を受け付けるようになったとき。リスナーの行のあとに出ます |

サーバーはこのまま起動しておき、以下は別の端末で実行してください。設定項目の説明は [設定](/ja/docs/configuration) にあります。

以下のコマンドは `nvecd-cli` を名前だけで呼び出します。どう見つかるかは、nvecd の入れ方によって異なります。

| 入れ方 | 以下のコマンドの前に |
|---|---|
| ソース（このページ） | 2 つ目の端末で、リポジトリのディレクトリから `export PATH="$PWD/build/bin:$PATH"` を実行します |
| パッケージ | 何もしなくてかまいません。`nvecd-cli` は `/usr/bin` にあります |
| Docker イメージ | 各コマンドの前に `docker exec nvecd` を付けます。`nvecd` は [Docker デプロイ](/ja/docs/docker-deployment) で付けたコンテナ名です |

## 3. イベントを記録する {#record-events}

イベントは、あるコンテキストの中でユーザーがアイテムに対して取った行動（閲覧・購入・クリックなど）を表します。コンテキストはまとめ方を決めるキーで、ここでは買い物客 3 人のセッションを使います。

```bash
nvecd-cli -p 11017 EVENT user_a ADD camera 100
nvecd-cli -p 11017 EVENT user_a ADD lens 80
nvecd-cli -p 11017 EVENT user_b ADD camera 100
nvecd-cli -p 11017 EVENT user_b ADD tripod 95
nvecd-cli -p 11017 EVENT user_c ADD lens 70
nvecd-cli -p 11017 EVENT user_c ADD tripod 60
```

`nvecd-cli` はどれにも `EVENT` と表示します。プロトコル上の応答は `OK EVENT` で、`nvecd-cli` は先頭の `OK ` を外して表示します。スコアは 0 から 100 の整数の重みで、評価点ではなく、その行動の相対的な強さを表します。

`CTXGET user_a` は、コンテキストがいま持っているものを一覧します。アイテムごとに 1 行で、スコアと最後に変更された時刻が付き、変更の古いものが先に並びます。このアイテムごとのスコアを、ドキュメントではコンテキストの中のアイテムの「状態」と呼びます。

```bash
nvecd-cli -p 11017 CTXGET user_a
```

```text
CTXGET 2
camera 100 1796874540
lens 80 1796874540
END
```

時刻はイベントが届いたときのサーバーの時計なので、手元では別の値になります。`security.requirepass` でパスワードを設定していても、`CTXGET` のような読み取りコマンドには `AUTH` が要りません。パスワードが守るのは書き込みです。

## 4. 共起で検索する {#search-on-co-occurrence}

```bash
nvecd-cli -p 11017 SIM camera 10 mode=events
```

```text
(2 results)
1) tripod (score: 9500.0000)
2) lens (score: 8000.0000)
```

共有したコンテキストごとに 2 つのイベントの重みの積が加算され、その合計がスコアになります。`camera` はそれぞれの共起の相手と 1 つずつコンテキストを共有しています。

| 共起の相手 | 共有したコンテキスト | 重み | スコア |
|---|---|---|---|
| `tripod` | `user_b` | 100 と 95 | 9500 |
| `lens` | `user_a` | 100 と 80 | 8000 |

共起スコアは上限のない累積和で、[0, 1] の類似度ではありません。異なるクエリアイテム同士でスコアを比べても意味はありません。スコアの計算規則、減衰、刈り込みは [イベントと共起](/ja/docs/events-and-co-occurrence) で扱います。

一度もイベントに現れていないアイテムは、共起インデックスに項目自体がありません。

```bash
nvecd-cli -p 11017 SIM camera_mk2 10 mode=events
```

```text
(0 results)
```

`nvecd-cli` が表示しているのは応答そのものではなく、整形した結果です。サーバーは行区切りのテキストプロトコルを使います。同じクエリの生の応答は次のとおりです。

```nvecd
OK RESULTS 2\r\n
tripod 9500.0000\r\n
lens 8000.0000\r\n
END\r\n
```

生の応答のスコアは常に小数点以下 4 桁で、CLI は受け取った値をそのまま表示します。

## 5. ベクトルを登録する {#add-vectors}

ベクトルは外から与えます。nvecd は保存と比較を行いますが、生成はしません。ここでは 4 アイテムに、それぞれ 4 次元のベクトルを登録します。`camera_mk2` はまだ誰も買っていない新しい機種なので、イベントを 1 件も持ちません。`camera`・`lens`・`tripod` は、ここで両方のシグナルを持つことになります。

```bash
nvecd-cli -p 11017 VECSET camera     0.10 0.20 0.30 0.40
nvecd-cli -p 11017 VECSET lens       0.15 0.18 0.32 0.41
nvecd-cli -p 11017 VECSET tripod     0.90 0.10 0.05 0.02
nvecd-cli -p 11017 VECSET camera_mk2 0.11 0.21 0.29 0.39
```

いずれも `VECSET` と応答します。最初に保存されたベクトルがストア全体の次元を決め、以降のベクトルは同じ長さでなければなりません。この例では読みやすさのために 4 次元にしていますが、同梱の設定の `vectors.index_presize_dimension` は 768 です。

## 6. ベクトルで検索する {#search-on-vectors}

```bash
nvecd-cli -p 11017 SIM camera 10 mode=vectors
```

```text
(3 results)
1) camera_mk2 (score: 0.9994)
2) lens (score: 0.9954)
3) tripod (score: 0.2677)
```

尺度は `vectors.distance_metric` で、既定は cosine です。したがってスコアはコサイン類似度です。クエリアイテム自身は結果から除かれます。`camera_mk2` はまだ誰も買っていないのに 1 位です。埋め込みが `camera` に近く、このモードが見ているのはそれだけだからです。尺度と近似インデックス（ANN）の種類は [ベクトル検索](/ja/docs/vector-search) で扱います。

## 7. 2 つを統合する {#blend-the-two}

```bash
nvecd-cli -p 11017 SIM camera 10 mode=fusion
```

```text
(3 results)
1) camera_mk2 (score: 0.6000)
2) lens (score: 0.5967)
3) tripod (score: 0.4000)
```

統合検索は次の 3 段階で順位を作ります。

1. 候補集合を、両方の検索の和集合にします。ベクトルだけの `camera_mk2` と、イベントに強くベクトルに弱い `tripod` の双方が残ります。
2. 各ソースのスコアを、そのソース自身の候補一覧の中で min-max 正規化します。コサイン類似度と共起の累積和という比較できない 2 つの尺度を、同じ範囲に揃えるためです。
3. 正規化したスコアを、設定した配分で足し合わせます。ベクトル側は `similarity.fusion_vector_weight` の 0.6、イベント側は `similarity.fusion_event_weight` の 0.4 です。

この正規化は相対的なので、候補一覧が短いと癖が出ます。今回は共起の候補が 2 件しかなく、`lens` はイベント側では弱いほうです。そのため min-max で 0 に落ち、0.5967 はすべてベクトル側から来ています。候補一覧が増えれば影響は薄れます。

イベントをまったく持たないアイテムでは、もう一方の挙動が見えます。

```bash
nvecd-cli -p 11017 SIM camera_mk2 10 mode=fusion
```

```text
(3 results)
1) camera (score: 0.9994)
2) lens (score: 0.9953)
3) tripod (score: 0.2901)
```

`camera_mk2` には共起の相手がないため、イベント側は候補を出しません。ベクトル側だけが重み 1 で使われます。比べる相手がないので正規化もされず、スコアは `mode=vectors` が返すのと同じコサイン類似度そのものです。そのため `min_score=` はどちらのモードでも同じアイテムを切ります。

`adaptive=on` を付けると、配分は固定の 0.6 / 0.4 ではなくクエリアイテム自身のデータ密度に従います。

```bash
nvecd-cli -p 11017 SIM camera 10 mode=fusion adaptive=on
```

```text
(3 results)
1) camera_mk2 (score: 0.8720)
2) lens (score: 0.8672)
3) tripod (score: 0.1280)
```

`camera` の共起の相手は 2 件で、`adaptive_maturity_threshold` の 50 に届きません。新しいアイテムとみなされるため、ベクトル側の重みが 0.872 まで上がります。共起の相手の数が閾値へ近づくにつれて、この重みは `adaptive_min_vector_weight` へ下がっていきます。配分と正規化の詳細は [統合検索](/ja/docs/fusion) で扱います。

## 8. クエリベクトルで検索する {#search-with-a-query-vector}

`SIMV` はアイテム ID ではなくベクトルを受け取るので、クエリが保存済みの何かに対応している必要はありません。

```bash
nvecd-cli -p 11017 SIMV 3 0.50 0.30 0.20 0.10
```

```text
(3 results)
1) tripod (score: 0.8685)
2) lens (score: 0.6569)
3) camera_mk2 (score: 0.6367)
```

クエリベクトルはストアの次元と一致していなければなりません。候補からは何も除外されません。クエリアイテムがない以上、除くべき自分自身も存在しないからです。したがってここでは `camera` も結果になり得ます。

## 9. 結果を絞り込む {#narrow-the-results}

メタデータはアイテムごとに付与します。ベクトルは要らないので、イベントだけで知られているアイテムにもメタデータを付けられます。

```bash
nvecd-cli -p 11017 METASET camera     category:gear
nvecd-cli -p 11017 METASET lens       category:optics
nvecd-cli -p 11017 METASET tripod     category:gear
nvecd-cli -p 11017 METASET camera_mk2 category:gear
```

`filter=` はメタデータが一致しない候補を落とします。使える演算子は `=`、`:`、`!=`、`>`、`<`、`>=`、`<=`、`in(a|b|c)`、`nin(a|b|c)` です。カンマで区切った複数の条件は AND で結ばれます。

```bash
nvecd-cli -p 11017 SIM camera 10 mode=vectors filter=category:gear
```

```text
(2 results)
1) camera_mk2 (score: 0.9994)
2) tripod (score: 0.2677)
```

`min_score=` のほうは、スコアを付けたあとで下位を切り落とします。

```bash
nvecd-cli -p 11017 SIM camera 10 mode=vectors min_score=0.5
```

```text
(2 results)
1) camera_mk2 (score: 0.9994)
2) lens (score: 0.9954)
```

閾値が指す尺度はモードごとに違います。

| モード | `min_score=` と比べる値 |
|---|---|
| `mode=vectors` | コサイン類似度 |
| `mode=fusion` | 正規化した統合値。片側にしか候補がないときは、その側の尺度そのままです |
| `mode=events` | 生の共起の累積和 |

## 10. サーバーの状態を見る {#look-at-the-server-state}

```bash
nvecd-cli -p 11017 INFO
```

```nvecd
INFO

# Server
version: 0.9.0
uptime_seconds: 0

# Stats
total_commands_processed: 24
failed_commands: 0
total_connections_received: 24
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
event_commands: 6
sim_commands: 9
vecset_commands: 4
wal_replay_records_skipped: 0

# Commandstats
cmdstat_event: calls=6,failed=0
cmdstat_sim: calls=9,failed=0
cmdstat_vecset: calls=4,failed=0
cmdstat_vecdel: calls=0,failed=0
cmdstat_metaset: calls=4,failed=0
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
used_memory_bytes: 4440
used_memory_human: 4.34KB
vector_matrix_bytes: 64
events_bytes: 1480
vectors_bytes: 640
cooccurrence_bytes: 1136
metadata_bytes: 1184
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
total_queries: 8
cache_hits: 0
cache_misses: 8
cache_hit_rate: 0.0000
evictions: 0
total_time_saved_ms: 0.00

# Data
tracked_ids: 3
contexts: 3
vectors: 4
dimension: 4
metadata_items: 4
total_events: 6
deleted_items: 0
deleted_item_events_dropped: 0

# Maintenance
decay_runs: 0
decay_last_duration_ms: 0
decay_last_timestamp: 1788427790
cooccurrence_pairs: 6
cooccurrence_sweep_passes: 3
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

INFO の出力をここまでのセッションと照らし合わせると、次の値が読み取れます。

| 項目 | 値 | 理由 |
|---|---|---|
| `tracked_ids` | 4 ではなく 3 | 共起インデックスにあるアイテムを数えています。`camera_mk2` はベクトルしか持ちません |
| `cooccurrence_pairs` | 6 | 3 つのペアがそれぞれ両方向に保存されています |
| `decay_last_timestamp` | 減衰スケジュールが始まった時刻 | まだ何も減衰していません |
| `vector_matrix_bytes` | 64 | ベクトル行列だけの大きさです。4 次元のベクトル 4 本ぶんです |
| `used_memory_bytes` | 4440 | イベント、ベクトル、共起インデックス、メタデータの各ストアの合計です |
| `cache_entries` | 0 | どのクエリも `cache.min_query_cost_ms` の 10 ミリ秒をはるかに下回っています。それより安いクエリは保存する価値がないと判断されます |
| `cache_misses` | 8 | `SIM` の照会 8 件です。絞り込みのない `SIMV` は、既定の方針ではキャッシュ対象になりません |

キャッシュの方針と無効化の規則は [キャッシュ](/ja/docs/caching) で扱います。

## 11. 状態を保存する {#keep-the-state}

ここまでの状態はすべてメモリ上にあります。`DUMP SAVE` は、イベント・共起・ベクトル・メタデータのスナップショットを `snapshot.dir` に書き出します。

起動時の復旧が候補にするのは、名前が `.nvec` か `.dmp` で終わるファイルだけです。そのため `DUMP SAVE` はそれ以外の名前を拒否します。引数を省くと同梱の `snapshot.default_filename` である `nvecd.nvec` に書き出します。ここでは名前を明示します。

```bash
nvecd-cli -p 11017 DUMP SAVE nvecd.dmp
```

```nvecd
DUMP_SAVE_STARTED /tmp/nvecd-data/nvecd.dmp
```

スナップショットの既定モードは `fork` なので、応答は保存の完了ではなくバックグラウンド保存の開始を報告します。パスは `snapshot.dir` を絶対パスに解決したもので、macOS では `/tmp` が `/private/tmp` に解決されます。結果は `DUMP STATUS` で確認します。

```bash
nvecd-cli -p 11017 DUMP STATUS
```

```nvecd
DUMP_STATUS
status: completed
filepath: /tmp/nvecd-data/nvecd.dmp
start_time: 1788427835
end_time: 1788427836
file_size: 1065
END
```

同じ設定でサーバーを起動し直すと、このスナップショットが読み込まれます。ログには `recovery_snapshot_loaded` の行が出て、その `filepath` は `/tmp/nvecd-data/nvecd.dmp` です。`SIM camera 10 mode=events` は再起動前と同じ答えを返します。自動スナップショット（`snapshot.interval_sec`）、先行書き込みログ、再起動時に何が再生されるかは [永続化](/ja/docs/persistence) で扱います。

同じコマンドは `api.http.enabled` を有効にすれば HTTP でも使えます（[HTTP API](/ja/docs/http-api)）。C と C++ からはクライアントライブラリを使います（[クライアントライブラリ](/ja/docs/client-library)）。

## 次のステップ

- [TCP プロトコル](/ja/docs/protocol) - ここで使ったコマンドの網羅的な構文。
- [イベントと共起](/ja/docs/events-and-co-occurrence) - スコアの計算規則、減衰、刈り込み。
- [ベクトル検索](/ja/docs/vector-search) - 距離尺度と近似インデックスの種類。
- [統合検索](/ja/docs/fusion) - 配分と正規化の詳細。
- [永続化](/ja/docs/persistence) - 自動スナップショット、先行書き込みログ、再起動時に再生されるもの。
- [ユースケース](/ja/docs/use-cases/) - 実際のアプリケーションを 1 つずつ組み立てる 6 本のガイド。
- [用語集](/ja/docs/glossary) - これらのページで使う用語の定義。
