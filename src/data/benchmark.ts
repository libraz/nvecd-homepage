import snapshot from './benchmark-v0.9.0.json'

/** Minimum and maximum of a figure over a case's counted runs. */
export type Range = [number, number]

/** Measured figures keyed as `<key>`, `<key>Range` and `<key>Runs` (the number of counted runs). */
export type Measured = Record<string, number | boolean | string | Range | null | undefined>

/**
 * The benchmark snapshot. Every timing `<key>` is the median over the case's counted
 * runs and may carry `<key>Range` and `<key>Runs`; a value is null where the case did not report.
 */
export type Benchmark = {
  status: 'pending' | 'partial' | 'measured'
  run: {
    version: string
    commit: string | null
    date: string | null
    machine: string
    cpu: string
    arch: string
    memoryGiB: number
    simd: string
    build: string
    compiler: string
    os: string
    /** Runs of the whole suite, every case once per run. */
    passes: number
    loadGate: number
    loadLimit: number
    minRuns: number
    /** Highest one-minute load average recorded before a counted run. */
    maxLoadBefore: number | null
    /** The clock source the timings read, and the cost of one clock read on that machine. */
    clockSource: string
    clockReadUs: number
  }
  recall: {
    vectors: number
    queries: number
    topK: number
    metric: string
    floors: { index: string; knob: string; value: number; recallFloor: number }[]
    series: ({
      index: 'hnsw' | 'ivf'
      path: 'component' | 'engine'
      corpus: 'uniform' | 'clustered'
      dimension: number
      knob: string
      params: Record<string, number>
      baseline: string
      indexMemoryMiB: number | null
      points: ({ value: number } & Measured)[]
    } & Measured)[]
  }
  pipeline: {
    dimension: number
    topK: number
    iterations: number
    metric: string
    sampleSize: number
    rows: ({ vectors: number } & Measured)[]
  }
  cache: {
    invalidateGroupSize: number
    lookup: ({ entries: number } & Measured)[]
    mutation: ({ resident: number } & Measured)[]
  }
  recExplore: { vectors: number; topK: number; seeds: number; timedRuns: number } & Measured
  feed: ({ case: string; label: Record<'en' | 'ja', string>; stat: 'median' | 'max' } & Measured)[]
  stream: {
    scale: number
    contexts: number
    items: number
    maxContexts: number
    maxNeighborsPerItem: number
    runs: ({ ctxBufferSize: number; retractOnEvict: boolean } & Measured)[]
  }
}

const benchmark: Benchmark = snapshot as Benchmark

export default benchmark
