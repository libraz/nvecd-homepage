<script setup lang="ts">
import { useLocaleCopy } from '../../locale'

/** What an evaluator checks before running it for real: restarts, read scaling, speed, licence. No line here is stronger than the page it links to. */

type Fact = { title: string; body: string; link: string; linkText: string; external?: boolean }

const COPY: Record<'en' | 'ja', { eyebrow: string; title: string; facts: Fact[] }> = {
  en: {
    eyebrow: 'Operations',
    title: 'Before you run it for real',
    facts: [
      {
        title: 'Survives a restart, once configured',
        body: 'Snapshots and a write-ahead log on local disk, once you turn them on. With the defaults the log is off and the only automatic snapshot follows the hourly decay pass, so a crash loses up to about an hour of writes.',
        link: '/faq#it-s-in-memory-what-exactly-do-i-lose-on-a-crash-or-a-power-failure',
        linkText: 'What a crash loses'
      },
      {
        title: 'Reads scale out',
        body: 'Replicas hold a full copy and serve queries. Writes go to the one primary. Failover is manual: an operator promotes a replica.',
        link: '/docs/replication',
        linkText: 'Replication'
      },
      {
        title: 'Measured, not estimated',
        body: 'The benchmarks call the library directly and measure the recall and latency of the data structures, not throughput through the server. A figure appears on the page only once it has been measured.',
        link: '/benchmarks',
        linkText: 'Benchmarks'
      },
      {
        title: 'MIT licensed, source on GitHub',
        body: 'C++17, one process on Linux or macOS. Packages for Enterprise Linux and Ubuntu, and a container image.',
        link: 'https://github.com/libraz/nvecd',
        linkText: 'libraz/nvecd',
        external: true
      }
    ]
  },
  ja: {
    eyebrow: '運用',
    title: '本番で使う前に',
    facts: [
      {
        title: '設定すれば、再起動してもデータが残る',
        body: 'スナップショットと先行書き込みログ（WAL）を、有効にすればローカルディスクに書きます。既定では WAL が無効で、自動で書かれるのは 1 時間ごとの減衰処理のあとのスナップショットだけです。そのため、クラッシュすると最大で約 1 時間分の書き込みを失います。',
        link: '/ja/faq#インメモリですよね。クラッシュや停電で具体的に何を失いますか',
        linkText: 'クラッシュで失うもの'
      },
      {
        title: '読み取りはレプリカで増やせる',
        body: 'レプリカは全データの複製を持ち、クエリに答えます。書き込みは 1 台のプライマリだけが受け付けます。フェイルオーバーは手動で、運用者がレプリカを昇格させます。',
        link: '/ja/docs/replication',
        linkText: 'レプリケーション'
      },
      {
        title: '数値は見積もらずに計測する',
        body: 'ベンチマークはライブラリを直接呼び出し、データ構造の再現率とレイテンシを計測します。サーバーを通したスループットは計測していません。ページに載る数値は、計測したものだけです。',
        link: '/ja/benchmarks',
        linkText: 'ベンチマーク'
      },
      {
        title: 'MIT ライセンス、ソースは GitHub に',
        body: 'C++17 で書かれ、Linux か macOS 上の 1 プロセスとして動きます。Enterprise Linux と Ubuntu のパッケージ、コンテナイメージがあります。',
        link: 'https://github.com/libraz/nvecd',
        linkText: 'libraz/nvecd',
        external: true
      }
    ]
  }
}

const t = useLocaleCopy(COPY)
</script>

<template>
  <section class="nv-sec nv-facts" aria-labelledby="in-production">
    <p class="nv-eyebrow">{{ t.eyebrow }}</p>
    <h2 id="in-production" class="nv-h2">{{ t.title }}</h2>
    <ul class="nv-facts__grid">
      <li v-for="f in t.facts" :key="f.title" class="nv-fact">
        <h3 class="nv-fact__title">{{ f.title }}</h3>
        <p class="nv-fact__body">{{ f.body }}</p>
        <a
          class="nv-fact__link"
          :href="f.link"
          v-bind="f.external ? { target: '_blank', rel: 'noreferrer' } : {}"
        >{{ f.linkText }} <span aria-hidden="true">→</span></a>
      </li>
    </ul>
  </section>
</template>
