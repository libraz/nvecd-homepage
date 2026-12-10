---
title: "ベンチマーク - nvecd の再現率・レイテンシ・取り込み"
description: "nvecd の計測結果です。HNSW と IVF の再現率とレイテンシ、厳密検索のスケール、クエリキャッシュのコスト、イベント側の操作、大規模なストリーム取り込みを載せています。"
---

<script setup>
import benchmark from '../data/benchmark'

const series = (index, corpus, dim) =>
  benchmark.recall.series.find((s) => s.index === index && s.path === 'component' && s.corpus === corpus && s.dimension === dim)
const at = (index, corpus, dim, value) => series(index, corpus, dim).points.find((p) => p.value === value)
const best = (index, corpus, dim) => series(index, corpus, dim).points.at(-1)
const rec = (p) => `${p.recall}（${p.recallRange[0]}〜${p.recallRange[1]}）`
</script>

# ベンチマーク

このページの表とグラフは、nvecd v{{ benchmark.run.version }}（コミット <code>{{ benchmark.run.commit }}</code>）で {{ benchmark.run.date }} に行った 1 回の計測から描画しています。全ケースを 1 回ずつ実行する一連の計測を {{ benchmark.run.passes }} 回繰り返し、このページの数値はすべてその結果です。推定した数値はありません。4 つのベンチマークバイナリはいずれもライブラリを直接呼び出し、サーバーも TCP も HTTP も経由しません。したがって数値はデータ構造のコストであり、ネットワーク層のコストは含みません。これらの数値をどう使うかは [パフォーマンス](/ja/docs/performance) を参照してください。

nvecd 0.9.1 にはこのベンチマークで動くコードの変更がありません。そのため計測は v0.9.0 で行っており、その数値は 0.9.1 にもそのまま当てはまります。

## 計測環境

数値には次の 5 つの制約があります。

- すべて 1 台の仮想マシンで測りました。Intel Xeon E5-2650L v4 上の Xen ゲストです。このプロセッサは 2016 年の省電力サーバー向けで、ベースクロックは 1.7 GHz です。シングルスレッドの速度は現行のサーバー向けやデスクトップ向けのプロセッサを大きく下回るため、レイテンシの絶対値は遅いマシンでの値です。
- このゲストはハイパーバイザー経由で時刻を読みます（クロックソース `xen`）。時刻の読み取りは 1 回で 1.06 µs かかります。このページの時間はどれも呼び出しの前後で時刻を読むストップウォッチなので、1 つの値に時刻の読み取りが 2 回含まれます。ミリ秒単位の数値にとっては誤差ですが、数マイクロ秒の数値ではその大部分を占めます。
- 距離カーネルは Linux 上の x86_64 の {{ benchmark.run.simd }} の経路で動きました。配布している x86_64 パッケージと同じプラットフォームです。aarch64 と NEON の数値は公開していません。
- 再現率は {{ benchmark.recall.vectors.toLocaleString('ja-JP') }} ベクトル、検索は最大 {{ benchmark.recExplore.vectors.toLocaleString('ja-JP') }} ベクトルで測っています。
- ベンチマークはライブラリのデータ構造をプロセス内で直接呼び出し、経路にサーバーは含まれません。

<BenchmarkResults section="environment" />

バイナリは `v0.9.0` のタグから {{ benchmark.run.compiler }} で `Release` としてビルドしました。ビルドと実行は、EL 10 向け RPM のビルドと同じパッケージを入れた AlmaLinux 10 のコンテナの中で行っています。ホストはほかのビルド作業と共用で、計測中も空いてはいませんでした。その影響を抑えるため、次のように実行しました。

- ケースは 1 つずつ実行しました。
- 各ケースの前に、1 分間のロードアベレージが {{ benchmark.run.loadGate }} を下回るまで待ちました。
- 各ケースは 1 本のスレッドから操作を計時します。ストリームのベンチマークだけは読み取り用のスレッドを 1 本加えますが、これは計測対象の一部です。
- 全体を 1 つのコミットから {{ benchmark.run.passes }} 回実行し、1 回あたり約 48 分かかりました。ケースの 1 回の実行を採用するのは、その前後の両方で 1 分間のロードアベレージが {{ benchmark.run.loadLimit }} 未満だった場合だけで、どのケースにも採用した実行が {{ benchmark.run.minRuns }} 回以上必要です。

すべての実行がこの基準を満たしたため、どの時間も {{ benchmark.run.passes }} 回の実行の中央値です。ケースの前のロードアベレージは、1 回目の最初のケースの前が {{ benchmark.run.maxLoadBefore }} だったのを除き、いつも 1.2 未満でした。

各時間には、採用した実行の最小値と最大値を範囲として並べています。実行の途中に入る短い負荷はロードアベレージに表れないため、この基準では除けず、範囲は広くなっています。典型的な中央値のレイテンシでは範囲の幅が中央値の 6 分の 1 ほど、典型的な 99 パーセンタイルでは 5 分の 1 を超えます。範囲が最も広いのは、1 回だけ遅かった実行がある場合です。一様な 128 次元のコーパスで `hnsw_ef_search` 128 の HNSW の 99 パーセンタイルは、中央値が 765.2 µs で、最も遅い実行はその約 1.7 倍でした。同じコーパスの `ivf_nprobe` 128 では、IVF の中央値は全走査の {{ best('ivf', 'uniform', 128).speedup }} 倍速いものの、1 回の実行は全走査より遅くなりました。逆に、3 回のうち 1 回だけがケース全体を通して残りの 2 回より 5 分の 1 から 3 分の 1 速かったケースもいくつかあります。50,000 ベクトルまでのアイテム ID による検索と、上位 k 件の選択がその例です。その場合、中央値は範囲の上端に寄っています。1 回の呼び出しの最長値である数値にはそう明記しています。これは最悪の 1 回であって、典型的なコストではありません。

クエリキャッシュは、統計と有効期限の確認のために呼び出しの中でも時刻を読みます。ミスではさらに 2 回、ヒットでは 3 回、挿入では 1 回か 2 回です。そのため、数マイクロ秒の値が並ぶキャッシュの表と `TOP` の行は、操作と同じくらい時刻の読み取りを測っています。ベアメタルや現行のクラウドインスタンスの多くのように、クロックソースが TSC のホストでは、これらの値はずっと小さくなります。

コーパスとクエリはシードで固定していますが、HNSW と IVF の構築は独自に乱数を引くため、再現率は実行ごとにわずかに変わります。どの点でも、最小の実行と最大の実行の差は 0.025 以下でした。負荷は再現率を変えないので、再現率はすべての実行の中央値と範囲で示します。追い出しの件数は、このビルドのどの実行でも完全に一致しました。別のプラットフォームや標準ライブラリでビルドすると、件数がわずかに異なることがあります。

## 4 つのベンチマークバイナリ

<DocDiagram name="benchmark-method" alt="4 つのベンチマークバイナリが計測する内容と、直接呼び出すコンポーネント。計測経路にサーバー、ネットワーク、プロトコル解析は含まれない" />

`ann_recall_benchmark` は、近似インデックス（ANN）の再現率とレイテンシのトレードオフを測ります。近似インデックスはどれも、答えを悪くすればいくらでも速くできます。そのため `hnsw` や `ivf` のレイテンシだけを見ても何も分かりません。このバイナリはトレードオフを決めるパラメータを段階的に変え、各点で再現率をレイテンシと並べて出力します。正解は同じベクトル群を同じ距離関数で全走査したものなので、バイナリがビルドできる環境ならどこでも再現でき、取得すべきデータセットもありません。

`similarity_benchmark` は、ベクトル検索のパイプラインを次の 10 項目で測ります。

- ベクトルストアのデフラグによる再構築
- 事前計算したノルムを使うコサイン類似度の全走査
- 全走査に続く top-k の選択
- 一様ランダムサンプリング
- アイテムを指定するエンドツーエンドの検索
- ベクトルを指定するエンドツーエンドの検索
- クエリキャッシュの参照（ヒット時とミス時）
- 排他ロック下でのクエリキャッシュの変更
- 20 万ベクトルに対するコンテキストのレコメンド（探索枠なしとあり）
- 探索枠を埋められるほど人気の低いアイテムがないときの、探索枠つきの同じレコメンド

`feed_benchmark` は、イベント側の次の 4 つの操作をストアに対して直接計時します。

- 100 万コンテキストを保持するイベントストアから 1 アイテムを取り除く処理
- 共起インデックスが 100 万アイテムについて保持している人気順の一覧から、上位 100 件を読む処理
- 50 個のシードについて共起の相手を合算する処理（人気による正規化なし）
- 同じ合算（人気による正規化あり）

`stream_scale_benchmark` は、アイテムの人気が裾の重い分布に従う合成のイベントストリームをイベントストアと共起インデックスに流し込みます。そのうえで、スナップショットのサイズと所要時間、減衰とコンテキスト削除の最中に実行するレコメンドの読み取り、1 つのコンテキストを削除するコストを測ります。

## 近似インデックスの再現率

同じコーパスの全走査を正解とした `top_k` {{ benchmark.recall.topK }} での再現率です。{{ benchmark.recall.vectors.toLocaleString('ja-JP') }} ベクトル、{{ benchmark.recall.metric }}、1 点あたり {{ benchmark.recall.queries }} クエリ、次元は 128 と 768 です。コーパスは 2 種類を測ります。一様なコーパスは方向を独立にランダムに選んだもので、高次元ではほぼ直交するため近傍がほとんど区別できず、グラフ型でも分割型でも近似インデックスにとって最悪の条件です。クラスタ化したコーパスは合成データで、ランダムに選んだ 200 個の潜在的な重心の周りに点を置きます。関連するアイテムごとにまとまる埋め込みを模したもので、近似検索がよく働く条件です。実際のモデルの分布ではなく、このページの数値は実際の埋め込みでは測っていません。

2 つのコーパスでは結果が大きく異なるため、両方を載せています。一様なコーパスでは、`hnsw_ef_search` 512 の HNSW の再現率は次元 128 で {{ rec(best('hnsw', 'uniform', 128)) }}、次元 768 で {{ rec(best('hnsw', 'uniform', 768)) }} です。`ivf_nprobe` 128 の IVF は {{ rec(best('ivf', 'uniform', 128)) }} と {{ rec(best('ivf', 'uniform', 768)) }} です。この設定では、全走査に対する速度比は HNSW で {{ best('hnsw', 'uniform', 128).speedup }} 倍と {{ best('hnsw', 'uniform', 768).speedup }} 倍、IVF で {{ best('ivf', 'uniform', 128).speedup }} 倍と {{ best('ivf', 'uniform', 768).speedup }} 倍まで下がります。クラスタ化したコーパスでは、`hnsw_ef_search` 10 の HNSW で既に再現率が次元 128 で {{ rec(at('hnsw', 'clustered', 128, 10)) }}、次元 768 で {{ rec(at('hnsw', 'clustered', 768, 10)) }} に達し、全走査の {{ at('hnsw', 'clustered', 128, 10).speedup }} 倍と {{ at('hnsw', 'clustered', 768, 10).speedup }} 倍の速さです。`ivf_nprobe` 2 の IVF は {{ rec(at('ivf', 'clustered', 128, 2)) }} と {{ rec(at('ivf', 'clustered', 768, 2)) }} で、速度比は {{ at('ivf', 'clustered', 128, 2).speedup }} 倍と {{ at('ivf', 'clustered', 768, 2).speedup }} 倍です。

HNSW は `hnsw_m` 16、`hnsw_ef_construction` 200 で、`hnsw_ef_search` を 10 から 512 まで変えます。IVF は `ivf_nlist` 256 で、`ivf_nprobe` を 1 から 128 まで変えます。速度比は、全走査の中央値をインデックスの中央値で割った値です。HNSW のインデックスのサイズはグラフの分で、各ノードの近傍リストと管理情報、ベクトルごとに 1 つのノルムを含みます。インデックスはベクトルをベクトルストアの行列から読むため、ベクトル自体は含まず、どちらの次元でも同じ 9 MiB です。

<BenchmarkResults section="recall" />

このベンチマークは検証もします。クラスタ化したコーパスでは、測定した再現率を最後の表の下限と突き合わせます。グラフや分割の品質を落とす変更があれば、実行が失敗します。一様なコーパスは意図的に検証しません。ほぼ直交するベクトルでは近似検索が割に合わず、目標にすべき数値がないからです。

エンジン経由の系列では、サーバーが実際に通る経路で IVF を動かします。ベクトルは 1 件ずつ届き、`ivf_train_threshold` を超えると学習が非同期に実行され、バッファされたベクトルはバックグラウンドの処理で転置リストへ公開されます。速度比は、同じコーパスを同じエンジンで `index_type: flat` にした場合に対する値です。運用で実際に比べる相手がそちらだからです。同じ再現率の下限を適用します。

## 検索レイテンシ

次元 {{ benchmark.pipeline.dimension }}、`top_k` {{ benchmark.pipeline.topK }}、{{ benchmark.pipeline.metric }} で、データを投入したストアに対する {{ benchmark.pipeline.iterations }} 回の中央値です。既定の `index_type: flat` と `sample_size: 0` で測っているため、どの検索も行列全体の厳密な走査で、コストはコーパスサイズとともに増えます。

<BenchmarkResults section="pipeline" />

1 つ目の表はエンドツーエンドの検索です。2 つ目の表は、全走査の経路の各部分をそれぞれ単独で測った数値と、保守処理の数値です。各列が測るものは次のとおりです。

- アイテム ID による検索とクエリベクトルによる検索：エンドツーエンドの検索です。両者の違いは、クエリベクトルをストアから取り出すか、呼び出し側が渡すかだけです。
- スキャンと top-k：全走査の経路の 2 つの部分を別々に測ったものです。エンドツーエンドの数値の内訳ではありません。
- サンプリング：{{ benchmark.pipeline.sampleSize.toLocaleString('ja-JP') }} 行分の添字を抽出するコストです。`sample_size` を設定し、コーパスがその 2 倍を超えるベクトルを持つときにだけかかります。
- デフラグ：削除済みの印（トゥームストーン）がスロットの 4 分の 1 を超えたときに実行される再構築です。計時する呼び出しごとに、ベクトルの 25% を削除したストアを計時の外で新しく作り、それを再構築します。入れ替えの間は排他ロックを取るため、書き込みと検索はその完了を待ちます。

## クエリキャッシュ

存在しないキーと存在するキーの参照レイテンシを、保持エントリ数を変えて測ったものです。ヒットには保存されたエントリの展開も含みます。変更の表は、書き込む側から見たキャッシュのコストです。すでにデータの入ったキャッシュへ 1 件を挿入する場合と、あるアイテムを参照する {{ benchmark.cache.invalidateGroupSize }} 件のエントリを無効化する場合を測ります。どちらの変更も排他ロックを保持します。このマシンでは、これらの表のどの値でも時刻の読み取りが大きな割合を占めます（[計測環境](#計測環境) を参照）。

<BenchmarkResults section="cache" />

## 探索枠つきのレコメンド

対象は厳密に走査する {{ benchmark.recExplore.vectors.toLocaleString('ja-JP') }} ベクトルで、シード {{ benchmark.recExplore.seeds }} 個（それぞれ共起の相手 100 件）のコンテキストを使います。統合モードの `REC` を `top_k` {{ benchmark.recExplore.topK }}、除外アイテム 1,000 件で実行します。どの数値も {{ benchmark.recExplore.timedRuns }} 回の計時のうち最も長かったものです。最初の 2 つは、同じリクエストを `explore=0.1:0` ありとなしで比べたもので、10 件に 1 件のアイテムが人気を持たず、探索枠はベクトルが最も近いアイテムから埋まります。最後の数値は探索にとって最悪の場合です。すべてのアイテムに人気があるため、各リクエストは `max_top_k` まで探索の範囲を広げ、置けるものを見つけられません。

<BenchmarkResults section="recExplore" />

## イベント側の操作

`TOP` の行は数マイクロ秒で、このマシンではその大部分が時刻の読み取りです（[計測環境](#計測環境) を参照）。

<BenchmarkResults section="feed" />

`ITEMDEL` の行は `ITEMDEL` の中身、つまり 100 万コンテキストを保持するイベントストアから 1 アイテムを取り除く処理です。`TOP` の行は `TOP 100` の読み取りです。100 万件のスコアを走査せず、人気の高いアイテムを順に並べて保っているリストから先頭の 100 件を取ります。2 つの合算の行は、`REC` の共起クエリの中核です。それぞれ 1,000 件の共起の相手を持つ 50 個のシードを 1 つの候補リストに合算する処理を、生のスコアと `events_norm=popularity` の両方で測っています。

## 大規模なストリーム取り込み

ワークロードは、アイテムの人気が裾の重い分布に従う合成のイベントストリームを、フルスケールの 10 分の 1 にしたものです（`NVECD_BENCH_SCALE={{ benchmark.stream.scale }}`）。

- {{ benchmark.stream.items.toLocaleString('ja-JP') }} アイテムに対して {{ benchmark.stream.contexts.toLocaleString('ja-JP') }} 個のコンテキスト
- コンテキストごとのイベント数は平均 18 の幾何分布に従い、1〜100 に収める
- アイテム ID は指数 1 の Zipf 分布に従う
- 各コンテキストは最新の 50 イベントを `SET 100` として送る
- `max_contexts` は {{ benchmark.stream.maxContexts.toLocaleString('ja-JP') }}、`max_neighbors_per_item` は 100 で、実行中は常にコンテキストが追い出される

計測する設定は 4 つで、`context_buffer_size` 20 と 100 のそれぞれについて `retract_on_evict` のオフとオンです。

`context_buffer_size` 100 では、各コンテキストの 50 イベントがすべてバッファに収まるため、アイテムの状態（コンテキスト内のスコア）は追い出されず、`retract_on_evict` が取り消すものもありません。取り消しのコストが表れるのは `context_buffer_size` 20 の 2 行だけです。

<BenchmarkResults section="stream" />

結果は、取り込みと追い出し、メモリとスナップショット、読み取りと削除の 3 つの表に分けています。各列グループが測るものは次のとおりです。

- 取り込みの速度と最も長かった 1 回の書き込み：ストリームを適用している間に測ります。
- 追い出したコンテキストと状態の件数：`max_contexts` に達して捨てたコンテキストの数と、`context_buffer_size` を超えたコンテキストから押し出したアイテムの状態の数です。どちらも時間ではなく件数で、このビルドのどの実行でも同じ値でした。
- RSS：取り込み後のプロセスのものです。
- スナップショット：イベントストアと共起インデックスを 1 つのファイルに書き出し、読み戻した結果です。
- 読み取り：別スレッドでレコメンドの読み取り（シード 50 個、`top_k` 200）を続けて得た数値です。その間、共起インデックスを 20 回減衰・掃除し、1,000 個のコンテキストを削除しています。載せるのは 99 パーセンタイルと、共起の相手の合算 1 回の最長時間です。
- `CTXDEL`：100 個と 1,000 個の状態を持つ 1 つのコンテキストの削除を、別のストアで計時したものです。そのため行の設定には依存しません。

`retract_on_evict` のコストとそれがかかる場面は [パフォーマンス](/ja/docs/performance#retract-on-evict-のコスト) で説明しています。

## 計測していないこと

読者が求めがちで、ここのどのベンチマークも出さないため、このページのどこにも書いていないものです。

- 操作単位の SIMD の実行時間：スカラー、NEON、AVX2 の距離カーネルには正しさのテストはありますが、時間を測る仕組みはありません。得られている SIMD の数値は上のスキャン全体のコストだけで、しかも {{ benchmark.run.simd }} でのものです。
- サンプリング経路の再現率：`sample_size` は精度と引き換えに速度を上げる設定ですが、再現率のベンチマークが測るのはサンプルではなく近似インデックスです。自分のコーパスでの値を知るには、同じクエリを `sample_size: 0` と検討中の値の両方で実行し、結果集合を比べてください。
- {{ benchmark.recExplore.vectors.toLocaleString('ja-JP') }} ベクトルを超えるコーパスと、ベクトルを含むスナップショットの保存時間およびファイルサイズ：上のスナップショットの数値はイベントだけを含みます。自分のデータでスナップショットを測る方法は [パフォーマンス](/ja/docs/performance#複数台での運用) にあります。
- サーバーを通したスループット：TCP と HTTP のリスナーを駆動するベンチマークはないため、接続の処理、リクエストの解析、応答の整形はどの数値にも入っていません。

## ベンチマークの実行

バイナリは [リポジトリ](https://github.com/libraz/nvecd) の `tests/benchmark/` にあり、他のテストと一緒にビルドされ、`benchmark` ラベルで CTest に登録されます。テストケースには `DISABLED_` の接頭辞が付いているため、通常のテスト実行では飛ばされます。上の数値は `Release` ビルドで測っています。ビルドタイプを指定しない素の `make` も `Release` でビルドします。`Debug` のビルドでは、どの数値も数倍悪くなり、何とも比較できなくなります。

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel --target similarity_benchmark ann_recall_benchmark feed_benchmark stream_scale_benchmark
```

各ケースは、`--gtest_also_run_disabled_tests` と、そのケースだけを指定する `--gtest_filter` を付けて 1 つずつ実行しました。ほとんどのケースは数秒以内に終わるので、別のマシンで試すならこれらが向いています。

```bash
./build/bin/similarity_benchmark --gtest_also_run_disabled_tests --gtest_filter="*DISABLED_SearchByIdVectors"
./build/bin/similarity_benchmark --gtest_also_run_disabled_tests --gtest_filter="*DISABLED_CacheHitVsMiss"
./build/bin/feed_benchmark --gtest_also_run_disabled_tests --gtest_filter="*DISABLED_TopReadAtOneMillionItems"
./build/bin/ann_recall_benchmark --gtest_also_run_disabled_tests --gtest_filter="*IvfRecallVsNprobe*"
```

上のマシンで各ケースの 1 回の実行にかかった時間です。最も速い実行から最も遅い実行までを示します。

- 各 2 秒以内：`similarity_benchmark` のうち 7 ケース（走査、上位 k 件の選択、サンプリング、2 種類の検索、2 種類のキャッシュ）と、`feed_benchmark` の `TopReadAtOneMillionItems` と `RecWithFiftySeedsAndThousandNeighbours`。
- 4〜14 秒：`NormalizedSumsWithFiftySeedsAndThousandNeighbours`（4〜7 秒）と `DefragmentTime`（13〜14 秒）。
- 36〜69 秒：`similarity_benchmark` の 2 つのレコメンドのケース（36〜46 秒）、`ann_recall_benchmark` の 2 つの IVF のケース（39〜41 秒）、`ItemdelScanAtOneMillionContexts`（64〜69 秒）。
- 7〜10 分：`HnswRecallVsEfSearch`（9.5〜10.2 分）。ほぼすべてが 50,000 ベクトルのグラフ 4 つの構築に使われ、そのうち一様な 768 次元のグラフだけで 6 分近くかかりました。`StreamScale` の各設定（`NVECD_BENCH_CTX_BUFFER_SIZE` 20 で 7.1〜8.1 分、100 で 9.2〜9.6 分）も、大半はストリームの取り込みに使われています。

全体の 1 回の実行にかかった 48 分のうち、40 分以上はこの 5 つの長いケースでした。実行の方法は同じです。

```bash
./build/bin/ann_recall_benchmark --gtest_also_run_disabled_tests --gtest_filter="*HnswRecallVsEfSearch*"
NVECD_BENCH_SCALE=0.1 NVECD_BENCH_CTX_BUFFER_SIZE=20 NVECD_BENCH_RETRACT_ON_EVICT=0 \
  ./build/bin/stream_scale_benchmark --gtest_also_run_disabled_tests --gtest_filter="*DISABLED_StreamScale"
```

ストリームのベンチマークは 3 つの環境変数から設定を読みます。このページは `NVECD_BENCH_CTX_BUFFER_SIZE` 20 と 100 のそれぞれについて、`NVECD_BENCH_RETRACT_ON_EVICT` 0 と 1 の結果を載せています。

Linux では、ストリームのベンチマークに専用の一時ディレクトリを与えてください。このベンチマークはシステムの一時ディレクトリの下にスナップショットを書きます。一方、nvecd はグループやほかのユーザーが書き込めるディレクトリへのスナップショットの書き出しを拒否し、`/tmp` はこれに当たります。そのままでは、取り込みが終わったあとでケースが失敗します。

```bash
mkdir -m 700 -p "$HOME/nvecd-bench-tmp"
export TMPDIR="$HOME/nvecd-bench-tmp"
```
