<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import session, { eventCommand, simCommand, vecsetCommand } from '../../../src/data/quickstart-session'
import { useLocaleCopy } from '../locale'

/**
 * Replays the quick-start session as one looping sequence: events link items,
 * an events query ranks the neighbours, vectors arrive, and a fusion query
 * reorders the answer. Every command and score comes from quickstart-session.json.
 *
 * The server-rendered markup is the final frame, so readers without scripts and
 * crawlers get the complete figure. Autoplay starts only in view and never under
 * prefers-reduced-motion, where the step buttons switch frames instead.
 */

const COPY = {
  en: {
    aria:
      'Animation of the quick-start session. Two contexts record events on widget, gasket and flange, which links widget to gasket with weight 8000 and to flange with weight 9500. SIM widget in events mode ranks flange first. Vectors are then stored for widget and gasket. SIM widget in fusion mode ranks gasket first with 0.5972 and flange second with 0.4000.',
    steps: ['Events arrive', 'Ask by events', 'Add vectors', 'Blend both'],
    captions: [
      'Each EVENT records that a context acted on an item. Items acted on in the same context are linked, and the link weighs the product of the two scores.',
      'SIM in events mode ranks the items linked to widget by link weight. No vectors are involved.',
      'VECSET gives widget and gasket vectors, and their vectors are close. flange has no vector.',
      'mode=fusion blends both rankings into one. gasket, close by vector, now ranks above flange.'
    ],
    play: 'Play',
    pause: 'Pause',
    step: 'Step',
    events: 'events',
    fusion: 'fusion',
    eventsLegend: 'co-occurrence',
    vectorsLegend: 'vector similarity'
  },
  ja: {
    aria:
      'クイックスタートの操作を再生するアニメーション。2 つのコンテキストが widget、gasket、flange にイベントを記録し、widget と gasket が重み 8000、widget と flange が重み 9500 で結ばれる。イベントモードの SIM widget では flange が 1 位になる。続いて widget と gasket にベクトルを保存すると、フュージョンモードの SIM widget では gasket が 0.5972 で 1 位、flange が 0.4000 で 2 位になる。',
    steps: ['イベントが届く', 'イベントで問い合わせる', 'ベクトルを足す', '両方を統合する'],
    captions: [
      'EVENT は、あるコンテキストがアイテムを扱ったことを記録します。同じコンテキストで扱われたアイテム同士が結ばれ、結びつきの重みは 2 つのスコアの積です。',
      'イベントモードの SIM は、widget と結ばれたアイテムを重みの順に並べます。ベクトルは使いません。',
      'VECSET で widget と gasket にベクトルを与えます。2 つのベクトルは近く、flange にはベクトルがありません。',
      'mode=fusion で 2 つの順位を 1 つに統合します。ベクトルが近い gasket が flange より上に来ます。'
    ],
    play: '再生',
    pause: '一時停止',
    step: 'ステップ',
    events: 'events',
    fusion: 'fusion',
    eventsLegend: '共起',
    vectorsLegend: 'ベクトルの近さ'
  }
} as const

const t = useLocaleCopy(COPY)

// ---------------------------------------------------------------- Timeline

type Beat = { step: number; command: string; reply: string; ms: number }

const query = session.queryItem
const vectorOf = new Map(session.vectors.map((v) => [v.item, v]))

const BEATS: Beat[] = [
  ...session.events.map((e) => ({ step: 0, command: eventCommand(e), reply: 'OK EVENT', ms: 1100 })),
  { step: 1, command: simCommand('events'), reply: `OK RESULTS ${session.eventsRanking.length}`, ms: 2600 },
  ...session.vectors.map((v, i) => ({
    step: 2,
    command: vecsetCommand(v),
    reply: 'OK VECSET',
    ms: i === session.vectors.length - 1 ? 1700 : 1100
  })),
  { step: 3, command: simCommand('fusion'), reply: `OK RESULTS ${session.fusionRanking.length}`, ms: 1000 },
  { step: 3, command: simCommand('fusion'), reply: `OK RESULTS ${session.fusionRanking.length}`, ms: 4400 }
]
const LAST = BEATS.length - 1
/** The blank frame a loop restarts from. */
const BLANK = -1
const BLANK_MS = 800

const firstBeatOfStep = (step: number) => BEATS.findIndex((b) => b.step === step)
const lastBeatOfStep = (step: number) => BEATS.length - 1 - [...BEATS].reverse().findIndex((b) => b.step === step)
const SIM_EVENTS = firstBeatOfStep(1)
const FUSION_ENTER = firstBeatOfStep(3)

/** Beat at which each event lands, keyed by index into session.events. */
const eventBeat = (i: number) => i
const vectorBeat = (item: string) => firstBeatOfStep(2) + session.vectors.findIndex((v) => v.item === item)

// ---------------------------------------------------------------- Graph layout

// Items sit in one row with the query item in the middle. Each context sits
// between the query item and the neighbour it shares with it, the first above
// the row and the second below, so every context and its two items form a
// triangle whose base is the co-occurrence link.
const W = 520
const H = 226
const ROW_Y = 118
const ITEM = { w: 84, h: 28 }
const CTX = { w: 72, h: 28 }
const contexts = [...new Set(session.events.map((e) => e.ctx))]
const partnerOf = (ctx: string) => session.events.find((e) => e.ctx === ctx && e.item !== query)!.item
const itemX = { [query]: 260, [partnerOf(contexts[0])]: 64, [partnerOf(contexts[1])]: 456 }

type Node = { id: string; x: number; y: number; kind: 'ctx' | 'item'; beat: number }

const firstEventOf = (pick: (e: (typeof session.events)[number]) => boolean) => session.events.findIndex(pick)
const nodes: Node[] = [
  ...Object.entries(itemX).map(([id, x]) => ({
    id,
    x,
    y: ROW_Y,
    kind: 'item' as const,
    beat: firstEventOf((e) => e.item === id)
  })),
  ...contexts.map((c, i) => ({
    id: c,
    x: (itemX[query] + itemX[partnerOf(c)]) / 2,
    y: i === 0 ? 30 : 200,
    kind: 'ctx' as const,
    beat: firstEventOf((e) => e.ctx === c)
  }))
]
const at = (id: string) => nodes.find((n) => n.id === id) as Node

const memberships = session.events.map((e, i) => {
  const c = at(e.ctx)
  const it = at(e.item)
  const dir = c.y < ROW_Y ? 1 : -1
  return { x1: c.x, y1: c.y + (dir * CTX.h) / 2, x2: it.x, y2: it.y - (dir * ITEM.h) / 2, beat: eventBeat(i) }
})

// A link forms when the second item of the pair lands in the shared context; it
// weighs the product of the two scores, and its label sits on the triangle's side.
const links = contexts.map((c) => {
  const pair = session.events.map((e, i) => ({ e, i })).filter(({ e }) => e.ctx === c)
  const [a, b] = [at(query), at(partnerOf(c))]
  const above = at(c).y < ROW_Y
  const product = pair.reduce((p, { e }) => p * e.score, 1)
  return {
    item: b.id,
    x1: Math.min(a.x, b.x) + ITEM.w / 2,
    x2: Math.max(a.x, b.x) - ITEM.w / 2,
    formula: `${pair.map(({ e }) => e.score).join(' × ')} = `,
    product,
    beat: Math.max(...pair.map(({ i }) => i)),
    lx: (a.x + b.x) / 2,
    ly: above ? ROW_Y - 22 : ROW_Y + 32
  }
})

// Bars under each item that has a vector, one bar per dimension. The query
// item's glyph is pushed left, clear of the membership line rising to the lower context.
const BAR = { w: 7, gap: 3, max: 22 }
const allValues = session.vectors.flatMap((w) => w.values.split(' ').map(Number))
const vectorGlyphs = session.vectors.map((v) => {
  const values = v.values.split(' ').map(Number)
  const node = at(v.item)
  const span = values.length * (BAR.w + BAR.gap) - BAR.gap
  return {
    item: v.item,
    beat: vectorBeat(v.item),
    x: node.x - span / 2 - (node.id === query ? span / 2 : 0),
    y: ROW_Y + ITEM.h / 2 + 6 + BAR.max,
    cx: node.x - (node.id === query ? span / 2 : 0),
    bars: values.map((value, i) => ({ x: i * (BAR.w + BAR.gap), h: (value / Math.max(...allValues)) * BAR.max }))
  }
})

// The similarity arc joins the two vector glyphs from below.
const arc = (() => {
  const [a, b] = vectorGlyphs
  const y = a.y + 8
  return { d: `M${a.cx} ${y} Q${(a.cx + b.cx) / 2} ${y + 40} ${b.cx} ${y}`, beat: lastBeatOfStep(2) }
})()

// ---------------------------------------------------------------- Rankings

const ROW_H = 40
const eventsRows = session.eventsRanking.map((r) => ({
  ...r,
  width: Number(r.score) / Number(session.eventsRanking[0].score)
}))
const fusionRows = session.fusionRanking.map((r) => ({
  ...r,
  width: Number(r.score) / Number(session.fusionRanking[0].score),
  // Before the answer lands the rows hold the events order, so the reorder is visible.
  from: session.eventsRanking.findIndex((e) => e.item === r.item)
}))

// ---------------------------------------------------------------- Playback

const beat = ref(LAST)
const playing = ref(false)
const held = ref(false)
const reducedMotion = ref(false)
const root = ref<HTMLElement | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let observer: IntersectionObserver | undefined
let inView = false

const current = computed(() => (beat.value === BLANK ? null : BEATS[beat.value]))
const currentStep = computed(() => current.value?.step ?? BEATS[LAST].step)
const shown = (b: number) => beat.value >= b
const querying = computed(() => beat.value === SIM_EVENTS || beat.value >= FUSION_ENTER)

function schedule() {
  clearTimeout(timer)
  if (!playing.value || held.value || !inView) return
  const wait = beat.value === BLANK ? BLANK_MS : BEATS[beat.value].ms
  timer = setTimeout(() => {
    beat.value = beat.value >= LAST ? BLANK : beat.value + 1
    schedule()
  }, wait)
}

function setPlaying(on: boolean) {
  playing.value = on
  schedule()
}

function toggle() {
  // Restarting from the final frame replays from the top rather than looping in place.
  if (!playing.value && beat.value === LAST) beat.value = BLANK
  setPlaying(!playing.value)
}

function goToStep(step: number) {
  setPlaying(false)
  beat.value = lastBeatOfStep(step)
}

function hold(on: boolean) {
  held.value = on
  schedule()
}

onMounted(() => {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = media.matches
  if (reducedMotion.value || !root.value) return
  observer = new IntersectionObserver(
    ([entry]) => {
      inView = entry.isIntersecting
      // The first time the figure comes into view it starts from the top.
      if (inView && !playing.value && beat.value === LAST && !started) {
        started = true
        beat.value = BLANK
        setPlaying(true)
      } else {
        schedule()
      }
    },
    { threshold: 0.35 }
  )
  observer.observe(root.value)
})
let started = false

onBeforeUnmount(() => {
  clearTimeout(timer)
  observer?.disconnect()
})
</script>

<template>
  <figure
    ref="root"
    class="nv-replay"
    :class="{ 'is-reduced': reducedMotion }"
    role="group"
    :aria-label="t.aria"
    @mouseenter="hold(true)"
    @mouseleave="hold(false)"
    @focusin="hold(true)"
    @focusout="hold(false)"
  >
    <div class="nv-replay__bar">
      <ol class="nv-replay__steps">
        <li v-for="(label, i) in t.steps" :key="label">
          <button
            type="button"
            class="nv-replay__step"
            :class="{ 'is-current': currentStep === i, 'is-done': currentStep > i }"
            :aria-current="currentStep === i ? 'step' : undefined"
            @click="goToStep(i)"
          >
            <span class="nv-replay__num">{{ i + 1 }}</span>
            <span class="nv-replay__label">{{ label }}</span>
          </button>
        </li>
      </ol>
      <button
        type="button"
        class="nv-replay__play"
        :aria-label="playing ? t.pause : t.play"
        :aria-pressed="playing"
        @click="toggle"
      >
        <svg v-if="playing" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" /></svg>
      </button>
    </div>

    <div class="nv-replay__body">
      <svg class="nv-graph" :viewBox="`0 0 ${W} ${H}`" aria-hidden="true">
        <g class="nv-graph__members">
          <line
            v-for="(m, i) in memberships"
            :key="`m${i}`"
            class="nv-fade"
            :class="{ 'is-on': shown(m.beat) }"
            :x1="m.x1"
            :y1="m.y1"
            :x2="m.x2"
            :y2="m.y2"
          />
        </g>

        <path class="nv-graph__arc nv-fade" :class="{ 'is-on': shown(arc.beat) }" :d="arc.d" />

        <g v-for="l in links" :key="l.item" class="nv-fade" :class="{ 'is-on': shown(l.beat) }">
          <line class="nv-graph__link" :x1="l.x1" :y1="ROW_Y" :x2="l.x2" :y2="ROW_Y" />
          <text class="nv-graph__weight" :x="l.lx" :y="l.ly" text-anchor="middle"><tspan class="nv-graph__formula">{{ l.formula }}</tspan>{{ l.product }}</text>
        </g>

        <g
          v-for="v in vectorGlyphs"
          :key="v.item"
          class="nv-pop"
          :class="{ 'is-on': shown(v.beat) }"
          :transform="`translate(${v.x} ${v.y})`"
        >
          <rect
            v-for="(b, i) in v.bars"
            :key="i"
            class="nv-graph__bar"
            :x="b.x"
            :y="-b.h"
            :width="BAR.w"
            :height="b.h"
            rx="1.5"
          />
        </g>

        <g
          v-for="n in nodes"
          :key="n.id"
          class="nv-pop"
          :class="{ 'is-on': shown(n.beat) }"
          :transform="`translate(${n.x} ${n.y})`"
        >
          <circle
            v-if="n.id === query"
            class="nv-graph__ring"
            :class="{ 'is-active': querying }"
            r="38"
          />
          <rect
            :class="n.kind === 'ctx' ? 'nv-graph__ctx' : 'nv-graph__item'"
            :x="-(n.kind === 'ctx' ? CTX : ITEM).w / 2"
            :y="-ITEM.h / 2"
            :width="(n.kind === 'ctx' ? CTX : ITEM).w"
            :height="ITEM.h"
            :rx="n.kind === 'ctx' ? 15 : 7"
          />
          <text class="nv-graph__name" :class="`is-${n.kind}`" y="5" text-anchor="middle">{{ n.id }}</text>
        </g>
      </svg>

      <div class="nv-side">
        <div class="nv-term">
          <div class="nv-term__line">
            <span class="nv-term__prompt">&gt;</span>
            <span :key="beat" class="nv-term__cmd">{{ current?.command ?? '' }}</span>
          </div>
          <div class="nv-term__reply">{{ current?.reply ?? '' }}</div>
        </div>

        <div class="nv-rank">
          <div class="nv-rank__head">
            <span>mode={{ t.events }}</span>
          </div>
          <div class="nv-rank__rows" :style="{ height: `${eventsRows.length * ROW_H}px` }">
            <div
              v-for="(r, i) in eventsRows"
              :key="r.item"
              class="nv-rank__row nv-fade"
              :class="{ 'is-on': shown(SIM_EVENTS) }"
              :style="{ transform: `translateY(${i * ROW_H}px)` }"
            >
              <span class="nv-rank__pos">{{ i + 1 }}</span>
              <span class="nv-rank__item">{{ r.item }}</span>
              <span class="nv-rank__track"><span class="nv-rank__fill is-events" :style="{ transform: `scaleX(${r.width})` }" /></span>
              <span class="nv-rank__score is-events">{{ r.score }}</span>
            </div>
          </div>
        </div>

        <div class="nv-rank">
          <div class="nv-rank__head">
            <span>mode={{ t.fusion }}</span>
          </div>
          <div class="nv-rank__rows" :style="{ height: `${fusionRows.length * ROW_H}px` }">
            <div
              v-for="(r, i) in fusionRows"
              :key="r.item"
              class="nv-rank__row nv-fade nv-move"
              :class="{ 'is-on': shown(FUSION_ENTER) }"
              :style="{ transform: `translateY(${(shown(LAST) ? i : r.from) * ROW_H}px)` }"
            >
              <span class="nv-rank__pos">{{ (shown(LAST) ? i : r.from) + 1 }}</span>
              <span class="nv-rank__item">{{ r.item }}</span>
              <span class="nv-rank__track">
                <span
                  class="nv-rank__fill nv-grow"
                  :class="`is-${r.signal}`"
                  :style="{ transform: `scaleX(${shown(LAST) ? r.width : 0})` }"
                />
              </span>
              <span class="nv-rank__score nv-fade" :class="[`is-${r.signal}`, { 'is-on': shown(LAST) }]">{{ r.score }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="nv-replay__foot">
      <div class="nv-replay__captions">
        <p
          v-for="(caption, i) in t.captions"
          :key="i"
          class="nv-replay__caption nv-fade"
          :class="{ 'is-on': currentStep === i }"
          :aria-hidden="currentStep !== i"
        >
          {{ caption }}
        </p>
      </div>
      <div class="nv-replay__legend" aria-hidden="true">
        <span><i class="is-events" />{{ t.eventsLegend }}</span>
        <span><i class="is-vectors" />{{ t.vectorsLegend }}</span>
      </div>
    </div>
  </figure>
</template>

<style scoped>
.nv-replay {
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-pop: cubic-bezier(0.34, 1.56, 0.64, 1);
  --nv-row-h: 40px;

  margin: 28px 0 8px;
  padding: 18px 20px 16px;
  background: var(--nv-panel-bg);
  border: 1px solid var(--nv-panel-border);
  border-radius: 14px;
}

/* ------------------------------------------------------------ Step bar */
.nv-replay__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.nv-replay__steps {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.vp-doc .nv-replay__steps {
  margin: 0;
  padding: 0;
}

.vp-doc .nv-replay__steps > li {
  margin: 0;
}

.vp-doc .nv-replay__steps > li::before {
  display: none;
}

.nv-replay__step {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 12px 0 6px;
  font-family: var(--vp-font-family-base);
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-3);
  border-radius: 9px;
  transition: color 180ms var(--ease-out), background-color 180ms var(--ease-out);
}

.nv-replay__num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  border: 1px solid var(--vp-c-divider);
  border-radius: 50%;
  transition: background-color 180ms var(--ease-out), border-color 180ms var(--ease-out), color 180ms var(--ease-out);
}

.nv-replay__step.is-done {
  color: var(--vp-c-text-2);
}

.nv-replay__step.is-done .nv-replay__num {
  border-color: color-mix(in srgb, var(--vp-c-brand-3) 40%, transparent);
  color: var(--vp-c-brand-1);
}

.nv-replay__step.is-current {
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
}

.nv-replay__step.is-current .nv-replay__num {
  color: var(--vp-button-brand-text);
  background: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
}

.nv-replay__play {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  color: var(--vp-c-text-1);
  border: 1px solid var(--vp-c-divider);
  border-radius: 50%;
  transition: border-color 180ms var(--ease-out), background-color 180ms var(--ease-out);
}

.nv-replay__play svg {
  width: 18px;
  height: 18px;
  fill: currentColor;
}

.nv-replay__step:focus-visible,
.nv-replay__play:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

@media (hover: hover) {
  .nv-replay__step:hover {
    color: var(--vp-c-text-1);
  }

  .nv-replay__play:hover {
    border-color: var(--vp-c-brand-2);
  }
}

.nv-replay__step:active,
.nv-replay__play:active {
  transform: scale(0.94);
  transition: transform 90ms ease-out;
}

/* -------------------------------------------------------------- Layout */
.nv-replay__body {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 20px;
  align-items: center;
}

/* --------------------------------------------------------------- Graph */
.nv-graph {
  display: block;
  width: 100%;
  max-width: 520px;
  height: auto;
  margin: 0 auto;
  overflow: visible;
}

.nv-graph__members line {
  stroke: var(--vp-c-divider);
  stroke-width: 1.4;
  stroke-dasharray: 4 4;
}

.nv-graph__link {
  stroke: var(--nv-event-2);
  stroke-width: 3;
  stroke-linecap: round;
}

.nv-graph__weight {
  /* a halo in the panel colour keeps the label clear of the dashed lines behind it */
  paint-order: stroke;
  stroke: var(--nv-panel-bg);
  stroke-width: 5px;
  stroke-linejoin: round;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 600;
  fill: var(--nv-event-1);
  font-variant-numeric: tabular-nums;
}

.nv-graph__arc {
  fill: none;
  stroke: var(--vp-c-brand-2);
  stroke-width: 2.2;
  stroke-dasharray: 6 5;
  stroke-linecap: round;
}

.nv-graph__bar {
  fill: var(--vp-c-brand-2);
}

.nv-graph__item {
  fill: var(--vp-c-bg);
  stroke: var(--vp-c-text-3);
  stroke-width: 1.2;
}

.nv-graph__ctx {
  fill: var(--nv-event-soft);
  stroke: color-mix(in srgb, var(--nv-event-2) 55%, transparent);
  stroke-width: 1.2;
}

.nv-graph__name {
  font-family: var(--vp-font-family-mono);
  font-size: 14px;
  font-weight: 600;
  fill: var(--vp-c-text-1);
}

.nv-graph__name.is-ctx {
  font-weight: 500;
  fill: var(--nv-event-1);
}

.nv-graph__ring {
  fill: none;
  stroke: var(--vp-c-brand-2);
  stroke-width: 1.5;
  opacity: 0;
  transform-box: fill-box;
  transform-origin: center;
}

/* ------------------------------------------------------- Terminal + ranks */
.nv-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.nv-term {
  padding: 12px 14px;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.6;
  background: var(--vp-code-block-bg);
  border: 1px solid var(--nv-panel-border);
  border-radius: 10px;
}

.nv-term__line {
  display: flex;
  gap: 8px;
  min-height: 1.6em;
  white-space: nowrap;
  overflow: hidden;
}

.nv-term__prompt {
  color: var(--vp-c-brand-1);
}

.nv-term__cmd {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--vp-c-text-1);
}

.nv-term__reply {
  min-height: 1.6em;
  color: var(--vp-c-text-3);
}

.nv-rank__head {
  margin-bottom: 4px;
}

.nv-rank__head span {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  color: var(--vp-c-text-2);
}

.nv-rank__rows {
  position: relative;
}

.nv-rank__row {
  position: absolute;
  inset: 0 0 auto;
  display: grid;
  grid-template-columns: 16px 64px minmax(0, 1fr) 84px;
  gap: 10px;
  align-items: center;
  height: var(--nv-row-h);
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
}

.nv-rank__pos {
  color: var(--vp-c-text-3);
  font-variant-numeric: tabular-nums;
}

.nv-rank__item {
  color: var(--vp-c-text-1);
  font-weight: 500;
}

.nv-rank__track {
  height: 8px;
  border-radius: 5px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--nv-panel-border);
  overflow: hidden;
}

.nv-rank__fill {
  display: block;
  height: 100%;
  border-radius: 5px;
  transform-origin: left center;
}

.nv-rank__fill.is-events { background: var(--nv-event-2); }
.nv-rank__fill.is-vectors { background: var(--vp-c-brand-2); }

.nv-rank__score {
  text-align: right;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.nv-rank__score.is-events { color: var(--nv-event-1); }
.nv-rank__score.is-vectors { color: var(--vp-c-brand-1); }

/* ------------------------------------------------------------- Footer */
.nv-replay__foot {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--vp-c-divider);
}

/* every caption occupies the same cell, so the tallest one sizes the block */
.nv-replay__captions {
  display: grid;
  flex: 1;
}

.vp-doc .nv-replay__caption {
  grid-area: 1 / 1;
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.nv-replay__legend {
  display: flex;
  flex-shrink: 0;
  gap: 14px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.nv-replay__legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.nv-replay__legend i {
  width: 14px;
  height: 3px;
  border-radius: 2px;
}

.nv-replay__legend i.is-events { background: var(--nv-event-2); }
.nv-replay__legend i.is-vectors { background: var(--vp-c-brand-2); }

/* ------------------------------------------------------------- Motion */
/* Elements are laid out in every frame; a frame only changes opacity and transform. */
.nv-fade {
  opacity: 0;
}

.nv-fade.is-on {
  opacity: 1;
}

.nv-pop {
  opacity: 0;
}

.nv-pop.is-on {
  opacity: 1;
}

@media (prefers-reduced-motion: no-preference) {
  .nv-fade {
    transition: opacity 320ms var(--ease-out);
  }

  .nv-pop {
    transition: opacity 280ms var(--ease-out);
  }

  .nv-pop > rect,
  .nv-pop > text {
    transform-box: fill-box;
    transform-origin: center;
    transform: scale(0.86);
    transition: transform 420ms var(--ease-pop);
  }

  .nv-pop.is-on > rect,
  .nv-pop.is-on > text {
    transform: scale(1);
  }

  .nv-rank__row {
    transition: opacity 320ms var(--ease-out), transform 520ms var(--ease-out);
  }

  .nv-grow {
    transition: transform 520ms var(--ease-out);
  }

  .nv-term__cmd {
    animation: nv-type 260ms var(--ease-out);
  }

  .nv-graph__ring.is-active {
    animation: nv-ring 1.4s var(--ease-out) infinite;
  }
}

/* Query highlight under reduced motion: a steady ring instead of a pulse. */
.nv-replay.is-reduced .nv-graph__ring.is-active {
  opacity: 0.6;
}

@keyframes nv-type {
  from {
    opacity: 0;
    transform: translateX(-6px);
  }
}

@keyframes nv-ring {
  0% {
    opacity: 0.7;
    transform: scale(0.82);
  }
  100% {
    opacity: 0;
    transform: scale(1.25);
  }
}

/* --------------------------------------------------------- Responsive */
@media (max-width: 860px) {
  .nv-replay__body {
    grid-template-columns: minmax(0, 1fr);
  }

}

@media (max-width: 640px) {
  .nv-replay {
    padding: 14px 12px 12px;
  }

  /* numbers only on screen (the caption names the current step); the label stays for screen readers */
  .nv-replay__label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .nv-replay__step {
    padding: 0 10px;
  }

  .nv-replay__foot {
    flex-direction: column;
    gap: 10px;
  }

  .nv-rank__row {
    grid-template-columns: 12px 56px minmax(0, 1fr) 78px;
    gap: 8px;
    font-size: 12.5px;
  }

  .nv-term {
    font-size: 12.5px;
  }

  /* The graph scales down with the column; keep its labels near 12px on screen. */
  .nv-graph__name {
    font-size: 21px;
  }

  /* Too narrow for the formula: the link shows its weight alone. */
  .nv-graph__weight {
    font-size: 21px;
  }

  .nv-graph__formula {
    display: none;
  }
}
</style>
