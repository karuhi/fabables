// モデル詳細の部品: バージョン欄、配布ページからの取り込み、共有カード。
import { useEffect, useMemo, useState } from 'react'
import {
  Avatar, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, IconButton,
  InputAdornment, List, ListItemAvatar, ListItemButton, ListItemText, Menu, MenuItem, Stack, TextField, Typography,
} from '@mui/material'
import MoreHoriz from '@mui/icons-material/MoreHoriz'
import SearchOutlined from '@mui/icons-material/SearchOutlined'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { api, fileUrl, type Model, type PageInfo } from '../api'
import { useActions } from '../actions'
import { compareText, findTag, foldKey, isImage, isTagVariant } from '../domain'
import { ModelThumb, Section } from '../components/ui'
import { AutoField } from '../components/fields'
import { useLib, useStore } from '../store'
import { modelThumbUrl } from '../three/thumbs'

// ---------- バージョン ----------

export function VersionsSection({ model }: { model: Model }) {
  const { t } = useTranslation()
  const { lib, run, openModel } = useStore()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [picking, setPicking] = useState(false)
  const parent = model.parentId != null ? lib.model(model.parentId) : undefined
  const variants = [...lib.variants(model.id)].sort((a, b) => a.createdAt - b.createdAt)
  const row = (m: Model) => (
    <ListItemButton key={m.id} dense onClick={() => openModel(m.id)} sx={{ borderRadius: 1.5 }}>
      <ListItemAvatar sx={{ minWidth: 44 }}><ModelThumb model={m} size={64} radius={1} sx={{ width: 32, height: 32 }} /></ListItemAvatar>
      <ListItemText primary={m.name} secondary={[m.versionLabel, m.designer].filter(Boolean).join(' · ') || undefined} primaryTypographyProps={{ noWrap: true }} />
    </ListItemButton>
  )
  return (
    <Section title={t('versions.title')} action={<IconButton size="small" onClick={(e) => setMenu(e.currentTarget)}><MoreHoriz fontSize="small" /></IconButton>}>
      <AutoField label={t('versions.label')} placeholder={t('versions.labelPlaceholder')} value={model.versionLabel} onSave={(v) => run(() => api.updateModels([model.id], { versionLabel: v }))} />
      {parent && <><Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.5 }}>{t('versions.parent')}</Typography>{row(parent)}</>}
      {variants.length > 0 && <><Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.5 }}>{t('versions.variants')}</Typography>{variants.map(row)}</>}
      {!parent && !variants.length && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>{t('versions.hint')}</Typography>}
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={async () => { setMenu(null); const id = await run(() => api.createVariant(model.id)); if (id != null) openModel(id) }}>{t('versions.createVariant')}</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setPicking(true) }}>{parent ? t('versions.changeParent') : t('versions.setParent')}</MenuItem>
        {parent && <Divider />}
        {parent && <MenuItem sx={{ color: 'error.main' }} onClick={() => { setMenu(null); void run(() => api.updateModels([model.id], { parentId: null })) }}>{t('versions.unlink')}</MenuItem>}
      </Menu>
      <ParentPicker open={picking} model={model} onClose={() => setPicking(false)} />
    </Section>
  )
}

function ParentPicker({ open, model, onClose }: { open: boolean; model: Model; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<number | null>(null)
  // 自分と子孫は選べない（循環を作らない）
  const excluded = useMemo(() => {
    const out = new Set([model.id])
    const walk = (id: number) => lib.variants(id).forEach((v) => { if (!out.has(v.id)) { out.add(v.id); walk(v.id) } })
    walk(model.id)
    return out
  }, [lib, model.id])
  const ql = q.trim().toLowerCase()
  const items = lib.snap.models.filter((m) => !excluded.has(m.id) && (!ql || `${m.name}\n${m.designer}`.toLowerCase().includes(ql))).sort((a, b) => compareText(a.name, b.name))
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth TransitionProps={{ onEnter: () => { setQ(''); setPicked(model.parentId) } }}>
      <DialogTitle>{t('versions.pickParent')}<Typography variant="body2" color="text.secondary">{t('versions.pickParentHint', { name: model.name })}</Typography></DialogTitle>
      <DialogContent>
        <TextField autoFocus fullWidth size="small" placeholder={t('versions.searchPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchOutlined fontSize="small" /></InputAdornment> }} />
        <List dense sx={{ height: 360, overflowY: 'auto', mt: 1 }}>
          {items.map((m) => (
            <ListItemButton key={m.id} selected={picked === m.id} onClick={() => setPicked(m.id)} onDoubleClick={() => { void run(() => api.updateModels([model.id], { parentId: m.id })); onClose() }}>
              <ListItemAvatar sx={{ minWidth: 44 }}><ModelThumb model={m} size={64} radius={1} sx={{ width: 32, height: 32 }} /></ListItemAvatar>
              <ListItemText primary={m.name} secondary={[m.versionLabel, m.designer].filter(Boolean).join(' · ') || undefined} />
            </ListItemButton>
          ))}
        </List>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="contained" disabled={picked == null} onClick={() => { void run(() => api.updateModels([model.id], { parentId: picked })); onClose() }}>{t('versions.set')}</Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------- 配布ページから取り込み ----------

type FieldKey = 'name' | 'designer' | 'notes' | 'nozzle' | 'layerHeight' | 'material'
interface Field { key: FieldKey; label: string; current: string; next: string; on: boolean }

export function PageImportDialog({ open, model, onClose }: { open: boolean; model: Model; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run, notify } = useStore()
  const actions = useActions()
  const [phase, setPhase] = useState<{ kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'loaded'; info: PageInfo }>({ kind: 'loading' })
  const [fields, setFields] = useState<Field[]>([])
  const [tags, setTags] = useState<{ name: string; on: boolean }[]>([])
  const [addImage, setAddImage] = useState(false)
  const [applying, setApplying] = useState(false)
  const hasImage = lib.files(model.id).some((f) => f.kind === 'image')

  const fetch = () => {
    setPhase({ kind: 'loading' })
    api.fetchPage(model.url).then((info) => { prepare(info); setPhase({ kind: 'loaded', info }) }, (e) => setPhase({ kind: 'failed', message: String(e) }))
  }
  useEffect(() => { if (open) fetch() }, [open])

  const prepare = (info: PageInfo) => {
    const nameIsDefault = !model.name.trim() || ['ja', 'en'].some((lng) => model.name === t('domain.newModel', { lng }))
    const cands: [FieldKey, string, string, string, boolean][] = [
      ['name', t('common.name'), model.name, info.name, nameIsDefault],
      ['designer', t('library.col.designer'), model.designer, info.designer, !model.designer],
      ['notes', model.notes ? t('pageImport.notesAppend') : t('pageImport.notes'), model.notes, info.summary, !model.notes],
      ['nozzle', t('detail.settings.nozzle'), model.nozzle, info.nozzle, !model.nozzle],
      ['layerHeight', t('detail.settings.layerHeight'), model.layerHeight, info.layerHeight, !model.layerHeight],
      ['material', t('detail.settings.material'), model.material, info.material, !model.material],
    ]
    setFields(cands.filter(([k, , cur, next]) => next && cur !== next && !(k === 'notes' && cur.includes(next))).map(([key, label, current, next, on]) => ({ key, label, current, next, on })))
    // 既存タグ（表記ゆれ含む）はその名前に寄せて最初から選ぶ。新しいタグは選ばずに出す
    const seen = new Set<string>()
    const mine = lib.tagsOf(model.id)
    setTags(info.tags.flatMap((raw) => {
      const existing = findTag(raw, lib.snap.tags, (t) => lib.tagUsage(t.id))
      const name = existing?.name ?? raw
      const k = foldKey(name)
      if (seen.has(k) || mine.some((t) => isTagVariant(t.name, name))) return []
      seen.add(k)
      return [{ name, on: !!existing }]
    }))
    setAddImage(info.imageUrls.length > 0 && !hasImage)
  }

  const apply = async (info: PageInfo) => {
    setApplying(true)
    const patch: Partial<Model> = {}
    for (const f of fields.filter((x) => x.on)) patch[f.key] = f.key === 'notes' && model.notes ? `${model.notes}\n\n${f.next}` : f.next
    if (Object.keys(patch).length) await run(() => api.updateModels([model.id], patch))
    for (const t of tags.filter((x) => x.on)) await actions.addTag([model.id], t.name)
    if (addImage) {
      const ok = await run(() => api.importPageImage(model.id, info.imageUrls, true))
      if (ok === undefined) { setApplying(false); return }
    }
    setApplying(false)
    notify(t('pageImport.done'), 'success')
    onClose()
  }

  const nothing = phase.kind === 'loaded' && !fields.length && !tags.length && !phase.info.imageUrls.length
  const none = !fields.some((f) => f.on) && !tags.some((t) => t.on) && !addImage
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('pageImport.title')}</DialogTitle>
      <DialogContent dividers>
        {phase.kind === 'loading' && <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress size={28} /></Stack>}
        {phase.kind === 'failed' && <Typography color="error">{t('pageImport.failed', { detail: phase.message })}</Typography>}
        {phase.kind === 'loaded' && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Avatar variant="rounded" src={phase.info.imageUrls[0]} sx={{ width: 72, height: 54 }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{phase.info.name}</Typography>
                <Typography variant="caption" color="text.secondary">{[phase.info.site === 'printables' ? 'Printables' : 'MakerWorld', phase.info.designer, phase.info.category].filter(Boolean).join(' · ')}</Typography>
              </Box>
            </Stack>
            {nothing && <Typography color="text.secondary">{t('pageImport.nothing')}</Typography>}
            {fields.map((f, i) => (
              <FormControlLabel key={f.key} sx={{ alignItems: 'flex-start', m: 0 }}
                control={<Checkbox size="small" checked={f.on} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} sx={{ mt: -0.75 }} />}
                label={
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary">{f.label}</Typography>
                    {f.key === 'notes' ? (
                      <Typography variant="body2" sx={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap' }}>{f.next}</Typography>
                    ) : (
                      <Typography variant="body2">
                        {f.current && <Box component="span" sx={{ textDecoration: 'line-through', color: 'text.secondary', mr: 1 }}>{f.current}</Box>}
                        {f.next}
                      </Typography>
                    )}
                  </Box>
                } />
            ))}
            {phase.info.imageUrls.length > 0 && (
              <FormControlLabel control={<Checkbox size="small" checked={addImage} onChange={(e) => setAddImage(e.target.checked)} />}
                label={<>{t('pageImport.addImage')}{hasImage && <Typography variant="caption" color="text.secondary"> {t('pageImport.hasImage')}</Typography>}</>} />
            )}
            {tags.length > 0 && (
              <Box>
                <Typography variant="caption" color="text.secondary">{t('pageImport.tags')}</Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 0.5 }}>
                  {tags.map((t, i) => (
                    <Chip key={t.name} size="small" label={t.name} color={t.on ? 'primary' : 'default'} variant={t.on ? 'filled' : 'outlined'}
                      onClick={() => setTags(tags.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} />
                  ))}
                </Box>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {applying && addImage && <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto', ml: 1 }}>{t('pageImport.downloading')}</Typography>}
        <Button onClick={onClose}>{phase.kind === 'failed' ? t('common.close') : t('common.cancel')}</Button>
        {phase.kind === 'failed' && <Button variant="contained" onClick={fetch}>{t('pageImport.retry')}</Button>}
        {phase.kind === 'loaded' && <Button variant="contained" disabled={none || applying} onClick={() => apply(phase.info)}>{t('pageImport.apply')}</Button>}
      </DialogActions>
    </Dialog>
  )
}

// ---------- 共有カード ----------

/** Discord などにそのまま貼れるカード画像（600 幅）を作ってクリップボードへ。 */
export async function copyShareCard(lib: ReturnType<typeof useLib>, model: Model) {
  const blob = makeCard(lib, model)
  // 画像の生成を待つ間にユーザー操作の扱いが切れないよう、Promise のまま渡す
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

async function heroImage(lib: ReturnType<typeof useLib>, model: Model): Promise<{ url: string; photo: boolean } | null> {
  const img = lib.thumbFile(model)
  if (img && isImage(img.fileName)) return { url: fileUrl(await api.imageThumb(img.path, 1200)), photo: true }
  const mesh = lib.files(model.id).find((f) => f.kind === 'model' && ['stl', '3mf', 'obj', 'ply'].some((e) => f.fileName.toLowerCase().endsWith(`.${e}`)))
  if (mesh) {
    const u = await modelThumbUrl(mesh.path, model.previewColor ?? '#FF8C40')
    if (u) return { url: u, photo: false }
  }
  return null
}

const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src })

async function makeCard(lib: ReturnType<typeof useLib>, model: Model): Promise<Blob> {
  const W = 600, H = 375, S = 2
  const g = lib.files(model.id).find((f) => f.kind === 'gcode')
  const chips = [g?.printTime && `⏱ ${g.printTime}`, g?.filament && `⚖ ${g.filament}`, model.material && `● ${model.material}`, model.layerHeight && `≡ ${model.layerHeight}`, model.supports && i18n.t('card.supports', { value: model.supports })].filter(Boolean) as string[]
  const hasLink = /^https?:\/\/[^/]+/.test(model.url)
  const byline = model.designer || (hasLink ? '' : i18n.t('card.original'))
  const link = hasLink ? model.url.replace(/^https?:\/\/(www\.)?/, '') : ''
  const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", sans-serif'

  // 本文の高さを先に測る
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = `bold 26px ${font}`
  const titleLines = wrap(measure, model.name, W - 48).slice(0, 2)
  const bodyH = 24 + titleLines.length * 34 + (byline ? 26 : 0) + (chips.length ? 40 : 0) + (link ? 22 : 0) + 20

  const canvas = document.createElement('canvas')
  canvas.width = W * S
  canvas.height = (H + bodyH) * S
  const c = canvas.getContext('2d')!
  c.scale(S, S)
  c.fillStyle = '#fff'
  c.fillRect(0, 0, W, H + bodyH)
  c.fillStyle = '#ededed'
  c.fillRect(0, 0, W, H)
  const hero = await heroImage(lib, model).catch(() => null)
  if (hero) {
    const img = await loadImg(hero.url)
    if (hero.photo) {
      const r = Math.max(W / img.width, H / img.height)
      c.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r)
    } else {
      const r = Math.min((W - 56) / img.width, (H - 56) / img.height)
      c.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r)
    }
  }
  let y = H + 24
  c.textBaseline = 'top'
  c.fillStyle = '#111'
  c.font = `bold 26px ${font}`
  for (const line of titleLines) { c.fillText(line, 24, y); y += 34 }
  if (byline) { c.fillStyle = '#666'; c.font = `15px ${font}`; c.fillText(byline, 24, y); y += 26 }
  if (chips.length) {
    c.font = `500 13px ${font}`
    let x = 24
    y += 4
    for (const t of chips) {
      const w = c.measureText(t).width + 20
      if (x + w > W - 24) break
      c.fillStyle = 'rgba(255,140,64,0.16)'
      roundRect(c, x, y, w, 26, 13)
      c.fill()
      c.fillStyle = '#995014'
      c.fillText(t, x + 10, y + 6)
      x += w + 8
    }
    y += 36
  }
  if (link) { c.fillStyle = '#999'; c.font = `12px ${font}`; c.fillText(link, 24, y) }
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error(i18n.t('card.renderFailed')))), 'image/png'))
}

function wrap(c: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = []
  let line = ''
  for (const ch of [...text]) {
    if (c.measureText(line + ch).width > width && line) { lines.push(line); line = ch } else line += ch
  }
  if (line) lines.push(line)
  return lines
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath()
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
}
