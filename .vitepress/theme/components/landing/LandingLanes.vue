<script setup lang="ts">
import { useLocaleCopy } from '../../locale'

/**
 * What a caller brings: the events lane (required) and the vectors lane
 * (optional) running side by side across a full-width band, then turning in
 * to meet in one query. The lanes differ by stroke as well as hue, segmented
 * for events and solid for vectors. Each command is a line of the Try it session
 * further down, so the merge query returns that session's ranking.
 */

const COPY = {
  en: {
    eyebrow: 'What you bring',
    title: 'Events from your app, and vectors only if you have them',
    events: {
      tag: 'Required',
      label: 'From events: chosen together',
      body: 'Send what users do as it happens: who (a user or a session), which item, and how strongly. Items chosen by the same user are linked, and the links are the ranking.',
      cmd: 'EVENT alice ADD camera 100'
    },
    vectors: {
      tag: 'Optional',
      label: 'From vectors: similar',
      body: 'If you already have embeddings, store them per item. nvecd stores and searches vectors; it does not produce them.',
      cmd: 'VECSET camera 0.10 0.20 0.30 0.40'
    },
    merge: {
      label: 'One query, one ranking',
      body: 'SIM and REC blend both by default. Ask for one lane alone with mode=events or mode=vectors.',
      cmd: 'SIM camera 10 mode=fusion'
    },
    none: ['No model to train', 'No embedding model on the server', 'No batch job between an event and the answer']
  },
  ja: {
    eyebrow: '用意するもの',
    title: 'アプリの行動の記録と、あればベクトル',
    events: {
      tag: '必須',
      label: '行動から: 一緒に選ばれるもの',
      body: 'ユーザーの行動を、起きたときに送ります。誰が（ユーザーやセッション）、どのアイテムに、どれだけ強く。同じユーザーが選んだアイテム同士が結ばれ、その結びつきが順位になります。',
      cmd: 'EVENT alice ADD camera 100'
    },
    vectors: {
      tag: '任意',
      label: 'ベクトルから: 似ているもの',
      body: '埋め込みがすでにあれば、アイテムごとに保存します。nvecd はベクトルを保存して検索するだけで、ベクトルを作りはしません。',
      cmd: 'VECSET camera 0.10 0.20 0.30 0.40'
    },
    merge: {
      label: '1 回のクエリで、1 つの順位に',
      body: 'SIM と REC は、既定で両方を混ぜて答えます。片方だけ使うときは mode=events か mode=vectors を付けます。',
      cmd: 'SIM camera 10 mode=fusion'
    },
    none: ['学習させるモデルは不要', 'サーバー側に埋め込みモデルは不要', 'イベントから答えまでのバッチ処理は不要']
  }
}

const t = useLocaleCopy(COPY)
</script>

<template>
  <section class="nv-sec nv-band is-tint nv-lanes" aria-labelledby="what-you-bring">
    <p class="nv-eyebrow">{{ t.eyebrow }}</p>
    <h2 id="what-you-bring" class="nv-h2">{{ t.title }}</h2>

    <div class="nv-lanes__cols">
      <div v-for="lane in (['events', 'vectors'] as const)" :key="lane" class="nv-lane" :class="`is-${lane}`">
        <span class="nv-lane__bar" aria-hidden="true" />
        <p class="nv-lane__tag">{{ t[lane].tag }}</p>
        <h3 class="nv-lane__label">{{ t[lane].label }}</h3>
        <p class="nv-lane__body">{{ t[lane].body }}</p>
        <code class="nv-cmd" :class="`is-${lane}`">{{ t[lane].cmd }}</code>
      </div>
    </div>

    <!-- the two lanes turn in and meet: segmented amber from the left, solid violet from the right -->
    <div class="nv-lanes__merge" aria-hidden="true">
      <span class="is-events" />
      <span class="is-vectors" />
    </div>

    <div class="nv-lanes__result">
      <h3 class="nv-lane__label">{{ t.merge.label }}</h3>
      <p class="nv-lane__body">{{ t.merge.body }}</p>
      <code class="nv-cmd is-fusion">{{ t.merge.cmd }}</code>
    </div>

    <ul class="nv-lanes__none">
      <li v-for="n in t.none" :key="n">{{ n }}</li>
    </ul>
  </section>
</template>
