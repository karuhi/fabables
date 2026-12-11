import { StrictMode, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CssBaseline, ThemeProvider, alpha, createTheme, listItemButtonClasses, listItemIconClasses, useMediaQuery } from '@mui/material'
import { enUS as coreEn, jaJP as coreJa } from '@mui/material/locale'
import { enUS as gridEn, jaJP as gridJa } from '@mui/x-data-grid/locales'
import { App } from './App'
import { StoreProvider } from './store'
import { DialogsProvider } from './components/ui'
import { themeColors, type ThemePreference } from './themeColors'
import { changeLanguage, initI18n, loadLanguagePreference, resolveLanguage, saveLanguagePreference, type LanguagePreference } from './i18n'

const { inkBlack, darkTeal, airForceBlue, ashGrey, beige } = themeColors
const THEME_PREFERENCE_KEY = 'appearance.theme'

function Root() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem(THEME_PREFERENCE_KEY)
    return saved === 'dark' || saved === 'light' ? saved : 'system'
  })
  const [languagePreference, setLanguagePreference] = useState<LanguagePreference>(loadLanguagePreference)
  const language = resolveLanguage(languagePreference)
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const dark = themePreference === 'system' ? systemDark : themePreference === 'dark'

  const changeThemePreference = (value: ThemePreference) => {
    localStorage.setItem(THEME_PREFERENCE_KEY, value)
    setThemePreference(value)
  }

  // Root ごと描き直すので、フックを使わない i18n.t の文言も切り替わる
  const changeLanguagePreference = async (value: LanguagePreference) => {
    saveLanguagePreference(value)
    await changeLanguage(resolveLanguage(value))
    setLanguagePreference(value)
  }

  const theme = useMemo(() => {
    const accent = dark ? ashGrey : darkTeal
    const text = dark ? '#EDF2F2' : '#1A2428'
    const mutedText = dark ? '#B0BEC3' : '#536267'
    const rating = dark ? '#EDBD6B' : '#8B580F'
    const selectedOpacity = dark ? 0.16 : 0.12

    return createTheme({
      palette: {
        mode: dark ? 'dark' : 'light',
        primary: dark
          ? { main: accent, light: beige, dark: '#9AB29E', contrastText: inkBlack }
          : { main: accent, light: airForceBlue, dark: inkBlack, contrastText: beige },
        background: dark ? { default: '#161D21', paper: '#20282D' } : { default: '#EEF2EF', paper: '#FAFBF9' },
        text: { primary: text, secondary: mutedText, disabled: alpha(text, 0.55) },
        warning: { main: rating },
        divider: dark ? '#39454B' : '#D7DFDC',
        action: {
          active: mutedText,
          hover: alpha(text, 0.06),
          hoverOpacity: 0.06,
          selected: alpha(accent, selectedOpacity),
          selectedOpacity,
        },
      },
      shape: { borderRadius: 8 },
      typography: {
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "Hiragino Sans", "Yu Gothic UI", "Meiryo UI", sans-serif',
        fontSize: 13,
        button: { textTransform: 'none', fontWeight: 500 },
      },
      components: {
        MuiButton: { defaultProps: { disableElevation: true } },
        MuiTooltip: { defaultProps: { enterDelay: 500, disableInteractive: true } },
        MuiListItemButton: {
          styleOverrides: {
            root: {
              borderRadius: 6,
              [`&.${listItemButtonClasses.selected}`]: {
                color: accent,
                [`& .${listItemIconClasses.root}`]: { color: 'inherit' },
              },
            },
          },
        },
        MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
        MuiDialog: { styleOverrides: { paper: { backgroundColor: dark ? '#2A3439' : '#FFFFFF' } } },
        MuiRating: { styleOverrides: { root: { color: rating } } },
        MuiCssBaseline: {
          styleOverrides: {
            // ネイティブアプリらしく、文字の選択やドラッグを入力欄以外では起こさない
            body: { userSelect: 'none', WebkitUserSelect: 'none', overflow: 'hidden' },
            'input, textarea, [contenteditable]': { userSelect: 'text', WebkitUserSelect: 'text' },
            '::-webkit-scrollbar': { width: 10, height: 10 },
            '::-webkit-scrollbar-thumb': { background: alpha(airForceBlue, 0.65), borderRadius: 8, border: '2px solid transparent', backgroundClip: 'padding-box' },
          },
        },
      },
    }, language === 'ja' ? coreJa : coreEn, language === 'ja' ? gridJa : gridEn)
  }, [dark, language])
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      <DialogsProvider>
        <StoreProvider>
          <App themePreference={themePreference} onThemePreferenceChange={changeThemePreference}
            languagePreference={languagePreference} onLanguagePreferenceChange={changeLanguagePreference} />
        </StoreProvider>
      </DialogsProvider>
    </ThemeProvider>
  )
}

void initI18n().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  ),
)
