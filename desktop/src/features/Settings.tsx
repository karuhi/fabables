// 設定: 外観・言語、AI（Mac の Apple Intelligence / API キー）、ライブラリの場所。
import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, IconButton, InputAdornment, Link,
  Radio, RadioGroup, Stack, TextField, Typography,
} from '@mui/material'
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { Trans, useTranslation } from 'react-i18next'
import { api, type AiStatus, type AppInfo } from '../api'
import { useActions } from '../actions'
import { useStore } from '../store'
import type { ThemePreference } from '../themeColors'
import type { LanguagePreference } from '../i18n'

export function SettingsDialog({ open, onClose, themePreference, onThemePreferenceChange, languagePreference, onLanguagePreferenceChange }: {
  open: boolean
  onClose: () => void
  themePreference: ThemePreference
  onThemePreferenceChange: (value: ThemePreference) => void
  languagePreference: LanguagePreference
  onLanguagePreferenceChange: (value: LanguagePreference) => void
}) {
  const { t } = useTranslation()
  const { run } = useStore()
  const actions = useActions()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [ai, setAI] = useState<AiStatus | null>(null)
  const [key, setKey] = useState('')
  const [show, setShow] = useState(false)

  const refresh = () => {
    api.appInfo().then(setInfo, () => setInfo(null))
    api.aiStatus().then(setAI, () => setAI(null))
  }
  useEffect(() => { if (open) { setKey(''); setShow(false); refresh() } }, [open])

  const saveKey = async (value: string) => {
    const ok = await run(() => api.aiSetKey(value.trim()), value.trim() ? t('settings.keySaved') : t('settings.keyDeleted'))
    if (ok !== undefined) { setKey(''); refresh() }
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('settings.title')}</DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ pt: 1 }}>
          <Box>
            <Typography id="appearance-label" variant="subtitle2" gutterBottom>{t('settings.appearance')}</Typography>
            <RadioGroup row aria-labelledby="appearance-label" value={themePreference} onChange={(_, value) => {
              if (value === 'system' || value === 'light' || value === 'dark') onThemePreferenceChange(value)
            }}>
              <FormControlLabel value="system" control={<Radio size="small" />} label={t('settings.system')} />
              <FormControlLabel value="light" control={<Radio size="small" />} label={t('settings.light')} />
              <FormControlLabel value="dark" control={<Radio size="small" />} label={t('settings.dark')} />
            </RadioGroup>
          </Box>
          <Box>
            <Typography id="language-label" variant="subtitle2" gutterBottom>{t('settings.language')}</Typography>
            <RadioGroup row aria-labelledby="language-label" value={languagePreference} onChange={(_, value) => {
              if (value === 'system' || value === 'ja' || value === 'en') void onLanguagePreferenceChange(value)
            }}>
              <FormControlLabel value="system" control={<Radio size="small" />} label={t('settings.system')} />
              {/* 言語名はその言語自身で書く（読めない言語に切り替えても戻せるように） */}
              <FormControlLabel value="ja" control={<Radio size="small" />} label="日本語" />
              <FormControlLabel value="en" control={<Radio size="small" />} label="English" />
            </RadioGroup>
          </Box>
          <Divider />
          <Box>
            <Typography variant="subtitle2" gutterBottom>{t('settings.ai')}</Typography>
            {ai?.provider === 'apple' ? (<>
              <Alert severity="success">{t('settings.appleOn')}</Alert>
              {ai.keyStored && (
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1 }}>
                  <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{t('settings.keyUnused')}</Typography>
                  <Button color="error" size="small" onClick={() => saveKey('')}>{t('common.delete')}</Button>
                </Stack>
              )}
            </>) : (<>
              {ai?.appleReason && <Alert severity="info" sx={{ mb: 1.5 }}>{t(`settings.appleOff.${ai.appleReason}`)} {t('settings.appleFallback')}</Alert>}
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                <Trans i18nKey="settings.aiDescription"
                  components={{ console: <Link component="button" variant="body2" onClick={() => actions.openUrl('https://platform.claude.com/settings/keys')} /> }} />
              </Typography>
              {ai?.fromEnv ? (
                <Alert severity="info">{t('settings.keyFromEnv')}</Alert>
              ) : (
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <TextField size="small" fullWidth type={show ? 'text' : 'password'} value={key} onChange={(e) => setKey(e.target.value)}
                    placeholder={ai?.provider === 'claude' ? t('settings.keySavedPlaceholder') : 'sk-ant-…'} autoComplete="off"
                    onKeyDown={(e) => e.key === 'Enter' && key.trim() && saveKey(key)}
                    InputProps={{ endAdornment: <InputAdornment position="end"><IconButton size="small" onClick={() => setShow(!show)}>{show ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}</IconButton></InputAdornment> }} />
                  <Button variant="contained" disabled={!key.trim()} onClick={() => saveKey(key)}>{t('common.save')}</Button>
                  {ai?.provider === 'claude' && <Button color="error" onClick={() => saveKey('')}>{t('common.delete')}</Button>}
                </Stack>
              )}
            </>)}
          </Box>
          <Divider />
          <Box>
            <Typography variant="subtitle2" gutterBottom>{t('settings.library')}</Typography>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography variant="body2" sx={{ fontFamily: 'ui-monospace, monospace', flex: 1, wordBreak: 'break-all' }}>{info?.root ?? '…'}</Typography>
              <IconButton size="small" disabled={!info} onClick={() => info && actions.reveal(info.root)}><FolderOpenOutlined fontSize="small" /></IconButton>
            </Stack>
            <Typography variant="caption" color="text.secondary">{t('settings.libraryDescription')}</Typography>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{t('common.close')}</Button></DialogActions>
    </Dialog>
  )
}
