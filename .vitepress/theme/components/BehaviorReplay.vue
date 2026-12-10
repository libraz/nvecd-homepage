<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import session, { eventCommand, simCommand, vecsetCommand } from '../../../src/data/quickstart-session'
import { type Cast, USE_CASES } from './landing/use-cases'
import { useLocale, useLocaleCopy } from '../locale'

/**
 * Replays the quick-start session as one looping sequence: events link items,
 * an events query ranks the neighbours, vectors arrive, and a fusion query
 * reorders the answer. Every command and score comes from quickstart-session.json.
 *
 * The case picker relabels who the contexts and items stand for and links to
 * that use case's card; ids, commands and scores never change. The stage is an
 * ink surface in both themes, so it carries the dark palette locally.
 *
 * The server-rendered markup is the final frame, so readers without scripts and
 * crawlers get the complete figure. Autoplay starts only in view and never under
 * prefers-reduced-motion, where the step buttons switch frames instead.
 */

const COPY: Record<'en' | 'ja', {
  aria: string
  note: string
  cases: string
  toCase: string
  steps: string[]
  captions: ((c: Cast) => string)[]
  play: string
  pause: string
}> = {
  en: {
    aria:
      'Animation of the quick-start session. Two contexts record events on widget, gasket and flange, which links widget to gasket with weight 8000 and to flange with weight 9500. SIM widget in events mode ranks flange first. Vectors are then stored for widget and gasket. SIM widget in fusion mode ranks gasket first with 0.5972 and flange second with 0.4000.',
    note: 'A real session, replayed. Every command and score is what the server returned.',
    cases: 'Read the session as',
    toCase: 'Commands and guide',
    steps: ['Events arrive', 'Ask by events', 'Add vectors', 'Blend both'],
    captions: [
      (c) => `Each EVENT records that a ${c.ctxOne} acted on a ${c.itemOne}, with a score for how strongly. Two ${c.item} chosen by the same ${c.ctxOne} are linked, and the link weighs the product of the two scores.`,
      (c) => `SIM in events mode ranks the ${c.item} chosen together with widget, by link weight. No vectors are involved.`,
      () => 'VECSET gives widget and gasket vectors, and the two are close. flange has no vector.',
      () => 'mode=fusion blends both lanes into one ranking. gasket, similar in content, overtakes flange.'
    ],
    play: 'Play',
    pause: 'Pause'
  },
  ja: {
    aria:
      'クイックスタートのセッションを再生するアニメーション。alice と bob が widget、gasket、flange への操作をイベントとして記録し、widget と gasket が重み 8000、widget と flange が重み 9500 で結ばれる。イベントモードの SIM widget では flange が 1 位になる。続いて widget と gasket にベクトルを保存すると、フュージョンモードの SIM widget では gasket が 0.5972 で 1 位、flange が 0.4000 で 2 位になる。',
    note: '実際のセッションの再生です。コマンドとスコアは、どれもサーバーが返したものです。',
    cases: '用途を選んで読み替える',
    toCase: 'コマンドとガイド',
    steps: ['行動を記録', '一緒に選ばれたもの', 'ベクトルを追加', '順位をまとめる'],
    captions: [
      (c) => `EVENT は、${c.ctx}が${c.item}に対して行った操作を、強さを表すスコアつきで記録します。同じ${c.ctx}が選んだ${c.item}同士が結ばれ、結びつきの重みは 2 つのスコアの積です。`,
      (c) => `イベントモードの SIM は、widget と一緒に選ばれた${c.item}を、結びつきの重みの順に並べます。ベクトルは使いません。`,
      () => 'VECSET で widget と gasket にベクトルを与えます。2 つのベクトルは近く、flange にはベクトルがありません。',
      () => 'mode=fusion で 2 つの順位を 1 つにまとめます。内容が似ている gasket が、flange を抜いて 1 位になります。'
    ],
    play: '再生',
    pause: '一時停止'
  }
}

const t = useLocaleCopy(COPY)
const locale = useLocale()

/** The case the replay opens on: the one that uses both lanes, like the session itself. */
const caseIndex = ref(Math.max(0, USE_CASES.findIndex((u) => u.id === 'similar-items')))
const cases = computed(() => USE_CASES.map((u) => ({ id: u.id, ...u.copy[locale.value] })))
const active = computed(() => cases.value[caseIndex.value])

// ---------------------------------------------------------------- Timeline

type Beat = { step: number; command: string; reply: string; ms: number }

const query = session.queryItem

const BEATS: Beat[] = [
  ...session.events.map((e) => ({ step: 0, command: eventCommand(e), reply: 'OK EVENT', ms: 1100 })),
  { step: 1, command: simCommand('events'), reply: `OK RESULTS ${session.eventsRanking.length}`, ms: 2600 },
  ...session.vectors.map((v, i) => ({
    step: 2,
    command: vecsetCommand(v),
    reply: 'OK VECSET',
    ms: i === session.vectors.length - 1 ? 1700 : 1100
  })),
  { step: 3, command: simCommand('fusion'), reply: `OK RESULTS ${session.fusionRanking.length}`, ms: 1100 },
  { step: 3, command: simCommand('fusion'), reply: `OK RESULTS ${session.fusionRanking.length}`, ms: 5200 }
]
const LAST = BEATS.length - 1
/** The blank frame a loop restarts from. */
const BLANK = -1
const BLANK_MS = 800

const firstBeatOfStep = (step: number) => BEATS.findIndex((b) => b.step === step)
const lastBeatOfStep = (step: number) => BEATS.length - 1 - [...BEATS].reverse().findIndex((b) => b.step === step)
const SIM_EVENTS = firstBeatOfStep(1)
const FUSION_ENTER = firstBeatOfStep(3)

const eventBeat = (i: number) => i
const vectorBeat = (item: string) => firstBeatOfStep(2) + session.vectors.findIndex((v) => v.item === item)

// ---------------------------------------------------------------- Graph layout

// Items sit in one row with the query item in the middle. Each context sits
// between the query item and the neighbour it shares with it, the first above
// the row and the second below, so every context and its two items form a
// triangle whose base is the co-occurrence link. Each node carries its role.
const H = 284
const ROW_Y = 142
const BAR = { w: 8, gap: 3, max: 24 }
const contexts = [...new Set(session.events.map((e) => e.ctx))]
const partnerOf = (ctx: string) => session.events.find((e) => e.ctx === ctx && e.item !== query)!.item
const firstEventOf = (pick: (e: (typeof session.events)[number]) => boolean) => session.events.findIndex(pick)
const allValues = session.vectors.flatMap((w) => w.values.split(' ').map(Number))

/** Wide geometry, and a narrow one for phones so the labels keep a readable size on screen. */
const GEOMETRY = {
  // label: how far the weight sits above (upper link) or below (lower link) the row
  wide: { W: 560, ITEM: { w: 104, h: 50 }, CTX: { w: 96, h: 50 }, xs: [60, 280, 500], label: [11, 23] },
  narrow: { W: 340, ITEM: { w: 88, h: 48 }, CTX: { w: 84, h: 48 }, xs: [48, 170, 292], label: [38, 52] }
}

type Node = { id: string; x: number; y: number; kind: 'ctx' | 'item'; beat: number }

function buildGraph({ W, ITEM, CTX, xs, label }: (typeof GEOMETRY)['wide']) {
  const itemX = { [partnerOf(contexts[0])]: xs[0], [query]: xs[1], [partnerOf(contexts[1])]: xs[2] }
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
      y: i === 0 ? 32 : 252,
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
  // weighs the product of the two scores. The label sits on the triangle's side.
  const links = contexts.map((c) => {
    const pair = session.events.map((e, i) => ({ e, i })).filter(({ e }) => e.ctx === c)
    const [a, b] = [at(query), at(partnerOf(c))]
    const above = at(c).y < ROW_Y
    return {
      item: b.id,
      x1: Math.min(a.x, b.x) + ITEM.w / 2,
      x2: Math.max(a.x, b.x) - ITEM.w / 2,
      formula: pair.map(({ e }) => e.score).join(' × '),
      product: pair.reduce((p, { e }) => p * e.score, 1),
      beat: Math.max(...pair.map(({ i }) => i)),
      lx: (a.x + b.x) / 2,
      // product next to the line (inside the triangle when the link is short), formula further out
      py: above ? ROW_Y - label[0] : ROW_Y + label[1],
      fy: above ? ROW_Y - 29 : ROW_Y + 40
    }
  })

  // Bars under each item that has a vector, one bar per dimension. The query
  // item's glyph is pushed left, clear of the membership line falling to the lower context.
  const vectorGlyphs = session.vectors.map((v) => {
    const values = v.values.split(' ').map(Number)
    const node = at(v.item)
    const span = values.length * (BAR.w + BAR.gap) - BAR.gap
    const shift = node.id === query ? span / 2 : 0
    return {
      item: v.item,
      beat: vectorBeat(v.item),
      x: node.x - span / 2 - shift,
      y: ROW_Y + ITEM.h / 2 + 6 + BAR.max,
      cx: node.x - shift,
      bars: values.map((value, i) => ({ x: i * (BAR.w + BAR.gap), h: (value / Math.max(...allValues)) * BAR.max }))
    }
  })

  // The similarity arc joins the two vector glyphs from below.
  const [ga, gb] = vectorGlyphs
  const ay = ga.y + 8
  const arc = { d: `M${ga.cx} ${ay} Q${(ga.cx + gb.cx) / 2} ${ay + 44} ${gb.cx} ${ay}`, beat: lastBeatOfStep(2) }

  return { W, ITEM, CTX, nodes, memberships, links, vectorGlyphs, arc }
}

/** Both geometries are rendered; CSS shows the one that fits, so the first paint is already right. */
const graphs = (['wide', 'narrow'] as const).map((key) => ({ key, ...buildGraph(GEOMETRY[key]) }))

// ---------------------------------------------------------------- Rankings

const ROW_H = 44
const eventsRows = session.eventsRanking.map((r) => ({
  ...r,
  width: Number(r.score) / Number(session.eventsRanking[0].score)
}))
const fusionRows = session.fusionRanking.map((r, i) => {
  // Before the answer lands the rows hold the events order, so the reorder is visible.
  const from = session.eventsRanking.findIndex((e) => e.item === r.item)
  return {
    ...r,
    width: Number(r.score) / Number(session.fusionRanking[0].score),
    from,
    moved: from - i
  }
})

// ---------------------------------------------------------------- Playback

const beat = ref(LAST)
const playing = ref(false)
const held = ref(false)
const reducedMotion = ref(false)
const root = ref<HTMLElement | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let observer: IntersectionObserver | undefined
let inView = false
let started = false

const current = computed(() => (beat.value === BLANK ? null : BEATS[beat.value]))
const currentStep = computed(() => current.value?.step ?? BEATS[LAST].step)
const shown = (b: number) => beat.value >= b
const querying = computed(() => beat.value === SIM_EVENTS || beat.value >= FUSION_ENTER)
const settled = computed(() => shown(LAST))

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
  reducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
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
    <div class="nv-replay__cases" role="group" :aria-label="t.cases">
      <button
        v-for="(c, i) in cases"
        :key="c.id"
        type="button"
        class="nv-replay__case"
        :aria-pressed="caseIndex === i"
        @click="caseIndex = i"
      >{{ c.chip }}</button>
    </div>

    <p class="nv-replay__as">
      <span class="nv-replay__as-title">{{ active.title }}</span>
      <a class="nv-replay__as-link" :href="`#${active.id}`">{{ t.toCase }}<span aria-hidden="true"> ↓</span></a>
      <span class="nv-replay__note">{{ t.note }}</span>
    </p>

    <div class="nv-replay__body">
      <svg
        v-for="g in graphs"
        :key="g.key"
        class="nv-graph"
        :class="`is-${g.key}`"
        :viewBox="`0 0 ${g.W} ${H}`"
        aria-hidden="true"
      >
        <g class="nv-graph__members">
          <line
            v-for="(m, i) in g.memberships"
            :key="`m${i}`"
            class="nv-fade"
            :class="{ 'is-on': shown(m.beat) }"
            :x1="m.x1"
            :y1="m.y1"
            :x2="m.x2"
            :y2="m.y2"
          />
        </g>

        <path class="nv-graph__arc nv-fade" :class="{ 'is-on': shown(g.arc.beat) }" :d="g.arc.d" />

        <g v-for="l in g.links" :key="l.item" class="nv-fade" :class="{ 'is-on': shown(l.beat) }">
          <line class="nv-graph__link" :x1="l.x1" :y1="ROW_Y" :x2="l.x2" :y2="ROW_Y" />
          <text class="nv-graph__formula" :x="l.lx" :y="l.fy" text-anchor="middle">{{ l.formula }}</text>
          <text class="nv-graph__weight" :x="l.lx" :y="l.py" text-anchor="middle">{{ l.product }}</text>
        </g>

        <g
          v-for="v in g.vectorGlyphs"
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
            rx="2"
          />
        </g>

        <g
          v-for="n in g.nodes"
          :key="n.id"
          class="nv-pop"
          :class="{ 'is-on': shown(n.beat) }"
          :transform="`translate(${n.x} ${n.y})`"
        >
          <rect
            v-if="n.id === query"
            class="nv-graph__ring"
            :class="{ 'is-active': querying }"
            :x="-g.ITEM.w / 2 - 7"
            :y="-g.ITEM.h / 2 - 6"
            :width="g.ITEM.w + 14"
            :height="g.ITEM.h + 12"
            rx="15"
          />
          <rect
            :class="n.kind === 'ctx' ? 'nv-graph__ctx' : 'nv-graph__item'"
            :x="-(n.kind === 'ctx' ? g.CTX : g.ITEM).w / 2"
            :y="-g.ITEM.h / 2"
            :width="(n.kind === 'ctx' ? g.CTX : g.ITEM).w"
            :height="g.ITEM.h"
            :rx="n.kind === 'ctx' ? g.ITEM.h / 2 : 10"
          />
          <text class="nv-graph__name" :class="`is-${n.kind}`" y="-1" text-anchor="middle">{{ n.id }}</text>
          <text class="nv-graph__role" :class="`is-${n.kind}`" y="15" text-anchor="middle">{{
            n.kind === 'ctx' ? active.cast.ctxOne : active.cast.itemOne
          }}</text>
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
          <p class="nv-rank__head">mode=events</p>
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
              <span class="nv-rank__delta" />
            </div>
          </div>
        </div>

        <div class="nv-rank is-fusion" :class="{ 'is-settled': settled }">
          <p class="nv-rank__head">mode=fusion</p>
          <div class="nv-rank__rows" :style="{ height: `${fusionRows.length * ROW_H}px` }">
            <div
              v-for="(r, i) in fusionRows"
              :key="r.item"
              class="nv-rank__row nv-fade nv-move"
              :class="{ 'is-on': shown(FUSION_ENTER), 'is-win': settled && r.moved > 0 }"
              :style="{ transform: `translateY(${(settled ? i : r.from) * ROW_H}px)` }"
            >
              <span class="nv-rank__pos">{{ (settled ? i : r.from) + 1 }}</span>
              <span class="nv-rank__item">{{ r.item }}</span>
              <span class="nv-rank__track">
                <span
                  class="nv-rank__fill nv-grow"
                  :class="`is-${r.signal}`"
                  :style="{ transform: `scaleX(${settled ? r.width : 0})` }"
                />
              </span>
              <span class="nv-rank__score nv-fade" :class="[`is-${r.signal}`, { 'is-on': settled }]">{{ r.score }}</span>
              <span
                class="nv-rank__delta nv-fade"
                :class="[r.moved > 0 ? 'is-up' : 'is-down', { 'is-on': settled && r.moved !== 0 }]"
                aria-hidden="true"
              >{{ r.moved > 0 ? '▲' : '▼' }}{{ Math.abs(r.moved) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="nv-replay__controls">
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
    </div>
    <div class="nv-replay__captions">
      <p
        v-for="(caption, i) in t.captions"
        :key="i"
        class="nv-replay__caption nv-fade"
        :class="{ 'is-on': currentStep === i }"
        :aria-hidden="currentStep !== i"
      >
        {{ caption(active.cast) }}
      </p>
    </div>

  </figure>
</template>

<style scoped>
/* The stage is ink in both themes: the dark palette is carried locally. */
.nv-replay {
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-pop: cubic-bezier(0.34, 1.56, 0.64, 1);
  --nv-row-h: 44px;

  --vp-c-text-1: #efecf8;
  --vp-c-text-2: rgba(239, 236, 248, 0.76);
  --vp-c-text-3: rgba(239, 236, 248, 0.58);
  --vp-c-divider: rgba(196, 181, 253, 0.16);
  --vp-c-bg: #1c1928;
  --vp-c-bg-soft: #221e30;
  --vp-code-block-bg: #0b0a11;
  --vp-c-brand-1: #c4b5fd;
  --vp-c-brand-2: #a78bfa;
  --vp-c-brand-3: #8b5cf6;
  --vp-c-brand-soft: rgba(167, 139, 250, 0.2);
  --vp-button-brand-text: #1e1038;
  --nv-event-1: #fbbf24;
  --nv-event-2: #f59e0b;
  --nv-event-soft: rgba(251, 191, 36, 0.13);
  --nv-event-fill: repeating-linear-gradient(90deg, var(--nv-event-2) 0 5px, transparent 5px 7px);
  --nv-stage: #14121c;
  --nv-stage-line: rgba(196, 181, 253, 0.13);

  color-scheme: dark;
  margin: 0;
  padding: 16px 22px 10px;
  color: var(--vp-c-text-1);
  background:
    radial-gradient(70% 55% at 22% 38%, rgba(167, 139, 250, 0.09), transparent 70%),
    var(--nv-stage);
  border: 1px solid var(--nv-stage-line);
  border-radius: 18px;
  box-shadow: 0 30px 60px -30px rgba(20, 16, 34, 0.55);
}

/* ------------------------------------------------------------ Case picker */
.nv-replay__cases {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 2px;
  padding: 3px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--nv-stage-line);
  border-radius: 12px;
}

.nv-replay__case {
  min-width: 0;
  min-height: 44px;
  padding: 0 10px;
  overflow: hidden;
  font-family: var(--vp-font-family-base);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--vp-c-text-2);
  border-radius: 9px;
  -webkit-tap-highlight-color: transparent;
}

.nv-replay__case[aria-pressed='true'] {
  font-weight: 600;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
  box-shadow: inset 0 0 0 1px rgba(196, 181, 253, 0.28);
}

.nv-replay__as {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 14px;
  margin: 10px 2px 4px;
  font-size: 15px;
  line-height: 1.5;
}

.nv-replay__as-title {
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.vp-doc .nv-replay__as-link {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  font-size: 14px;
  font-weight: 500;
  color: var(--vp-c-brand-1);
  text-decoration: none;
}

/* ------------------------------------------------------------ Layout */
.nv-replay__body {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
  gap: 28px;
  align-items: center;
}

/* --------------------------------------------------------------- Graph */
.nv-graph {
  display: block;
  width: 100%;
  max-width: 600px;
  height: auto;
  margin: 0 auto;
  overflow: visible;
}

.nv-graph__members line {
  stroke: rgba(239, 236, 248, 0.3);
  stroke-width: 1.5;
  stroke-dasharray: 3 4;
}

.nv-graph__link {
  stroke: var(--nv-event-2);
  stroke-width: 5;
  stroke-dasharray: 10 4;
}

.nv-graph__weight,
.nv-graph__formula {
  /* a halo in the stage colour keeps the label clear of the lines behind it */
  paint-order: stroke;
  stroke: var(--nv-stage);
  stroke-width: 5px;
  stroke-linejoin: round;
  font-family: var(--vp-font-family-mono);
  font-variant-numeric: tabular-nums;
}

.nv-graph__weight {
  font-size: 15px;
  font-weight: 600;
  fill: var(--nv-event-1);
}

.nv-graph__formula {
  font-size: 11.5px;
  fill: var(--vp-c-text-3);
}

.nv-graph__arc {
  fill: none;
  stroke: var(--vp-c-brand-2);
  stroke-width: 3.5;
  stroke-linecap: round;
}

.nv-graph__bar {
  fill: var(--vp-c-brand-2);
}

.nv-graph__item {
  fill: var(--vp-c-bg);
  stroke: rgba(239, 236, 248, 0.42);
  stroke-width: 1.4;
}

.nv-graph__ctx {
  fill: rgba(251, 191, 36, 0.1);
  stroke: rgba(245, 158, 11, 0.6);
  stroke-width: 1.4;
}

.nv-graph__name {
  font-family: var(--vp-font-family-mono);
  font-size: 16px;
  font-weight: 600;
  fill: var(--vp-c-text-1);
}

.nv-graph__name.is-ctx {
  fill: var(--nv-event-1);
}

.nv-graph__role {
  font-family: var(--vp-font-family-base);
  font-size: 11.5px;
  font-weight: 500;
  fill: var(--vp-c-text-3);
}

.nv-graph__role.is-ctx {
  fill: rgba(251, 191, 36, 0.72);
}

.nv-graph__ring {
  fill: none;
  stroke: var(--vp-c-brand-2);
  stroke-width: 1.6;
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
  padding: 11px 14px;
  font-family: var(--vp-font-family-mono);
  font-size: 13.5px;
  line-height: 1.6;
  background: var(--vp-code-block-bg);
  border: 1px solid var(--nv-stage-line);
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

.vp-doc .nv-rank__head {
  margin: 0 0 2px;
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--vp-c-text-3);
}

.vp-doc .nv-rank.is-fusion .nv-rank__head {
  color: var(--vp-c-text-1);
}

.nv-rank__rows {
  position: relative;
}

.nv-rank__row {
  position: absolute;
  inset: 0 0 auto;
  display: grid;
  grid-template-columns: 14px 62px minmax(0, 1fr) 80px 30px;
  gap: 10px;
  align-items: center;
  height: var(--nv-row-h);
  padding: 0 8px;
  font-family: var(--vp-font-family-mono);
  font-size: 14px;
  border-radius: 9px;
}

/* the climax: the row that overtook carries the vector lane */
.nv-rank__row.is-win {
  background: rgba(167, 139, 250, 0.16);
  box-shadow: inset 0 0 0 1px rgba(167, 139, 250, 0.45);
}

.nv-rank__pos {
  color: var(--vp-c-text-3);
  font-variant-numeric: tabular-nums;
}

.nv-rank__item {
  color: var(--vp-c-text-1);
  font-weight: 600;
}

.nv-rank__track {
  height: 10px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.06);
  overflow: hidden;
}

.nv-rank__fill {
  display: block;
  height: 100%;
  border-radius: 5px;
  transform-origin: left center;
}

.nv-rank__fill.is-events { background: var(--nv-event-fill); }
.nv-rank__fill.is-vectors { background: var(--vp-c-brand-2); }

.nv-rank__score {
  text-align: right;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.nv-rank__score.is-events { color: var(--nv-event-1); }
.nv-rank__score.is-vectors { color: var(--vp-c-brand-1); }

.nv-rank__delta {
  font-size: 12px;
  font-weight: 600;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.nv-rank__delta.is-up { color: var(--vp-c-brand-1); }
.nv-rank__delta.is-down { color: var(--vp-c-text-3); }

/* ------------------------------------------------------------- Captions */
/* every caption occupies the same cell, so the tallest one sizes the block */
.nv-replay__captions {
  display: grid;
  margin-top: 12px;
}

.vp-doc .nv-replay__caption {
  grid-area: 1 / 1;
  max-width: 100ch;
  margin: 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  text-wrap: pretty;
}

/* ------------------------------------------------------------- Controls */
.nv-replay__controls {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
}

.nv-replay__steps {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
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

.nv-replay__step {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0 10px;
  font-family: var(--vp-font-family-base);
  font-size: 13.5px;
  font-weight: 500;
  text-align: left;
  color: var(--vp-c-text-3);
  border-radius: 9px;
  -webkit-tap-highlight-color: transparent;
}

/* a progress hairline over each step: filled once the step has played */
.nv-replay__step::before {
  content: '';
  position: absolute;
  top: 0;
  left: 10px;
  right: 10px;
  height: 2px;
  border-radius: 1px;
  background: rgba(255, 255, 255, 0.1);
}

.nv-replay__step.is-done::before,
.nv-replay__step.is-current::before {
  background: var(--vp-c-brand-2);
}

.nv-replay__num {
  flex-shrink: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.nv-replay__label {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.nv-replay__step.is-done {
  color: var(--vp-c-text-2);
}

.nv-replay__step.is-current {
  color: var(--vp-c-text-1);
}

.nv-replay__step.is-current .nv-replay__num {
  color: var(--vp-c-brand-1);
}

.nv-replay__play {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  color: var(--vp-button-brand-text);
  background: var(--vp-c-brand-2);
  border-radius: 50%;
  -webkit-tap-highlight-color: transparent;
}

.nv-replay__play svg {
  width: 18px;
  height: 18px;
  fill: currentColor;
}

.nv-replay__note {
  margin-left: auto;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--vp-c-text-3);
}

.nv-replay__case:focus-visible,
.nv-replay__step:focus-visible,
.nv-replay__play:focus-visible,
.nv-replay__as-link:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

@media (hover: hover) {
  .nv-replay__case:hover,
  .nv-replay__step:hover {
    color: var(--vp-c-text-1);
  }

  .nv-replay__play:hover {
    background: var(--vp-c-brand-1);
  }

  .nv-replay__as-link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}

/* ------------------------------------------------------------- Motion */
/* Elements are laid out in every frame; a frame only changes opacity and transform. */
.nv-fade,
.nv-pop {
  opacity: 0;
}

.nv-fade.is-on,
.nv-pop.is-on {
  opacity: 1;
}

@media (prefers-reduced-motion: no-preference) {
  .nv-replay__case,
  .nv-replay__step,
  .nv-replay__play {
    transition:
      color 180ms var(--ease-out),
      background-color 180ms var(--ease-out),
      transform 320ms var(--ease-pop);
  }

  .nv-replay__case:active,
  .nv-replay__step:active {
    transform: scale(0.96);
    transition-duration: 90ms;
  }

  .nv-replay__play:active {
    transform: scale(0.9);
    transition-duration: 90ms;
  }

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
    transition:
      opacity 320ms var(--ease-out),
      transform 640ms var(--ease-out),
      background-color 400ms var(--ease-out) 300ms,
      box-shadow 400ms var(--ease-out) 300ms;
  }

  .nv-grow {
    transition: transform 520ms var(--ease-out);
  }

  .nv-rank__delta.is-up.is-on {
    animation: nv-rise 520ms var(--ease-pop) 380ms both;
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
  opacity: 0.7;
}

@keyframes nv-type {
  from {
    opacity: 0;
    transform: translateX(-6px);
  }
}

@keyframes nv-rise {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}

@keyframes nv-ring {
  0% {
    opacity: 0.8;
    transform: scale(0.94);
  }
  100% {
    opacity: 0;
    transform: scale(1.12);
  }
}

/* --------------------------------------------------------- Responsive */
@media (max-width: 900px) {
  .nv-replay__body {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }
}

@media (max-width: 760px) {
  .nv-replay {
    padding: 12px 12px 10px;
    border-radius: 14px;
  }

  /* five cases do not fit a phone: a strip that scrolls, with a fade that shows there is more */
  .nv-replay__cases {
    display: flex;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(90deg, #000 82%, transparent);
    mask-image: linear-gradient(90deg, #000 82%, transparent);
  }

  .nv-replay__cases::-webkit-scrollbar {
    display: none;
  }

  .nv-replay__case {
    flex: none;
    padding: 0 14px;
    overflow: visible;
  }

  .nv-replay__as {
    margin-top: 10px;
    font-size: 14.5px;
  }

  .nv-replay__note {
    margin-left: 0;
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
    justify-content: center;
  }

  .nv-replay__step::before {
    left: 6px;
    right: 6px;
  }

  .nv-rank__row {
    grid-template-columns: 12px 56px minmax(0, 1fr) 74px 26px;
    gap: 8px;
    padding: 0 6px;
    font-size: 13px;
  }

  .nv-term {
    font-size: 12.5px;
  }

  .vp-doc .nv-replay__caption {
    font-size: 14.5px;
  }

}

/* one geometry per width; the narrow one takes over on phones */
.nv-graph.is-narrow {
  display: none;
}

@media (max-width: 760px) {
  .nv-graph.is-wide {
    display: none;
  }

  .nv-graph.is-narrow {
    display: block;
  }
}

/* narrow geometry: the links are too short for the formula, so they show their weight alone */
.nv-graph.is-narrow .nv-graph__formula {
  display: none;
}

.nv-graph.is-narrow .nv-graph__name {
  font-size: 15px;
}

.nv-graph.is-narrow .nv-graph__role {
  font-size: 12.5px;
}
</style>
