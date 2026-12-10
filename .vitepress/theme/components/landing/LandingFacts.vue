<script setup lang="ts">
import { useLocaleCopy } from '../../locale'

/** What an evaluator checks before running it for real: restarts, read scaling, speed, licence. */

type Fact = { title: string; body: string; link: string; linkText: string; external?: boolean }

const COPY: Record<'en' | 'ja', { eyebrow: string; title: string; facts: Fact[] }> = {
  en: {
    eyebrow: 'In production',
    title: 'Before you run it for real',
    facts: [
      {
        title: 'Survives a restart',
        body: 'Snapshots and a write-ahead log on local disk. On startup the server loads the latest snapshot and replays the log after it.',
        link: '/docs/persistence',
        linkText: 'Persistence'
      },
      {
        title: 'Reads scale out',
        body: 'Replicas hold a full copy and serve queries. Writes go to the one primary, and a replica can take over its role.',
        link: '/docs/replication',
        linkText: 'Replication'
      },
      {
        title: 'Measured, not claimed',
        body: 'Latency and throughput are measured on a real build and published as data, not estimated.',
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
    eyebrow: '本番での運用',
    title: '本番で使う前に',
    facts: [
      {
        title: '再起動してもデータが残る',
        body: 'スナップショットと先行書き込みログ（WAL）をローカルディスクに書きます。起動時に最新のスナップショットを読み込み、その後のログを再生します。',
        link: '/ja/docs/persistence',
        linkText: '永続化'
      },
      {
        title: '読み取りはレプリカで増やせる',
        body: 'レプリカは全データの複製を持ち、クエリに答えます。書き込みは 1 台のプライマリだけが受け付け、その役割はレプリカに引き継げます。',
        link: '/ja/docs/replication',
        linkText: 'レプリケーション'
      },
      {
        title: '速度は実測で',
        body: 'レイテンシとスループットは、実際のビルドで計測した値をデータとして公開しています。見積もりではありません。',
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
