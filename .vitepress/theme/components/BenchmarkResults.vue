<script setup lang="ts">
import { computed } from 'vue'
import benchmark, { type Measured, type Range } from '../../../src/data/benchmark'
import { useLocale, useLocaleCopy } from '../locale'

/**
 * Renders one section of the benchmark snapshot on the benchmarks page.
 *
 * The environment section lists the fixed facts of the run. Every results
 * section renders from measured values only: while the snapshot's status is
 * "pending" it says so in place of a table, and no figure is ever estimated.
 * A "partial" snapshot renders the tables; a timing whose case has not yet
 * reached its counted runs is null with a run count and reads "pending" in its
 * cell, keeping the column, while a null without a run count does not apply.
 *
 * Each measured cell shows the median with its min–max beside it and the
 * number of counted runs; a column whose cells share one count states it once
 * in the header. Worst-sample columns (the longest single call) are set apart
 * and muted so they never read as a typical cost.
 */
const props = defineProps<{
  section: 'environment' | 'recall' | 'pipeline' | 'cache' | 'recExplore' | 'feed' | 'stream'
}>()

const COPY = {
  en: {
    pending: 'Measurement pending. This section shows the measured figures once the run has finished.',
    pendingValue: 'pending',
    pendingCell: 'measurement pending',
    partial: 'Some cases are still being measured. Their cells read “measurement pending” until each has enough counted runs.',
    rows: {
      version: 'nvecd',
      machine: 'Machine',
      cpu: 'CPU',
      memory: 'Memory',
      simd: 'SIMD',
      build: 'Build',
      os: 'OS',
      passes: 'Passes',
      extraPasses: 'Extra passes (long cases only)',
      counted: 'Counted runs',
      commit: 'Commit',
      date: 'Measured on'
    },
    countedRule: (limit: number, min: number) =>
      `load average below ${limit} before and after the run; at least ${min} per case`,
    extraRule: (n: number, start?: number) => (start === undefined ? String(n) : `${n}, each run started below load average ${start}`),
    legend: 'Each figure is the median of the counted runs, with the minimum–maximum over those runs beside it; n is the number of counted runs.',
    maxNote: 'Columns marked “longest single call” give the slowest call within a run: the worst case, not a typical cost.',
    longest: 'longest single call',
    on: 'on',
    off: 'off',
    recall: {
      index: { hnsw: 'HNSW', ivf: 'IVF' } as Record<string, string>,
      engine: 'IVF through the engine',
      corpus: { uniform: 'uniform corpus', clustered: 'clustered corpus' } as Record<string, string>,
      dims: (d: number) => `${d} dimensions`,
      build: 'build',
      memory: 'index',
      exactScan: 'exact scan',
      engineFlat: 'engine flat',
      cols: ['Recall', 'p50 (µs)', 'p99 (µs)', 'Speedup'],
      floors: 'Recall floors asserted on the clustered corpus',
      floorCols: ['Index', 'Parameter', 'Value', 'Recall floor']
    },
    pipeline: {
      unit: 'Times in µs',
      search: 'End-to-end search',
      parts: 'Parts of the exhaustive path, and maintenance',
      searchCols: ['Vectors', 'Search by item id', 'Search by vector'],
      partCols: ['Vectors', 'Scan', 'Top-k', 'Sampling', 'Defragmentation']
    },
    cache: {
      lookup: 'Lookup',
      mutation: 'Mutation',
      lookupCols: ['Resident entries', 'Miss (µs)', 'Hit (µs)'],
      mutationCols: (g: number) => ['Resident entries', 'Insert (µs)', `Invalidate ${g} entries (µs)`]
    },
    recExplore: {
      cols: ['Request', 'Time (ms)'],
      rows: ['With exploration slots (explore=0.1:0)', 'Without exploration slots', 'Exploration slots, no cold item']
    },
    feed: { cols: ['Operation', 'Median'] },
    stream: {
      config: 'Configuration',
      tables: [
        { title: 'Ingest and eviction', groups: ['Ingest', 'Evicted'], cols: ['Events/s', 'Write (ms)', 'Contexts', 'States'] },
        { title: 'Memory and snapshot', groups: ['Memory', 'Snapshot'], cols: ['RSS (MiB)', 'Size (MiB)', 'Write (ms)', 'Load (ms)'] },
        { title: 'Reads and deletion', groups: ['Reads during decay and deletion', 'CTXDEL'], cols: ['p99 (ms)', 'Summation (ms)', '100 states (ms)', '1,000 states (ms)'] }
      ]
    }
  },
  ja: {
    pending: '計測待ちです。計測が終わると、この節に計測した数値を表示します。',
    pendingValue: '計測待ち',
    pendingCell: '計測待ち',
    partial: 'まだ計測中のケースがあります。そのセルは、採用した実行が足りるまで「計測待ち」と表示します。',
    rows: {
      version: 'nvecd',
      machine: 'マシン',
      cpu: 'CPU',
      memory: 'メモリ',
      simd: 'SIMD',
      build: 'ビルド',
      os: 'OS',
      passes: '周回数',
      extraPasses: '追加の周回（長いケースのみ）',
      counted: '採用する実行',
      commit: 'コミット',
      date: '計測日'
    },
    countedRule: (limit: number, min: number) =>
      `前後のロードアベレージが ${limit} 未満の実行。各ケース ${min} 回以上`,
    extraRule: (n: number, start?: number) =>
      start === undefined ? String(n) : `${n}。各実行はロードアベレージが ${start} 未満のときに開始`,
    legend: '各数値は採用した実行の中央値で、横にそれらの実行での最小–最大を並べます。n は採用した実行の回数です。',
    maxNote: '「1 回の呼び出しの最長」と記した列は、1 回の実行の中で最も長かった呼び出しです。最悪の 1 回であって、典型的なコストではありません。',
    longest: '1\u00a0回の呼び出しの最長',
    on: 'オン',
    off: 'オフ',
    recall: {
      index: { hnsw: 'HNSW', ivf: 'IVF' } as Record<string, string>,
      engine: 'IVF（エンジン経由）',
      corpus: { uniform: '一様なコーパス', clustered: 'クラスタ化したコーパス' } as Record<string, string>,
      dims: (d: number) => `${d} 次元`,
      build: '構築',
      memory: 'インデックス',
      exactScan: '全走査',
      engineFlat: 'エンジンの flat',
      cols: ['再現率', 'p50 (µs)', 'p99 (µs)', '速度比'],
      floors: 'クラスタ化したコーパスで検証する再現率の下限',
      floorCols: ['インデックス', 'パラメータ', '値', '再現率の下限']
    },
    pipeline: {
      unit: '単位は µs',
      search: 'エンドツーエンドの検索',
      parts: '全走査の経路の各部分と保守処理',
      searchCols: ['ベクトル数', 'アイテム ID による検索', 'クエリベクトルによる検索'],
      partCols: ['ベクトル数', 'スキャン', 'top-k', 'サンプリング', 'デフラグ']
    },
    cache: {
      lookup: '参照',
      mutation: '変更',
      lookupCols: ['保持エントリ数', 'ミス (µs)', 'ヒット (µs)'],
      mutationCols: (g: number) => ['保持エントリ数', '挿入 (µs)', `${g} 件の無効化 (µs)`]
    },
    recExplore: {
      cols: ['リクエスト', '時間 (ms)'],
      rows: ['探索枠あり（explore=0.1:0）', '探索枠なし', '探索枠あり、人気のないアイテムなし']
    },
    feed: { cols: ['操作', '中央値'] },
    stream: {
      config: '設定',
      tables: [
        { title: '取り込みと追い出し', groups: ['取り込み', '追い出し件数'], cols: ['イベント/秒', '書き込み (ms)', 'コンテキスト', '状態'] },
        { title: 'メモリとスナップショット', groups: ['メモリ', 'スナップショット'], cols: ['RSS (MiB)', 'サイズ (MiB)', '書き出し (ms)', '読み戻し (ms)'] },
        { title: '読み取りと削除', groups: ['減衰・削除中の読み取り', 'CTXDEL'], cols: ['p99 (ms)', '合算 (ms)', '100 状態 (ms)', '1,000 状態 (ms)'] }
      ]
    }
  }
}

type Cell = { text: string; code?: boolean; n?: number } | Figure
type Col = { label: string; num?: boolean; max?: boolean; code?: boolean; n?: number }
type Table = { title?: string; detail?: string[]; note?: string; groups?: { label: string; span: number }[]; cols: Col[]; rows: Cell[][] }

const t = useLocaleCopy(COPY)
const locale = useLocale()
const run = benchmark.run
const pending = benchmark.status === 'pending'
const partial = benchmark.status === 'partial'

const MIB = 1024 * 1024

/** Decimals for a figure, chosen from the median's magnitude so a cell's range shares its precision. */
const decimalsFor = (x: number) => {
  const a = Math.abs(x)
  return a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3
}

const fmt = (x: number, d: number) =>
  x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })

/** One measured cell: `<key>` with its `<key>Range` and `<key>Runs`, divided by `scale`. */
const measured = (o: Measured, key: string, opts: { scale?: number; decimals?: number; suffix?: string } = {}): Cell => {
  const value = o[key]
  const runs = o[`${key}Runs`]
  if (typeof value !== 'number') return typeof runs === 'number' ? { v: t.value.pendingCell, pending: true } : { v: '—' }
  const scale = opts.scale ?? 1
  const d = opts.decimals ?? decimalsFor(value / scale)
  const suffix = opts.suffix ?? ''
  const range = o[`${key}Range`] as Range | undefined
  return {
    v: fmt(value / scale, d) + suffix,
    r: range ? `${fmt(range[0] / scale, d)}–${fmt(range[1] / scale, d)}${suffix}` : undefined,
    n: typeof runs === 'number' ? runs : undefined
  }
}

/** A figure in µs, shown in ms when it reaches a millisecond; for rows whose figures span orders of magnitude. */
const microsAuto = (o: Measured, key: string): Cell => {
  const value = o[key]
  return typeof value === 'number' && value >= 1000
    ? measured(o, key, { scale: 1000, suffix: ' ms' })
    : measured(o, key, { suffix: ' µs' })
}

const text = (s: string, code = false): Cell => ({ text: s, code })

/** A measured cell; `pending` marks a case that has not yet reached its counted runs. */
type Figure = { v: string; r?: string; n?: number; pending?: boolean }

/** The single run count shared by every cell, or undefined when the cells disagree or carry none. */
const sharedRuns = (cells: Figure[]) => {
  const counts = new Set(cells.map((c) => c.n))
  const [only] = counts
  return cells.length > 0 && counts.size === 1 ? only : undefined
}

/**
 * States a run count once instead of in every cell: in a column's header when the
 * column shares one, otherwise beside a row's label when the row (one case) does.
 */
const hoistRuns = (table: Table): Table => {
  const figure = (c: Cell): c is Figure => 'v' in c && c.n !== undefined
  table.cols.forEach((col, i) => {
    if (!col.num) return
    const cells = table.rows.map((r) => r[i]).filter(figure)
    col.n = sharedRuns(cells)
    if (col.n !== undefined) for (const c of cells) c.n = undefined
  })
  for (const row of table.rows) {
    const label = row[0]
    const cells = row.filter(figure)
    const n = 'text' in label && cells.length > 1 ? sharedRuns(cells) : undefined
    if (n === undefined) continue
    label.n = n
    for (const c of cells) c.n = undefined
  }
  return table
}

const environment = computed(() => [
  [t.value.rows.version, `v${run.version}`],
  [t.value.rows.machine, run.machine],
  [t.value.rows.cpu, `${run.cpu} (${run.arch})`],
  [t.value.rows.memory, `${run.memoryGiB} GiB`],
  [t.value.rows.simd, run.simd],
  [t.value.rows.build, `${run.build}, ${run.compiler}`],
  [t.value.rows.os, run.os],
  [t.value.rows.passes, String(run.passes)],
  ...(run.extraPasses ? [[t.value.rows.extraPasses, t.value.extraRule(run.extraPasses, run.extraStartLoad)]] : []),
  [t.value.rows.counted, t.value.countedRule(run.loadLimit, run.minRuns)],
  [t.value.rows.commit, run.commit ?? t.value.pendingValue],
  [t.value.rows.date, run.date ?? t.value.pendingValue]
])

/** Renders a detail figure (build time, baseline) as one line of text with its range and run count. */
const inline = (label: string, c: Cell) => {
  if (!('v' in c) || c.v === '—') return null
  return `${label} ${c.v}${c.r ? ` (${c.r}${c.n !== undefined ? `, n=${c.n}` : ''})` : c.n !== undefined ? ` (n=${c.n})` : ''}`
}

const recallTables = computed((): Table[] => {
  const c = t.value.recall
  const series = benchmark.recall.series.map((s) => {
    const title = [s.path === 'engine' ? c.engine : c.index[s.index], c.corpus[s.corpus], c.dims(s.dimension)].join(' · ')
    const params = Object.entries(s.params)
      .map(([k, v]) => `${s.index}_${k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)} ${v}`)
      .join(', ')
    const baselineLabel = s.baseline === 'engine flat' ? c.engineFlat : c.exactScan
    const detail = [
      params,
      inline(c.build, measured(s, 'buildMs', { scale: 1000, suffix: ' s' })),
      s.indexMemoryMiB !== null ? `${c.memory} ${s.indexMemoryMiB} MiB` : null,
      inline(`${baselineLabel} p50`, measured(s, 'baselineP50Us', { suffix: ' µs' })),
      inline(`${c.exactScan} p50`, measured(s, 'exactScanP50Us', { suffix: ' µs' }))
    ].filter((x): x is string => !!x)
    return hoistRuns({
      title,
      detail,
      cols: [
        { label: `${s.index}_${s.knob}`, code: true },
        ...c.cols.map((label) => ({ label, num: true }))
      ],
      rows: s.points.map((p) => [
        text(String(p.value)),
        measured(p, 'recall', { decimals: 4 }),
        measured(p, 'p50Us'),
        measured(p, 'p99Us'),
        measured(p, 'speedup', { decimals: 1, suffix: '×' })
      ])
    })
  })
  const floors: Table = {
    title: c.floors,
    cols: c.floorCols.map((label, i) => ({ label, num: i >= 2 })),
    rows: benchmark.recall.floors.map((f) => [
      text(c.index[f.index] ?? f.index),
      text(`${f.index}_${f.knob}`, true),
      { v: String(f.value) },
      { v: `≥ ${f.recallFloor.toFixed(2)}` }
    ])
  }
  return [...series, floors]
})

const pipelineTables = computed((): Table[] => {
  const c = t.value.pipeline
  const table = (title: string, labels: string[], keys: string[]): Table =>
    hoistRuns({
      title,
      note: c.unit,
      cols: labels.map((label) => ({ label, num: true })),
      rows: benchmark.pipeline.rows.map((r) => [{ v: r.vectors.toLocaleString('en-US') }, ...keys.map((k) => measured(r, k))])
    })
  return [
    table(c.search, c.searchCols, ['searchByIdUs', 'searchByVectorUs']),
    table(c.parts, c.partCols, ['scanUs', 'topKUs', 'samplingUs', 'defragmentUs'])
  ]
})

const cacheTables = computed((): Table[] => {
  const c = t.value.cache
  return [
    hoistRuns({
      title: c.lookup,
      cols: c.lookupCols.map((label) => ({ label, num: true })),
      rows: benchmark.cache.lookup.map((r) => [{ v: r.entries.toLocaleString('en-US') }, measured(r, 'missUs'), measured(r, 'hitUs')])
    }),
    hoistRuns({
      title: c.mutation,
      cols: c.mutationCols(benchmark.cache.invalidateGroupSize).map((label) => ({ label, num: true })),
      rows: benchmark.cache.mutation.map((r) => [
        { v: r.resident.toLocaleString('en-US') },
        measured(r, 'insertUs'),
        measured(r, 'invalidateUs')
      ])
    })
  ]
})

const recExploreTables = computed((): Table[] => {
  const c = t.value.recExplore
  const x = benchmark.recExplore
  return [
    hoistRuns({
      cols: [{ label: c.cols[0] }, { label: c.cols[1], num: true, max: true }],
      rows: ['exploreMaxMs', 'noExploreMaxMs', 'exploreNoColdMaxMs'].map((k, i) => [text(c.rows[i]), measured(x, k)])
    })
  ]
})

const feedTables = computed((): Table[] => {
  const c = t.value.feed
  return [
    {
      cols: [{ label: c.cols[0] }, { label: c.cols[1], num: true }, { label: t.value.longest, num: true, max: true }],
      rows: benchmark.feed.map((f) => {
        const cell = microsAuto(f, 'us')
        return [text(f.label[locale.value]), f.stat === 'median' ? cell : { v: '' }, f.stat === 'max' ? cell : { v: '' }]
      })
    }
  ]
})

const streamTables = computed((): Table[] => {
  const c = t.value.stream
  const exact = (o: Measured, key: string): Cell => {
    const value = o[key]
    return { v: typeof value === 'number' ? value.toLocaleString('en-US') : '—' }
  }
  const cells: ((r: Measured) => Cell)[][] = [
    [(r) => measured(r, 'ingestPerSec', { decimals: 0 }), (r) => measured(r, 'ingestMaxWriteMs'), (r) => exact(r, 'contextsEvicted'), (r) => exact(r, 'statesEvicted')],
    [
      (r) => measured(r, 'rssBytes', { scale: MIB, decimals: 1 }),
      (r) => measured(r, 'snapshotBytes', { scale: MIB, decimals: 1 }),
      (r) => measured(r, 'snapshotWriteMs'),
      (r) => measured(r, 'snapshotLoadMs')
    ],
    [(r) => measured(r, 'recP99Ms'), (r) => measured(r, 'recMaxWaitMs'), (r) => measured(r, 'ctxdel100Ms'), (r) => measured(r, 'ctxdel1000Ms')]
  ]
  // The longest write and the longest summation are worst samples; the group spans follow each table's columns.
  const maxCols = [1, -1, 1]
  const spans = [[2, 2], [1, 3], [2, 2]]
  return c.tables.map((tb, i) =>
    hoistRuns({
      title: tb.title,
      groups: [{ label: c.config, span: 1 }, ...tb.groups.map((label, g) => ({ label, span: spans[i][g] }))],
      cols: [
        { label: 'context_buffer_size /\nretract_on_evict', code: true },
        ...tb.cols.map((label, k) => ({ label, num: true, max: k === maxCols[i] }))
      ],
      rows: benchmark.stream.runs.map((r) => [
        text(`${r.ctxBufferSize} / ${r.retractOnEvict ? t.value.on : t.value.off}`),
        ...cells[i].map((f) => f(r))
      ])
    })
  )
})

const tables = computed((): Table[] => {
  switch (props.section) {
    case 'recall':
      return recallTables.value
    case 'pipeline':
      return pipelineTables.value
    case 'cache':
      return cacheTables.value
    case 'recExplore':
      return recExploreTables.value
    case 'feed':
      return feedTables.value
    case 'stream':
      return streamTables.value
    default:
      return []
  }
})

const hasMax = computed(() => tables.value.some((tb) => tb.cols.some((c) => c.max)))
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
  <p v-if="props.section === 'environment' && partial" class="nv-bench-pending">{{ t.partial }}</p>
  <p v-else-if="props.section !== 'environment' && pending" class="nv-bench-pending">{{ t.pending }}</p>
  <div v-else-if="props.section !== 'environment'" class="nv-bench">
    <p class="nv-bench__legend">
      {{ t.legend }}<template v-if="hasMax"><br />{{ t.maxNote }}</template>
    </p>
    <figure v-for="(tb, ti) in tables" :key="ti" class="nv-bench__fig">
      <figcaption v-if="tb.title || tb.detail || tb.note" class="nv-bench__cap">
        <span v-if="tb.title" class="nv-bench__title">{{ tb.title }}</span>
        <span v-if="tb.detail" class="nv-bench__detail">
          <span v-for="d in tb.detail" :key="d">{{ d }}</span>
        </span>
        <span v-if="tb.note" class="nv-bench__detail">{{ tb.note }}</span>
      </figcaption>
      <div class="nv-bench__scroll">
        <table class="nv-bench__table">
          <thead>
            <tr v-if="tb.groups" class="nv-bench__groups">
              <th v-for="g in tb.groups" :key="g.label" :colspan="g.span" scope="colgroup">{{ g.label }}</th>
            </tr>
            <tr>
              <th v-for="col in tb.cols" :key="col.label" scope="col" :class="{ 'is-num': col.num, 'is-max': col.max }">
                <span v-if="col.code" class="nv-bench__code">{{ col.label }}</span>
                <template v-else>{{ col.label }}</template>
                <span v-if="col.max && col.label !== t.longest" class="nv-bench__tag">{{ t.longest }}</span>
                <span v-if="col.n !== undefined" class="nv-bench__n">n={{ col.n }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, ri) in tb.rows" :key="ri">
              <template v-for="(cell, ci) in row" :key="ci">
                <td v-if="'text' in cell" :class="{ 'is-code': cell.code }">
                  {{ cell.text }}<span v-if="cell.n !== undefined" class="nv-bench__rown">n={{ cell.n }}</span>
                </td>
                <td v-else class="is-num" :class="{ 'is-max': tb.cols[ci].max, 'is-pending': cell.pending }">
                  <span class="nv-bench__cell">
                    <span class="nv-bench__v">{{ cell.v }}</span>
                    <span v-if="cell.r" class="nv-bench__r">{{ cell.r }}</span>
                    <span v-if="cell.n !== undefined" class="nv-bench__r">n={{ cell.n }}</span>
                  </span>
                </td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
    </figure>
  </div>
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

.nv-bench {
  margin: 1.5rem 0;
}

.vp-doc .nv-bench__legend {
  margin: 0 0 1rem;
  font-size: 0.85rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.nv-bench__fig {
  margin: 0 0 1.75rem;
}

.nv-bench__cap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 0.5rem;
}

.nv-bench__title {
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--vp-c-text-1);
}

.nv-bench__detail {
  display: flex;
  flex-wrap: wrap;
  column-gap: 1.1em;
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-text-2);
}

/* The page never scrolls sideways: a wide table scrolls inside this box. */
.nv-bench__scroll {
  overflow-x: auto;
  max-width: 100%;
}

.vp-doc .nv-bench__table {
  display: table;
  width: 100%;
  min-width: 0;
  max-width: none;
  margin: 0;
  overflow: visible;
  font-family: var(--vp-font-family-mono);
  font-variant-numeric: tabular-nums;
}

.vp-doc .nv-bench__table th {
  padding: 0.55rem 0.6rem;
  font-size: 0.72rem;
  line-height: 1.35;
  text-transform: none;
  letter-spacing: 0.01em;
  vertical-align: bottom;
}

.vp-doc .nv-bench__groups th {
  text-align: left;
  color: var(--vp-c-text-2);
  border-bottom: 1px solid var(--vp-c-divider);
}

.vp-doc .nv-bench__table td {
  padding: 0.5rem 0.6rem;
  font-size: 0.82rem;
}

.vp-doc .nv-bench__table td.is-num {
  white-space: nowrap;
}

.vp-doc .nv-bench__table td:not(.is-num) {
  min-width: 7em;
}

.vp-doc .nv-bench__table .is-num {
  text-align: right;
}

.nv-bench__code {
  font-family: var(--vp-font-family-mono);
  white-space: pre-line;
}

.nv-bench__tag,
.nv-bench__n {
  display: block;
  font-size: 0.65rem;
  font-weight: 400;
  color: var(--vp-c-text-3);
}

.nv-bench__rown {
  display: block;
  font-size: 0.72em;
  color: var(--vp-c-text-3);
}

.nv-bench__cell {
  display: inline-flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 0.45em;
}

.nv-bench__v {
  font-weight: 500;
  color: var(--vp-c-text-1);
}

.nv-bench__r {
  font-size: 0.85em;
  color: var(--vp-c-text-3);
}

/* Headers and pending cells wrap only at spaces, so Japanese labels never split per character. */
.vp-doc .nv-bench__table th,
.vp-doc .nv-bench__table td.is-pending {
  white-space: normal;
  word-break: keep-all;
  overflow-wrap: normal;
}

.is-pending .nv-bench__v {
  font-size: 0.85em;
  font-weight: 400;
  color: var(--vp-c-text-3);
}

/* Worst-sample columns: muted and set apart, secondary to the medians. */
.vp-doc .nv-bench__table th.is-max {
  color: var(--vp-c-text-2);
}

.vp-doc .nv-bench__table .is-max {
  border-left: 1px dashed var(--vp-c-divider);
}

.is-max .nv-bench__v {
  font-weight: 400;
  color: var(--vp-c-text-2);
}

@media (max-width: 639px) {
  .nv-bench__cell {
    flex-direction: column;
    align-items: flex-end;
    gap: 0;
  }
}
</style>
