import { computed, type ComputedRef } from 'vue'
import { useData } from 'vitepress'

/** The `lang` values declared in .vitepress/config.ts `locales`. */
export type Locale = 'en' | 'ja'

/** Per-locale copy for a component, keyed by the page's `lang`; English is the fallback. */
export function useLocaleCopy<T>(table: Record<Locale, T>): ComputedRef<T> {
  const { lang } = useData()
  return computed(() => table[lang.value as Locale] ?? table.en)
}

/** The page's locale, for components that pass it on (e.g. as a `data-lang` attribute). */
export function useLocale(): ComputedRef<Locale> {
  const { lang } = useData()
  return computed(() => (lang.value in LOCALES ? (lang.value as Locale) : 'en'))
}

const LOCALES: Record<Locale, true> = { en: true, ja: true }
