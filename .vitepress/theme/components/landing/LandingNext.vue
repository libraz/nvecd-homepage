<script setup lang="ts">
import { useLocaleCopy } from '../../locale'

/** Closing entry points into the rest of the site. */

const COPY = {
  en: {
    title: 'Where to go next',
    links: [
      { text: 'Getting started', note: 'A longer session, with every score explained', link: '/docs/getting-started' },
      { text: 'Use cases', note: 'Four guides run against a live server', link: '/docs/use-cases/' },
      { text: 'Why nvecd', note: 'The problem it solves, and what it is not', link: '/why' },
      { text: 'FAQ', note: 'Short answers to the common questions', link: '/faq' }
    ]
  },
  ja: {
    title: '次に読むもの',
    links: [
      { text: 'クイックスタート', note: '長めのセッションと、各スコアの読み方', link: '/ja/docs/getting-started' },
      { text: 'ユースケース', note: '実際のサーバーで動かしたガイド 4 本', link: '/ja/docs/use-cases/' },
      { text: 'nvecd とは', note: '解決する問題と、対象としないこと', link: '/ja/why' },
      { text: 'FAQ', note: 'よくある質問への短い答え', link: '/ja/faq' }
    ]
  }
}

const t = useLocaleCopy(COPY)
</script>

<template>
  <nav class="nv-sec nv-next" aria-labelledby="next">
    <h2 id="next" class="nv-h2">{{ t.title }}</h2>
    <ul class="nv-next__grid">
      <li v-for="l in t.links" :key="l.link">
        <a :href="l.link">
          <span class="nv-next__text">{{ l.text }} <span class="nv-arrow" aria-hidden="true">→</span></span>
          <span class="nv-next__note">{{ l.note }}</span>
        </a>
      </li>
    </ul>
  </nav>
</template>
