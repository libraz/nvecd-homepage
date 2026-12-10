/**
 * The session the landing page replays: the hero panel, the behaviour
 * animation and the quick start all show these commands and scores.
 * scripts/check-facts.mjs compares every literal against the core README.
 */
import session from './quickstart-session.json'

export type Signal = 'events' | 'vectors'

export type SessionEvent = { ctx: string; item: string; score: number }
export type SessionVector = { item: string; values: string }
export type RankedRow = { item: string; score: string; signal: Signal }

export default session as typeof session & { fusionRanking: RankedRow[] }

const { queryItem, topK } = session

/** `EVENT alice ADD widget 100` */
export const eventCommand = (e: SessionEvent): string => `EVENT ${e.ctx} ADD ${e.item} ${e.score}`

/** `VECSET widget 0.10 0.20 0.30 0.40` */
export const vecsetCommand = (v: SessionVector): string => `VECSET ${v.item} ${v.values}`

/** `SIM widget 10 mode=events` */
export const simCommand = (mode: 'events' | 'fusion'): string => `SIM ${queryItem} ${topK} mode=${mode}`
