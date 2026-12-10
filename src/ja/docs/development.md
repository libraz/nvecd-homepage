---
title: "開発ガイド - nvecd のビルドとテスト"
description: "nvecd 本体に手を入れるための情報です。リポジトリの構成、ビルドとテストの回し方、Makefile ターゲット、テストの種類、サニタイザーとカバレッジ、フォーマット、lint、CI、取り決めを扱います。"
---

# 開発

nvecd に変更を加えるときは、`make` でビルドし、`make test` でテストを実行し、提出前に `make format` と `make lint` を実行します。このページでは、コードの配置、ビルドとテストの回し方、テストの種類、サニタイザーとカバレッジのビルド、フォーマットと lint、継続的インテグレーションの実際の内容、そして変更が従うべき取り決めを扱います。

初回のビルド手順は [インストール](/ja/docs/installation) にあります。以下は configure 済みの `build/` ディレクトリがある前提です。

## リポジトリの構成

ソースは関心事ごとに `src/` の下で分かれています。各サブディレクトリが 1 つの静的ライブラリになります。ただし `src/client/` は共有のクライアントライブラリを、`src/cli/` は `nvecd-cli` をビルドします。

| ディレクトリ | 内容 |
|---|---|
| `src/utils/` | `Expected`、`Error`、構造化ログ、文字列・メモリ・パス・ネットワークのヘルパー、ファイルディスクリプタとフラグの RAII ガード |
| `src/config/` | YAML パーサー、検証に使う JSON スキーマ、ビルド時に生成されるその埋め込みコピー、`CONFIG SHOW` の整形、実行時変数マネージャ |
| `src/events/` | コンテキストごとのアイテムの状態（コンテキスト内のスコア）、共起インデックス、`ADD` の重複除去キャッシュ |
| `src/vectors/` | ベクトルストア、HNSW と IVF のインデックス、メタデータストアとフィルタ、CPU 機能検出、スカラー・AVX2・NEON の距離カーネル |
| `src/similarity/` | 近似インデックス（ANN）を所有し、ベクトルと共起のシグナルを組み合わせる検索エンジン |
| `src/cache/` | クエリキャッシュ、そのキー生成と MD5、LZ4 による結果圧縮、実行時に有効・無効を切り替えるコントローラ |
| `src/storage/` | スナップショット形式、fork 方式とロック方式のスナップショットセッション、チェックポイントのサイドカーを持つ先行書き込みログ |
| `src/server/` | 接続アクセプタ、I/O リアクタとその多重化バックエンド、スレッドプール、コマンドパーサーとディスパッチャ、コマンドごとのハンドラ、HTTP サーバー、レート制限、バックグラウンドのスケジューラ |
| `src/client/` | C++ と C のクライアントライブラリ。1 つの共有ライブラリとしてビルドされます |
| `src/cli/` | `nvecd-cli` |

`src/main.cpp` はサーバーのエントリポイントで、引数の解析、ログ設定の適用、起動と停止の制御しか行いません。

`src/` の外では、`tests/` が CTest のツリー、`e2e/` が Python のエンドツーエンドスイート、`examples/` が注釈付きの設定ファイル、`support/` が開発用スクリプトと設定ドキュメントの生成器、`third_party/` が `FetchContent` の宣言、`cmake/` がパッケージ設定とアンインストールのテンプレートを保持します。

新しいモジュールを足すときは、専用のサブディレクトリを作り、`src/CMakeLists.txt` に静的ライブラリを追加して、同ファイル末尾の `-Werror=switch` 対象リストに登録します。依存は内向きです。`nvecd_utils` は nvecd の他のどれにも依存せず、`nvecd_server` はすべてに依存してかまいません。

## ビルドとテストの回し方

```bash
make            # 必要なら configure してからコア数だけ並列にビルド
make test       # ビルドしてから CTest を実行
make rebuild    # build/ を削除して一からビルド
make run        # ビルドして examples/config.yaml でサーバーを起動
```

素の `make` は `Release` でビルドするため、アサーションは取り除かれます。アサーションを動かすツリーは `-DCMAKE_BUILD_TYPE=Debug` で configure してください。`make` は既存の CMake キャッシュを再利用します。CMake オプションを変えるには、新しい値で configure をやり直します。

```bash
make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Debug -DENABLE_ASAN=ON" configure
make
```

テストの実行は 3 つの変数で調整します。

```bash
make test TEST_JOBS=1                  # 逐次実行
make test TEST_JOBS=2 TEST_VERBOSE=1   # 2 並列かつ詳細出力
make test TEST_DEBUG=1                 # CTest に --debug を渡す
```

| 変数 | 既定値 | 効果 |
|---|---|---|
| `TEST_JOBS` | 4 | CTest の並列ジョブ数 |
| `TEST_VERBOSE` | 0 | `--verbose` を追加する |
| `TEST_DEBUG` | 0 | `--debug` を追加する |

## Makefile のターゲット

`make help` でターゲット一覧とテスト用変数を表示できます。全ターゲットは次のとおりです。

| ターゲット | 内容 |
|---|---|
| `help` | ターゲット一覧とテスト用変数を表示します |
| `configure` | `PREFIX` を `CMAKE_INSTALL_PREFIX` として、`CMAKE_OPTIONS` があればそれも添えて `build/` へ CMake を実行します |
| `build` | 既定のターゲット。configure してから並列にビルドします |
| `test` | ビルドしてから、`TEST_JOBS`、`TEST_VERBOSE`、`TEST_DEBUG` を反映して CTest を実行します |
| `test-full` | コア数と同じ並列度で `test` を実行します |
| `test-sequential` | 並列度 1 で `test` を実行します。競合下でのみ失敗するテストの切り分けに使います |
| `test-verbose` | CTest の詳細出力付きで `test` を実行します |
| `quick-test` | ビルドしてから、イベントストアとベクトルストアに名前が一致するテストだけを実行します。編集とテストを短い間隔で繰り返すときに使います |
| `clean` | `build/` を削除します |
| `rebuild` | `clean` に続けて `build` を実行します |
| `install` | ビルドしてから `PREFIX` へインストールします |
| `uninstall` | そのビルドのインストールマニフェストに載っているファイルを削除します |
| `format` | `src/` と `tests/` の `.cpp` と `.h` をすべて `clang-format` で書き換えます |
| `format-check` | 同じファイル群を検査のみのモードで確認し、変更が必要な最初のファイルで失敗します |
| `lint` | フォーマットとビルドを行い、すべてのソースに `clang-tidy` をかけます |
| `lint-diff` | 同じことを、作業ツリーで変更された `src/` 配下の `.cpp` に限って行います |
| `lint-diff-main` | 同じことを、`main` からの差分に限って行います |
| `run` | ビルドしてから `examples/config.yaml` でサーバーを起動します。ファイルがなければ失敗します |
| `e2e-test` | ビルドしてから Python スイート全体を実行します |
| `e2e-test-smoke` | ビルドしてから Python のスモークテストだけを実行します |
| `e2e-test-commands` | ビルドしてから Python のコマンド別テストだけを実行します |
| `pkg-rpm-el9`、`pkg-rpm-el10`、`pkg-rpm-all` | Enterprise Linux 9 向け、10 向け、またはその両方の RPM パッケージを、コンテナ内でホストのアーキテクチャ向けに `dist/rpm` へビルドします |
| `pkg-deb-jammy`、`pkg-deb-noble`、`pkg-deb-all` | Ubuntu 22.04 向け、24.04 向け、またはその両方の DEB パッケージを、コンテナ内でホストのアーキテクチャ向けに `dist/deb` へビルドします |
| `pkg-all` | `pkg-rpm-all` に続けて `pkg-deb-all` を実行します |
| `pkg-verify-rpm-el9`、`pkg-verify-rpm-el10`、`pkg-verify-deb-jammy`、`pkg-verify-deb-noble`、`pkg-verify-all` | ビルド済みのパッケージをそのディストリビューションのクリーンなコンテナにインストールし、インストールの検査を実行します。`pkg-verify-all` は 4 つすべてを対象にします |
| `docker-build` | コンテナイメージを `nvecd:latest` としてビルドします |

`pkg-*` ターゲットと `docker-build` は、2 つの変数を読みます。

| 変数 | 決めるもの | 既定値 |
|---|---|---|
| `NVECD_VERSION` | バージョン | 最新の git タグ。なければ `0.0.0` |
| `BUILD_JOBS` | ビルドの並列度 | `4` |

パッケージは最後のコミットからビルドするため、コミットしていない変更は入りません。イメージは作業ツリーからビルドします。

既定値を上書きする変数が、ほかに 3 つあります。

| 変数 | 上書きするもの |
|---|---|
| `PREFIX` | インストール先 |
| `CLANG_FORMAT` | フォーマッターのバイナリ |
| `CMAKE_OPTIONS` | configure への追加引数 |

## テストの種類

種類は 3 つあります。既定の `ctest` の実行で実行されるのは最初の 2 つで、Python のエンドツーエンドスイートは明示的に呼び出したときだけ実行されます。

| 種類 | 場所 | 既定の `ctest` の実行 | `main` の CI | `develop` の CI |
|---|---|---|---|---|
| CTest のユニットテスト | `tests/` | 実行される | 実行される | 実行される |
| integration ラベルのテスト | `tests/integration/` | 実行される | 実行されない | 実行されない |
| Python のエンドツーエンドスイート | `e2e/` | 実行されない。`e2e-test` 系のターゲットで実行する | 実行されない | 実行される |

通常の実行は `tests/benchmark/` のベンチマークバイナリを飛ばします。下の [ベンチマーク](/ja/docs/development#ベンチマーク) を参照してください。

### CTest のユニットテスト

スイートの大半は `gtest_discover_tests` で登録された GoogleTest のバイナリで、領域ごとに 1 つの実行ファイルが `tests/` の下に `src/` と同じ構成で並びます。まとめて実行するには CTest を使います。

```bash
ctest --test-dir build --output-on-failure
```

バイナリを直接実行することもできます。こちらのほうが速く、GoogleTest 自身の絞り込みが使えます。

```bash
./build/bin/event_store_test
./build/bin/event_store_test --gtest_filter="EventStoreTest.*"
```

この種類のうち 2 つは、GoogleTest のバイナリではありません。

ラベル `docs` を持つ `docs_contract_test` は、ドキュメントをソースと突き合わせます。確認するのは次のことです。

- 生成される設定リファレンスと設定例が最新である。
- スキーマの各キーが解析され、参照でき、`src/config/` の外から実際に読まれている。
- プロトコルのページが約束するフィールド名とステータス語が、ソースに同じ綴りで存在する。
- 英語版と日本語版が、同じ事実を述べている。
- すべてのエラーコードに、生成箇所がある。

存在しない応答フィールドをドキュメントに書けば、ここで落ちます。

ラベル `install` を持つ `install_consumer_smoke` は、使い捨てのプレフィックスへプロジェクトをインストールし、エクスポートされた CMake パッケージに対して小さな利用側のプログラムをビルドします。

テストには、この 2 つ以外にもラベルが付いています。`integration`、`benchmark`、`http`、`client`、`e2e`、`sanitizer`、`concurrency`、`crash` です。`ctest -L` で選択し、`ctest --label-exclude` で除外します。

### integration ラベルの付いたテスト

`tests/integration/` には、実際のソケットでサーバーを起動したり、スナップショットのために fork したりするテストが入っています。ミリ秒ではなく秒単位で動くテストです。対象は次のとおりです。

- 全コマンドのエンドツーエンドの確認
- 負荷下でのリアクタの挙動
- 並行性
- 敵対的な入力
- キャッシュの挙動
- メトリクス
- スケールのシナリオ
- クラッシュを含む、先行書き込みログの復旧

これらは `integration` ラベルで登録され、ローカルの既定の `ctest` 実行には含まれます。

```bash
ctest --test-dir build -L integration --output-on-failure
ctest --test-dir build --label-exclude integration --output-on-failure
```

継続的インテグレーションが実行するのは、後者の形です。そのため、これらのテストを検証するのは、ローカルで実行した人だけです。

### Python のエンドツーエンドスイート

`e2e/` は、CTest が関知しない独立したテストです。ビルド済みのサーバーを、実際の TCP と HTTP の接続を通じて `pytest` で駆動します。実行できるのは `e2e-test` 系のターゲットからだけです。

```bash
make e2e-test
make e2e-test-smoke
make e2e-test-commands
```

このスイートには、Python 3 のインタープリターと、インストール済みの `pytest`、`pytest-timeout` が必要です。要求されるインタープリターのバージョンは、`e2e/pyproject.toml` に記録されています。

テストは `smoke`、`commands`、`edge_cases`、`workflows` に分かれます。これらは pytest のマーカーとして登録されているため、`-m` で部分選択もできます。

フィクスチャーは、セッションごとに 1 つのサーバーを起動します。ポートは実行時に選び、スナップショットディレクトリは専用の一時ディレクトリで、パスワードはフィクスチャーが設定します。バイナリは `build/bin/nvecd` にあるものとして扱います。サニタイザービルドなど、別のビルドツリーのバイナリを使うには、`NVECD_E2E_BINARY` を指定します。

### ベンチマーク

`tests/benchmark/` には、計測用のバイナリが 4 つあります。`similarity_benchmark`、`ann_recall_benchmark`、`feed_benchmark`、`stream_scale_benchmark` です。テストには `DISABLED_` の接頭辞が付いているため通常の実行では飛ばされ、コストはかかりません。何を測り、どう実行するかは [ベンチマーク](/ja/benchmarks) を参照してください。

## サニタイザービルド

サニタイザーは configure 時のオプションなので、使用中のビルドディレクトリを再 configure するのではなく、それぞれ別のビルドディレクトリを用意します。

```bash
cmake -B build-asan -DCMAKE_BUILD_TYPE=Debug -DENABLE_ASAN=ON
cmake --build build-asan --parallel
ctest --test-dir build-asan --output-on-failure

cmake -B build-tsan -DCMAKE_BUILD_TYPE=Debug -DENABLE_TSAN=ON
cmake --build build-tsan --parallel
ctest --test-dir build-tsan -L concurrency --output-on-failure
```

この 2 つを、1 つのビルドで組み合わせることはできません。ThreadSanitizer で走らせる価値が最も高いのは、`sanitizer` と `concurrency` のラベルが付いたテストです。近似インデックスのテスト、インデックスの共通契約テスト、類似度の並行ストレステストが該当します。

## カバレッジ

```bash
cmake -B build-coverage -DCMAKE_BUILD_TYPE=Debug -DENABLE_COVERAGE=ON
cmake --build build-coverage --parallel
cmake --build build-coverage --target coverage
```

`coverage` ターゲットは、カウンタを 0 に戻し、スイート全体を並列に実行し、データを収集します。そのデータを `src/` に絞り込み、`build-coverage/coverage/html/` に HTML を出力します。

このターゲットが定義されるのは、`lcov` と `genhtml` の両方がパス上にあるときだけです。なければ CMake が configure 時に警告し、ターゲットは作られません。`coverage-clean` は、カウンタを 0 に戻して出力ディレクトリを削除します。

## フォーマット

ツリー全体を整形するには `make format`、変更せずに検査するだけなら `make format-check` を実行します。

```bash
make format
make format-check
```

フォーマットには `clang-format` を使い、設定はリポジトリ直下の `.clang-format` にあります。Google スタイル、C++17、1 行 120 桁、インデント 2 スペース、ポインタは型側に寄せ、インクルードはソートして再グループ化します。

`format` は、ファイルをその場で書き換えます。`format-check` は検査専用の対になるターゲットで、同じファイル群を `--dry-run --Werror` で確認します。`develop` への push ごとに、develop 用のワークフローがこれを実行します。

どちらも、`src/` と `tests/` の `.cpp` と `.h` をすべて対象にします。マシン上でバイナリ名が `clang-format` でない場合は、`CLANG_FORMAT` を使います。

```bash
make CLANG_FORMAT=clang-format-18 format
```

## Lint

```bash
make lint
make lint-diff
make lint-diff-main
```

いずれも `support/dev/run-clang-tidy.sh` に処理を委ねます。3 つとも `format` と `build` に依存するため、確認の前にファイルを書き換えてコンパイルします。

| ターゲット | 検査するファイル | 実行方法 |
|---|---|---|
| `lint` | すべてのソースファイル | `run-clang-tidy` が使えるときは並列。並列数は `JOBS` で指定しない限り 4 |
| `lint-diff` | `HEAD` との差分がある `src/` 配下の `.cpp`。ステージ済みかどうかは問わない | 逐次 |
| `lint-diff-main` | `main` との差分がある `src/` 配下の `.cpp` | 逐次 |

スクリプトにはコンパイル済みのビルドが必要です。翻訳単位ごとの正確なフラグを `build/compile_commands.json` から読むためで、ビルドディレクトリかそのファイルがなければ、エラーで停止します。コンパイルデータベースなしにソースへ直接 `clang-tidy` をかけても動きません。ソースは生成されたヘッダや取得されたヘッダを取り込んでおり、その場所を知っているのはビルドだけだからです。

スクリプトは、すべてのファイルに 1 つの設定を適用します。リポジトリ直下の `.clang-tidy` を、`--config-file` で明示的に渡します。この設定は、コンパイラ診断とアナライザー診断に加えて、`cppcoreguidelines`、`modernize`、`performance`、`readability` の各系統を有効にし、ヘッダの診断は `src/` に限定します。

警告が出ても失敗にはなりません。スクリプトは警告を表示して件数を報告するだけなので、lint の出力は読む必要があります。終了ステータスを変えるのはエラーです。

| 結果 | 終了ステータス |
|---|---|
| 警告のみ | 失敗しない。警告と件数を表示する |
| `src/` 配下のファイルのエラー。`clang-tidy` でコンパイルできないファイルも含む | 1。エラーを表示する |
| `src/` について何も報告せずに失敗した `clang-tidy` の実行 | 1 |
| クローンで解決できない `--diff` の基点 | 2 |

`clang-tidy` と `run-clang-tidy` は、1 つの規則で探します。スクリプトは、見つけたバージョンを表示します。

1. `PATH`
2. Homebrew の `llvm@18`
3. Homebrew の `llvm`

`LLVM_BIN` にディレクトリを指定すると、両方をそこから取ります。`PATH` 上のものより新しいリリースを SDK が必要とするマシン向けです。

## 生成されるドキュメント

設定オプションを変更するには、`src/config/config-schema.json` を編集して `python3 support/generate_config_docs.py` を実行します。生成された表を手で編集してはいけません。

ドキュメントの一部は書かれたものではなく生成されたものです。設定オプションの型、既定値、受け付ける範囲、両言語の説明文は、すべて `src/config/config-schema.json` を正とします。`support/generate_config_docs.py` がこれを 3 つの成果物に描画します。

- `examples/config.yaml`。ヘッダコメントを含めて全体を生成します。
- `docs/en/configuration.md` のオプション表。スキーマのセクションごとに 1 つです。
- `docs/ja/configuration.md` のオプション表。同じ組み合わせです。

2 つの設定ガイドで、生成器が書き換えるのはファイル全体ではなく、`<!-- BEGIN GENERATED: options <section> -->` と `<!-- END GENERATED: options <section> -->` で区切られた領域だけです。末端のキーを持つスキーマのセクションごとに、1 組あります。マーカーの外はすべて手書きの文章で、生成器は手を触れません。マーカーの間はすべて、実行のたびに上書きされます。

したがって設定オプションを追加または変更するには、スキーマを編集して生成器を再実行します。

```bash
python3 support/generate_config_docs.py
```

::: warning 生成ファイルは上書きされる

生成器は、書き換えた成果物を表示し、すでに最新のものには何もしません。描画された表や `examples/config.yaml` を手で編集してはいけません。次回の実行で失われます。これは日本語の文言についても同じです。日本語の表は、各キーの `description_ja` から文言を取り、それがなければ `description` にフォールバックします。オプションを翻訳するには、日本語の表を編集するのではなく、スキーマに `description_ja` を足します。

:::

マーカーとスキーマが食い違うと、次のようになります。

| 食い違い | 結果 |
|---|---|
| スキーマに存在しないセクションを指す領域がある | 生成器がエラーで止まる。スキーマのセクションを改名するときは、その領域も改名する |
| あるセクションのマーカーがガイドから欠けている | そのセクションは警告なしに描画されず、その言語の表だけが手作業の更新でずれていく |

チェックモードは何も書かずに報告します。

```bash
python3 support/generate_config_docs.py --check
```

スキーマと食い違っている成果物をすべて挙げ、終了ステータスを 0 以外にします。`--source-root` を使うと、スクリプト自身が置かれているチェックアウトとは別のチェックアウト を対象にできます。

`Makefile` にも、どのワークフローのステップにも、生成器を実行するものはありません。自動的に実行される唯一の経路は `docs_contract_test` で、最初のチェックとして、チェックモードで呼ばれます。このテストのラベルは `integration` ではなく `docs` なので、継続的インテグレーションも実行します。スキーマを変更して再生成せずにコミットすれば、そこで失敗します。

## 継続的インテグレーション

ワークフローは 2 つあります。どちらも Ubuntu で動き、変更が Markdown、`docs/`、ライセンスに限られる場合は実行をスキップします。次の表は、それぞれが行うことを示します。

| | `.github/workflows/ci.yml` | `.github/workflows/develop-ci.yml` |
|---|---|---|
| トリガー | `main` への push と、`main` に対するプルリクエスト | `develop` への push。同じブランチに新しい push があると、実行中のものは取り消される |
| ビルド | `NVECD_PORTABLE_BUILD=ON` の `Debug`。Ubuntu のみ | 同じ `Debug` のポータブルビルド。Ubuntu と LLVM 18 |
| カバレッジ | `CMAKE_CXX_FLAGS` と `CMAKE_C_FLAGS` に `--coverage` を手で足す。生の `gcov` データをアップロードする | なし |
| テスト | `ctest --label-exclude integration` | `ctest --label-exclude integration` |
| Python のエンドツーエンドスイート | 実行しない | `build/bin/nvecd` に対して実行する |
| フォーマット | `format-check` は実行しない | `make format-check` |
| `clang-tidy` | `lint` は実行しない | push で変更された `src/` 配下の `.cpp` に対する `run-clang-tidy.sh --diff` |
| サニタイザー | 実行しない | 実行しない |

この表から、次のことが言えます。

- macOS は対応プラットフォームですが、自動的な検証はありません。
- `NVECD_PORTABLE_BUILD=ON` なので、テストされるバイナリはランナー自身のアーキテクチャではなく、ベースラインのアーキテクチャ向けにビルドされます。
- `main` のカバレッジは `ENABLE_COVERAGE` オプションを通らないため、`coverage` ターゲットとその `lcov` による絞り込みは関与しません。
- どちらのワークフローも、`integration` ラベルのテスト、サニタイザー、push で変更されていないファイルへの `clang-tidy` を実行しません。これらは、変更を提出する前に貢献者が自分で確認する範囲です。スナップショット、fork、先行書き込みログの復旧に関するテストは、ローカルで検証されるか、まったく検証されないかのどちらかです。

## 取り決め

コミットの件名は Conventional Commits に従い、上で述べた領域に対応する 6 つのスコープのいずれかを使います。`cache`、`server`、`events`、`vectors`、`similarity`、`client` です。コメントと識別子は英語で、失敗は例外ではなく `Expected<T, Error>` で伝播します。

エラーコードはモジュールごとに帯で分割されており、新しいモジュールは他のモジュールの帯を延長せずに未使用の帯を取ります。

| 範囲 | モジュール |
|---|---|
| 0-999 | 一般 |
| 1000-1999 | 設定 |
| 2000-2999 | イベント処理 |
| 3000-3999 | コマンド解析 |
| 4000-4999 | ベクトルと類似度 |
| 5000-5999 | ストレージとスナップショット |
| 6000-6999 | ネットワークとサーバー |
| 7000-7999 | クライアント |
| 8000-8999 | キャッシュ |

列挙に加える新しいコードには、少なくとも 1 つの生成箇所が必要です。`docs_contract_test` は、何も生成できないコードで失敗します。例外は、テストに組み込まれた固定の一覧に載っているコードです。この一覧は減らすことしかできません。そのため、送出するコードパスより先にコードだけを追加すると、スイートが壊れます。

失敗しうる新しい関数は `Expected<T, Error>` を返し、例外などの別の手段で失敗を知らせません。

## 関連ページ

- [インストール](/ja/docs/installation) - ビルドせずにリリース済みのパッケージを入れる方法
- [アーキテクチャ](/ja/docs/architecture) - ソースツリーが実装するコンポーネント、スレッド、ロック
- [パフォーマンス](/ja/docs/performance) - 各操作のコストとビルドの測り方
