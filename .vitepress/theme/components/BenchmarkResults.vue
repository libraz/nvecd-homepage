<script setup lang="ts">
import { computed } from 'vue'
import benchmark from '../../../src/data/benchmark'
import { useLocaleCopy } from '../locale'

/**
 * Renders one section of the benchmark snapshot on the benchmarks page.
 *
 * The environment section lists the fixed facts of the run. Every results
 * section renders from measured values only: while the snapshot's status is
 * "pending" it says so in place of a table, and no figure is ever estimated.
 */
const props = defineProps<{
  section: 'environment' | 'recall' | 'pipeline' | 'cache' | 'recExplore' | 'feed' | 'stream'
}>()

const COPY: Record<'en' | 'ja', {
  pending: string
  pendingValue: string
  rows: Record<'version' | 'machine' | 'cpu' | 'memory' | 'simd' | 'build' | 'os' | 'passes' | 'commit' | 'date', string>
}> = {
  en: {
    pending: 'Measurement pending. This section shows the measured figures once the run has finished.',
    pendingValue: 'pending',
    rows: {
      version: 'nvecd',
      machine: 'Machine',
      cpu: 'CPU',
      memory: 'Memory',
      simd: 'SIMD',
      build: 'Build',
      os: 'OS',
      passes: 'Passes',
      commit: 'Commit',
      date: 'Measured on'
    }
  },
  ja: {
    pending: '計測待ちです。計測が終わると、この節に計測した数値を表示します。',
    pendingValue: '計測待ち',
    rows: {
      version: 'nvecd',
      machine: 'マシン',
      cpu: 'CPU',
      memory: 'メモリ',
      simd: 'SIMD',
      build: 'ビルド',
      os: 'OS',
      passes: '周回数',
      commit: 'コミット',
      date: '計測日'
    }
  }
}

const t = useLocaleCopy(COPY)
const run = benchmark.run
const pending = benchmark.status === 'pending'

const environment = computed(() => [
  [t.value.rows.version, `v${run.version}`],
  [t.value.rows.machine, run.machine],
  [t.value.rows.cpu, `${run.cpu} (${run.arch})`],
  [t.value.rows.memory, `${run.memoryGiB} GiB`],
  [t.value.rows.simd, run.simd],
  [t.value.rows.build, `${run.build}, ${run.compiler}`],
  [t.value.rows.os, run.os],
  [t.value.rows.passes, String(run.passes)],
  [t.value.rows.commit, run.commit ?? t.value.pendingValue],
  [t.value.rows.date, run.date ?? t.value.pendingValue]
])
</script>

<template>
  <table v-if="props.section === 'environment'" class="nv-bench-env">
    <tbody>
      <tr v-for="[label, value] in environment" :key="label">
        <th scope="row">{{ label }}</th>
        <td>{{ value }}</td>
      </tr>
    </tbody>
  </table>
  <p v-else-if="pending" class="nv-bench-pending">{{ t.pending }}</p>
</template>

<style scoped>
.vp-doc .nv-bench-env th {
  font-weight: 500;
  white-space: nowrap;
  color: var(--vp-c-text-2);
}

.vp-doc .nv-bench-pending {
  padding: 14px 18px;
  font-size: 15px;
  color: var(--vp-c-text-2);
  border: 1px dashed var(--vp-c-divider);
  border-radius: 10px;
}
</style>
