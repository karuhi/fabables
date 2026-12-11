// 画面をまたいで使う部品: 確認・入力ダイアログ、サムネイル、ステータス、星、タグ入力、欄の枠。
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Paper, Rating,
  Stack, TextField, Typography, createFilterOptions, type SxProps,
} from '@mui/material'
import ViewInArOutlined from '@mui/icons-material/ViewInArOutlined'
import { useTranslation } from 'react-i18next'
import { api, fileUrl, type Model } from '../api'
import { canPreview3D, DEFAULT_COLOR, isImage, normalizeTag, STATUSES, statusLabel } from '../domain'
import { useLib } from '../store'
import { modelThumbUrl } from '../three/thumbs'
import type { Status, Tag } from '../api'

// ---------- 確認・入力ダイアログ ----------

interface ConfirmOptions { title: string; message?: ReactNode; ok?: string; destructive?: boolean }
interface PromptOptions { title: string; label?: string; initial?: string; ok?: string; message?: ReactNode }
interface Dialogs {
  confirm: (o: ConfirmOptions) => Promise<boolean>
  prompt: (o: PromptOptions) => Promise<string | null>
}
const DialogContext = createContext<Dialogs | null>(null)

type Pending =
  | { type: 'confirm'; o: ConfirmOptions; resolve: (v: boolean) => void }
  | { type: 'prompt'; o: PromptOptions; resolve: (v: string | null) => void }

export function DialogsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [pending, setPending] = useState<Pending | null>(null)
  const [text, setText] = useState('')
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ type: 'confirm', o, resolve })), [])
  const prompt = useCallback((o: PromptOptions) => {
    setText(o.initial ?? '')
    return new Promise<string | null>((resolve) => setPending({ type: 'prompt', o, resolve }))
  }, [])
  const close = (ok: boolean) => {
    if (!pending) return
    if (pending.type === 'confirm') pending.resolve(ok)
    else pending.resolve(ok && text.trim() ? text.trim() : null)
    setPending(null)
  }
  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {children}
      <Dialog open={!!pending} onClose={() => close(false)} maxWidth="xs" fullWidth>
        {pending && (
          <form onSubmit={(e) => { e.preventDefault(); close(true) }}>
            <DialogTitle>{pending.o.title}</DialogTitle>
            <DialogContent>
              {pending.o.message && <DialogContentText sx={{ mb: pending.type === 'prompt' ? 2 : 0 }}>{pending.o.message}</DialogContentText>}
              {pending.type === 'prompt' && (
                <TextField autoFocus fullWidth size="small" label={pending.o.label} value={text} onChange={(e) => setText(e.target.value)}
                  onFocus={(e) => e.target.select()} sx={{ mt: 1 }} />
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => close(false)}>{t('common.cancel')}</Button>
              <Button type="submit" variant="contained" color={pending.type === 'confirm' && pending.o.destructive ? 'error' : 'primary'}
                autoFocus={pending.type === 'confirm'} disabled={pending.type === 'prompt' && !text.trim()}>
                {pending.o.ok ?? t('common.ok')}
              </Button>
            </DialogActions>
          </form>
        )}
      </Dialog>
    </DialogContext.Provider>
  )
}
export const useDialogs = () => useContext(DialogContext)!

// ---------- サムネイル ----------

/** 画面に入ったら読み込む（一覧で数百件あっても最初の数十件だけ描く）。 */
function useVisible<T extends Element>() {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true) }, { rootMargin: '300px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])
  return [ref, visible] as const
}

/** モデルの表紙。画像 → 3D の描画 → アイコン の順に使えるものを出す。 */
export function ModelThumb({ model, size = 256, sx, radius = 1.5 }: { model: Model; size?: number; sx?: SxProps; radius?: number }) {
  const lib = useLib()
  const [ref, visible] = useVisible<HTMLDivElement>()
  const [src, setSrc] = useState<string | null>(null)
  const image = lib.thumbFile(model)
  const mesh = lib.files(model.id).find((f) => f.kind === 'model' && canPreview3D(f.fileName))
  const color = model.previewColor ?? DEFAULT_COLOR
  const imagePath = image && isImage(image.fileName) ? image.path : null
  const meshPath = mesh?.path ?? null

  useEffect(() => {
    if (!visible) return
    let alive = true
    setSrc(null)
    const fromMesh = () => (meshPath ? modelThumbUrl(meshPath, color) : Promise.resolve(null))
    const job = imagePath ? api.imageThumb(imagePath, size * 2).then(fileUrl, fromMesh) : fromMesh()
    job.then((u) => alive && setSrc(u), () => {})
    return () => { alive = false }
  }, [visible, imagePath, meshPath, color, size])

  return (
    <Box ref={ref} sx={{ position: 'relative', overflow: 'hidden', borderRadius: radius, bgcolor: 'action.hover', display: 'grid', placeItems: 'center', ...sx }}>
      {src ? (
        <Box component="img" src={src} alt="" draggable={false} sx={{ width: '100%', height: '100%', objectFit: imagePath ? 'cover' : 'contain' }} />
      ) : (
        <ViewInArOutlined sx={{ color: 'text.disabled', fontSize: 'min(40%, 48px)' }} />
      )}
    </Box>
  )
}

// ---------- ステータス・評価 ----------

export function StatusChip({ status, size = 'small' }: { status: Status; size?: 'small' | 'medium' }) {
  const s = STATUSES.find((x) => x.value === status)!
  return <Chip size={size} label={statusLabel(status)} color={s.color} variant={status === 'todo' ? 'outlined' : 'filled'} />
}

/** 同じ星を押すと評価を外す。 */
export function Stars({ value, onChange, size = 'small' }: { value: number | null; onChange?: (v: number | null) => void; size?: 'small' | 'medium' }) {
  return <Rating size={size} value={value ?? 0} readOnly={!onChange} onChange={(_, v) => onChange?.(v && v > 0 ? v : null)} />
}

// ---------- タグ入力 ----------

const filter = createFilterOptions<Tag>({ limit: 12 })

/** 付いているタグのチップと、補完付きの入力欄（Tab で先頭の候補を確定）。 */
export function TagEditor({ tags, onAdd, onRemove, onOpen }: {
  tags: Tag[]
  onAdd: (name: string) => void
  onRemove: (tag: Tag) => void
  onOpen?: (tag: Tag) => void
}) {
  const { t } = useTranslation()
  const lib = useLib()
  const [input, setInput] = useState('')
  const attached = new Set(tags.map((t) => t.id))
  const options = lib.tagsByUsage.filter((t) => !attached.has(t.id))
  const commit = (name: string) => {
    const n = normalizeTag(name)
    if (n) onAdd(n)
    setInput('')
  }
  return (
    <Stack spacing={1}>
      {tags.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {tags.map((t) => (
            <Chip key={t.id} label={t.name} size="small" onClick={onOpen ? () => onOpen(t) : undefined} onDelete={() => onRemove(t)} />
          ))}
        </Box>
      )}
      <Autocomplete<Tag, false, false, true>
        freeSolo
        size="small"
        options={options}
        filterOptions={filter}
        getOptionLabel={(o) => (typeof o === 'string' ? o : o.name)}
        renderOption={(props, o) => (
          <li {...props} key={o.id}>
            <Box sx={{ flex: 1 }}>{o.name}</Box>
            <Typography variant="caption" color="text.secondary">{lib.tagUsage(o.id)}</Typography>
          </li>
        )}
        inputValue={input}
        onInputChange={(_, v, reason) => reason !== 'reset' && setInput(v)}
        value={null}
        onChange={(_, v) => v && commit(typeof v === 'string' ? v : v.name)}
        renderInput={(params) => (
          <TextField
            {...params}
            placeholder={t('ui.addTag')}
            onKeyDown={(e) => {
              if (e.key === 'Tab' && input.trim()) {
                const first = filter(options, { inputValue: input, getOptionLabel: (o) => o.name })[0]
                e.preventDefault()
                commit(first?.name ?? input)
              }
            }}
          />
        )}
      />
    </Stack>
  )
}

// ---------- 欄 ----------

export function Section({ title, action, children, sx }: { title: ReactNode; action?: ReactNode; children: ReactNode; sx?: SxProps }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, ...sx }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1.5, minHeight: 28 }}>
        <Typography variant="subtitle2" sx={{ flex: 1, fontWeight: 600 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Paper>
  )
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <Stack alignItems="center" justifyContent="center" spacing={1.5} sx={{ py: 10, px: 3, color: 'text.secondary', textAlign: 'center', height: '100%' }}>
      {icon && <Box sx={{ fontSize: 48, color: 'text.disabled', display: 'flex' }}>{icon}</Box>}
      <Typography variant="h6" color="text.primary">{title}</Typography>
      {children}
    </Stack>
  )
}

/** ページ上部の見出し行（タイトルと右側の操作）。 */
export function PageHeader({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 3, py: 1.5, minHeight: 60, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="h6" noWrap sx={{ fontWeight: 600, lineHeight: 1.3 }}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary" noWrap>{subtitle}</Typography>}
      </Box>
      {children}
    </Stack>
  )
}
