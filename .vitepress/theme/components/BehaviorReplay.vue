<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import session from '../../../src/data/quickstart-session'
import { USE_CASES } from './landing/use-cases'
import { CASTS, type Role } from './landing/replay-casts'
import { ICONS } from './landing/replay-icons'
import { useLocale, useLocaleCopy } from '../locale'

/**
 * Tells the quick-start session as four steps a reader can follow with the
 * sound off: people choose items, a query ranks what was chosen together,
 * items get vectors, and a query over both moves the similar item up. Each
 * step leads with one sentence; the picture shows only that step's change and
 * the literal commands and replies sit underneath as the proof.
 *
 * The case picker swaps the cast (store, articles, video). Each cast is the
 * README session with its ids swapped (Japanese pages use user_a/user_b for
 * A さん/B さん), measured and recorded per locale under
 * src/data/replay-transcripts/; check-facts holds the two together.
 *
 * The server-rendered markup is the final step, so readers without scripts and
 * crawlers get the whole story. Autoplay starts only in view and never under
 * prefers-reduced-motion; the step buttons and arrow keys step by hand.
 */

const COPY: Record<'en' | 'ja', {
  cases: string
  toCase: string
  note: string
  steps: string[]
  similar: string
  vector: string
  noVector: string
  ranking: string
  notAsked: string
  proof: string
  play: string
  pause: string
  /** How a row moved at the last step, named by the place it came from. */
  upFrom: (n: number) => string
  downFrom: (n: number) => string
  /** Reading pace for the step sentence, so autoplay holds a step until it can be read. */
  msPerChar: number
}> = {
  en: {
    cases: 'Read the session as',
    toCase: 'Commands and guide',
    note: 'A real session: the commands and replies below each step are what the server printed.',
    steps: ['What people did', 'What goes with it?', 'What each item is', 'Ask with both'],
    similar: 'similar',
    vector: 'vector',
    noVector: 'no vector',
    ranking: 'Answer',
    notAsked: 'Nothing asked yet',
    proof: 'Commands and replies',
    play: 'Play',
    pause: 'Pause',
    upFrom: (n) => `up from ${n}`,
    downFrom: (n) => `down from ${n}`,
    msPerChar: 55
  },
  ja: {
    cases: '例を切り替える',
    toCase: 'コマンドとガイド',
    note: '実際のセッションです。各ステップの下のコマンドと応答は、サーバーが出力したものです。',
    steps: ['行動を記録', '一緒に選ばれたもの', '内容を渡す', '両方で聞く'],
    similar: '内容が似ている',
    vector: 'ベクトルあり',
    noVector: 'ベクトルなし',
    ranking: '答え',
    notAsked: 'まだ質問していません',
    proof: 'コマンドと応答',
    play: '再生',
    pause: '一時停止',
    upFrom: (n) => `${n} 位から上昇`,
    downFrom: (n) => `${n} 位から下降`,
    msPerChar: 120
  }
}

const t = useLocaleCopy(COPY)
const locale = useLocale()

/** The case the replay opens on: the one that uses both signals, like the session itself. */
const caseIndex = ref(Math.max(0, USE_CASES.findIndex((u) => u.id === 'similar-items')))
const cases = computed(() => USE_CASES.map((u) => ({ id: u.id, scenario: u.scenario, ...u.copy[locale.value] })))
const active = computed(() => cases.value[caseIndex.value])
const cast = computed(() => CASTS[active.value.scenario])
const words = computed(() => cast.value.copy[locale.value])

// ---------------------------------------------------------------- Session

const [c1, c2] = [...new Set(session.events.map((e) => e.ctx))]
const query = session.queryItem
const partnerOf = (ctx: string) => session.events.find((e) => e.ctx === ctx && e.item !== query)!.item
/** The README item each role stands for: the one with a vector is the similar one. */
const ROLE_ITEM: Record<Role, string> = {
  query,
  similar: session.vectors.find((v) => v.item !== query)!.item,
  together: [partnerOf(c1), partnerOf(c2)].find((i) => !session.vectors.some((v) => v.item === i))!
}
const roleOf = (item: string) => (Object.keys(ROLE_ITEM) as Role[]).find((r) => ROLE_ITEM[r] === item)!

/** Swaps README ids for the active scenario's and locale's, as the recorded transcripts do. */
const ids = computed<Record<string, string>>(() => ({
  ...session.scenarios[active.value.scenario as keyof typeof session.scenarios].ids,
  ...(session.localeContexts as Record<string, Record<string, string>>)[locale.value]
}))
const id = (x: string) => ids.value[x] ?? x

type Line = { text: string; reply?: boolean }
const answer = (rows: { item: string; score: string }[]): Line[] =>
  rows.map((r, i) => ({ text: `${i + 1}) ${id(r.item)} (score: ${r.score})`, reply: true }))

const proofs = computed<Line[][]>(() => [
  session.events.map((e) => ({ text: `EVENT ${id(e.ctx)} ADD ${id(e.item)} ${e.score}` })),
  [{ text: `SIM ${id(query)} ${session.topK} mode=events` }, ...answer(session.eventsRanking)],
  session.vectors.map((v) => ({ text: `VECSET ${id(v.item)} ${v.values}` })),
  [{ text: `SIM ${id(query)} ${session.topK} mode=fusion` }, ...answer(session.fusionRanking)]
])

// ---------------------------------------------------------------- Scene

/** Positions in percent of the scene box; one layout serves every width. */
const PEOPLE = [
  { key: 'c1', x: 33, index: 0 },
  { key: 'c2', x: 67, index: 1 }
] as const
const ITEMS: { role: Role; x: number }[] = [
  { role: 'similar', x: 16 },
  { role: 'query', x: 50 },
  { role: 'together', x: 84 }
]
const PERSON_Y = 13
const ROW_Y = 45
/** Where the links leave the cards: just under them, so every link shows whatever the width. */
const ARC_Y = 61
const xOf = (role: Role) => ITEMS.find((i) => i.role === role)!.x
/** A link hanging below the row between two items; `depth` is how far down its middle reaches. */
const arc = (x1: number, x2: number, depth: number) => `M${x1} ${ARC_Y} Q${(x1 + x2) / 2} ${ARC_Y + depth * 2} ${x2} ${ARC_Y}`
/** Chosen together: the query item with each item chosen alongside it. */
const togetherSpans = [[xOf('similar') + 5, xOf('query') - 5], [xOf('query') + 5, xOf('together') - 5]]
const togetherArcs = togetherSpans.map(([a, b]) => arc(a, b, 8))
const togetherLabelX = togetherSpans.map(([a, b]) => (a + b) / 2)
/** Similar: the query item and the item alike in content, drawn deeper so it never sits on a together link. */
const similarArc = arc(xOf('similar'), xOf('query'), 22)
const personX = (ctx: string) => PEOPLE[ctx === c1 ? 0 : 1].x

/** A line from each person to each item they chose, in the order the events arrive. */
const memberships = session.events.map((e, i) => ({
  x1: personX(e.ctx),
  x2: xOf(roleOf(e.item)),
  order: i
}))

const items = computed(() =>
  ITEMS.map((it) => ({
    ...it,
    name: words.value.items[it.role],
    icon: ICONS[cast.value.icons[it.role]],
    hasVector: session.vectors.some((v) => v.item === ROLE_ITEM[it.role])
  }))
)

// ---------------------------------------------------------------- Ranking

/** Rows keep their identity; only their slot changes when the answer is reordered. */
const rows = computed(() =>
  (['together', 'similar'] as Role[]).map((role) => {
    const item = ROLE_ITEM[role]
    const byEvents = session.eventsRanking.findIndex((r) => r.item === item)
    const byBoth = session.fusionRanking.findIndex((r) => r.item === item)
    return {
      role,
      name: words.value.items[role],
      icon: ICONS[cast.value.icons[role]],
      slots: [byEvents, byBoth],
      why: role === 'similar'
        ? [words.value.why.eventsSimilar, words.value.why.bothSimilar]
        : [words.value.why.eventsTogether, words.value.why.bothTogether],
      moved: byEvents - byBoth,
      from: byEvents + 1
    }
  })
)

// ---------------------------------------------------------------- Playback

const LAST = 3
/** The empty frame a loop restarts from. */
const BLANK = -1
const BLANK_MS = 700
/** Extra hold on the first step, whose lines arrive one by one, and on the climax. */
const EXTRA_MS = [1400, 600, 600, 1800]

const step = ref(LAST)
const playing = ref(false)
const held = ref(false)
const reducedMotion = ref(false)
const root = ref<HTMLElement | null>(null)
const stepButtons = ref<HTMLButtonElement[]>([])
let timer: ReturnType<typeof setTimeout> | undefined
let observer: IntersectionObserver | undefined
let inView = false
let started = false

const holdMs = (s: number) => Math.max(3200, 900 + words.value.steps[s].length * t.value.msPerChar) + EXTRA_MS[s]

function schedule() {
  clearTimeout(timer)
  if (!playing.value || held.value || !inView) return
  const wait = step.value === BLANK ? BLANK_MS : holdMs(step.value)
  timer = setTimeout(() => {
    step.value = step.value >= LAST ? BLANK : step.value + 1
    schedule()
  }, wait)
}

function setPlaying(on: boolean) {
  playing.value = on
  schedule()
}

function toggle() {
  // Playing from the last step starts the story again rather than looping in place.
  if (!playing.value && step.value === LAST) step.value = BLANK
  setPlaying(!playing.value)
}

function goToStep(s: number) {
  setPlaying(false)
  step.value = s
}

function onStepKey(e: KeyboardEvent, s: number) {
  const next = e.key === 'ArrowRight' ? s + 1 : e.key === 'ArrowLeft' ? s - 1 : null
  if (next === null || next < 0 || next > LAST) return
  e.preventDefault()
  goToStep(next)
  stepButtons.value[next]?.focus()
}

function pickCase(i: number) {
  caseIndex.value = i
  // A new cast starts its story from the top when playing; when stopped it keeps the step in view.
  if (playing.value) {
    step.value = BLANK
    schedule()
  }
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
      if (inView && !playing.value && step.value === LAST && !started) {
        started = true
        step.value = BLANK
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
    :data-step="step"
    role="group"
    :aria-label="words.steps.join(' ')"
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
        @click="pickCase(i)"
      >{{ c.chip }}</button>
    </div>

    <p class="nv-replay__as">
      <span class="nv-replay__as-title">{{ active.title }}</span>
      <a class="nv-replay__as-link" :href="`#${active.id}`">{{ t.toCase }}<span aria-hidden="true"> ↓</span></a>
    </p>

    <!-- every sentence occupies the same cell, so the tallest one sizes the block -->
    <div class="nv-replay__says" aria-hidden="true">
      <p
        v-for="(sentence, s) in words.steps"
        :key="s"
        class="nv-replay__say"
        :class="{ 'is-on': step === s }"
      >
        <span class="nv-replay__say-num">{{ s + 1 }}</span>{{ sentence }}
      </p>
    </div>

    <div class="nv-replay__body">
      <div class="nv-picture">
      <div class="nv-scene" aria-hidden="true">
        <svg class="nv-scene__lines" viewBox="0 0 100 100" preserveAspectRatio="none">
          <line
            v-for="m in memberships"
            :key="`m${m.order}`"
            class="nv-scene__member"
            :class="`is-d${m.order}`"
            :x1="m.x1"
            :y1="PERSON_Y + 9"
            :x2="m.x2"
            :y2="ROW_Y"
          />
          <path v-for="a in togetherArcs" :key="a" class="nv-scene__together" :d="a" />
          <path class="nv-scene__similar" :d="similarArc" />
        </svg>

        <div
          v-for="p in PEOPLE"
          :key="p.key"
          class="nv-scene__person"
          :class="`is-d${p.index * 2}`"
          :style="{ left: `${p.x}%`, top: `${PERSON_Y}%` }"
        >
          <svg viewBox="0 0 24 24"><path :d="ICONS.person" /></svg>
          <span>{{ words.people[p.index] }}</span>
        </div>

        <div
          v-for="it in items"
          :key="it.role"
          class="nv-scene__item"
          :class="`is-${it.role}`"
          :style="{ left: `${it.x}%`, top: `${ROW_Y}%` }"
        >
          <svg viewBox="0 0 24 24"><path :d="it.icon" /></svg>
          <span class="nv-scene__name">{{ it.name }}</span>
          <span class="nv-scene__tag" :class="it.hasVector ? 'is-vector' : 'is-none'">
            {{ it.hasVector ? t.vector : t.noVector }}
          </span>
        </div>

        <span
          v-for="(x, i) in togetherLabelX"
          :key="x"
          class="nv-scene__label is-together"
          :class="{ 'is-first': i === 0 }"
          :style="{ left: `${x}%`, top: `${ARC_Y + 12}%` }"
        >{{ words.together }}</span>
        <span
          class="nv-scene__label is-similar"
          :style="{ left: `${(xOf('similar') + xOf('query')) / 2}%`, top: `${ARC_Y + 27}%` }"
        >{{ t.similar }}</span>
      </div>
      </div>

      <div class="nv-answer">
        <div class="nv-answer__head">
          <span class="nv-answer__title">{{ t.ranking }}</span>
          <span class="nv-answer__how">
            <span class="nv-answer__by is-events">{{ words.byEvents }}</span>
            <span class="nv-answer__by is-both">{{ words.byBoth }}</span>
          </span>
        </div>
        <ol class="nv-answer__rows">
          <li
            v-for="r in rows"
            :key="r.role"
            class="nv-answer__row"
            :class="[`is-${r.role}`, `at-e${r.slots[0]}`, `at-b${r.slots[1]}`]"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="r.icon" /></svg>
            <span class="nv-answer__text">
              <span class="nv-answer__name">{{ r.name }}</span>
              <span class="nv-answer__why">
                <span class="is-events">{{ r.why[0] }}</span>
                <span class="is-both">{{ r.why[1] }}</span>
              </span>
            </span>
            <span class="nv-answer__delta" :class="r.moved > 0 ? 'is-up' : 'is-down'">
              {{ r.moved > 0 ? t.upFrom(r.from) : t.downFrom(r.from) }}
            </span>
          </li>
        </ol>
        <p class="nv-answer__empty">{{ t.notAsked }}</p>
        <!-- slot numbers stay put while the rows move between them -->
        <span class="nv-answer__slot is-0" aria-hidden="true">1</span>
        <span class="nv-answer__slot is-1" aria-hidden="true">2</span>
      </div>
    </div>

    <div class="nv-proof">
      <span class="nv-proof__title">{{ t.proof }}</span>
      <div class="nv-proof__steps">
        <p
          v-for="(lines, s) in proofs"
          :key="s"
          class="nv-proof__step"
          :class="{ 'is-on': step === s }"
          :aria-hidden="step !== s"
        >
          <code v-for="(line, l) in lines" :key="l" :class="{ 'is-reply': line.reply }">{{ line.text }}</code>
        </p>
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
        <li v-for="(label, s) in t.steps" :key="label">
          <button
            ref="stepButtons"
            type="button"
            class="nv-replay__step"
            :class="{ 'is-current': step === s, 'is-done': step > s }"
            :aria-current="step === s ? 'step' : undefined"
            :aria-label="`${s + 1}. ${words.steps[s]}`"
            @click="goToStep(s)"
            @keydown="onStepKey($event, s)"
          >
            <span class="nv-replay__num">{{ s + 1 }}</span>
            <span class="nv-replay__label">{{ label }}</span>
          </button>
        </li>
      </ol>
    </div>

    <p class="nv-replay__note">{{ t.note }}</p>
  </figure>
</template>

<style scoped>
/* The stage is a bounded panel in the page's own theme: tinted light in light mode, deep in dark. */
.nv-replay {
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --nv-row-h: 64px;
  --nv-dim: 0.28;

  --nv-stage: #f4f2fa;
  --nv-stage-line: rgba(76, 29, 149, 0.16);
  --nv-card: #ffffff;
  --nv-card-line: rgba(76, 29, 149, 0.2);
  --nv-well: rgba(76, 29, 149, 0.05);
  /* amber type stays dark on the tint; the bright amber is for strokes only */
  --nv-amber-text: #92400e;
  --nv-amber-stroke: #d97706;
  /* the site's tertiary text falls under 4.5:1 on the tint; the stage carries a darker one */
  --vp-c-text-3: #5f5a72;

  margin: 0;
  padding: 16px 22px 14px;
  color: var(--vp-c-text-1);
  background: var(--nv-stage);
  border: 1px solid var(--nv-stage-line);
  border-radius: 18px;
  box-shadow: 0 1px 2px rgba(22, 19, 31, 0.05), 0 24px 48px -24px rgba(46, 16, 101, 0.28);
}

.dark .nv-replay {
  --nv-stage: #14121c;
  --nv-stage-line: rgba(196, 181, 253, 0.14);
  --nv-card: #1d1a29;
  --nv-card-line: rgba(196, 181, 253, 0.22);
  --nv-well: rgba(255, 255, 255, 0.04);
  --nv-amber-text: #fbbf24;
  --nv-amber-stroke: #f59e0b;
  --vp-c-text-3: rgba(239, 236, 248, 0.6);

  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 30px 60px -30px rgba(0, 0, 0, 0.7);
}

/* ------------------------------------------------------------ Case picker */
.nv-replay__cases {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 2px;
  padding: 3px;
  background: var(--nv-well);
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
  background: var(--nv-card);
  box-shadow: inset 0 0 0 1px var(--nv-card-line);
}

.nv-replay__as {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 14px;
  margin: 8px 2px 0;
  font-size: 14px;
  line-height: 1.5;
}

.nv-replay__as-title {
  color: var(--vp-c-text-2);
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

/* --------------------------------------------------------- Step sentence */
.nv-replay__says {
  display: grid;
  margin: 6px 2px 0;
}

.vp-doc .nv-replay__say {
  grid-area: 1 / 1;
  display: flex;
  gap: 14px;
  margin: 0;
  font-size: 23px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: -0.01em;
  color: var(--vp-c-text-1);
  text-wrap: pretty;
  opacity: 0;
}

html[lang='ja'] .vp-doc .nv-replay__say,
html[lang='ja'] .nv-answer__why {
  word-break: auto-phrase;
}

html[lang='ja'] .vp-doc .nv-replay__say {
  font-size: 20px;
  line-height: 1.6;
  letter-spacing: 0;
}

.vp-doc .nv-replay__say.is-on {
  opacity: 1;
}

.nv-replay__say-num {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  margin-top: 1px;
  font-family: var(--vp-font-family-mono);
  font-size: 15px;
  font-weight: 600;
  color: var(--vp-button-brand-text);
  background: var(--vp-c-brand-2);
  border-radius: 50%;
}

html[lang='ja'] .nv-replay__say-num {
  margin-top: 2px;
}

/* ------------------------------------------------------------ Layout */
.nv-replay__body {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 32px;
  align-items: center;
  margin-top: 8px;
}

/* --------------------------------------------------------------- Scene */
.nv-scene {
  position: relative;
  aspect-ratio: 600 / 330;
  width: 100%;
  max-width: 620px;
  margin: 0 auto;
}

.nv-scene__lines {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.nv-scene__lines * {
  fill: none;
  vector-effect: non-scaling-stroke;
}

.nv-scene__member {
  stroke: var(--nv-amber-stroke);
  stroke-width: 1.5;
  stroke-opacity: 0.75;
}

.nv-scene__together {
  stroke: var(--nv-amber-stroke);
  stroke-width: 4;
  stroke-dasharray: 8 6;
  stroke-linecap: butt;
}

.nv-scene__similar {
  stroke: var(--vp-c-brand-2);
  stroke-width: 4;
  stroke-linecap: round;
}

.nv-scene__person,
.nv-scene__item {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  translate: -50% -50%;
  text-align: center;
}

.nv-scene__person {
  gap: 2px;
  padding: 6px 12px 5px;
  font-size: 14px;
  font-weight: 600;
  color: var(--nv-amber-text);
  background: var(--nv-stage);
  border-radius: 12px;
}

.nv-scene__person svg {
  width: 26px;
  height: 26px;
}

.nv-scene__item {
  gap: 4px;
  width: 136px;
  padding: 10px 8px 8px;
  background: var(--nv-card);
  border: 1px solid var(--nv-card-line);
  border-radius: 14px;
}

.nv-scene__item.is-query {
  border-color: color-mix(in srgb, var(--vp-c-brand-3) 60%, transparent);
}

.nv-scene__item svg,
.nv-answer__row svg {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
}

.nv-scene__person svg path,
.nv-scene__item svg path,
.nv-answer__row svg path {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.nv-scene__name {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.nv-scene__tag {
  margin-top: 2px;
  padding: 1px 8px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.6;
  border-radius: 999px;
}

.nv-scene__tag.is-vector {
  color: var(--vp-button-brand-text);
  background: var(--vp-c-brand-2);
}

.nv-scene__tag.is-none {
  color: var(--vp-c-text-3);
  box-shadow: inset 0 0 0 1px var(--nv-card-line);
}

.nv-scene__label {
  position: absolute;
  translate: -50% -50%;
  padding: 0 8px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  color: var(--vp-c-brand-1);
  background: var(--nv-stage);
  border-radius: 6px;
}

.nv-scene__label.is-together {
  color: var(--nv-amber-text);
}

/* --------------------------------------------------------------- Answer */
.nv-answer {
  position: relative;
  align-self: center;
}

.nv-answer__head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 0 4px 10px 34px;
  font-size: 14px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.nv-answer__title {
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.nv-answer__how {
  display: grid;
  color: var(--vp-c-text-2);
}

.nv-answer__by {
  grid-area: 1 / 1;
  opacity: 0;
}

.vp-doc .nv-answer__rows {
  position: relative;
  height: calc(var(--nv-row-h) * 2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.vp-doc .nv-answer__row {
  position: absolute;
  inset: 0 0 auto;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  height: var(--nv-row-h);
  margin: 0;
  padding: 0 4px 0 34px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.nv-answer__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.nv-answer__name {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
}

.nv-answer__why {
  display: grid;
}

.nv-answer__why > span {
  grid-area: 1 / 1;
  opacity: 0;
}

.nv-answer__why {
  font-size: 13px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
}

.nv-answer__delta {
  padding: 2px 8px;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  border-radius: 999px;
  opacity: 0;
}

.nv-answer__delta.is-up {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

.nv-answer__delta.is-down {
  color: var(--vp-c-text-2);
  box-shadow: inset 0 0 0 1px var(--nv-card-line);
}

.nv-answer__slot {
  position: absolute;
  left: 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 15px;
  font-weight: 600;
  line-height: var(--nv-row-h);
  color: var(--vp-c-text-3);
}

.nv-answer__slot.is-0 { top: calc(100% - var(--nv-row-h) * 2); }
.nv-answer__slot.is-1 { top: calc(100% - var(--nv-row-h)); }

.vp-doc .nv-answer__empty {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: center;
  justify-content: center;
  height: calc(var(--nv-row-h) * 2);
  margin: 0;
  font-size: 14px;
  color: var(--vp-c-text-3);
  opacity: 0;
}

/* ---------------------------------------------------------------- Proof */
.nv-proof {
  display: flex;
  gap: 14px;
  align-items: baseline;
  margin-top: 12px;
  padding: 9px 14px;
  background: var(--vp-code-block-bg);
  border: 1px solid var(--nv-stage-line);
  border-radius: 10px;
}

.nv-proof__title {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.nv-proof__steps {
  display: grid;
  min-width: 0;
}

.vp-doc .nv-proof__step {
  grid-area: 1 / 1;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 18px;
  margin: 0;
  opacity: 0;
}

.vp-doc .nv-proof__step.is-on {
  opacity: 1;
}

.vp-doc .nv-proof__step code {
  padding: 0;
  border: 0;
  border-radius: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--vp-c-text-2);
  background: none;
}

.vp-doc .nv-proof__step code.is-reply {
  color: var(--vp-c-text-1);
}

/* ------------------------------------------------------------- Controls */
.nv-replay__controls {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.vp-doc .nv-replay__steps {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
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
  font-size: 14px;
  font-weight: 500;
  text-align: left;
  color: var(--vp-c-text-3);
  border-radius: 9px;
  -webkit-tap-highlight-color: transparent;
}

/* a progress bar over each step: filled once the step has been shown */
.nv-replay__step::before {
  content: '';
  position: absolute;
  top: 0;
  left: 10px;
  right: 10px;
  height: 3px;
  border-radius: 2px;
  background: var(--nv-card-line);
}

.nv-replay__step.is-done::before,
.nv-replay__step.is-current::before {
  background: var(--vp-c-brand-2);
}

.nv-replay__num {
  flex-shrink: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  font-weight: 600;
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
  background: var(--nv-well);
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

.vp-doc .nv-replay__note {
  margin: 6px 2px 0;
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

/* --------------------------------------------------------------- Frames */
/* Every element is laid out in every frame; a frame changes only opacity and transform. */
.nv-scene__member,
.nv-scene__together,
.nv-scene__similar,
.nv-scene__person,
.nv-scene__tag,
.nv-scene__label,
.nv-answer__row,
.nv-answer__slot,
.nv-scene__item {
  opacity: 0;
}

/* step 1: people choose items; the chosen-together links form */
.nv-replay:is([data-step='0'], [data-step='1'], [data-step='2'], [data-step='3']) :is(.nv-scene__item, .nv-scene__person, .nv-scene__member, .nv-scene__together, .nv-scene__label.is-together) {
  opacity: 1;
}

/* step 2: the events answer arrives */
.nv-replay:is([data-step='1'], [data-step='2'], [data-step='3']) :is(.nv-answer__row, .nv-answer__slot) {
  opacity: 1;
}

/* step 3: vectors arrive and the similar pair is marked */
.nv-replay:is([data-step='2'], [data-step='3']) :is(.nv-scene__tag, .nv-scene__similar, .nv-scene__label.is-similar) {
  opacity: 1;
}

/* dim what the step is not about */
.nv-replay[data-step='1'] :is(.nv-scene__person, .nv-scene__member) {
  opacity: var(--nv-dim);
}

.nv-replay[data-step='2'] :is(.nv-scene__person, .nv-scene__member, .nv-scene__together, .nv-scene__label.is-together) {
  opacity: var(--nv-dim);
}

/* the earlier answer stays as context, heading included, so it reads as the last step's result */
.nv-replay[data-step='2'] :is(.nv-answer__row, .nv-answer__slot, .nv-answer__head) {
  opacity: 0.4;
}

.nv-replay[data-step='3'] :is(.nv-scene__person, .nv-scene__member) {
  opacity: var(--nv-dim);
}

.nv-replay[data-step='3'] .nv-scene__together {
  opacity: 0.55;
}

/* a card dims its contents, not itself, so the lines behind stay hidden */
.nv-replay[data-step='3'] .nv-scene__item.is-together > * {
  opacity: 0.7;
}

/* the item the question is about, only while a question is being asked, and the item that moved */
.nv-replay:is([data-step='1'], [data-step='3']) .nv-scene__item.is-query {
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--vp-c-brand-3) 30%, transparent);
}

.nv-replay[data-step='3'] .nv-scene__item.is-similar {
  border-color: var(--vp-c-brand-1);
}

/* ranking: which method answered, why each row sits where it does */
.nv-replay:is([data-step='-1'], [data-step='0']) .nv-answer__empty,
.nv-replay:is([data-step='1'], [data-step='2']) :is(.nv-answer__by.is-events, .nv-answer__why .is-events),
.nv-replay[data-step='3'] :is(.nv-answer__by.is-both, .nv-answer__why .is-both, .nv-answer__delta) {
  opacity: 1;
}

.nv-answer__row.at-e1 { transform: translateY(var(--nv-row-h)); }
.nv-replay[data-step='3'] .nv-answer__row.at-b0 { transform: none; }
.nv-replay[data-step='3'] .nv-answer__row.at-b1 { transform: translateY(var(--nv-row-h)); }

.nv-replay[data-step='3'] .nv-answer__row.is-similar {
  background: var(--vp-c-brand-soft);
  box-shadow: inset 3px 0 0 var(--vp-c-brand-2);
}

/* ---------------------------------------------------------------- Motion */
@media (prefers-reduced-motion: no-preference) {
  .nv-replay__case,
  .nv-replay__step,
  .nv-replay__play {
    transition: transform 320ms cubic-bezier(0.34, 1.56, 0.64, 1), background-color 160ms, color 160ms;
  }

  .nv-replay__step:active,
  .nv-replay__case:active {
    transform: scale(0.97);
    transition-duration: 90ms;
  }

  .nv-replay__play:active {
    transform: scale(0.92);
    transition-duration: 90ms;
  }

  .nv-scene__member,
  .nv-scene__together,
  .nv-scene__similar,
  .nv-scene__person,
  .nv-scene__item,
  .nv-scene__tag,
  .nv-scene__label,
  .nv-answer__slot,
  .nv-answer__head,
  .nv-answer__by,
  .nv-answer__why > span,
  .nv-answer__delta,
  .vp-doc .nv-replay__say,
  .vp-doc .nv-proof__step {
    transition: opacity 420ms var(--ease-out), box-shadow 420ms var(--ease-out), border-color 420ms;
  }

  .vp-doc .nv-answer__row {
    transition:
      opacity 420ms var(--ease-out),
      transform 900ms var(--ease-out) 350ms,
      background-color 420ms 900ms;
  }

  /* step 1 builds up: the people, then each choice in the order the events arrive, then the links */
  .nv-replay[data-step='0'] .nv-scene__person.is-d2 { transition-delay: 1100ms; }
  .nv-replay[data-step='0'] .nv-scene__member.is-d0 { transition-delay: 500ms; }
  .nv-replay[data-step='0'] .nv-scene__member.is-d1 { transition-delay: 800ms; }
  .nv-replay[data-step='0'] .nv-scene__member.is-d2 { transition-delay: 1400ms; }
  .nv-replay[data-step='0'] .nv-scene__member.is-d3 { transition-delay: 1700ms; }
  .nv-replay[data-step='0'] :is(.nv-scene__together, .nv-scene__label.is-together) { transition-delay: 2200ms; }
  .nv-replay[data-step='3'] .nv-answer__delta { transition-delay: 1100ms; }
}

/* ----------------------------------------------------------- Responsive */
@media (max-width: 900px) {
  .nv-replay__body {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
}

@media (max-width: 760px) {
  .nv-replay {
    /* a reason can wrap to two lines on a phone */
    --nv-row-h: 84px;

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

  .vp-doc .nv-replay__say {
    gap: 10px;
    font-size: 18px;
  }

  html[lang='ja'] .vp-doc .nv-replay__say,
html[lang='ja'] .nv-answer__why {
  word-break: auto-phrase;
}

html[lang='ja'] .vp-doc .nv-replay__say {
    font-size: 16.5px;
  }

  .nv-replay__say-num {
    width: 26px;
    height: 26px;
    font-size: 13px;
  }

  .nv-scene {
    aspect-ratio: 340 / 330;
  }

  .nv-scene__item {
    width: 98px;
    padding: 8px 4px 6px;
  }

  .nv-scene__name {
    font-size: 12.5px;
  }

  .nv-scene__tag {
    padding: 0 6px;
    font-size: 11px;
  }

  .nv-scene__person {
    font-size: 13px;
  }

  /* a phone has room for one chosen-together label; the similar link would cross the second */
  .nv-scene__label.is-together.is-first {
    display: none;
  }

  .nv-proof {
    flex-direction: column;
    gap: 2px;
  }

  /* the current step keeps its name; the others show only their number (the label stays for screen readers) */
  .vp-doc .nv-replay__steps {
    display: flex;
    min-width: 0;
  }

  .vp-doc .nv-replay__steps > li {
    flex: 0 0 48px;
  }

  .vp-doc .nv-replay__steps > li:has(.is-current) {
    flex: 1 1 0;
    min-width: 0;
  }

  /* a long name wraps to a second line rather than being cut */
  .nv-replay__step.is-current .nv-replay__label {
    line-height: 1.25;
    text-align: left;
    white-space: normal;
    word-break: auto-phrase;
  }

  .nv-replay__step:not(.is-current) .nv-replay__label {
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

  .vp-doc .nv-answer__row {
    gap: 10px;
    padding-left: 28px;
  }

  .nv-answer__head {
    padding-left: 28px;
  }

  .nv-answer__name {
    font-size: 15px;
  }
}
</style>
