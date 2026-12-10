// 設定: 外観、AI の API キー、ライブラリの場所。
import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, IconButton, InputAdornment, Link,
  Radio, RadioGroup, Stack, TextField, Typography,
} from '@mui/material'
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { api, type AppInfo } from '../api'
import { useActions } from '../actions'
import { useStore } from '../store'
import type { ThemePreference } from '../themeColors'

export function SettingsDialog({ open, onClose, themePreference, onThemePreferenceChange }: {
  open: boolean
  onClose: () => void
  themePreference: ThemePreference
  onThemePreferenceChange: (value: ThemePreference) => void
}) {
  const { run } = useStore()
  const actions = useActions()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [ai, setAI] = useState<{ available: boolean; fromEnv: boolean } | null>(null)
  const [key, setKey] = useState('')
  const [show, setShow] = useState(false)

  const refresh = () => {
    api.appInfo().then(setInfo, () => setInfo(null))
    api.aiStatus().then(setAI, () => setAI(null))
  }
  useEffect(() => { if (open) { setKey(''); setShow(false); refresh() } }, [open])

  const saveKey = async (value: string) => {
    const ok = await run(() => api.aiSetKey(value.trim()), value.trim() ? 'API キーを保存しました' : 'API キーを削除しました')
    if (ok !== undefined) { setKey(''); refresh() }
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>設定</DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ pt: 1 }}>
          <Box>
            <Typography id="appearance-label" variant="subtitle2" gutterBottom>外観</Typography>
            <RadioGroup row aria-labelledby="appearance-label" value={themePreference} onChange={(_, value) => {
              if (value === 'system' || value === 'light' || value === 'dark') onThemePreferenceChange(value)
            }}>
              <FormControlLabel value="system" control={<Radio size="small" />} label="システム" />
              <FormControlLabel value="light" control={<Radio size="small" />} label="ライト" />
              <FormControlLabel value="dark" control={<Radio size="small" />} label="ダーク" />
            </RadioGroup>
          </Box>
          <Divider />
          <Box>
            <Typography variant="subtitle2" gutterBottom>AI（タグの提案・整理）</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Anthropic の API キーを入れると、Claude がタグを提案します。キーは OS のキーチェーン（資格情報マネージャー）に保存します。
              キーは <Link component="button" variant="body2" onClick={() => actions.openUrl('https://platform.claude.com/settings/keys')}>Claude Console</Link> で作れます。
            </Typography>
            {ai?.fromEnv ? (
              <Alert severity="info">環境変数 ANTHROPIC_API_KEY のキーを使っています。</Alert>
            ) : (
              <Stack direction="row" spacing={1} alignItems="flex-start">
                <TextField size="small" fullWidth type={show ? 'text' : 'password'} value={key} onChange={(e) => setKey(e.target.value)}
                  placeholder={ai?.available ? '保存済み（変えるときだけ入力）' : 'sk-ant-…'} autoComplete="off"
                  onKeyDown={(e) => e.key === 'Enter' && key.trim() && saveKey(key)}
                  InputProps={{ endAdornment: <InputAdornment position="end"><IconButton size="small" onClick={() => setShow(!show)}>{show ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}</IconButton></InputAdornment> }} />
                <Button variant="contained" disabled={!key.trim()} onClick={() => saveKey(key)}>保存</Button>
                {ai?.available && <Button color="error" onClick={() => saveKey('')}>削除</Button>}
              </Stack>
            )}
          </Box>
          <Divider />
          <Box>
            <Typography variant="subtitle2" gutterBottom>ライブラリ</Typography>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography variant="body2" sx={{ fontFamily: 'ui-monospace, monospace', flex: 1, wordBreak: 'break-all' }}>{info?.root ?? '…'}</Typography>
              <IconButton size="small" disabled={!info} onClick={() => info && actions.reveal(info.root)}><FolderOpenOutlined fontSize="small" /></IconButton>
            </Stack>
            <Typography variant="caption" color="text.secondary">ファイルはモデルごとのフォルダに置いています。Finder / エクスプローラーで直接足したファイルも、次に開いたときに取り込みます。</Typography>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>閉じる</Button></DialogActions>
    </Dialog>
  )
}
