// 画面の言語。OS の言語に合わせ、設定画面で日本語 / 英語に固定もできる。
// 言語を切り替えたら App ごと描き直す（main.tsx の key）ので、フック外の i18n.t もそのまま使える。
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { en } from './en'
import { ja } from './ja'

export type Language = 'ja' | 'en'
export type LanguagePreference = Language | 'system'

const PREFERENCE_KEY = 'appearance.language'

export function loadLanguagePreference(): LanguagePreference {
  const saved = localStorage.getItem(PREFERENCE_KEY)
  return saved === 'ja' || saved === 'en' ? saved : 'system'
}
export function saveLanguagePreference(p: LanguagePreference) {
  localStorage.setItem(PREFERENCE_KEY, p)
}

let systemLanguage: Language = 'en'
const toLanguage = (tag: string | null | undefined): Language => (tag?.toLowerCase().startsWith('ja') ? 'ja' : 'en')
export const resolveLanguage = (p: LanguagePreference): Language => (p === 'system' ? systemLanguage : p)

/** 最初の描画の前に 1 回呼ぶ。 */
export async function initI18n() {
  const os = await invoke<string | null>('system_locale').catch(() => null)
  systemLanguage = toLanguage(os ?? navigator.language)
  const lng = resolveLanguage(loadLanguagePreference())
  await i18n.use(initReactI18next).init({
    resources: { en: { translation: en }, ja: { translation: ja } },
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    returnNull: false,
  })
  document.documentElement.lang = lng
}

export async function changeLanguage(lng: Language) {
  await i18n.changeLanguage(lng)
  document.documentElement.lang = lng
}

/** 日付・数値の書式に使うロケール。 */
export const locale = () => (i18n.language === 'ja' ? 'ja-JP' : 'en-US')

/**
 * Rust から返ったエラーを画面の言語の文に。
 * Rust 側は `{"code":"...","params":{...}}`（src-tauri/src/err.rs）で返すので errors.<code> で訳す。それ以外はそのまま。
 */
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  if (raw.startsWith('{"code"')) {
    try {
      const { code, params } = JSON.parse(raw) as { code: string; params: Record<string, string> }
      const key = `errors.${code}`
      if (i18n.exists(key)) return i18n.t(key as never, params) as string
    } catch {
      // JSON でなければ下でそのまま返す
    }
  }
  return raw
}

export default i18n
