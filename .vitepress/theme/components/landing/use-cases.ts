import type { Locale } from '../../locale'
import type { Scenario } from './replay-casts'

/** The signal a command reads or writes, drawn as the lane it belongs to. */
export type Lane = 'events' | 'vectors' | 'fusion'

export type UseCase = {
  /** Fragment id of the card on the landing page; the replay's case picker links to it. */
  id: string
  /** The replay cast this case is told with. */
  scenario: Scenario
  /** A session in the linked guide's cast that, run in order on an empty server, returns the result the card describes. Written with the English guide's ids; commandIn gives another locale's. */
  commands: { text: string; lane: Lane }[]
  guide: Record<Locale, string>
  copy: Record<Locale, { chip: string; title: string; want: string; guideName: string }>
}

/** Context ids as the Japanese guides write them: their people are A さん, B さん, C さん. */
const CONTEXTS: Partial<Record<Locale, Record<string, string>>> = {
  ja: { alice: 'user_a', user_alice: 'user_a', u_bob: 'user_b', user_carol: 'user_c', u_carol: 'user_c' }
}

/** A card command as the locale's guide writes it; only EVENT and REC name a context. */
export const commandIn = (text: string, locale: Locale): string =>
  text.replace(/^(EVENT|REC) (\S+)/, (_, verb: string, ctx: string) => `${verb} ${CONTEXTS[locale]?.[ctx] ?? ctx}`)

export const USE_CASES: UseCase[] = [
  {
    id: 'also-viewed',
    scenario: 'store',
    commands: [
      { text: 'EVENT user_alice ADD lamp 100', lane: 'events' },
      { text: 'EVENT user_alice ADD bulb 100', lane: 'events' },
      { text: 'SIM lamp 5 mode=events', lane: 'events' }
    ],
    guide: { en: '/docs/use-cases/recommendations#the-short-version', ja: '/ja/docs/use-cases/recommendations#最短の手順' },
    copy: {
      en: {
        chip: 'Also viewed',
        title: 'Customers who viewed this also viewed',
        want: 'Show what other people chose alongside the item on screen, from views and purchases alone. No vectors, no model. Related articles work the same way, with readers in place of shoppers.',
        guideName: 'Recommendations'
      },
      ja: {
        chip: '見た人はこちらも',
        title: 'この商品を見た人は、こちらも見ています',
        want: '表示中のアイテムと一緒に選ばれたものを、閲覧や購入の記録だけで出します。ベクトルもモデルも要りません。記事の「関連記事」も同じ仕組みで、買い物客が読者に変わるだけです。',
        guideName: 'レコメンド'
      }
    }
  },
  {
    id: 'similar-items',
    scenario: 'store',
    commands: [
      { text: 'EVENT alice ADD lamp 85', lane: 'events' },
      { text: 'EVENT alice ADD bulb 100', lane: 'events' },
      { text: 'VECSET lamp 0.82 0.31 0.11 0.05', lane: 'vectors' },
      { text: 'VECSET desk_lamp 0.80 0.33 0.12 0.06', lane: 'vectors' },
      { text: 'SIM lamp 5', lane: 'fusion' }
    ],
    guide: { en: '/docs/use-cases/e-commerce#the-short-version', ja: '/ja/docs/use-cases/e-commerce#最短の手順' },
    copy: {
      en: {
        chip: 'Similar items',
        title: 'Similar products, new ones included',
        want: 'Rank by what shoppers did and by what each product is, in one answer. A product with no history yet still shows up through its vector.',
        guideName: 'E-commerce'
      },
      ja: {
        chip: '似ている商品',
        title: '似ている商品を、新商品も含めて',
        want: '買い物客の行動と商品の内容の両方で並べ、1 つの答えにします。まだ履歴のない商品も、ベクトルがあれば候補に入ります。',
        guideName: 'EC サイト'
      }
    }
  },
  {
    id: 'for-you',
    scenario: 'store',
    commands: [
      { text: 'EVENT user_alice ADD lamp 100', lane: 'events' },
      { text: 'EVENT user_alice ADD bulb 100', lane: 'events' },
      { text: 'EVENT user_carol ADD lamp 60', lane: 'events' },
      { text: 'REC user_carol 5 mode=events', lane: 'events' },
      { text: 'TOP 5', lane: 'events' }
    ],
    guide: { en: '/docs/use-cases/recommendations#the-short-version', ja: '/ja/docs/use-cases/recommendations#最短の手順' },
    copy: {
      en: {
        chip: 'For you',
        title: 'For you, and popular now',
        want: 'Recommend from a stable catalogue, using everything one user did recently and leaving out what they already have. For a user with no history yet, TOP ranks what is popular.',
        guideName: 'Recommendations'
      },
      ja: {
        chip: 'あなたへのおすすめ',
        title: 'あなたへのおすすめと、人気ランキング',
        want: '入れ替わりの少ないカタログから、1 人のユーザーの最近の行動全体をもとに、まだ手元にないものを選んで出します。履歴がまだないユーザーには、TOP で人気順に答えます。',
        guideName: 'レコメンド'
      }
    }
  },
  {
    id: 'feed',
    scenario: 'video',
    commands: [
      { text: 'EVENT u_bob ADD clip_sunset 90', lane: 'events' },
      { text: 'EVENT u_bob ADD clip_beach 80', lane: 'events' },
      { text: 'EVENT u_bob ADD clip_reef 70', lane: 'events' },
      { text: 'EVENT u_carol ADD clip_sunset 100', lane: 'events' },
      { text: 'EVENT u_carol DEL clip_reef', lane: 'events' },
      { text: 'REC u_carol 5 mode=events', lane: 'events' }
    ],
    guide: { en: '/docs/use-cases/real-time-feed#the-short-version', ja: '/ja/docs/use-cases/real-time-feed#最短の手順' },
    copy: {
      en: {
        chip: 'Live feed',
        title: 'A feed that moves by the minute',
        want: 'For a stream where every view and skip is a write. Recent engagement counts more and old engagement fades, and a skip takes an item back out. If your items have vectors, a few slots can go to items that are not popular yet.',
        guideName: 'Real-time feed'
      },
      ja: {
        chip: 'リアルタイムフィード',
        title: '反応に合わせて分単位で入れ替わるフィード',
        want: '視聴もスキップもすべて書き込みになる、流れ続けるフィード向けです。新しい反応ほど重く数え、古い反応は薄れていきます。スキップされたら、そのアイテムの記録を取り消せます。アイテムにベクトルがあれば、まだ人気のないアイテムに数枠を回すこともできます。',
        guideName: 'リアルタイムフィード'
      }
    }
  },
  {
    id: 'search',
    scenario: 'articles',
    commands: [
      { text: 'VECSET doc_sorting 0.91 0.22 0.10 0.04', lane: 'vectors' },
      { text: 'VECSET doc_billing 0.09 0.14 0.90 0.35', lane: 'vectors' },
      { text: 'SIMV 3 min_score=0.8 0.90 0.25 0.12 0.05', lane: 'vectors' }
    ],
    guide: { en: '/docs/use-cases/semantic-search#the-short-version', ja: '/ja/docs/use-cases/semantic-search#最短の手順' },
    copy: {
      en: {
        chip: 'Search by meaning',
        title: 'Search by meaning',
        want: 'Find the documents nearest to a query vector from any embedding model or hosted embedding API, with metadata filters and a relevance cutoff.',
        guideName: 'Semantic search'
      },
      ja: {
        chip: '意味で探す',
        title: '意味で探す検索',
        want: '埋め込みモデルや埋め込み用のホスト型 API で作ったクエリベクトルに近い文書を探します。メタデータでの絞り込みや、関連度の下限も指定できます。',
        guideName: '意味検索'
      }
    }
  }
]
