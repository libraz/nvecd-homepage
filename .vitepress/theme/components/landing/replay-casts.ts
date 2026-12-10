import type { Locale } from '../../locale'

/**
 * Who the replay's contexts and items stand for in each scenario. The ids live
 * in quickstart-session.json (checked against the recorded transcripts); this
 * file holds only what a reader sees: names, pictograms and the four sentences.
 * Japanese names the two people A さん and B さん, matching their user_a/user_b ids.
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
          'Now give nvecd a vector for the camera and one for the lens. The lens comes out close to the camera.',
          'Ask with both, and the lens moves up: its similarity to the camera outweighs the tripod\'s stronger purchase record.'
        ],
        why: {
          eventsTogether: 'bought with it, higher recorded score',
          eventsSimilar: 'bought with it',
          bothSimilar: 'similar to it',
          bothTogether: 'bought with it, no vector'
        }
      },
      ja: {
        people: ['A さん', 'B さん'],
        items: { query: 'カメラ', similar: 'レンズ', together: '三脚' },
        together: '一緒に購入',
        byEvents: '購入の記録で',
        byBoth: '購入と似ている度合いで',
        steps: [
          'A さんはカメラとレンズを、B さんはカメラと三脚を買いました。',
          'nvecd にカメラと一緒に選ばれるものを聞きます。購入の記録だけなら、三脚が 1 位です。',
          '次に、カメラとレンズの内容をベクトルで渡します。レンズはカメラに近い内容です。',
          '両方で聞くと、レンズが 1 位に上がります。購入の記録は三脚のほうが強くても、カメラと内容が似ていることが上回ります。'
        ],
        why: {
          eventsTogether: 'カメラと一緒に購入（記録したスコアが高い）',
          eventsSimilar: 'カメラと一緒に購入',
          bothSimilar: '内容が似ている',
          bothTogether: '一緒に購入（ベクトルなし）'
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
          'Now give nvecd a vector for each of the two sourdough articles. Making a starter comes out close to Sourdough basics.',
          'Ask with both, and Making a starter moves up: being on the same topic outweighs the bread knife guide\'s stronger reading record.'
        ],
        why: {
          eventsTogether: 'read with it, higher recorded score',
          eventsSimilar: 'read with it',
          bothSimilar: 'on the same topic',
          bothTogether: 'read with it, no vector'
        }
      },
      ja: {
        people: ['A さん', 'B さん'],
        items: { query: 'サワードウの基本', similar: 'サワードウ種の起こし方', together: 'パン切りナイフの選び方' },
        together: '一緒に読まれた',
        byEvents: '閲覧の記録で',
        byBoth: '閲覧と似ている度合いで',
        steps: [
          'A さんは『サワードウの基本』と『サワードウ種の起こし方』を、B さんは『サワードウの基本』と『パン切りナイフの選び方』を読みました。',
          'nvecd に『サワードウの基本』の次に読まれる記事を聞きます。閲覧の記録だけなら、パン切りナイフの記事が 1 位です。',
          '次に、サワードウの 2 記事の内容をベクトルで渡します。種の起こし方の記事は、基本の記事に近い内容です。',
          '両方で聞くと、種の起こし方が 1 位に上がります。閲覧の記録はパン切りナイフの記事のほうが強くても、内容の近さが上回ります。'
        ],
        why: {
          eventsTogether: '一緒に読まれた（記録したスコアが高い）',
          eventsSimilar: '一緒に読まれた',
          bothSimilar: '内容が似ている',
          bothTogether: '一緒に読まれた（ベクトルなし）'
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
          'Now give nvecd a vector for each of the two surfing clips. Paddling out comes out close to First wave.',
          'Ask with both, and Paddling out moves up: being about surfing too outweighs the stronger viewing record of Beach from above.'
        ],
        why: {
          eventsTogether: 'watched with it, higher recorded score',
          eventsSimilar: 'watched with it',
          bothSimilar: 'also about surfing',
          bothTogether: 'watched with it, no vector'
        }
      },
      ja: {
        people: ['A さん', 'B さん'],
        items: { query: 'はじめての波乗り', similar: 'パドリングのコツ', together: '空から見た海辺' },
        together: '一緒に視聴',
        byEvents: '視聴の記録で',
        byBoth: '視聴と似ている度合いで',
        steps: [
          'A さんは「はじめての波乗り」と「パドリングのコツ」を、B さんは「はじめての波乗り」と「空から見た海辺」を見ました。',
          'nvecd に「はじめての波乗り」の次に見られる動画を聞きます。視聴の記録だけなら、「空から見た海辺」が 1 位です。',
          '次に、波乗りの 2 本の内容をベクトルで渡します。「パドリングのコツ」は「はじめての波乗り」に近い内容です。',
          '両方で聞くと、「パドリングのコツ」が 1 位に上がります。視聴の記録は「空から見た海辺」のほうが強くても、どちらも波乗りの動画であることが上回ります。'
        ],
        why: {
          eventsTogether: '一緒に視聴された（記録したスコアが高い）',
          eventsSimilar: '一緒に視聴された',
          bothSimilar: 'どちらも波乗り',
          bothTogether: '一緒に視聴された（ベクトルなし）'
        }
      }
    }
  }
}
