<script setup lang="ts">
import { computed } from 'vue'
import { useLocale, useLocaleCopy } from '../../locale'

/**
 * Cold start: the adaptive fusion weights at a few neighbour counts, computed
 * from the documented defaults (docs/fusion.md, "Adaptive fusion").
 */

const MIN_VECTOR = 0.2
const MAX_VECTOR = 0.9
const MATURITY = 50
const NEIGHBOURS = [0, 10, 25, MATURITY]

const vectorWeight = (n: number) => MAX_VECTOR - Math.min(1, n / MATURITY) * (MAX_VECTOR - MIN_VECTOR)

const COPY = {
  en: {
    eyebrow: 'Cold start',
    title: 'A product added today is still recommended',
    body: [
      'A product added today, or an article published an hour ago, has no events yet, so nothing has been chosen with it. Its vector already places it next to similar items, and a fusion query ranks it from that.',
      'Turn on adaptive weighting and the blend follows each item’s history. An item not yet chosen with any other is judged almost entirely by its vector; once it has been chosen with 50 or more others, its co-occurrence partners, behaviour carries the ranking.'
    ],
    caption: 'Weights with adaptive weighting on (adaptive=on) and the default settings. Without it, fusion uses a fixed 0.6 for vectors and 0.4 for events.',
    head: ['Co-occurrence partners', 'Vectors', 'Events'],
    more: 'How fusion weighs the two',
    link: '/docs/fusion'
  },
  ja: {
    eyebrow: 'コールドスタート',
    title: '今日追加した商品も、レコメンドに出る',
    body: [
      '今日追加した商品や 1 時間前に公開した記事には、まだイベントがなく、一緒に選ばれたものもありません。それでもベクトルがあれば、統合検索は内容の似たアイテムをもとに順位を付けます。',
      '適応的な統合を有効にすると、混ぜる割合がアイテムごとの履歴に合わせて変わります。まだ何とも一緒に選ばれていないアイテムはほぼベクトルだけで判断され、一緒に選ばれた相手（共起の相手）が 50 件以上になると、集まった行動が順位を決めます。'
    ],
    caption: '適応的な統合を有効にした場合（adaptive=on）の、既定の設定での重みです。付けない場合は、ベクトル 0.6、イベント 0.4 の固定の割合で混ぜます。',
    head: ['共起の相手の数', 'ベクトル', 'イベント'],
    more: '2 つの混ぜ方の詳細',
    link: '/ja/docs/fusion'
  }
}

const t = useLocaleCopy(COPY)
const locale = useLocale()
const rows = computed(() =>
  NEIGHBOURS.map((n) => {
    const v = Number(vectorWeight(n).toFixed(2))
    return { label: n >= MATURITY ? `${n}+` : String(n), vector: v, events: Number((1 - v).toFixed(2)) }
  })
)
const fmt = (w: number) => w.toFixed(2).replace(/0$/, '')
</script>

<template>
  <section class="nv-sec nv-cold" aria-labelledby="cold-start">
    <p class="nv-eyebrow">{{ t.eyebrow }}</p>
    <h2 id="cold-start" class="nv-h2">{{ t.title }}</h2>

    <div class="nv-cold__grid">
      <div class="nv-cold__text">
        <p v-for="(p, i) in t.body" :key="i">{{ p }}</p>
        <p class="nv-sec__more"><a :href="t.link">{{ t.more }} <span aria-hidden="true">→</span></a></p>
      </div>

      <figure class="nv-cold__fig" :lang="locale">
        <table class="nv-cold__table">
          <thead>
            <tr>
              <th scope="col">{{ t.head[0] }}</th>
              <th scope="col" class="is-vectors">{{ t.head[1] }}</th>
              <th scope="col" class="is-events">{{ t.head[2] }}</th>
              <td aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.label">
              <th scope="row">{{ r.label }}</th>
              <td class="is-vectors">{{ fmt(r.vector) }}</td>
              <td class="is-events">{{ fmt(r.events) }}</td>
              <td class="nv-cold__bar-cell" aria-hidden="true">
                <div class="nv-cold__bar">
                  <span class="nv-cold__seg is-vectors" :style="{ flexGrow: r.vector }" />
                  <span class="nv-cold__seg is-events" :style="{ flexGrow: r.events }" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <figcaption>
          {{ t.caption }}
        </figcaption>
      </figure>
    </div>
  </section>
</template>
