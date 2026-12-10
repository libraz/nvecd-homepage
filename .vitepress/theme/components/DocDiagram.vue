<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useLocale, useLocaleCopy } from '../locale'

/**
 * Inlines a hand-authored diagram from `theme/diagrams/`.
 *
 * The SVG is injected into the page rather than loaded through `<img>` for two
 * reasons: the page stylesheet can then drive its palette, so diagrams follow
 * the light/dark toggle, and each diagram carries both language variants in
 * `data-i18n` groups that the `data-lang` attribute selects here.
 *
 * Every diagram is drawn 960 wide, so a narrow column shrinks its text below
 * legibility. The inline figure stays an overview; the Enlarge button opens a
 * modal viewer that renders a clone at a scale where the smallest text is at
 * least 11 px, panned by scrolling.
 */
const props = defineProps<{ name: string; alt?: string }>()

const COPY: Record<'en' | 'ja', { enlarge: string; close: string; pan: string }> = {
  en: { enlarge: 'Enlarge', close: 'Close', pan: 'Diagram at full size; scroll to pan' },
  ja: { enlarge: '拡大', close: '閉じる', pan: '拡大した図。スクロールで移動できます' },
}

/** Matches the exit transition of `.doc-diagram__viewer` in components.css. */
const VIEWER_EXIT_MS = 200

const t = useLocaleCopy(COPY)
const dgLang = useLocale()

const sources = import.meta.glob('../diagrams/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const svg = computed(() => sources[`../diagrams/${props.name}.svg`] ?? '')

const dialog = ref<HTMLDialogElement | null>(null)
const enlargeButton = ref<HTMLButtonElement | null>(null)
const scroller = ref<HTMLDivElement | null>(null)
const mounted = ref(false)
// The scroller is focused on open so arrow keys pan it; its ring shows only for keyboard use.
const modality = ref<'keyboard' | 'pointer'>('pointer')
let pushedHistory = false
let unmountTimer: ReturnType<typeof setTimeout> | undefined

function onPopState() {
  // Back closes the viewer; the entry it pushed is already gone.
  pushedHistory = false
  dialog.value?.close()
}

async function open(event?: MouseEvent) {
  const el = dialog.value
  if (!el || el.open) return
  clearTimeout(unmountTimer)
  // A click synthesized from Enter or Space carries detail 0.
  modality.value = event?.detail === 0 ? 'keyboard' : 'pointer'
  mounted.value = true
  await nextTick()
  el.showModal()
  // Each open starts at the diagram's origin, not where the last pan left it.
  scroller.value?.scrollTo(0, 0)
  // The router reloads the page on any popstate whose state is not null, so both
  // entries carry null; it records scrollPosition again whenever it navigates away.
  history.replaceState(null, '')
  history.pushState(null, '')
  pushedHistory = true
  window.addEventListener('popstate', onPopState)
}

function close() {
  dialog.value?.close()
}

function onClose() {
  window.removeEventListener('popstate', onPopState)
  if (pushedHistory) {
    pushedHistory = false
    history.back()
  }
  enlargeButton.value?.focus()
  unmountTimer = setTimeout(() => {
    mounted.value = false
  }, VIEWER_EXIT_MS)
}

function onDialogClick(event: MouseEvent) {
  // A click on the dialog element itself lands on the backdrop.
  if (event.target === dialog.value) close()
}

onBeforeUnmount(() => {
  clearTimeout(unmountTimer)
  window.removeEventListener('popstate', onPopState)
})
</script>

<template>
  <figure class="doc-diagram" :data-lang="dgLang">
    <div class="doc-diagram__art" role="img" :aria-label="alt" @click="open" v-html="svg" />
    <div class="doc-diagram__bar">
      <button ref="enlargeButton" type="button" class="doc-diagram__enlarge" aria-haspopup="dialog" @click="open">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M6 2H2v4M10 2h4v4M6 14H2v-4M10 14h4v-4" />
        </svg>
        <span>{{ t.enlarge }}</span>
      </button>
    </div>
    <dialog
      ref="dialog"
      class="doc-diagram__viewer"
      :aria-label="alt"
      :data-modality="modality"
      @close="onClose"
      @click="onDialogClick"
      @keydown="modality = 'keyboard'"
      @pointerdown="modality = 'pointer'"
    >
      <div class="doc-diagram__viewer-bar">
        <button type="button" class="doc-diagram__close" @click="close">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
          <span>{{ t.close }}</span>
        </button>
      </div>
      <div ref="scroller" class="doc-diagram__viewer-scroll" tabindex="0" autofocus :aria-label="t.pan">
        <div v-if="mounted" class="doc-diagram__viewer-art" role="img" :aria-label="alt" v-html="svg" />
      </div>
    </dialog>
  </figure>
</template>
