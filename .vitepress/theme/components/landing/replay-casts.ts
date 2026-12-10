import type { Locale } from '../../locale'

/**
 * Who the replay's contexts and items stand for in each scenario. The ids live
 * in quickstart-session.json (checked against the recorded transcripts); this
 * file holds only what a reader sees: names, pictograms and the four sentences.
 *
 * Roles follow the README session: `query` is asked about, `similar` is chosen
 * with it and alike in content, `together` is only chosen with it.
 */
export type Scenario = 'store' | 'articles' | 'video'
export type Icon = 'person' | 'camera' | 'lens' | 'tripod' | 'bread' | 'jar' | 'knife' | 'wave' | 'board' | 'drone'
export type Role = 'query' | 'similar' | 'together'

export type CastCopy = {
  people: [string, string]
  /** Item names as cards show them. */
  items: Record<Role, string>
  /** The amber link's label: what the two contexts did. */
  together: string
  /** Ranking headings: by events alone, then by both signals. */
  byEvents: string
  byBoth: string
  /** One sentence per step: what happened, in the reader's world. */
  steps: [string, string, string, string]
  /** Why each item sits where it does, beside its ranking row. */
  why: { eventsTogether: string; eventsSimilar: string; bothSimilar: string; bothTogether: string }
}

export type Cast = { icons: Record<Role, Icon>; copy: Record<Locale, CastCopy> }

export const CASTS: Record<Scenario, Cast> = {
  store: {
    icons: { query: 'camera', similar: 'lens', together: 'tripod' },
    copy: {
      en: {
        people: ['Alice', 'Bob'],
        items: { query: 'Camera', similar: 'Lens', together: 'Tripod' },
        together: 'bought together',
        byEvents: 'By purchases',
        byBoth: 'By purchases and similarity',
        steps: [
          'Alice buys a camera and a lens. Bob buys a camera and a tripod.',
          'Ask nvecd what goes with the camera. By purchases alone, the tripod comes first.',
          'Now give nvecd a vector for what each product is. The lens comes out close to the camera.',
          'Ask with both, and the lens moves up: it is bought with the camera and similar to it.'
        ],
        why: {
          eventsTogether: 'bought with it, higher recorded score',
          eventsSimilar: 'bought with it',
          bothSimilar: 'bought with it and similar to it',
          bothTogether: 'only bought with it'
        }
      },
      ja: {
        people: ['アリス', 'ボブ'],
        items: { query: 'カメラ', similar: 'レンズ', together: '三脚' },
        together: '一緒に購入',
        byEvents: '購入の記録で',
        byBoth: '購入と似ている度合いで',
        steps: [
          'アリスはカメラとレンズを、ボブはカメラと三脚を買いました。',
          'nvecd にカメラと一緒に選ばれるものを聞きます。購入の記録だけなら、三脚が 1 位です。',
          '次に、商品の内容をベクトルで渡します。レンズはカメラに近い内容です。',
          '両方で聞くと、レンズが 1 位に上がります。一緒に買われ、内容も似ているからです。'
        ],
        why: {
          eventsTogether: 'カメラと一緒に購入（記録したスコアが高い）',
          eventsSimilar: 'カメラと一緒に購入',
          bothSimilar: '一緒に購入され、内容も似ている',
          bothTogether: '一緒に購入されただけ'
        }
      }
    }
  },
  articles: {
    icons: { query: 'bread', similar: 'jar', together: 'knife' },
    copy: {
      en: {
        people: ['Ana', 'Ben'],
        items: { query: 'Sourdough basics', similar: 'Making a starter', together: 'Choosing a bread knife' },
        together: 'read together',
        byEvents: 'By reading history',
        byBoth: 'By reading history and similarity',
        steps: [
          'Ana reads Sourdough basics and Making a starter. Ben reads Sourdough basics and Choosing a bread knife.',
          'Ask nvecd what readers of Sourdough basics read next. By reading history alone, the bread knife guide comes first.',
          'Now give nvecd a vector for what each article is about. Making a starter comes out close to Sourdough basics.',
          'Ask with both, and Making a starter moves up: it is read with Sourdough basics and on the same topic.'
        ],
        why: {
          eventsTogether: 'read with it, higher recorded score',
          eventsSimilar: 'read with it',
          bothSimilar: 'read with it and on the same topic',
          bothTogether: 'only read with it'
        }
      },
      ja: {
        people: ['アナ', 'ベン'],
        items: { query: 'サワードウの基本', similar: 'サワードウ種の起こし方', together: 'パン切りナイフの選び方' },
        together: '一緒に読まれた',
        byEvents: '閲覧の記録で',
        byBoth: '閲覧と似ている度合いで',
        steps: [
          'アナは『サワードウの基本』と『サワードウ種の起こし方』を、ベンは『サワードウの基本』と『パン切りナイフの選び方』を読みました。',
          'nvecd に『サワードウの基本』の次に読まれる記事を聞きます。閲覧の記録だけなら、パン切りナイフの記事が 1 位です。',
          '次に、記事の内容をベクトルで渡します。種の起こし方の記事は、基本の記事に近い内容です。',
          '両方で聞くと、種の起こし方が 1 位に上がります。一緒に読まれ、内容も似ているからです。'
        ],
        why: {
          eventsTogether: '一緒に読まれた（記録したスコアが高い）',
          eventsSimilar: '一緒に読まれた',
          bothSimilar: '一緒に読まれ、内容も似ている',
          bothTogether: '一緒に読まれただけ'
        }
      }
    }
  },
  video: {
    icons: { query: 'wave', similar: 'board', together: 'drone' },
    copy: {
      en: {
        people: ['Kai', 'Mio'],
        items: { query: 'First wave on a surfboard', similar: 'Paddling out', together: 'Beach from above' },
        together: 'watched together',
        byEvents: 'By viewing history',
        byBoth: 'By viewing history and similarity',
        steps: [
          'Kai watches First wave and Paddling out. Mio watches First wave and Beach from above.',
          'Ask nvecd what First wave viewers watch next. By viewing history alone, Beach from above comes first.',
          'Now give nvecd a vector for what each clip shows. Paddling out comes out close to First wave.',
          'Ask with both, and Paddling out moves up: it is watched with First wave and also about surfing.'
        ],
        why: {
          eventsTogether: 'watched with it, higher recorded score',
          eventsSimilar: 'watched with it',
          bothSimilar: 'watched with it and also about surfing',
          bothTogether: 'only watched with it'
        }
      },
      ja: {
        people: ['カイ', 'ミオ'],
        items: { query: 'はじめての波乗り', similar: 'パドリングのコツ', together: '空から見た海辺' },
        together: '一緒に視聴',
        byEvents: '視聴の記録で',
        byBoth: '視聴と似ている度合いで',
        steps: [
          'カイは「はじめての波乗り」と「パドリングのコツ」を、ミオは「はじめての波乗り」と「空から見た海辺」を見ました。',
          'nvecd に「はじめての波乗り」の次に見られる動画を聞きます。視聴の記録だけなら、「空から見た海辺」が 1 位です。',
          '次に、動画の内容をベクトルで渡します。「パドリングのコツ」は「はじめての波乗り」に近い内容です。',
          '両方で聞くと、「パドリングのコツ」が 1 位に上がります。一緒に見られ、どちらも波乗りの動画だからです。'
        ],
        why: {
          eventsTogether: '一緒に視聴された（記録したスコアが高い）',
          eventsSimilar: '一緒に視聴された',
          bothSimilar: '一緒に視聴され、どちらも波乗り',
          bothTogether: '一緒に視聴されただけ'
        }
      }
    }
  }
}
