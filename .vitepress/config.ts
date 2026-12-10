import { defineConfigWithTheme, type DefaultTheme, type HeadConfig } from 'vitepress'
import { generateLlmsTxt, llmsDevPlugin, type LlmsLocale } from './llms'
import nvecdGrammar from './nvecd.tmLanguage.mjs'
import faqStructuredData from './faq-structured-data.json'

const siteUrl = 'https://nvecd.libraz.net'
const githubUrl = 'https://github.com/libraz/nvecd'
// The version the core repo's sources carry (NVECDCLIENT_VERSION_STRING in
// src/client/export.h). scripts/check-facts.mjs compares the two on every
// build, so a release cannot leave the site pointing at the previous one.
const latestVersion = '0.9.0'
const BRAND = 'nvecd'

/**
 * VitePress's heading slugify with the result recomposed to NFC. The default
 * decomposes with NFKD and strips only Latin accents, so a Japanese heading
 * with a voiced mark (で, ビ) gets an id no hand-written link can match.
 */
const slugify = (str: string): string =>
  str
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, '_$1')
    .toLowerCase()
    .normalize('NFC')

type Locale = 'en' | 'ja'

const SEO: Record<Locale, { title: string; description: string }> = {
  en: {
    title: 'nvecd - Recommendations from co-occurrence and vector search',
    description:
      'nvecd is an in-memory server that ranks items by what was acted on together and by vector similarity, and blends both in one query. MIT licensed.'
  },
  ja: {
    title: 'nvecd - 共起とベクトル検索で動くインメモリのレコメンドサーバー',
    description:
      'nvecd は、ユーザーの行動から「一緒に選ばれるアイテム」を、ベクトルから「内容が似ているアイテム」を求め、1 回のクエリで 1 つのランキングにまとめるインメモリサーバーです。MIT ライセンスで公開しています。'
  }
}

const softwareApplicationJsonLd = (lang: Locale) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: BRAND,
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'Linux, macOS',
  inLanguage: lang,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD'
  },
  description: SEO[lang].description,
  url: lang === 'ja' ? `${siteUrl}/ja/` : siteUrl,
  downloadUrl: `${githubUrl}/releases`,
  softwareVersion: latestVersion,
  author: {
    '@type': 'Person',
    name: 'libraz'
  },
  license: 'https://opensource.org/licenses/MIT'
})

// FAQ structured data must repeat questions visible on /faq and /ja/faq;
// scripts/check-seo.mjs fails the build when one has no matching heading.
const FAQ: Record<Locale, { q: string; a: string }[]> = faqStructuredData

const faqJsonLd = (lang: Locale) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  inLanguage: lang,
  mainEntity: FAQ[lang].map(({ q, a }) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: { '@type': 'Answer', text: a }
  }))
})

/** `ja/docs/foo.md` -> `/ja/docs/foo`, `index.md` -> `/` */
function routeOf(relativePath: string): string {
  const clean = relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')
  return `/${clean}`.replace(/\/{2,}/g, '/')
}

/** Search-result title: the brand suffix is added only when the page title lacks it. scripts/check-seo.mjs mirrors this. */
const pageTitle = (title: string): string => (title.includes(BRAND) ? title : `${title} | ${BRAND}`)

const localeOf = (relativePath: string): Locale => (relativePath.startsWith('ja/') ? 'ja' : 'en')

/** The same page in the other language. */
function alternateRoute(relativePath: string): string {
  return relativePath.startsWith('ja/') ? routeOf(relativePath.slice(3)) : routeOf(`ja/${relativePath}`)
}

/** Sidebar shared by the top-level pages outside /docs/, keyed once per page route. */
const ABOUT_SIDEBAR: Record<Locale, DefaultTheme.SidebarItem[]> = {
  en: [
    {
      text: 'About',
      items: [
        { text: 'Why nvecd', link: '/why' },
        { text: 'Benchmarks', link: '/benchmarks' },
        { text: 'Comparison', link: '/comparison' },
        { text: 'FAQ', link: '/faq' }
      ]
    }
  ],
  ja: [
    {
      text: 'nvecd について',
      items: [
        { text: 'nvecd とは', link: '/ja/why' },
        { text: 'ベンチマーク', link: '/ja/benchmarks' },
        { text: '比較', link: '/ja/comparison' },
        { text: 'FAQ', link: '/ja/faq' }
      ]
    }
  ]
}

/** Docs sidebar per locale. */
const DOCS_SIDEBAR: Record<Locale, DefaultTheme.SidebarItem[]> = {
  en: [
    {
      text: 'Overview',
      items: [
        { text: 'Introduction', link: '/docs/introduction' },
        { text: 'Architecture', link: '/docs/architecture' },
        { text: 'Glossary', link: '/docs/glossary' }
      ]
    },
    {
      text: 'Getting Started',
      items: [
        { text: 'Getting Started', link: '/docs/getting-started' },
        { text: 'Installation', link: '/docs/installation' },
        { text: 'Configuration', link: '/docs/configuration' }
      ]
    },
    {
      text: 'Concepts',
      items: [
        { text: 'Events and Co-occurrence', link: '/docs/events-and-co-occurrence' },
        { text: 'Vector Search', link: '/docs/vector-search' },
        { text: 'Fusion', link: '/docs/fusion' },
        { text: 'Caching', link: '/docs/caching' }
      ]
    },
    {
      text: 'Use Cases',
      items: [
        { text: 'Use Cases', link: '/docs/use-cases/' },
        { text: 'Recommendations', link: '/docs/use-cases/recommendations' },
        { text: 'Within a Session', link: '/docs/use-cases/sessions' },
        { text: 'Trending Now', link: '/docs/use-cases/trending' },
        { text: 'E-commerce', link: '/docs/use-cases/e-commerce' },
        { text: 'Real-time Feed', link: '/docs/use-cases/real-time-feed' },
        { text: 'Semantic Search', link: '/docs/use-cases/semantic-search' }
      ]
    },
    {
      text: 'Guides',
      items: [
        { text: 'Persistence', link: '/docs/persistence' },
        { text: 'Replication', link: '/docs/replication' },
        { text: 'Operations', link: '/docs/operations' },
        { text: 'Docker Deployment', link: '/docs/docker-deployment' },
        { text: 'Performance', link: '/docs/performance' },
        { text: 'Development', link: '/docs/development' }
      ]
    },
    {
      text: 'Reference',
      items: [
        { text: 'TCP Protocol', link: '/docs/protocol' },
        { text: 'HTTP API', link: '/docs/http-api' },
        { text: 'Client Library', link: '/docs/client-library' }
      ]
    }
  ],
  ja: [
    {
      text: '概要',
      items: [
        { text: 'nvecd の概要', link: '/ja/docs/introduction' },
        { text: 'アーキテクチャ', link: '/ja/docs/architecture' },
        { text: '用語集', link: '/ja/docs/glossary' }
      ]
    },
    {
      text: 'はじめに',
      items: [
        { text: 'クイックスタート', link: '/ja/docs/getting-started' },
        { text: 'インストール', link: '/ja/docs/installation' },
        { text: '設定', link: '/ja/docs/configuration' }
      ]
    },
    {
      text: 'コンセプト',
      items: [
        { text: 'イベントと共起', link: '/ja/docs/events-and-co-occurrence' },
        { text: 'ベクトル検索', link: '/ja/docs/vector-search' },
        { text: '統合検索', link: '/ja/docs/fusion' },
        { text: 'キャッシュ', link: '/ja/docs/caching' }
      ]
    },
    {
      text: 'ユースケース',
      items: [
        { text: 'ユースケース', link: '/ja/docs/use-cases/' },
        { text: 'レコメンド', link: '/ja/docs/use-cases/recommendations' },
        { text: 'セッション内のレコメンド', link: '/ja/docs/use-cases/sessions' },
        { text: 'いま人気のアイテム', link: '/ja/docs/use-cases/trending' },
        { text: 'EC サイト', link: '/ja/docs/use-cases/e-commerce' },
        { text: 'リアルタイムフィード', link: '/ja/docs/use-cases/real-time-feed' },
        { text: '意味検索', link: '/ja/docs/use-cases/semantic-search' }
      ]
    },
    {
      text: 'ガイド',
      items: [
        { text: '永続化', link: '/ja/docs/persistence' },
        { text: 'レプリケーション', link: '/ja/docs/replication' },
        { text: '運用', link: '/ja/docs/operations' },
        { text: 'Docker デプロイ', link: '/ja/docs/docker-deployment' },
        { text: 'パフォーマンス', link: '/ja/docs/performance' },
        { text: '開発', link: '/ja/docs/development' }
      ]
    },
    {
      text: 'リファレンス',
      items: [
        { text: 'TCP プロトコル', link: '/ja/docs/protocol' },
        { text: 'HTTP API', link: '/ja/docs/http-api' },
        { text: 'クライアントライブラリ', link: '/ja/docs/client-library' }
      ]
    }
  ]
}

/** Map every page of a sidebar to that same sidebar. */
function sidebarForPages(items: DefaultTheme.SidebarItem[]): DefaultTheme.SidebarMulti {
  const links = items.flatMap((group) => group.items ?? []).map((item) => item.link as string)
  return Object.fromEntries(links.map((link) => [link, items]))
}

/** Prose for the per-locale llms.txt indexes; the page lists come from the nav/sidebar. */
const LLMS_LOCALES: LlmsLocale[] = [
  {
    key: 'root',
    prefix: '',
    title: BRAND,
    summary:
      'In-memory recommendation server that ranks items by co-occurrence in user events and by vector similarity, and can blend both rankings in one query. Pre-1.0; runs on Linux and macOS.',
    intro:
      'nvecd keeps two signals about the same items: the vectors assigned to them and the record of\nwhich items were acted on together. A query is answered from either signal or from both fused\ninto one ranking. It stores and searches vectors but does not produce them. Clients use a text\nprotocol over TCP, a JSON API over HTTP, or the C/C++ client library. The links below point to\nthe canonical HTML documentation.',
    overviewHeading: 'Key pages',
    homeText: 'nvecd home',
    alternate: {
      heading: 'Japanese (日本語)',
      items: [
        {
          text: '日本語版インデックス',
          link: '/ja/llms.txt',
          description: 'The same index in Japanese, covering the /ja/ documentation.'
        }
      ]
    }
  },
  {
    key: 'ja',
    prefix: '/ja',
    title: BRAND,
    summary:
      'インメモリのレコメンドサーバーです。ユーザーの行動の共起とベクトルの近さでアイテムに順位を付け、1 回のクエリで両方を統合できます。1.0 未満で、Linux と macOS で動作します。',
    intro:
      'nvecd は同じアイテムについて 2 種類のシグナルを保持します。ユーザーの行動（閲覧・購入・クリックなど）から分かる「一緒に選ばれるアイテム」と、ベクトルから分かる「内容が似ているアイテム」です。クエリにはどちらか一方でも、両方を 1 つの順位にまとめても答えます。ベクトルは保存と検索だけを行い、生成はしません。クライアントは TCP のテキストプロトコル、HTTP の JSON API、C/C++ クライアントライブラリのいずれかを使います。以下は日本語ドキュメントへのリンク一覧です。',
    overviewHeading: '主要ページ',
    homeText: 'nvecd トップ',
    alternate: {
      heading: 'English',
      items: [
        {
          text: 'English index',
          link: '/llms.txt',
          description: '英語ドキュメントを対象とした同じ構成のインデックス。'
        }
      ]
    }
  }
]

/** Default theme config plus the version the home hero advertises. */
type ThemeConfig = DefaultTheme.Config & { latestVersion?: string }

export default defineConfigWithTheme<ThemeConfig>({
  srcDir: 'src',
  cleanUrls: true,
  appearance: true,
  title: BRAND,
  description: SEO.en.description,

  markdown: {
    theme: {
      light: 'github-light',
      dark: 'github-dark'
    },
    // Custom Shiki language for nvecd's text protocol. Fence id: ```nvecd
    languages: [nvecdGrammar as any],
    // Allow HTML in markdown to prevent Vue from parsing angle brackets
    html: true,
    anchor: { slugify }
  },

  sitemap: {
    hostname: siteUrl
  },

  vite: {
    plugins: [llmsDevPlugin({ siteUrl, locales: LLMS_LOCALES })]
  },

  buildEnd(siteConfig) {
    generateLlmsTxt({
      siteUrl,
      srcDir: siteConfig.srcDir,
      outDir: siteConfig.outDir,
      cleanUrls: siteConfig.cleanUrls,
      site: siteConfig.site,
      locales: LLMS_LOCALES
    })
  },

  // Locale-independent only. Everything that differs per page or per language
  // (canonical, OGP, JSON-LD) is emitted from transformHead below.
  head: [
    ['link', { rel: 'icon', href: '/favicon.ico', sizes: '32x32' }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    ['link', { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }],
    // Google Fonts: Orbitron (logo wordmark), M PLUS 2 (body/headings), M PLUS 1 Code (code). Both M PLUS
    // families are variable; one weight range covers every weight the stylesheets use.
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    ['link', { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Orbitron:wght@700;800&family=M+PLUS+1+Code:wght@400..700&family=M+PLUS+2:wght@400..700&display=swap' }],

    ['meta', { property: 'og:site_name', content: BRAND }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:image', content: `${siteUrl}/og-image.png` }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: `${siteUrl}/og-image.png` }]
  ],

  // A title that already names the brand skips the ` | nvecd` template.
  transformPageData(pageData) {
    if (pageData.frontmatter.title?.includes(BRAND)) pageData.titleTemplate = false
  },

  transformHead({ pageData, description }) {
    const lang = localeOf(pageData.relativePath)
    const seo = SEO[lang]
    const url = `${siteUrl}${routeOf(pageData.relativePath)}`
    const altLang: Locale = lang === 'ja' ? 'en' : 'ja'
    const altUrl = `${siteUrl}${alternateRoute(pageData.relativePath)}`
    const enRoute = routeOf(pageData.relativePath.replace(/^ja\//, ''))
    // Page frontmatter wins; the site-level copy is the fallback for pages without one.
    const title = pageData.frontmatter.title ? pageTitle(pageData.frontmatter.title) : seo.title
    const desc = description || seo.description

    return [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: desc }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:locale', content: lang }],
      ['meta', { property: 'og:locale:alternate', content: altLang }],
      ['meta', { name: 'twitter:title', content: title }],
      ['meta', { name: 'twitter:description', content: desc }],
      ['link', { rel: 'alternate', hreflang: lang, href: url }],
      ['link', { rel: 'alternate', hreflang: altLang, href: altUrl }],
      ['link', { rel: 'alternate', hreflang: 'x-default', href: `${siteUrl}${enRoute}` }],
      ['script', { type: 'application/ld+json' }, JSON.stringify(softwareApplicationJsonLd(lang))],
      ...(enRoute === '/faq' && FAQ[lang].length
        ? [['script', { type: 'application/ld+json' }, JSON.stringify(faqJsonLd(lang))]]
        : [])
    ] as HeadConfig[]
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en'
    },
    ja: {
      label: '日本語',
      lang: 'ja',
      description: SEO.ja.description,
      themeConfig: {
        nav: [
          { text: 'nvecd とは', link: '/ja/why' },
          { text: 'ドキュメント', link: '/ja/docs/getting-started' },
          { text: 'ベンチマーク', link: '/ja/benchmarks' },
          { text: '比較', link: '/ja/comparison' },
          { text: 'FAQ', link: '/ja/faq' },
          {
            text: `v${latestVersion}`,
            items: [
              { text: 'リリース', link: `${githubUrl}/releases` },
              { text: 'コンテナイメージ', link: `${githubUrl}/pkgs/container/nvecd` }
            ]
          }
        ],
        sidebar: {
          ...sidebarForPages(ABOUT_SIDEBAR.ja),
          '/ja/docs/': DOCS_SIDEBAR.ja
        }
      }
    }
  },

  themeConfig: {
    latestVersion,
    nav: [
      { text: 'Why', link: '/why' },
      { text: 'Docs', link: '/docs/getting-started' },
      { text: 'Benchmarks', link: '/benchmarks' },
      { text: 'Comparison', link: '/comparison' },
      { text: 'FAQ', link: '/faq' },
      {
        text: `v${latestVersion}`,
        items: [
          { text: 'Releases', link: `${githubUrl}/releases` },
          { text: 'Container image', link: `${githubUrl}/pkgs/container/nvecd` }
        ]
      }
    ],

    sidebar: {
      ...sidebarForPages(ABOUT_SIDEBAR.en),
      '/docs/': DOCS_SIDEBAR.en
    },

    // Local search is enabled only from the root themeConfig; the per-locale
    // strings live under options.locales.
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: 'Search', buttonAriaLabel: 'Search docs' },
              modal: {
                noResultsText: 'No results for',
                resetButtonTitle: 'Reset search',
                footer: {
                  selectText: 'to select',
                  navigateText: 'to navigate',
                  closeText: 'to close'
                }
              }
            }
          },
          ja: {
            translations: {
              button: { buttonText: '検索', buttonAriaLabel: 'ドキュメント内検索' },
              modal: {
                noResultsText: '一致する結果がありません',
                resetButtonTitle: '検索をリセット',
                footer: {
                  selectText: '選択',
                  navigateText: '移動',
                  closeText: '閉じる'
                }
              }
            }
          }
        }
      }
    },

    socialLinks: [{ icon: 'github', link: githubUrl }],

    footer: {
      message: `Released under the <a href="${githubUrl}/blob/main/LICENSE" target="_blank" rel="noopener">MIT License</a> · a personal project by <a href="https://libraz.net" target="_blank" rel="noopener">libraz</a>`
    }
  }
})
