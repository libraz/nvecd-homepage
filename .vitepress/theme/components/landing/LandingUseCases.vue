<script setup lang="ts">
import { computed } from 'vue'
import { useLocale, useLocaleCopy } from '../../locale'
import { commandIn, USE_CASES } from './use-cases'

/** One row per use case: what you want, the commands that do it, and the guide that walks through it. */

const COPY = {
  en: {
    eyebrow: 'Use cases',
    title: 'Is your feature one of these?',
    intro: 'Each row is a feature product teams build, the commands that do it, and the guide that builds it end to end against a live server.',
    commands: 'Commands',
    guide: 'Guide',
    all: 'All use cases',
    allHref: '/docs/use-cases/'
  },
  ja: {
    eyebrow: 'ユースケース',
    title: '作りたい機能は、この中にありますか',
    intro: 'よく作られる機能ごとに、使うコマンドと、実際のサーバーで最後まで組み立てるガイドを並べました。',
    commands: 'コマンド',
    guide: 'ガイド',
    all: 'ユースケース一覧',
    allHref: '/ja/docs/use-cases/'
  }
}

const t = useLocaleCopy(COPY)
const locale = useLocale()
const rows = computed(() =>
  USE_CASES.map((u) => ({
    ...u,
    commands: u.commands.map((c) => ({ ...c, text: commandIn(c.text, locale.value) })),
    text: u.copy[locale.value],
    href: u.guide[locale.value]
  }))
)
</script>

<template>
  <section class="nv-sec nv-uses" aria-labelledby="use-cases">
    <p class="nv-eyebrow">{{ t.eyebrow }}</p>
    <h2 id="use-cases" class="nv-h2">{{ t.title }}</h2>
    <p class="nv-sec__intro">{{ t.intro }}</p>

    <ol class="nv-uses__list">
      <li v-for="(r, i) in rows" :id="r.id" :key="r.id" class="nv-use">
        <div class="nv-use__want">
          <span class="nv-use__num" aria-hidden="true">{{ String(i + 1).padStart(2, '0') }}</span>
          <h3 class="nv-use__title">{{ r.text.title }}</h3>
          <p class="nv-use__text">{{ r.text.want }}</p>
        </div>
        <div class="nv-use__cmds" :aria-label="t.commands">
          <code v-for="c in r.commands" :key="c.text" class="nv-cmd" :class="`is-${c.lane}`">{{ c.text }}</code>
        </div>
        <a class="nv-use__guide" :href="r.href">
          <span class="nv-use__guide-label">{{ t.guide }}</span>
          <span class="nv-use__guide-name">{{ r.text.guideName }}</span>
          <span class="nv-arrow" aria-hidden="true">→</span>
        </a>
      </li>
    </ol>

    <p class="nv-sec__more"><a :href="t.allHref">{{ t.all }} <span aria-hidden="true">→</span></a></p>
  </section>
</template>
