import type { Locale } from '../../locale'

/** The signal a command reads or writes, drawn as the lane it belongs to. */
export type Lane = 'events' | 'vectors' | 'fusion'

/** Who the replay's contexts and items stand for in this use case; ids, commands and scores never change. */
export type Cast = { ctx: string; ctxOne: string; item: string; itemOne: string }

export type UseCase = {
  /** Fragment id of the card on the landing page; the replay's case picker links to it. */
  id: string
  /** Commands copied verbatim from the linked guide's worked session. */
  commands: { text: string; lane: Lane }[]
  guide: Record<Locale, string>
  copy: Record<Locale, { chip: string; title: string; want: string; guideName: string; cast: Cast }>
}

export const USE_CASES: UseCase[] = [
  {
    id: 'also-viewed',
    commands: [
      { text: 'EVENT alice ADD widget 100', lane: 'events' },
      { text: 'EVENT bob ADD widget 100', lane: 'events' },
      { text: 'SIM widget 10 mode=events', lane: 'events' }
    ],
    guide: { en: '/docs/use-cases/recommendations#the-short-version', ja: '/ja/docs/use-cases/recommendations#最短の手順' },
    copy: {
      en: {
        chip: 'Also viewed',
        title: 'Customers who viewed this also viewed',
        want: 'Show what other people chose alongside the item on screen, from views and purchases alone. No vectors, no model. Related articles work the same way, with readers in place of shoppers.',
        guideName: 'Recommendations',
        cast: { ctx: 'shoppers', ctxOne: 'shopper', item: 'products', itemOne: 'product' }
      },
      ja: {
        chip: '見た人はこちらも',
        title: 'この商品を見た人は、こちらも見ています',
        want: '表示中のアイテムと一緒に選ばれたものを、閲覧や購入の記録だけで出します。ベクトルもモデルも要りません。記事の「関連記事」も同じ仕組みで、買い物客が読者に変わるだけです。',
        guideName: 'レコメンド',
        cast: { ctx: '買い物客', ctxOne: '買い物客', item: '商品', itemOne: '商品' }
      }
    }
  },
  {
    id: 'similar-items',
    commands: [
      { text: 'VECSET lamp 0.82 0.31 0.11 0.05', lane: 'vectors' },
      { text: 'EVENT alice ADD lamp 85', lane: 'events' },
      { text: 'SIM lamp 5 mode=fusion', lane: 'fusion' }
    ],
    guide: { en: '/docs/use-cases/e-commerce#the-short-version', ja: '/ja/docs/use-cases/e-commerce#最短の手順' },
    copy: {
      en: {
        chip: 'Similar items',
        title: 'Similar products, new ones included',
        want: 'Rank by what shoppers did and by what each product is, in one answer. A product with no history yet still shows up through its vector.',
        guideName: 'E-commerce',
        cast: { ctx: 'shoppers', ctxOne: 'shopper', item: 'products', itemOne: 'product' }
      },
      ja: {
        chip: '似ている商品',
        title: '似ている商品を、新商品も含めて',
        want: '買い物客の行動と商品の内容の両方で並べ、1 つの答えにします。まだ履歴のない商品も、ベクトルがあれば候補に入ります。',
        guideName: 'EC サイト',
        cast: { ctx: '買い物客', ctxOne: '買い物客', item: '商品', itemOne: '商品' }
      }
    }
  },
  {
    id: 'for-you',
    commands: [
      { text: 'REC alice 5 mode=events', lane: 'events' },
      { text: 'TOP 5', lane: 'events' }
    ],
    guide: { en: '/docs/use-cases/recommendations#the-short-version', ja: '/ja/docs/use-cases/recommendations#最短の手順' },
    copy: {
      en: {
        chip: 'For you',
        title: 'For you, and popular now',
        want: 'Recommend from everything one user did recently, leaving out what they already have. For a user with no history yet, TOP ranks what is popular.',
        guideName: 'Recommendations',
        cast: { ctx: 'users', ctxOne: 'user', item: 'items', itemOne: 'item' }
      },
      ja: {
        chip: 'あなたへのおすすめ',
        title: 'あなたへのおすすめと、人気ランキング',
        want: '1 人のユーザーの最近の行動全体から、まだ手元にないものを選んで出します。履歴がまだないユーザーには、TOP で人気順に答えます。',
        guideName: 'レコメンド',
        cast: { ctx: 'ユーザー', ctxOne: 'ユーザー', item: 'アイテム', itemOne: 'アイテム' }
      }
    }
  },
  {
    id: 'feed',
    commands: [
      { text: 'EVENT u_alice ADD clip_sunset 90 timestamp=1788400000', lane: 'events' },
      { text: 'EVENT u_alice DEL clip_reef', lane: 'events' },
      { text: 'REC u_alice 20 explore=0.1:5', lane: 'fusion' }
    ],
    guide: { en: '/docs/use-cases/real-time-feed#the-short-version', ja: '/ja/docs/use-cases/real-time-feed#最短の手順' },
    copy: {
      en: {
        chip: 'Live feed',
        title: 'A feed that moves by the minute',
        want: 'Recent engagement counts more and old engagement fades. A skip takes an item back out, and a few slots can go to items that are not popular yet.',
        guideName: 'Real-time feed',
        cast: { ctx: 'viewers', ctxOne: 'viewer', item: 'clips', itemOne: 'clip' }
      },
      ja: {
        chip: '動くフィード',
        title: '分単位で動くフィード',
        want: '新しい反応ほど重く数え、古い反応は薄れていきます。スキップされたアイテムは取り消せて、まだ人気のないアイテムに数枠を回すこともできます。',
        guideName: 'リアルタイムフィード',
        cast: { ctx: '視聴者', ctxOne: '視聴者', item: '動画', itemOne: '動画' }
      }
    }
  },
  {
    id: 'search',
    commands: [
      { text: 'VECSET doc_sorting 0.91 0.22 0.10 0.04', lane: 'vectors' },
      { text: 'SIMV 3 min_score=0.8 0.90 0.25 0.12 0.05', lane: 'vectors' }
    ],
    guide: { en: '/docs/use-cases/semantic-search#the-short-version', ja: '/ja/docs/use-cases/semantic-search#最短の手順' },
    copy: {
      en: {
        chip: 'Search by meaning',
        title: 'Search by meaning',
        want: 'Find the documents nearest to a query vector from your own embedding model, with metadata filters and a relevance cutoff.',
        guideName: 'Semantic search',
        cast: { ctx: 'readers', ctxOne: 'reader', item: 'documents', itemOne: 'document' }
      },
      ja: {
        chip: '意味で探す',
        title: '意味で探す検索',
        want: '手元の埋め込みモデルで作ったクエリベクトルに近い文書を探します。メタデータでの絞り込みや、関連度の下限も指定できます。',
        guideName: '意味検索',
        cast: { ctx: '読者', ctxOne: '読者', item: '文書', itemOne: '文書' }
      }
    }
  }
]
