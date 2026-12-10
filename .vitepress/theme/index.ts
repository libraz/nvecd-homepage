import DefaultTheme from 'vitepress/theme-without-fonts'
import BenchmarkResults from './components/BenchmarkResults.vue'
import DocDiagram from './components/DocDiagram.vue'
import LandingColdStart from './components/landing/LandingColdStart.vue'
import LandingFacts from './components/landing/LandingFacts.vue'
import LandingHero from './components/landing/LandingHero.vue'
import LandingLanes from './components/landing/LandingLanes.vue'
import LandingNext from './components/landing/LandingNext.vue'
import LandingUseCases from './components/landing/LandingUseCases.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('BenchmarkResults', BenchmarkResults)
    app.component('DocDiagram', DocDiagram)
    app.component('LandingHero', LandingHero)
    app.component('LandingUseCases', LandingUseCases)
    app.component('LandingLanes', LandingLanes)
    app.component('LandingColdStart', LandingColdStart)
    app.component('LandingFacts', LandingFacts)
    app.component('LandingNext', LandingNext)
  }
}
