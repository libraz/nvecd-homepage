import DefaultTheme from 'vitepress/theme'
import { h } from 'vue'
import { useData } from 'vitepress'
import BehaviorReplay from './components/BehaviorReplay.vue'
import DocDiagram from './components/DocDiagram.vue'
import HeroPanel from './components/HeroPanel.vue'
import { useLocaleCopy } from './locale'
import './custom.css'

/** Locale-specific copy for the hero kicker and meta line. */
const HERO_COPY = {
  en: {
    kicker: 'In-memory similarity server',
    meta: ['MIT licensed', 'Single process', 'Linux & macOS', 'Pre-1.0']
  },
  ja: {
    kicker: 'インメモリ類似検索サーバー',
    meta: ['MIT ライセンス', '単一プロセス', 'Linux & macOS', '1.0 未満']
  }
} as const

const Layout = () => {
  const { theme } = useData()
  const copy = useLocaleCopy(HERO_COPY).value
  const meta = [...copy.meta, `v${theme.value.latestVersion}`]

  return h(DefaultTheme.Layout, null, {
    'home-hero-info-before': () =>
      h('div', { class: 'hero-kicker' }, [h('span', { class: 'dot' }), copy.kicker]),
    'home-hero-image': () => h(HeroPanel),
    'home-hero-actions-after': () =>
      h(
        'div',
        { class: 'hero-meta' },
        meta.flatMap((t, i) => (i === 0 ? [h('span', t)] : [h('span', { class: 'sep' }), h('span', t)]))
      )
  })
}

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component('BehaviorReplay', BehaviorReplay)
    app.component('DocDiagram', DocDiagram)
  }
}
