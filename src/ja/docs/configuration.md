---
title: "設定リファレンス - nvecd の config.yaml"
description: "nvecd の config.yaml のリファレンスです。events、vectors、similarity、snapshot、WAL、レプリケーション、API リスナー、ネットワーク ACL、ログ、キャッシュ、セキュリティ、実行時の変更を扱います。"
---

# 設定

nvecd は起動時に YAML ファイルを 1 つ読みます。このページはパーサーが受け付けるすべてのキーをセクションごとに列挙し、オプション表が扱わないキーどうしの規則と運用への影響を説明します。

::: info 生成されるオプション表

以下のオプション表は `src/config/config-schema.json` から生成されています。型、既定値、範囲、説明は、すべてこのスキーマを正とします。表を手で編集しても効果はありません。スキーマを直して再生成します。

:::

## 設定ファイルを渡す

```bash
nvecd -c /etc/nvecd/config.yaml
nvecd /etc/nvecd/config.yaml
nvecd -t -c /etc/nvecd/config.yaml
```

| フラグ | 意味 |
|---|---|
| `-c <file>`、`--config <file>`、`--config=<file>` | 設定ファイルのパス |
| `-t`、`--config-test` | ファイルを検証し、設定を表示して終了する |
| `--standby` | 接続先のないレプリカとして起動する（[レプリケーション](/ja/docs/replication) を参照） |
| `-h`、`--help` | 使い方を表示して終了する |
| `-v`、`--version` | バージョンを表示して終了する |

パスは位置引数としても渡せます。設定ファイルを 2 つ与えるとエラーになり、ファイルなしの `--config-test` もエラーです。

ファイルをまったく指定せずに起動すると、サーバーは以下の表にある組み込みの既定値で動作します。`network.allow_cidrs` の既定値は `["127.0.0.1/32"]` なので、受け付けるのはローカルのクライアントだけです。

コマンドラインの誤りは stderr に 1 行を出力し、終了ステータス 2 で終了します。

| 誤り | 出力される行 |
|---|---|
| 未知のオプション | `nvecd: unknown option '<arg>' (see nvecd --help)` |
| パスのないオプション | `nvecd: option '<arg>' requires a file path (see nvecd --help)` |
| 設定ファイルが 2 つ | `nvecd: more than one configuration file given (see nvecd --help)` |
| ファイルなしの `-t` | `nvecd: option '<arg>' requires a configuration file (see nvecd --help)` |

ファイルを読めない、解析できない、検証を通らない場合は、終了ステータス 1 で終了します。サーバーの起動中に起きた失敗もすべて同じで、stderr に `Error: <message>` を出力します。たとえば `Error: snapshot.dir /var/lib/nvecd/snapshots: Permission denied` です。

`examples/config.yaml` は同じスキーマから生成されており、すべてのキーを既定値のまま載せています。

## 検証の流れ

読み込みは 3 段階で行われ、最初の失敗で起動が中断されます。

1. YAML を解析して JSON に変換します。
2. その JSON を埋め込みスキーマと照合します（型、列挙、キーごとの数値範囲）。
3. 解析済みの構造を、意味の検査にかけます。各セクションに挙げるキーどうしの規則は、ここで検査されます。

スキーマはルートとすべてのセクションで `additionalProperties: false` を指定しています。そのため、綴りを誤ったキーは黙って無視されず、拒否されます。

セクションは省略できます。存在しないセクションは、すべて既定値になります。空のファイルやコメントだけのファイルも、すべて既定値として読み込まれます。

真偽値は、ファイルと実行時で受け付ける綴りが異なります。

| 綴り | ファイル内 | 実行時の `SET` コマンド |
|---|---|---|
| `true`/`false`、`yes`/`no`、`on`/`off` | 小文字、先頭大文字、全大文字のいずれも受け付ける | 受け付ける |
| `1`/`0` | 整数として扱われるため、型の検査で落ちる | 真偽値の変数に対して受け付ける |

YAML としては正しくても、読み込み先の型に収まらない値は、そのキーを名指しして報告されます。たとえば `Invalid value for events.context_buffer_size: '...' is out of range for this setting` です。

スキーマの違反は、キーのドット区切りのパスを付けて、同じキーと値に対する `SET` と同じ書式で報告されます。先頭には `Configuration validation failed: ` が付きます。

| 違反 | 文言 |
|---|---|
| 範囲外の数値 | `Configuration validation failed: Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)`。最大値のないキーは `(must be <lo> or greater)` |
| 許される語以外の文字列 | `Configuration validation failed: Invalid logging.level value: loud (must be trace, debug, info, warn or error)` |
| 型の誤りや未知のキーなど、それ以外のスキーマ違反 | 検証器自身の文言の後ろに ` (see CONFIG HELP <path> for the allowed values)` |

整数値の境界は小数部なしで表示されます（`0.0 to 1.0` ではなく `0 to 1`）。読み込めないファイルに対する `CONFIG VERIFY` も、同じ文言を `ERROR CORRUPT` に続けて返します。

## `events`

各コンテキストが何を覚えるか、共起スコアがどう増え、薄れ、刈り込まれるかを決めます。1 つのコンテキストが持つアイテム数は `context_buffer_size` で変えます。メモリの上限は `max_contexts`、`max_neighbors_per_item`、`min_support` で決めます。古い関連付けが薄れる速さは `decay_interval_sec` と `decay_factor` で変えます。[イベントと共起](/ja/docs/events-and-co-occurrence) を参照してください。

<!-- BEGIN GENERATED: options events -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `context_buffer_size` | int | 50 | コンテキストごとに保持するアイテムの状態の最大数。満杯のコンテキストに新しいアイテムが来ると、スコア 0 の状態のうち最後に変更されてから最も時間が経ったもの、なければ最後に変更されてから最も時間が経った状態が捨てられる (10-10000) |
| `max_contexts` | int | 0 | 保持するコンテキストの最大数。上限に達すると最後に書かれてから最も時間が経ったコンテキストから追い出される（0 = 無制限） (0-100000000) |
| `retract_on_evict` | bool | false | context_buffer_size または max_contexts によって捨てられる状態の、共起と人気への寄与を取り消す |
| `max_neighbors_per_item` | int | 0 | アイテムごとに保持する共起の相手の最大数（0 = 無制限） (0-1000000) |
| `min_support` | float | 0.0 | 絶対スコアがこの閾値未満の共起のペアを削除する（0 = 無効） (>= 0.0) |
| `decay_interval_sec` | int | 3600 | 減衰間隔（秒、0 = 無効） (0-86400) |
| `decay_factor` | float | 0.99 | 減衰係数 (0.0-1.0) |
| `dedup_window_sec` | int | 60 | 重複除去ウィンドウ（秒、0 = 無効） (0-86400) |
| `dedup_cache_size` | int | 10000 | 重複除去キャッシュのサイズ（LRU）。重複除去ウィンドウの中で繰り返された ADD を捨てる。0 = 無効 (0-1000000) |
| `temporal_cooccurrence` | bool | false | 共起更新に時間減衰を適用する |
| `temporal_half_life_sec` | float | 86400.0 | 時間減衰の半減期（秒。経過秒数がこの値になるごとにスコアが半分になる） (> 0.0) |
| `seed_recency_floor` | float | 1e-06 | REC のシードの新しさの係数の下限。古い状態でもスコアのこの割合は保たれる (1e-06-1) |
| `negative_signals` | bool | false | DEL イベントによる負のシグナル（ランキング低下）を有効にする |
| `negative_weight` | float | 0.5 | 負のシグナルに適用する減少の重み (0.0-1.0) |
<!-- END GENERATED: options events -->

上の範囲に加えて、意味の検査で確認される規則があります。

- `min_support` は負であってはなりません。
- `decay_factor` は 0.0〜1.0 に収まる必要があります。
- `temporal_half_life_sec` は 0 より大きい必要があります。
- `negative_weight` は 0.0〜1.0 に収まる必要があります。

次の 2 つのキーは、スイッチ側の設定に左右されます。

| キー | 効く条件 |
|---|---|
| `temporal_half_life_sec` | 共起の組には `temporal_cooccurrence` が true のときだけ効く。`REC` のシードの重みには、true かどうかに関係なく効く |
| `negative_weight` | `negative_signals` が true のときだけ効く |

共起インデックスの成長を抑える境界は `max_contexts`、`max_neighbors_per_item`、`min_support` の 3 つです。既定値のままでは共起インデックスは無制限で、データに比例して増えます。

`context_buffer_size` はイベント数ではなく、相異なるアイテムの数を数えます。コンテキストはアイテムごとに 1 つの状態を持ち、コンテキストあたりのメモリは、実際に持っている状態の数に従います。満杯のコンテキストに新しいアイテムが届くと、状態が 1 つ捨てられます。

| 満杯のコンテキストの状態 | 捨てられる状態 |
|---|---|
| スコア 0 の状態が 1 つ以上ある | スコア 0 の状態のうち、最後に変更されてから最も時間が経ったもの |
| スコア 0 の状態がない | 最後に変更されてから最も時間が経った状態 |

コンテキストが満杯で、スコア 0 の状態が 1 つもないとします。このとき、新しいアイテムをスコア 0 で加えるイベントが届くと、加えた状態自身が捨てられます。このイベントは何も変えず、`total_events` にも数えられません。

`max_contexts` は、最後に書かれてから最も時間が経ったコンテキストを追い出します。読み取りで更新されることはありません。0 以外の `max_contexts` に達しているあいだ、まだないコンテキストへの `DEL`、`SET 0`、`ADD 0` は何も変えません。

- `total_events` に数えられません。
- WAL に書かれません。
- アイテムの状態（コンテキスト内のスコア）を作らないので、そのアイテムは `CTXGET` にも `exclude_seen` にも現れません。

再生でも、このようなイベントは同じように判定されます。

`dedup_cache_size` が決めるのは、`ADD` の時間窓のキャッシュだけです。`SET` と `DEL` の再送は、状態そのものから判別できるので、キャッシュを必要としません。

`decay_interval_sec` と `decay_factor` は、[イベントと共起](/ja/docs/events-and-co-occurrence#減衰) で説明する減衰スケジュールを決めます。スケジュールは再起動をまたいで続きます。

状態は `context_buffer_size` と `max_contexts` のどちらでも捨てられます。`retract_on_evict` は、捨てられた状態の共起と人気への寄与も一緒に取り消すかどうかを決めます。

| `retract_on_evict` | 捨てられた状態の寄与 |
|---|---|
| `false` | 残り、減衰で薄れていく。`decay_interval_sec` が 0 なら残り続ける |
| `true` | 状態が捨てられた時点で引かれる。この書き込みのたびに、捨てられた状態のペアの更新が 1 回増える。追い出されたコンテキストでは、状態数の 2 乗に比例する回数の更新が必要になる |

2 つの挙動とその近似は [イベントと共起](/ja/docs/events-and-co-occurrence#捨てられた状態が残すもの) に記載しています。

このキーは起動時に読まれます。変更する前に、次の点を確認してください。

- 捨てられた状態は WAL に書かれません。再生は、再起動時に有効な設定で捨てる状態を導き直します。
- そのため、変更後の設定は、最新のスナップショットより後の WAL のレコードから効きます。変更する前にスナップショットを取ってください。
- `false` のあいだに捨てられた状態の寄与は、`true` にしても引かれません。

<DocDiagram name="retract-on-evict-switch" alt="retract_on_evict を false から true に変えたとき、スナップショットはそれ以前に捨てた状態の寄与を保ったままになり、その後の WAL のレコードは新しい設定で再生されて、捨てた状態の寄与が引かれる。小さい上限で読み込んだスナップショットが余りを引くのは、キーが true のときだけ" />

書き込んだときより小さい `context_buffer_size` や `max_contexts` でスナップショットを読み込むと、新しい状態とコンテキストだけが残ります。`retract_on_evict: true` なら、読み込みで残りの寄与も引かれます。この取り消しにかかる時間は、捨てるコンテキストの数に応じて長くなります。取り消さずに捨てたいときは、その起動だけ `retract_on_evict: false` にします。

`seed_recency_floor` は、`REC` のシードの新しさの係数に下限を設けます。数半減期より古い状態は、ゼロに向かって薄れる代わりに、`score × seed_recency_floor` の重みを保ちます。下限によってシードの重みがどう配分されるかは、[`REC`](/ja/docs/protocol#rec) の項にある図で確認できます。範囲は `1e-6` から 1 です。

| 値 | シードの重み |
|---|---|
| `1e-6`（既定値） | 半減期だけで決まる |
| 既定値より大きい | 古い状態は、どれだけ古くても、新しい状態に対する一定の割合で数えられる |
| 1 | シードの重みから新しさが完全に外れる |

`0.25`、`temporal_half_life_sec: 86400` なら、最新の状態より 2 日以上古い状態の重みは、スコアの 4 分の 1 になります。最初の実際の行動よりずっと前の時刻を付けた一括取り込みも、その行動に対して安定した重みを保ちます。

下限は、利用者自身の古い行動にも同じように効きます。`0.25` で、古い行動 99 件と新しい行動 1 件がすべてスコア 100 なら、新しい行動の重みは約 3.9% です。例は [TCP プロトコル](/ja/docs/protocol#rec) で順を追って示しています。

`temporal_half_life_sec` や `temporal_cooccurrence` を変えて再起動すると、再起動前に読み込まれた状態の取り消しで、計算される重みが変わります。`temporal_cooccurrence: true` では、この取り消しが近似になります。

- 対象は `DEL`、`CTXDEL`、`retract_on_evict` による追い出しの取り消しです。
- 引き算は 0 で止まり、負にはなりませんが、足した量と一致しないことがあります。
- イベントを流し直すと、厳密さが戻ります。

## `vectors`

ベクトルストアの事前サイズと、距離の測り方を決めます。距離尺度は `distance_metric` で `cosine`、`dot`、`l2` から選びます。`index_presize_dimension` は近似インデックス（ANN）の事前サイズを決めるだけです。

<!-- BEGIN GENERATED: options vectors -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `index_presize_dimension` | int | 768 | 近似インデックス（ANN）を事前に確保する次元数。ストアが受け付ける次元は最初に保存されたベクトルで決まる (1-4096) |
| `distance_metric` | string | "cosine" | 類似検索に用いる距離尺度 (`cosine` `dot` `l2`) |
<!-- END GENERATED: options vectors -->

`index_presize_dimension` は 0 より大きい必要があります。

ストアが受け付ける次元は、データから決まります。

- 最初に保存されたベクトルが次元を確定させます。以降に長さの異なるベクトルを渡した `VECSET` は、次元不一致で拒否されます。
- データが存在する状態で `index_presize_dimension` を変えても、次元は変わりません。スナップショットはベクトルを保存時の長さのまま復元し、その長さがストアの次元であり続けます。

[ベクトル検索](/ja/docs/vector-search) を参照してください。

## `similarity`

検索が返す結果の件数、統合検索でベクトルとイベントをどう配分するか、ベクトル検索にどの近似インデックスが答えるかを決めます。インデックスは `index_type` で選びます。配分は `fusion_vector_weight` と `fusion_event_weight` で、結果件数は `default_top_k` と `max_top_k` で決めます。[ベクトル検索](/ja/docs/vector-search) と [統合検索](/ja/docs/fusion) を参照してください。

<!-- BEGIN GENERATED: options similarity -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `default_top_k` | int | 100 | 本文が top_k を省いたときに HTTP の検索ルートが返す結果件数。TCP のコマンドでは top_k が必須 (1-10000) |
| `max_top_k` | int | 1000 | 類似検索で許可する結果件数の上限 (1-10000) |
| `fusion_vector_weight` | float | 0.6 | fusion モードにおけるベクトル類似度成分の重み (0.0-1.0) |
| `fusion_event_weight` | float | 0.4 | fusion モードにおける共起成分の重み (0.0-1.0) |
| `sample_size` | int | 0 | 近似検索のランダムサンプリング件数。サンプリングは生存しているベクトルがこの値の 2 倍を超え、かつクエリに filter が無い場合にのみ有効になる（0 = サンプリングしない）。上限は、その比較に使う 32 ビットカウンタ内に 2 倍した値が収まる最大値 (0-2147483647) |
| `ivf_nlist` | int | 256 | IVF インデックスのボロノイセル（クラスタ）数（0 = 自動で sqrt(n)） (0-65536) |
| `ivf_nprobe` | int | 8 | クエリ時に探索するクラスタ数 (1-65536) |
| `ivf_train_threshold` | int | 10000 | IVF インデックスを自動学習するまでに必要な最小ベクトル数。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-4294967295) |
| `ivf_seal_threshold` | int | 100000 | 書き込みバッファをこのベクトル数に達した時点で確定する。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-4294967295) |
| `adaptive_fusion` | bool | false | アイテムの成熟度に基づく適応的な fusion 重み計算を有効にする |
| `adaptive_min_vector_weight` | float | 0.2 | 共起が多い成熟したアイテムに対するベクトル重みの下限 (0.0-1.0) |
| `adaptive_max_vector_weight` | float | 0.9 | 共起が少ない新しいアイテムに対するベクトル重みの上限 (0.0-1.0) |
| `adaptive_maturity_threshold` | int | 50 | アイテムを成熟とみなす共起の相手の数。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-4294967295) |
| `index_type` | string | "flat" | 近似インデックスの種類: hnsw、ivf、flat（全探索） (`hnsw` `ivf` `flat`) |
| `hnsw_m` | int | 16 | HNSW のノードあたり接続数。上限は、最下層で 2 倍になるリンク数を保持する 32 ビットカウンタに収まる最大値 (2-2147483647) |
| `hnsw_ef_construction` | int | 200 | HNSW の構築時探索幅。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-4294967295) |
| `hnsw_ef_search` | int | 50 | HNSW のクエリ時探索幅。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-4294967295) |
| `hnsw_max_elements` | int | 0 | HNSW の事前確保容量（0 = 動的に拡張）。値は起動時に確保され、上限は単純な容量の上限 (0-10000000) |
<!-- END GENERATED: options similarity -->

キーどうしの規則は次のとおりです。

- `default_top_k` は 0 より大きく、`max_top_k` は `default_top_k` 以上である必要があります。
- `adaptive_min_vector_weight` は `adaptive_max_vector_weight` 以下、`adaptive_maturity_threshold` は 0 より大きい必要があります。この 3 つは、`adaptive_fusion` が true のとき、またはリクエストが `adaptive=on` を渡したときにだけ効きます。
- IVF 系のキーは、`index_type: ivf` のときにだけ検証されます。
  - `ivf_nprobe` と `ivf_train_threshold` は 0 より大きい必要があります。
  - `ivf_nprobe` は `ivf_nlist` 以下である必要があります。ただし `ivf_nlist` が `0` のときは除きます。
  - `ivf_nlist: 0` のセル数はベクトル数の平方根で、上限は 1024 です。
  - 学習に使うのは、サンプリングした最大 10,000 個のベクトルです。
- HNSW 系のキーは、`index_type: hnsw` のときにだけ検証されます。`hnsw_m` は 2 以上、2 つの `ef` はどちらも 0 より大きい必要があります。
- `fusion_vector_weight` と `fusion_event_weight` は独立した 2 つの数値で、1 つの配分を分け合う関係ではありません。合計が 1 になる必要はありません。ただし、両方が 0 だと検証で拒否されます。統合検索に順位付けの根拠がなくなるためです。

`sample_size` の既定値は 0 なので、flat の走査はコーパスの大きさによらず厳密です。サンプリングは、明示的に有効にしたときだけ使われます。正の値を設定すると、次の 2 つの条件がそろったときだけサンプリングが始まります。

- 走査にフィルタがない。
- 生存しているベクトル（削除済みの行は数えません）が、その値の 2 倍を超えている。

`filter=` 付きのクエリは、サンプリングされません。実行のされ方はインデックスで決まります。

| インデックス | `filter=` 付きのクエリ |
|---|---|
| flat | 全行を走査する |
| 準備のできた近似インデックス | インデックスから答える |

[ベクトル検索](/ja/docs/vector-search) を参照してください。

`hnsw_max_elements` は起動時に確保されます。上限の 10,000,000 は単純な容量の上限です。インデックスはスナップショットから読むのではなく、読み込み時にベクトルストアから再構築されるため、ローダーによる制約はありません。

## `snapshot`

スナップショットをどこへ、どれだけの頻度で書くか、自動のスナップショットを何個残すかを決めます。自動で取るには `interval_sec`、ディスクに残す数は `retain` で決めます。保存が書き込みをブロックするかどうかは `mode` で選びます。[永続化](/ja/docs/persistence) を参照してください。

<!-- BEGIN GENERATED: options snapshot -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `dir` | string | "/var/lib/nvecd/snapshots" | スナップショットディレクトリのパス |
| `default_filename` | string | "nvecd.nvec" | 引数なしの DUMP SAVE がスナップショットディレクトリ内に書き込むファイル名。クライアント指定のパスと同様に検証されるため、空白や制御文字を含む名前、`..` の要素を持つ名前、スナップショットディレクトリそのものかその外を指す名前は拒否される（空 = タイムスタンプ付きの名前にフォールバック）。起動時の復旧が探す拡張子である .nvec か .dmp で終わる必要があり、それ以外の名前は設定の読み込み時に拒否される |
| `interval_sec` | int | 0 | スナップショット間隔（秒、0 = 無効） (0-86400) |
| `retain` | int | 3 | 保持する自動スナップショット数。刈り込むのは auto_*.nvec という名前のファイルだけ（0 = すべてのファイルを残す） (0-100) |
| `mode` | string | "fork" | スナップショットの一貫性モード: fork（コピーオンライト。書き込みが止まるのはシーケンスの取得と fork() の間だけ）または lock（グローバル書き込みロック、ブロッキング） (`fork` `lock`) |
<!-- END GENERATED: options snapshot -->

`interval_sec` と `retain` は負であってはならず、`mode` は 2 つの値のいずれかである必要があります。

起動時に、サーバーは `dir` を次の 2 段階で用意します。

1. `dir` が存在しなければ、親ディレクトリごと作成します。作成した各ディレクトリのモードは `0700` です。すでに存在するディレクトリのモードは変更しません。
2. そこに書き込めることを確かめます。

どちらかに失敗すると起動を中止し、`Error: snapshot.dir <path>: <reason>` を出力して終了ステータス 1 で終了します。たとえば `Error: snapshot.dir /var/lib/nvecd/snapshots: Permission denied` です。

`default_filename` は、クライアントが渡したパスとまったく同じように検証されます。空白や制御文字を含む名前、`..` の要素を持つ名前、`dir` そのものかその外を指す名前は拒否されます。相対パスは `dir` を基準に解決し、絶対パスは `dir` 内のファイルを指すときだけ受け付けられます。値が空の場合は、タイムスタンプ付きの名前にフォールバックします。

`retain` は名前で選びます。数えて刈り込むのは、`dir` 内の `auto_*.nvec` という名前、つまりスケジューラが書く名前のファイルだけです。そのため、明示的な `DUMP SAVE` が作ったファイルは、そうした名前を付けない限り削除されません。

`mode` は、書き込み側のブロックとメモリ使用量のどちらを取るかを決めます。`DUMP SAVE` の応答も変わります。

| `mode` | 保存の進め方 | `DUMP SAVE` の応答 |
|---|---|---|
| `fork` | コピーオンライト。書き込みが止まるのは、シーケンスの取得と `fork()` の間だけ。その後は子プロセスがイメージを書き出し、その間も書き込みは続く。メモリ使用量は、その間に書き換えられたページの分だけ増える | `OK DUMP_SAVE_STARTED` |
| `lock` | 保存の間、書き込みをブロックし、完成したファイルを同期的に報告する | `OK DUMP_SAVED` |

WAL が無効のときは、共起スコアを実際に変える減衰のたび（既定では 1 時間ごと）に、`interval_sec` が 0 でも、`dir` の `maintenance.nvec` へ `fork` スナップショットが取られます。

## `performance`

ワーカースレッド、接続数の上限、タイムアウト、バッファサイズを決めます。より多くのクライアントを受け入れるには `max_connections` を上げ、待機中のクライアントを早く閉じるには `connection_timeout_sec` を下げます。リクエストの最大サイズは `max_query_bytes` で決めます。

<!-- BEGIN GENERATED: options performance -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `thread_pool_size` | int | 8 | ワーカースレッド数（0 = 検出したハードウェアスレッドごとに 1 本）。HTTP はこの本数から始まり、処理中のリクエストに応じて、max_connections のほうが大きければその本数まで増やす (0-128) |
| `max_connections` | int | 1000 | 最大同時接続数。TCP・Unix ソケット・HTTP を合わせて数える。HTTP は待機中の keep-alive 接続も数える (1-100000) |
| `max_connections_per_ip` | int | 100 | IP アドレスごとの最大接続数。TCP と HTTP を合わせて数え、待機中の HTTP keep-alive 接続も数える（0 = 無制限） (0-100000) |
| `connection_timeout_sec` | int | 300 | アイドル接続のタイムアウト、および最初の完全なリクエストを受け取るまでの期限（秒）。待機中の HTTP keep-alive 接続もこの秒数で閉じる (1-3600) |
| `recv_buffer_bytes` | int | 4096 | TCP 受信バッファサイズ（バイト） (1024-1048576) |
| `send_buffer_bytes` | int | 65536 | TCP 送信バッファサイズ（バイト） (1024-16777216) |
| `max_query_bytes` | int | 1048576 | リクエスト 1 件あたりの最大バイト数 (1024-16777216) |
| `shutdown_timeout_ms` | int | 5000 | グレースフルシャットダウンのタイムアウト（ミリ秒） (100-60000) |
| `reactor_max_total_buffered_bytes` | int | 268435456 | TCP リアクタがバッファするバイト数のプロセス全体での上限 (1048576-1073741824) |
<!-- END GENERATED: options performance -->

`thread_pool_size` は負であってはならず、`max_connections` と `connection_timeout_sec` は 0 より大きい必要があります。

これらのキーは TCP 専用ではありません。HTTP サーバーも、自身の上限をここから取ります。

`thread_pool_size` は、サーバーが起動時に作る HTTP のワーカースレッドの本数です。TCP と同じ方法で解決されるので、`0` はどちらでも、検出したハードウェアスレッドごとに 1 本を意味します。HTTP は、処理中のリクエストに応じてスレッドを増やします。増える上限は、`max_connections` と `thread_pool_size` の大きいほうです。

2 つの接続数の上限は、複数の種類の接続をまとめて数えます。

| キー | 合わせて数えるもの |
|---|---|
| `max_connections` | TCP、Unix ソケット、HTTP の接続 |
| `max_connections_per_ip` | 1 つのアドレスの TCP と HTTP の接続 |

HTTP の接続は、受け付けた時点から閉じるまで数えられます。そのため、待機中の keep-alive 接続は、ワーカースレッドを使わなくても枠を使い続けます。

`/health/*` と `/metrics` も同じ枠を使います。TCP のクライアントが枠を使い切ると、プローブは `503` を返します。`max_connections` は、監視の接続の分も見込んで決めてください。

`connection_timeout_sec` は、3 つの上限を同時に決めます。

- TCP のアイドルタイムアウト
- TCP の接続が最初の完全なリクエストを送るまでの期限
- 待機中の HTTP keep-alive 接続を閉じるまでの時間

待機中の HTTP 接続を早く閉じるためにこの値を下げると、TCP の 2 つの上限も短くなります。

`max_query_bytes` は、TCP と HTTP の両方でリクエストボディの上限です。超えるボディは拒否されます。HTTP は、リクエストターゲットが 8192 バイトを超えるリクエストも `TOOLARGE` で拒否します。

## `api`

サーバーがどのリスナー（TCP、HTTP、Unix ソケット）を開くか、リクエストにレート制限をかけるかを決めます。少なくとも 1 つのリスナーを有効にする必要があります。

### `api.tcp`

ネイティブプロトコルのリスナーです。既定で有効です。場所を変えるには `bind` と `port` を変更します。

<!-- BEGIN GENERATED: options api.tcp -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `enabled` | bool | true | TCP の受け口を有効にする（TCP・HTTP・Unix ソケットのうち少なくとも 1 つを有効にする） |
| `bind` | string | "127.0.0.1" | TCP の IPv4 バインドアドレス（"0.0.0.0" は全インターフェースで待ち受ける） |
| `port` | int | 11017 | TCP ポート (1-65535) |
<!-- END GENERATED: options api.tcp -->

`enabled: false` にすると、サーバーは TCP リスナーを開きません。その場合は `api.http` か `api.unix_socket` で応答します。3 つをすべて無効にした設定は、`api: at least one of tcp, http or unix_socket must be enabled` で拒否されます。

HTTP だけで動かす設定は次のとおりです。

```yaml
api:
  tcp:
    enabled: false
  http:
    enabled: true
    port: 8080
```

Unix ソケットだけで動かすサーバーは、`api.unix_socket.path` を設定し、`api.tcp.enabled` と `api.http.enabled` を false のままにします。`nvecd-cli -s <path>` も `nc -U` も、ソケット経由で接続します。

### `api.http`

HTTP API です。既定では無効で、`enabled` を設定すると開きます。ブラウザのページから呼び出すには、`cors_enabled` と `cors_allow_origin` を設定します。

<!-- BEGIN GENERATED: options api.http -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `enabled` | bool | false | HTTP サーバーを有効にする |
| `bind` | string | "127.0.0.1" | HTTP の IPv4 バインドアドレス（"0.0.0.0" は全インターフェースで待ち受ける） |
| `port` | int | 8080 | HTTP ポート (1-65535) |
| `cors_enabled` | bool | false | CORS ヘッダを有効にする |
| `cors_allow_origin` | string | "" | CORS 有効時の Access-Control-Allow-Origin ヘッダの値 |
| `timeout_sec` | int | 5 | HTTP の読み書きタイムアウト（秒） (1-300) |
<!-- END GENERATED: options api.http -->

`port` の範囲検査は `enabled` が true のときにだけ行われます。`timeout_sec` は、どちらの場合も検査されます。

`cors_allow_origin` が空のときは、ヘッダを `null` として送らず、省きます。そのため、`cors_enabled` だけではどのオリジンも許可されません。

HTTP のバインドに失敗した場合は、ログに記録され、サーバーは TCP リスナーと Unix ソケットのうち起動できたもので動作を続けます。3 つのどれも起動できなかったときだけ起動に失敗します。[HTTP API](/ja/docs/http-api) を参照してください。

### `api.unix_socket`

ポートの代わりに使うローカルのソケットファイルです。`path` を設定すると開きます。

<!-- BEGIN GENERATED: options api.unix_socket -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `path` | string | "" | Unix ソケットのパス（空文字列 = 無効） |
<!-- END GENERATED: options api.unix_socket -->

Unix ソケットは TCP ポートと同じプロトコルを提供しますが、次の 3 つの検査を迂回します。

- `network.allow_cidrs`
- `performance.max_connections_per_ip`
- レート制限

ソケットファイルのファイルシステム権限が、そのアクセス制御です。Unix ソケットのバインドに失敗した場合は `listener_start_failed` としてログに記録され、サーバーは TCP リスナーと HTTP のうち起動できたもので動作を続けます。3 つのどれも起動できなかったときだけ起動に失敗します。TCP かレプリケーションのバインドに失敗すると、起動は止まります。

### `api.rate_limiting`

クライアントごとのトークンバケットです。既定では無効で、`enabled` を設定すると有効になります。`capacity` はバーストの大きさ、`refill_rate` は毎秒補充されるトークン数です。

<!-- BEGIN GENERATED: options api.rate_limiting -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `enabled` | bool | false | レート制限を有効にする |
| `capacity` | int | 100 | クライアントごとの最大トークン数（バースト幅） (1-10000) |
| `refill_rate` | int | 10 | クライアントごとに毎秒補充されるトークン数 (1-1000) |
| `max_clients` | int | 10000 | 追跡するクライアントの最大数（メモリ管理用） (10-100000) |
<!-- END GENERATED: options api.rate_limiting -->

3 つの数値キーが正であるかどうかは、`enabled` が true のときにだけ検査されます。

レート制限は、クライアントアドレスごとに数えます。

| 接続 | レート制限のバケット |
|---|---|
| ピアのアドレスを読める | そのアドレスのバケット |
| ピアのアドレスを読めない | 同じくアドレスを読めないほかのすべての接続と共有する 1 つのバケット |
| Unix ソケット | なし。レート制限の対象外 |

上限を超えたリクエストへの応答は、TCP と HTTP で異なります。

| 対象 | 応答 |
|---|---|
| HTTP | `429` |
| TCP | `ERROR RATELIMIT Rate limit exceeded`。接続は開いたまま |

## `network`

どのクライアントアドレスから接続できるかを決めます。ほかのホストのクライアントを受け入れるには、その範囲を `allow_cidrs` に加えます。監視システムにヘルスプローブと `/metrics` だけを許可するには、`monitoring_allow_cidrs` を使います。

<!-- BEGIN GENERATED: options network -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `allow_cidrs` | list | ["127.0.0.1/32"] | 接続を許可する CIDR のリスト（空 = すべて拒否） |
| `monitoring_allow_cidrs` | list | [] | HTTP のヘルスプローブと /metrics だけに接続を許可する CIDR のリスト（空 = なし） |
<!-- END GENERATED: options network -->

このリストの既定値は `["127.0.0.1/32"]` で、設定ファイルの有無によりません。そのため、リストにほかの範囲を載せるまで、サーバーはローカルのクライアントだけを受け付けます。

検査はフェイルクローズです。明示的な空のリスト（`allow_cidrs: []`）はすべてのアドレスを拒否しますが、サーバーは起動します。すべてのエントリは CIDR として解析できる必要があります。解析できないエントリは、読み飛ばされず、読み込みそのものを失敗させます。

`allow_cidrs` と `monitoring_allow_cidrs` に書けるのは、IPv4 のアドレスと範囲だけです。IPv6 のエントリは有効な CIDR ではないため、読み込みが `network.allow_cidrs entry is not a valid CIDR: <entry>`（`monitoring_allow_cidrs` では対応するキー名）で失敗します。IPv6 で接続するクライアントはサポートされません。TCP リスナーは IPv4 ソケットを開き、IPv6 のピアアドレスはどのエントリにも一致しないためです。

バインドアドレスも IPv4 です。`api.tcp.bind`、`api.http.bind`、`replication.listen.bind` は IPv4 アドレスを取り、全インターフェースは `0.0.0.0` で指定します。空の値は `<key> must not be empty` で、設定の読み込みが失敗します。`localhost` のようなホスト名を含むそれ以外の値も、`<key> must be an IPv4 address: <value>` で失敗します。

`allow_cidrs` を検査する場所は次のとおりです。

| 対象 | 検査 |
|---|---|
| TCP リスナー | する |
| HTTP | する。接続を受け付けた時点と、各ルートで検査する |
| レプリケーションのリスナー | する |
| Unix ソケット | しない |

リストが空で、TCP、HTTP、レプリケーションのいずれかのリスナーが有効なときは、次のようになります。

- サーバーは起動時に、警告 `network_acl_empty` を 1 回ログに出力します。
- 拒否をログに出す行には、理由 `allow_cidrs_empty` が付きます。

拒否をどの頻度でログに出すかは、[パフォーマンス](/ja/docs/performance#info) を参照してください。

::: warning コンテナ内のサーバーへの到達

コンテナ内のサーバーや別ホストのクライアントは、ループバックの既定値の外にいます。ポートを公開しただけでは許可されません。外部から到達できるようにするには、次のように設定します。

- `allow_cidrs` にクライアントの範囲を設定する。
- `api.tcp.bind`、`api.http.bind`、`replication.listen.bind` に、コンテナのネットワークが公開するアドレスを設定する。

:::

`monitoring_allow_cidrs` が許可するのは、6 つの HTTP ルートだけです。`GET /health`、`/health/live`、`/health/ready`、`/health/detail`、`/health/primary`、`/metrics` です。HTTP では、2 つのリストが次のように組み合わさります。

| アドレスが入っているリスト | 6 つの監視ルート | それ以外のすべての HTTP ルート |
|---|---|---|
| `allow_cidrs` | 許可 | 許可 |
| `monitoring_allow_cidrs` のみ | 許可 | `403` |
| どちらにも入っていない | 接続の時点でリクエストを読む前に `403` を返し、切断する | 接続の時点でリクエストを読む前に `403` を返し、切断する |

`monitoring_allow_cidrs` は既定で空で、検査はフェイルクローズです。TCP ポートと Unix ソケットは、このリストを参照しません。エントリの検証は `allow_cidrs` と同じです。起動時の警告 `network_acl_empty` が見るのは、`allow_cidrs` だけです。

ループバックの既定値を保ったまま範囲を足すには、ループバックアドレスも並べます。

```yaml
network:
  allow_cidrs:
    - "127.0.0.1/32"
```

ほかのホストからも接続を受ける構成では、そのホストの範囲を並べます。

```yaml
network:
  allow_cidrs:
    - "127.0.0.1/32"
    - "10.0.0.0/8"
```

## `logging`

ログの量、形式、出力先を決めます。詳しさは `level`、行の形式は `json` で変え、標準出力の代わりにファイルへ出すには `file` を設定します。

<!-- BEGIN GENERATED: options logging -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `level` | string | "info" | ログレベル (`trace` `debug` `info` `warn` `error`) |
| `json` | bool | true | JSON 形式で出力する |
| `file` | string | "" | ログファイルのパス（空文字列 = 標準出力、パス指定 = ファイル出力） |
<!-- END GENERATED: options logging -->

`level` と `json` は、どちらも実行時に変更できます。`file` は変更できません。ハンドルの開き直しは、再起動相当の変更だからです。

ファイルは追記モードで開くため、再起動しても前回のログは残ります。開けない `file` は起動エラーとして標準出力に報告され、サーバーは終了ステータス 1 で終了します。

`json: true` のとき、1 行は 1 つの JSON オブジェクトです。キーは次の順に並びます。

1. `time`。ミリ秒とオフセット付きの RFC 3339 のローカル時刻です（`2026-12-10T12:34:56.789+09:00`）。
2. `level`。`level` に書ける 5 つの語のどれかです。
3. `event`
4. `message`。その行に `message` があるときだけです。
5. その行ごとのフィールド

`json: false` のときは、同じ時刻とレベルの語を使った `[<time>] [<level>] ` で行が始まります。残りの値は `key=value` の書式で続くので、警告の行は `[<time>] [warn] event=...` のようになります。

`config_load_failed` のように、設定を読む前に書かれる行は、常に JSON です。

### ログイベント

各行は、起きたことを `event` フィールドで示します。`server_warning` と `server_error` の行は、詳細を `type` フィールドで、または失敗した手順を `operation` フィールドで示します。この表には、各ガイドが触れる語を載せています。レベルはその行自身のレベルで、`logging.level` がその値か、それより詳しい値のときに書かれます。

| 語 | レベル | イベント | 意味 |
|---|---|---|---|
| `config_loaded` | info | — | `path` の設定ファイルを読み、検証を通した。`path` がなければ、サーバーは既定値で動いている |
| `config_load_failed` | error | — | 設定ファイルを読めなかった、検証を通らなかった、適用できなかった、そのディレクトリを解決できなかった、または設定ファイルなしで起動して既定値と環境変数の秘密の値が検証を通らなかった。サーバーは終了ステータス 1 で終了する |
| `config_secret_from_env` | info | — | 起動時に環境変数が秘密の値を与えた。行は設定キーと変数の名前を示し、値は書かない |
| `server_starting` | info | — | 設定を適用し、サーバーの起動を始めた。`version` と `simd` がビルドと使っている距離計算の実装を示す |
| `network_acl_empty` | warn | — | TCP、HTTP、レプリケーションのいずれかのリスナーが有効なのに `network.allow_cidrs` が空。起動時に 1 回だけ書く |
| `wal_without_snapshots` | warn | — | `wal.enabled` が true なのに `snapshot.interval_sec` が 0。起動時に 1 回だけ書きます |
| `recovery_snapshot_loaded` | info | — | 起動時の復旧が `filepath` のスナップショットを読み込んだ |
| `recovery_skipped` | warn | — | 起動時の復旧が、`reason` の理由で手元のデータを読み込まなかった |
| `config_validated` | info | — | `path` の設定ファイルが検証を通った。読み込んだときと、`CONFIG VERIFY` のたびに書く |
| `listener_started` | info | — | リスナーが 1 つ開いた。`listener` は `tcp`、`unix_socket`、`http`、`replication` のどれか |
| `listener_start_failed` | error | — | 設定したリスナーを開けなかった。TCP とレプリケーションでは起動が止まり、Unix ソケットと HTTP では別のリスナーが開いていれば起動を続ける |
| `server_started` | info | — | 開いたすべてのリスナーでリクエストを受け付けている |
| `component_disabled` | info | — | `component` のバックグラウンドコンポーネントが、`reason` の理由で動かない |
| `decay_clock_untrusted` | error | — | 時計が保存された減衰の時刻より前か、366 日より後を指している。減衰は行わず、次の周期でやり直す |
| `snapshot_limits_enforced` | info | — | スナップショットの読み込みで、コンテキストと状態を今の上限まで切り詰めた |
| `snapshot_refused` | warn | — | 別のスナップショットのセッションかバックグラウンドの保存が動いていたため、保存、読み込み、保持数による古いスナップショットの削除のいずれかを断った |
| `wal_append_failed` | warn | — | WAL への追記に失敗した。再起動まで書き込みを断る |
| `replication_config_mismatch` | warn | — | 接続しているレプリケーションの相手と、イベントの設定が違う |
| `replication_link_refused` | warn | — | このレプリカのハンドシェイクをプライマリが断った。`refuse_code` が拒否の理由を示し、リンクの状態もその理由を示し、間隔をおいて再接続する |
| `replication_link_state_changed` | info | — | このレプリカのリンクが `replication_link_state` の示す状態に移った。`connecting` のときと、最後に書いた状態と同じときは書かないので、止まったプライマリへの再接続を繰り返すリンクが書くのは `disconnected` の 1 行 |
| `replication_link_failed` | error | — | このレプリカがリンクを止め、永続化の失敗を記録した。プライマリが順に適用できないレコードを送った（`reason`）か、適用に失敗した（`error`）とき。再起動まで書き込みと役割の変更を断る |
| `replication_session_closed` | warn | — | プライマリがレプリカのセッションを終えた。`reason` が決まった原因を、`error` が下位の処理から伝わった失敗を示し、`session` と `client_ip` がセッションを示す |
| `server_warning` | warn | — | 詳細を `type`、または失敗した手順の `operation` と `error` に持つ警告。Event が `server_warning` の下の行は、その `type` の一部 |
| `server_error` | error | — | 詳細を `type`、または失敗した手順の `operation` と `error` に持つエラー |
| `connection_limit_reached` | warn | `server_warning` | リスナーの接続の枠が埋まっていたため、接続を受け付け時に断った。枠は TCP、Unix ソケット、HTTP では `performance.max_connections`、レプリケーションのリスナーでは 16 |
| `connection_rejected_acl` | warn | `server_warning` | `network.allow_cidrs` がアドレスを許さないため、TCP、HTTP、レプリケーションの接続を受け付け時に断った（HTTP では `network.allow_cidrs` も `network.monitoring_allow_cidrs` も許さないとき） |
| `per_ip_limit_reached` | warn | `server_warning` | `performance.max_connections_per_ip` に達したため、接続を受け付け時に断った |
| `request_rejected_acl` | warn | `server_warning` | ルートの許可リストがアドレスを許さないため、HTTP のリクエストを断った。`requests_refused_acl` に数え、コマンドのルートでは `failed_commands` にも数える |
| `request_rate_limited` | warn | `server_warning` | TCP か HTTP のリクエストで、レート制限のバケットが空だった。`requests_refused_rate_limit` に数え、コマンドのルートでは `failed_commands` にも数える |
| `request_buffer_limit_reached` | warn | `server_warning` | リクエストが大きさの上限を超えた。条件と数える先は表の後に示す |
| `response_buffer_limit_reached` | warn | `server_warning` | TCP か Unix ソケットの接続で、応答が接続ごとの 16 MiB のレスポンスバッファか `performance.reactor_max_total_buffered_bytes` に収まらなかった。接続を閉じ、`connections_closed_response_buffer_limit` に数える |
| `request_rejected_busy` | warn | `server_warning` | ワーカープールが受け付けなかったため、TCP か Unix ソケットのリクエストを `SERVER_BUSY` で断った。`requests_refused_busy` と `failed_commands` に数え、接続は先の応答を送り終えてから閉じる |
| `request_rejected_auth` | warn | `server_warning` | `security.requirepass` が設定されていて、リクエストにパスワードがないか違っていたため、TCP、Unix ソケットか HTTP のリクエストを断った。`code` は `NOAUTH` か `WRONGPASS` で、リクエストは `requests_refused_auth` と `failed_commands` に数える |
| `replication_handshake_refused` | warn | `server_warning` | レプリケーションのリスナーがレプリカのハンドシェイクを断った。`refuse_code` が拒否の理由を示し（例: `auth`）、`replication_handshakes_refused` に数える |

`request_buffer_limit_reached` を書くのは、次のときです。

- リクエストが `performance.max_query_bytes` より長かった。TCP と Unix ソケットでは、読んでいないリクエストの滞留がその 2 倍を超えたときも書く。
- HTTP のリクエストで、本文が `performance.max_query_bytes` を超えたか、リクエストターゲットが 8192 バイトを超えた。

リクエストは断られ、`requests_refused_buffer_limit` に数えられます。コマンドを名指すリクエスト（TCP と Unix ソケットのすべての行と、HTTP のコマンドのルート）は `failed_commands` にも数えられます。TCP と Unix ソケットでは、応答を送ってから接続を閉じます。

拒否の行が持つフィールドは次のとおりです。

| 行 | フィールド |
|---|---|
| `server_warning` の拒否の行すべて | `client_ip` と `suppressed_since_last_log` |
| `request_rejected_auth` | さらに、エラーの分類を示す `code` |
| `replication_handshake_refused` | さらに、レプリケーションの拒否の理由を示す `refuse_code` |
| `connection_rejected_acl`、`request_rejected_acl` | `network.allow_cidrs` が空のとき、さらに `reason` フィールドに `allow_cidrs_empty` |
| レプリカ側の `replication_link_refused` | `refuse_code` と `detail`。アドレスは持たない |

拒否の行をどれだけの頻度で書くかは、[パフォーマンス](/ja/docs/performance#info) で説明しています。

### ログの理由

`reason` は決まった語を持ちます。この表には、すべての語と、それを書くイベントを載せています。

| 語 | イベント | 意味 |
|---|---|---|
| `allow_cidrs_empty` | `server_warning` | `connection_rejected_acl` か `request_rejected_acl` の拒否が、どのアドレスも断る空の許可リストによるものだった |
| `background_save_in_progress` | `snapshot_refused` | バックグラウンドの保存が動いていた。子プロセスがあるあいだは `child_pid` がそれを示す |
| `checkpoint_not_durable` | `replication_session_closed` | `replication.timeout_ms` のうちに、WAL がスナップショットのチェックポイントまで永続化されなかった |
| `config_not_available` | `server_warning` | `CONFIG SHOW` に示す設定がなかった（`operation` は `config_show`） |
| `cooccurrence_index_not_available` | `component_disabled` | 減衰のスケジューラに、減衰させる共起インデックスがない（`component` は `decay_scheduler`） |
| `decay_interval_sec_zero` | `component_disabled` | `events.decay_interval_sec` が 0 なので、定期的な減衰を行わない（`component` は `decay_scheduler`） |
| `first_frame_not_hello` | `replication_session_closed` | レプリカの最初のフレームが hello ではなかった。`frame_type` がそのフレームを示す |
| `frame_type_unexpected` | `replication_session_closed` | レプリカが、セッションの受け付けないフレームを送った。`frame_type` がそのフレームを示す |
| `full_sync_interrupted` | `recovery_skipped` | このレプリカの前回の全体同期が終わっていない。途中のデータを捨て、最初から同期し直す |
| `hello_not_received` | `replication_session_closed` | レプリカが `replication.timeout_ms` のうちに hello を送らなかった |
| `interval_sec_zero` | `component_disabled` | `snapshot.interval_sec` が 0 なので、自動のスナップショットを取らない（`component` は `snapshot_scheduler`） |
| `load_in_progress` | `snapshot_refused` | スナップショットの読み込みが動いていた |
| `lock_mode_save_in_progress` | `snapshot_refused` | `lock` モードの保存が動いていた |
| `max_lag_exceeded` | `replication_session_closed` | レプリカの遅れが `replication.max_lag_mb` を超えた |
| `path_not_allowed` | `server_warning` | `CONFIG VERIFY` が設定ディレクトリの外のファイルを指した。設定ファイルなしで動いているときは `snapshot.dir` の外です（`operation` は `config_verify`） |
| `promotion_answer_unexpected` | `replication_session_closed` | 昇格の依頼を送っていないのに、レプリカが昇格の応答を送った。`frame_type` がそのフレームを示す |
| `receiver_thread_start_failed` | `replication_session_closed` | レプリカの確認応答を読むスレッドを起動できなかった。`error` が原因を示す |
| `records_sequence_mismatch` | `replication_link_failed` | `records` フレームの最初のレコードが、フレームの示すシーケンスを持っていない |
| `records_trailing_bytes` | `replication_link_failed` | `records` フレームの最後のレコードの後ろにバイトが残っている |
| `recovery_base_not_available` | `replication_session_closed` | 新しく取り直しても、続きの WAL が残っているスナップショットを全体同期のために見つけられなかった |
| `snapshot_read_failed` | `replication_session_closed` | 送っているスナップショットを読めなかった。`filepath` がファイルを、`error` が原因を示す |
| `snapshot_start_failed` | `replication_session_closed` | 全体同期のためのバックグラウンドの保存を始められなかった。`error` が原因を示す |
| `wal_not_available` | `replication_session_closed` | このノードに、送り出す WAL がない |

## `cache`

クエリキャッシュの設定です。大きさは `max_memory_mb`、エントリの失効は `ttl_sec`、保存する検索の選別は `min_query_cost_ms` で決めます。[キャッシュ](/ja/docs/caching) を参照してください。

<!-- BEGIN GENERATED: options cache -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `enabled` | bool | true | キャッシュの有効/無効 |
| `max_memory_mb` | int | 32 | キャッシュの最大メモリ量（MB）。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-2147483647) |
| `min_query_cost_ms` | float | 10.0 | キャッシュ対象とする最小クエリコスト（ms） (>= 0.0) |
| `ttl_sec` | int | 3600 | キャッシュエントリの TTL（秒、0 = TTL なし）。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (0-2147483647) |
| `compression_enabled` | bool | true | LZ4 圧縮を有効にする |
| `eviction_batch_size` | int | 10 | 一度に退避するエントリ数。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (1-2147483647) |
<!-- END GENERATED: options cache -->

意味の検査で確認される規則は次のとおりです。

- `max_memory_mb` は、`enabled` が true のとき 0 より大きい必要があります。
- `ttl_sec` は負であってはなりません。
- `min_query_cost_ms` は負であってはなりません。
- `eviction_batch_size` は 0 より大きい必要があります。

フィルタ付き検索（`filter=` か `diversify=` を付けた `SIM` と `SIMV`）には `ttl_sec` が効きません。そのエントリの TTL は 60 秒に固定されており、`ttl_sec` が `0` でも変わらず、変更するキーもありません。検索の種類ごとの方針は[キャッシュ](/ja/docs/caching)にあります。

| キー | 変更できる時期 |
|---|---|
| `enabled`、`min_query_cost_ms`、`ttl_sec` | 実行時 |
| `max_memory_mb`、`compression_enabled`、`eviction_batch_size` | 起動時に固定される。確保量か保存形式を決めるため |

`min_query_cost_ms` は、小さなコーパスでヒット率が低く見える理由でもあります。閾値より速く終わる検索はそもそも保存されないため、ヒットするものが存在しません。

## `security`

write と admin のコマンドに必要なパスワードを決めます。パスワードを要求するには `requirepass` を設定します。空なら認証はありません。

<!-- BEGIN GENERATED: options security -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `requirepass` | string | "" | write/admin コマンドに必要なパスワード（空 = 認証なし） |
<!-- END GENERATED: options security -->

`requirepass` を設定すると、TCP と HTTP の両方が同時に閉じます。

| 対象 | クライアントが送るもの |
|---|---|
| TCP | 書き込みや管理のコマンドの前に、接続で `AUTH` を発行する |
| HTTP | 対象のルートで、`Authorization: Bearer <password>`、またはパスワードが一致する `Basic` 資格情報を送る |

読み取りコマンドとヘルスチェックは、TCP と HTTP のどちらでも開放されたままです。

この値は、`CONFIG SHOW` と実行時変数 `security.requirepass` で `***` に伏せられます。長さは 4096 バイトまでで、CR、LF、NUL を含んではなりません。これは `nvecd-cli` がパスワードファイルに課す規則と同じです。どちらかに反する値は、読み込みを失敗させます。

環境変数 `NVECD_SECURITY_REQUIREPASS` を設定すると、ファイルの値を上書きします。

- 変数が未設定または空のときは、ファイルの値のままです。
- 上書きした値は、上記の長さと文字の規則を含め、ファイルの値とまったく同じ検証を受けます。失敗すれば、終了ステータス 1 で終了します。
- 起動ログに記録されるのは、キーと変数の名前（`config_secret_from_env`）だけです。値は出力されません。

::: tip パスワードをファイルに置かない

平文の YAML ファイルに置いたパスワードを守るのはファイルの権限だけです。環境変数で渡せば、パスワードをファイルに書かずに済みます。

:::

## `wal`

クラッシュ復旧を可能にする先行書き込みログ（WAL）の設定です。有効にするには `enabled` を設定します。`sync_on_write` と `sync_interval_ms` は、耐久性と書き込みスループットのどちらを取るかを決めます。[永続化](/ja/docs/persistence) を参照してください。

<!-- BEGIN GENERATED: options wal -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `enabled` | bool | false | WAL によるクラッシュ復旧を有効にする |
| `dir` | string | "/var/lib/nvecd/wal" | WAL セグメントファイルを置くディレクトリ |
| `max_file_size_bytes` | int | 67108864 | WAL ファイル 1 本あたりの最大サイズ（バイト）。上限は設定リーダーが扱える最大の整数であり、チューニング上の制限ではない (1-9223372036854775807) |
| `sync_on_write` | bool | false | 追記ごとに fsync する（高い耐久性、低いスループット）。false のときは sync_interval_ms がバッチ間隔を決める |
| `sync_interval_ms` | int | 100 | sync_on_write が false のときのバッチ fsync 間隔（ミリ秒、0 = 追記ごとに fsync）。上限は読み込み先の型の範囲であり、チューニング上の制限ではない (0-4294967295) |
| `include_vectors` | bool | true | VECSET の WAL レコードにベクトル本体を永続化する（VECSET に付けたメタデータはどちらでも記録される）。無効化してよいのは、ベクトルの耐久性をスナップショットで満たせる場合だけ |
<!-- END GENERATED: options wal -->

`enabled` が true のとき、`dir` は空であってはなりません。

| WAL | 起動時の `dir` |
|---|---|
| 有効 | `snapshot.dir` と同じ方法で作成される。親ディレクトリも作り、モードは `0700`、書き込めるかも確認する。失敗すると、`Error: wal.dir <path>: <reason>` を出力して起動を中止する |
| 無効 | 作成しない |

`enabled` が true で `snapshot.interval_sec` が 0 のとき、サーバーは起動時に警告 `wal_without_snapshots` を 1 回ログに出力します。[永続化](/ja/docs/persistence) を参照してください。

`sync_on_write` と `sync_interval_ms` は、耐久性と書き込みスループットのどちらを取るかを決めます。`sync_on_write` が true の間、`sync_interval_ms` は効きません。

| `sync_on_write` | `sync_interval_ms` | fsync |
|---|---|---|
| `true` | 無視される | 追記のたびに行う |
| `false` | 0 | 追記のたびに行う |
| `false` | 0 より大きい | その間隔でまとめて行う |

`sync_on_write: true` では、各書き込みがグローバルな書き込みゲートを保持したまま、1 件ずつ単独で fsync されます。クライアント間のグループコミットはないため、TCP と HTTP を合わせた全クライアントの書き込みスループットは、おおむね fsync 1 回につき書き込み 1 件が上限です。HTTP の `POST /events` のバッチに含まれるイベントは、1 件ずつ別の書き込みです。

::: warning ベクトルとクラッシュ復旧

`include_vectors` は復旧に直接影響します。false にすると、次のようになります。

- `VECSET` はレコードを書きません。一緒に送られたメタデータだけが、同等の `METASET` として記録されます。
- そのため、再起動後に復元されるベクトルは、最後のスナップショットまでになります。
- スナップショットに含まれないベクトルを指すログ中の `VECDEL` は、読み飛ばされて数えられ、`INFO` の `wal_replay_records_skipped` として報告されます。
- `METASET` は、ベクトルがあってもなくても再適用されます。

これを切るのは、ベクトルデータの耐久性の境界をスナップショットに置くという判断です。その代わり、欠落があっても復旧は失敗せず、サーバーは起動できます。

:::

## `replication`

1 台のプライマリとそのレプリカの間のレプリケーションです。新しいノードが `primary` と `replica` のどちらで始まるかを `initial_role` で決め、`listen.enabled` でレプリカが接続するポートを開きます。`password` は、レプリカがプライマリに提示するパスワードです。

<!-- BEGIN GENERATED: options replication -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `password` | string | "" | プライマリとしてのこのノードにレプリカが提示するパスワード（空 = 照合しない） |
| `timeout_ms` | int | 10000 | フレームを受けないままこの時間（ミリ秒）が過ぎると、どちらの側もレプリケーション接続を切る。ハートビートと ACK はこの 4 分の 1 ごとに送る (1000-600000) |
| `wal_retain_mb` | int | 1024 | 再接続したレプリカが全同期なしで追いつけるよう、スナップショットの checkpoint より前の WAL をディスクに残す量（MiB、0 = 残さない）。listen.enabled が true のときだけ使う。実行時に変更できる (0-1048576) |
| `max_lag_mb` | int | 4096 | 1 台のレプリカが切り詰めを止めておける WAL の量（MiB、0 = 無制限）。超えるとプライマリがそのレプリカを切り離す。実行時に変更できる (0-1048576) |
| `initial_role` | string | "primary" | レプリケーションの状態ファイルがまだ無いときに取る役割。listen.enabled が true のときは必須 (`primary` `replica`) |
<!-- END GENERATED: options replication -->

`initial_role` を読むのは、ノードにレプリケーションの状態がまだない間だけです。それ以降は、保存された状態が役割を決めます。

レプリカは、先行書き込みログからデータを組み立て直します。そのため、`listen.enabled` が true のときは、次の 3 つがすべて成り立たないと読み込みが失敗します。

- `initial_role` を明示している。
- `wal.enabled` が true である。
- `wal.include_vectors` が true である。

`password` は、`CONFIG SHOW`、`GET /config`、実行時変数 `replication.password` で `***` に伏せられます。環境変数 `NVECD_REPLICATION_PASSWORD` は、この値を上書きします。

- 変数が未設定または空のときは、ファイルの値のままです。
- 上書きした値は、ファイルの値と同じ検証を受けます。
- 起動ログには、変数の名前だけが記録されます。値は出力されません。

`wal_retain_mb` と `max_lag_mb` は、実行時に変更できます。

### `replication.listen`

<!-- BEGIN GENERATED: options replication.listen -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `enabled` | bool | false | レプリケーションの待受を開く。wal.enabled と wal.include_vectors が true で、initial_role を明示していることが必要 |
| `bind` | string | "127.0.0.1" | レプリケーションの IPv4 バインドアドレス（"0.0.0.0" は全インターフェースで待ち受ける） |
| `port` | int | 11019 | レプリケーションのポート（0 = OS が空いているポートを選ぶ） (0-65535) |
<!-- END GENERATED: options replication.listen -->

## `memory`

プロセスの常駐メモリ量に上限を設けます。`limit_mb` を設定すると、上限に達したあとはデータを増やす書き込みを拒否します。0 なら上限は無効です。

<!-- BEGIN GENERATED: options memory -->
| オプション | 型 | 既定値 | 説明 |
|--------|------|---------|-------------|
| `limit_mb` | int | 0 | この常駐メモリ量（MiB）に達すると、データを増やす書き込みを上限の 95% 以下に下がるまで拒否する（0 = 無効）。実行時に変更できる (0-16777216) |
<!-- END GENERATED: options memory -->

常駐メモリ量が `limit_mb` 以上の間の挙動は次のとおりです。

| リクエスト | 挙動 |
|---|---|
| `EVENT ADD`、`EVENT SET`、`VECSET`、`METASET` | 拒否される |
| 読み取りと削除 | 通る |

データを削除しても、常駐メモリ量が下がるのは、アロケータがシステムへ返した分だけです。この状態を確実に解消するには、上限を上げます。`limit_mb` は実行時に変更できます。

## 最小限の設定

起動してローカルホストから到達できるだけの最小構成です。

```yaml
vectors:
  index_presize_dimension: 384

api:
  tcp:
    bind: "127.0.0.1"
    port: 11017

network:
  allow_cidrs:
    - "127.0.0.1/32"
```

これ以外はすべて既定値になります。`network` セクションがなければ `allow_cidrs` は `["127.0.0.1/32"]` になり、サーバーはローカルのクライアントだけを受け付けます。

## 堅牢寄りの設定

この構成では、次の設定を行います。

- 認証を有効にする。
- TCP と HTTP の両方を、プライベートなインターフェースにバインドする。
- レート制限を有効にする。
- WAL と定期スナップショットを有効にする。
- 共起インデックスに上限を設ける。

```yaml
events:
  context_buffer_size: 100
  max_contexts: 500000
  max_neighbors_per_item: 200
  min_support: 0.5
  decay_interval_sec: 3600
  decay_factor: 0.99

vectors:
  index_presize_dimension: 768
  distance_metric: "cosine"

similarity:
  default_top_k: 20
  max_top_k: 200
  index_type: "hnsw"
  hnsw_m: 32
  hnsw_ef_construction: 400
  hnsw_ef_search: 100
  adaptive_fusion: true
  adaptive_min_vector_weight: 0.2
  adaptive_max_vector_weight: 0.9
  adaptive_maturity_threshold: 50

snapshot:
  dir: "/var/lib/nvecd/snapshots"
  default_filename: "nvecd.nvec"
  interval_sec: 900
  retain: 12
  mode: "fork"

wal:
  enabled: true
  dir: "/var/lib/nvecd/wal"
  max_file_size_bytes: 134217728
  sync_on_write: false
  sync_interval_ms: 100
  include_vectors: true

performance:
  thread_pool_size: 0
  max_connections: 2000
  max_connections_per_ip: 50
  connection_timeout_sec: 120
  max_query_bytes: 1048576

api:
  tcp:
    bind: "10.0.1.5"
    port: 11017
  http:
    enabled: true
    bind: "10.0.1.5"
    port: 8080
    timeout_sec: 10
  rate_limiting:
    enabled: true
    capacity: 200
    refill_rate: 50
    max_clients: 20000

network:
  allow_cidrs:
    - "10.0.1.0/24"

security:
  requirepass: "replace-this"

cache:
  enabled: true
  max_memory_mb: 512
  min_query_cost_ms: 5.0
  ttl_sec: 600

logging:
  level: "info"
  json: true
  file: "/var/log/nvecd/nvecd.log"
```

再起動する前に検証します。`--config-test` はファイルを読んで検証するだけで、`logging.file` は開きません。そのため、サーバーの稼働中に同じホストで設定を検査しても、そのサーバーのログには触れません。

成功すると、次の順に出力します。

1. `config_validated` と `config_loaded` のログ行
2. 環境変数から読んだ秘密の値ごとの、`config_secret_from_env` の行
3. `Configuration file is valid`
4. 空行
5. `CONFIG SHOW` が表示するテキスト。秘密の値は `***` です。

そのあと、終了ステータス 0 で終了します。

```bash
$ nvecd -t -c /etc/nvecd/config.yaml
{"time":"<time>","level":"info","event":"config_validated","path":"/etc/nvecd/config.yaml"}
{"time":"<time>","level":"info","event":"config_loaded","path":"/etc/nvecd/config.yaml"}
Configuration file is valid

api:
  ...
security:
  auth_enabled: true
  requirepass: ***
...
```

## 実行中の設定を確認する

TCP の `CONFIG SHOW` は稼働中の設定を YAML で表示し、セクションに絞ることもできます。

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

`requirepass` は `***` と表示されます。その隣には、派生値の `auth_enabled` フラグが並びます。このフラグは、ファイルにもスキーマにも対応するものがありません。

`CONFIG HELP <path>` は、1 つのキーの型、既定値、許容値、説明を表示します。読み出し元は、ローダーが検証に使うのと同じスキーマです。

HTTP の `GET /config` は、同じツリーを JSON で返します。`security.requirepass` と `replication.password` は `***` と表示されます。`nvecd -t` も同じ内容を表示します。この 3 つは 1 つの伏せ字規則を通るので、どこでも秘密の値は隠れます。説明は [TCP プロトコル](/ja/docs/protocol) と [HTTP API](/ja/docs/http-api) にあります。

`CONFIG VERIFY <filepath>` は、別のファイルを適用せずに検証します。引数がなければ、応答は `CONFIG VERIFY requires 1 argument: <filepath>` です。パスはルートの内側で解決され、ルートの外側にあるものは拒否されます。

| サーバーの起動方法 | ルート |
|---|---|
| 設定ファイルを指定した | 稼働中の設定ファイルがあったディレクトリ |
| 設定ファイルなし | `snapshot.dir` |

## 実行中に設定を変更する

稼働中のサーバーで変更できる変数は 8 つです。

| 変数 | 変更の効果 |
|---|---|
| `logging.level` | 次のログレコードから効く |
| `logging.json` | レコードの形式を切り替える |
| `cache.enabled` | クエリキャッシュを有効・無効にする |
| `cache.min_query_cost_ms` | どの検索をキャッシュする価値があるかを変える |
| `cache.ttl_sec` | エントリの寿命を変える |
| `replication.wal_retain_mb` | 再接続するレプリカのために残す WAL の量を変える |
| `replication.max_lag_mb` | レプリカが切り離されるまでに遅れてよい量を変える |
| `memory.limit_mb` | メモリ上限を動かす。0 で無効になる |

このページのその他のキーは `GET` と `SHOW VARIABLES` で読めますが、書き込みは `Variable '<name>' is immutable (requires restart)` で拒否されます。

```nvecd
> SET cache.ttl_sec 600
OK SET

> SET logging.level debug
OK SET

> GET cache.enabled
OK VARIABLES 1
cache.enabled: true (mutable)
END
```

真偽値は、`true`/`false`、`on`/`off`、`yes`/`no`、`1`/`0` を、ASCII の大文字小文字を問わず受け付けます。保存されるのは `true` か `false` の正規形です。そのため、別名で書いた値は、正規形で読み出されます。

それ以外の綴りは拒否されます。

```nvecd
> SET cache.enabled maybe
ERROR ARG Invalid cache.enabled value: maybe (must be true, false, on, off, yes, no, 1 or 0)
```

整数の変数は、10 進数の数字だけを受け付けます。整数でない値も、範囲外の値と同じ文言になります。たとえば `Invalid memory.limit_mb: 99999999 (must be 0 to 16777216)` です。`cache.ttl_sec` と `cache.min_query_cost_ms` の範囲の部分は、`(must be 0 or greater)` となります。

`SHOW VARIABLES LIKE <prefix>%` は、名前、値、可変性を一覧します。

実行時の変更はファイルに書き戻されないので、再起動すると設定ファイルの値に戻ります。

`CACHE ENABLE` と `CACHE DISABLE` は、`cache.enabled` を設定する短縮形です。HTTP の `/cache/enable` と `/cache/disable` も同じことをします。

## 関連ページ

- [運用](/ja/docs/operations) - 動作中のサーバーでの実行時変数、ヘルスチェック、メモリ上限
- [永続化](/ja/docs/persistence) - `snapshot` と `wal` のキーがディスクに作るもの
- [レプリケーション](/ja/docs/replication) - プライマリとレプリカの構成での `replication` のキー
- [Docker デプロイ](/ja/docs/docker-deployment) - コンテナに設定ファイルを渡す方法
