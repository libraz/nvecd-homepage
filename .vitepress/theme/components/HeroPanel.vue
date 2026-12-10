<script setup lang="ts">
import { computed } from 'vue'
import session, { simCommand } from '../../../src/data/quickstart-session'
import { useLocaleCopy } from '../locale'

/**
 * Hero "instrument readout": one query answered from the event signal alone
 * and from both signals fused, with the scores of the quick-start session.
 */
const COPY = {
  en: {
    label: 'ONE QUERY, TWO SIGNALS',
    events: 'co-occurrence',
    fusion: 'events + vectors',
    note: 'gasket has a vector and flange has none, so fusion reorders the answer.'
  },
  ja: {
    label: '1 つのクエリ、2 つのシグナル',
    events: '共起',
    fusion: 'イベント + ベクトル',
    note: 'gasket にはベクトルがあり、flange にはありません。そのためフュージョンでは順位が入れ替わります。'
  }
} as const

const t = useLocaleCopy(COPY)

/** Bar width as a share of the group's top score. */
const share = (score: string, top: string) => `${((Number(score) / Number(top)) * 100).toFixed(1)}%`

const groups = computed(() => [
  {
    key: 'events',
    command: simCommand('events'),
    tag: t.value.events,
    rows: session.eventsRanking.map((r) => ({
      ...r,
      signal: 'events',
      width: share(r.score, session.eventsRanking[0].score)
    }))
  },
  {
    key: 'fusion',
    command: simCommand('fusion'),
    tag: t.value.fusion,
    rows: session.fusionRanking.map((r) => ({ ...r, width: share(r.score, session.fusionRanking[0].score) }))
  }
])
</script>

<template>
  <div class="nv-panel">
    <div class="nv-panel__head">
      <span class="nv-panel__label">{{ t.label }}</span>
    </div>

    <div v-for="group in groups" :key="group.key" class="nv-group">
      <div class="nv-group__head">
        <code class="nv-group__cmd">{{ group.command }}</code>
        <span class="nv-group__tag" :class="`nv-group__tag--${group.key}`">{{ group.tag }}</span>
      </div>
      <div v-for="(row, i) in group.rows" :key="row.item" class="nv-row">
        <div class="nv-row__top">
          <span class="nv-row__name"><span class="nv-row__rank">{{ i + 1 }}</span>{{ row.item }}</span>
          <span class="nv-row__val" :class="`nv-row__val--${row.signal}`">{{ row.score }}</span>
        </div>
        <div class="nv-track">
          <div class="nv-bar" :class="`nv-bar--${row.signal}`" :style="{ width: row.width }"></div>
        </div>
      </div>
    </div>

    <div class="nv-panel__foot">{{ t.note }}</div>
  </div>
</template>

<style scoped>
.nv-panel {
  width: 100%;
  max-width: 440px;
  margin-left: auto;
  padding: 22px 22px 18px;
  background: var(--nv-panel-bg);
  border: 1px solid var(--nv-panel-border);
  border-radius: 14px;
  font-family: var(--vp-font-family-mono);
  text-align: left;
}

.nv-panel__head {
  margin-bottom: 16px;
}

.nv-panel__label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--vp-c-text-3);
}

.nv-group + .nv-group {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--vp-c-divider);
}

.nv-group__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.nv-group__cmd {
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--vp-c-text-1);
  background: none;
  padding: 0;
  white-space: nowrap;
}

.nv-group__tag {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  border-radius: 4px;
  padding: 1px 6px;
}

.nv-group__tag--events {
  color: var(--nv-event-1);
  background: var(--nv-event-soft);
}

.nv-group__tag--fusion {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

.nv-row + .nv-row {
  margin-top: 10px;
}

.nv-row__top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 6px;
}

.nv-row__name {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--vp-c-text-2);
}

.nv-row__rank {
  font-size: 11px;
  color: var(--vp-c-text-3);
  font-variant-numeric: tabular-nums;
}

.nv-row__val {
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.nv-row__val--events { color: var(--nv-event-1); }
.nv-row__val--vectors { color: var(--vp-c-brand-1); }

.nv-track {
  height: 8px;
  border-radius: 5px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--nv-panel-border);
  overflow: hidden;
}

.nv-bar {
  height: 100%;
  border-radius: 5px;
}

.nv-bar--events { background: var(--nv-event-fill); }
.nv-bar--vectors { background: var(--vp-c-brand-2); }

.nv-panel__foot {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--vp-c-divider);
  font-family: var(--vp-font-family-base);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-3);
}

@media (max-width: 960px) {
  .nv-panel {
    margin: 0 auto;
    max-width: 460px;
  }
}
</style>
