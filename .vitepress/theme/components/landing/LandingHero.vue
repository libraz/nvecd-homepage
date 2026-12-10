<script setup lang="ts">
import BehaviorReplay from '../BehaviorReplay.vue'
import { useLocaleCopy } from '../../locale'

/**
 * First screen of the landing page, read in this order: the product's name,
 * what it does (the statement), how to start, and the replay as the proof.
 * The name and the statement share the h1. The headline stays in ink; each signal gets one highlighter band in
 * its lane's mark (amber segmented for events, violet solid for vectors).
 *
 * Lines are set explicitly. A line is a list of units; in Japanese each unit
 * stays whole, so a narrow screen breaks only between phrases.
 */

type Unit = { text: string; lane?: 'events' | 'vectors' }[]

const COPY: Record<'en' | 'ja', {
  lines: Unit[][]
  lead: string
  start: { text: string; link: string }
}> = {
  en: {
    lines: [
      [[{ text: 'What ' }, { text: 'goes with', lane: 'events' }, { text: ' this item,' }]],
      [[{ text: 'and what ' }, { text: 'resembles', lane: 'vectors' }, { text: ' it' }]]
    ],
    lead: 'nvecd is an in-memory server for recommendations like “customers who viewed this also viewed” and related articles. Send it what your users do (views, purchases, clicks) and item vectors if you have them; one query returns one ranking.',
    start: { text: 'Get started', link: '/docs/getting-started' }
  },
  ja: {
    lines: [
      [[{ text: '「' }, { text: '一緒に選ばれるもの', lane: 'events' }, { text: '」と' }]],
      [[{ text: '「' }, { text: '似ているもの', lane: 'vectors' }, { text: '」を、' }], [{ text: '1 つの順位に。' }]]
    ],
    lead: 'nvecd は、「この商品を見た人はこちらも」や関連記事のようなレコメンドを返すインメモリサーバーです。ユーザーの行動（閲覧・購入・クリックなど）と、あればアイテムのベクトルを送ると、1 回のクエリで 1 つの順位が返ります。',
    start: { text: 'はじめる', link: '/ja/docs/getting-started' }
  }
}

const t = useLocaleCopy(COPY)
</script>

<template>
  <header class="nv-hero">
    <h1 class="nv-hero__title">
      <span class="nv-hero__name">nvecd</span>
      <span class="nv-hero__statement">
      <span v-for="(line, l) in t.lines" :key="l" class="nv-hero__line">
        <span v-for="(unit, u) in line" :key="u" class="nv-hero__unit">
          <template v-for="(part, p) in unit" :key="p">
            <span v-if="part.lane" class="nv-mark" :class="`is-${part.lane}`">{{ part.text }}</span>
            <template v-else>{{ part.text }}</template>
          </template>
        </span>
      </span>
      </span>
    </h1>

    <div class="nv-hero__intro">
      <p class="nv-hero__lead">{{ t.lead }}</p>
      <div class="nv-hero__actions">
        <a class="nv-btn is-brand" :href="t.start.link">{{ t.start.text }}</a>
        <a class="nv-btn is-alt" href="https://github.com/libraz/nvecd" target="_blank" rel="noreferrer">GitHub</a>
      </div>
    </div>

    <div class="nv-hero__stage">
      <BehaviorReplay />
    </div>
  </header>
</template>
