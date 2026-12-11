// 一覧系の画面（ライブラリ・タグ・コレクション）で共有するカード・選択・一括操作・見積もり。
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, List, ListItemButton, ListItemIcon,
  ListItemText, ListSubheader, Menu, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material'
import AccessTimeOutlined from '@mui/icons-material/AccessTimeOutlined'
import Check from '@mui/icons-material/Check'
import ViewInArOutlined from '@mui/icons-material/ViewInArOutlined'
import PrintOutlined from '@mui/icons-material/PrintOutlined'
import ScaleOutlined from '@mui/icons-material/ScaleOutlined'
import { useTranslation } from 'react-i18next'
import { api, type MeshStats, type Model } from '../api'
import { useActions } from '../actions'
import {
  canMeasure, compareText, DEFAULT_SPEED, estimateFactor, estimateSeconds, filamentGrams, fmt, normalizeTag, printSeconds, STATUSES, statusLabel,
} from '../domain'
import { ModelThumb, StatusChip, Stars } from '../components/ui'
import { useLib, useStore, type Library } from '../store'

const sep = (root: string) => (root.includes('\\') ? '\\' : '/')
export const modelFolder = (root: string, m: Model) => `${root}${sep(root)}${m.folderName}`

// ---------- 体積と見積もり ----------

const volumes = new Map<string, MeshStats | null>()
const listeners = new Set<() => void>()
let pending = new Set<string>()
let timer: number | undefined

/** 3D ファイルの寸法・体積（Rust 側で DB にキャッシュ済み）。まとめて問い合わせる。 */
export function useMeshStats(paths: string[]): Map<string, MeshStats | null> {
  const [, bump] = useState(0)
  const key = paths.join('\n')
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    const missing = paths.filter((p) => !volumes.has(p))
    if (missing.length) {
      missing.forEach((p) => pending.add(p))
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const batch = [...pending]
        pending = new Set()
        api.meshStats(batch).then((r) => {
          for (const p of batch) volumes.set(p, r[p] ?? null)
          listeners.forEach((f) => f())
        }, () => batch.forEach((p) => volumes.set(p, null)))
      }, 30)
    }
    return () => { listeners.delete(l) }
  }, [key])
  return volumes
}

/** 見積もりに使う体積速度: 直近の印刷で使ったプリンター → 最初に登録したプリンター → 標準値。 */
function estimateSpeed(lib: Library, modelId: number) {
  const recent = lib.records(modelId).filter((r) => r.printerId != null).sort((a, b) => b.date - a.date)[0]
  const p = (recent && lib.snap.printers.find((x) => x.id === recent.printerId)) ?? lib.snap.printers[0]
  return p?.volumetricSpeed || DEFAULT_SPEED
}

export function gcodeTotals(lib: Library, modelId: number) {
  const g = lib.files(modelId).filter((f) => f.kind === 'gcode')
  return { count: g.length, seconds: g.reduce((s, f) => s + printSeconds(f.printTime), 0), grams: g.reduce((s, f) => s + filamentGrams(f.filament), 0) }
}

/** 一覧に出す印刷時間。G-Code があればその合計、無ければ 3D モデルの体積から出した予測。 */
export function usePrintTimes(models: Model[]) {
  const lib = useLib()
  const meshPaths = useMemo(
    () => models.filter((m) => gcodeTotals(lib, m.id).seconds === 0).flatMap((m) => lib.files(m.id).filter((f) => f.kind === 'model' && canMeasure(f.fileName)).map((f) => f.path)),
    [models, lib],
  )
  const stats = useMeshStats(meshPaths)
  return (m: Model): { seconds: number; predicted: boolean } | null => {
    const g = gcodeTotals(lib, m.id)
    if (g.seconds > 0) return { seconds: g.seconds, predicted: false }
    const files = lib.files(m.id).filter((f) => f.kind === 'model' && canMeasure(f.fileName))
    const volume = files.reduce((s, f) => s + (stats.get(f.path)?.volume ?? 0), 0)
    if (volume <= 0) return null
    const { factor } = estimateFactor(m.infill, m.perimeters)
    return { seconds: estimateSeconds(volume, factor, estimateSpeed(lib, m.id)), predicted: true }
  }
}

export function PrintTime({ t: time }: { t: { seconds: number; predicted: boolean } | null }) {
  const { t } = useTranslation()
  if (!time) return null
  return (
    <Tooltip title={time.predicted ? t('cards.predictedTooltip') : t('cards.gcodeTotalTooltip')}>
      <Stack direction="row" alignItems="center" spacing={0.25} component="span" sx={{ whiteSpace: 'nowrap' }}>
        <AccessTimeOutlined sx={{ fontSize: 13 }} />
        <span>{time.predicted ? t('cards.predicted', { time: fmt.shortDuration(time.seconds) }) : fmt.shortDuration(time.seconds)}</span>
      </Stack>
    </Tooltip>
  )
}

// ---------- 選択 ----------

/** クリックで単一選択、⌘/Ctrl で追加・解除、Shift で範囲。 */
export function useSelection(order: number[]) {
  const [selection, setSelection] = useState<Set<number>>(new Set())
  const anchor = useRef<number | null>(null)
  // 並びから消えたものは選択から外す
  useEffect(() => {
    const alive = new Set(order)
    setSelection((s) => { const n = new Set([...s].filter((id) => alive.has(id))); return n.size === s.size ? s : n })
  }, [order.join(',')])
  const click = (id: number, e: MouseEvent) => {
    if (e.shiftKey && anchor.current != null) {
      const a = order.indexOf(anchor.current), b = order.indexOf(id)
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1)
        setSelection((s) => new Set(e.metaKey || e.ctrlKey ? [...s, ...range] : range))
        return
      }
    }
    if (e.metaKey || e.ctrlKey) {
      setSelection((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
    } else {
      setSelection(new Set([id]))
    }
    anchor.current = id
  }
  return { selection, setSelection, click }
}

// ---------- カード ----------

function GridCard({ model, selected, time, badge }: { model: Model; selected: boolean; time: ReturnType<ReturnType<typeof usePrintTimes>>; badge?: ReactNode }) {
  const lib = useLib()
  return (
    <CardChrome selected={selected}>
      <Box sx={{ position: 'relative' }}>
        <ModelThumb model={model} sx={{ aspectRatio: '1', width: '100%' }} />
        <Box sx={{ position: 'absolute', top: 6, right: 6 }}><StatusChip status={lib.status(model)} /></Box>
        {badge}
      </Box>
      <Typography variant="body2" sx={{ fontWeight: 500, mt: 1, lineHeight: 1.35, height: '2.7em', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
        {model.name}
      </Typography>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ color: 'text.secondary', fontSize: 12, height: 18, mt: 0.25 }}>
        {model.rating ? <Box component="span" sx={{ color: 'warning.main' }}>{'★'.repeat(model.rating)}</Box> : null}
        {model.designer && <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>{model.rating ? '· ' : ''}{model.designer}</Typography>}
        <Box sx={{ flex: 1 }} />
        <Typography variant="caption" component="div"><PrintTime t={time} /></Typography>
      </Stack>
    </CardChrome>
  )
}

function DetailCard({ model, selected, time }: { model: Model; selected: boolean; time: ReturnType<ReturnType<typeof usePrintTimes>> }) {
  const { t } = useTranslation()
  const lib = useLib()
  const files = lib.files(model.id)
  const g = gcodeTotals(lib, model.id)
  const models = files.filter((f) => f.kind === 'model').length
  const size = files.reduce((s, f) => s + f.size, 0)
  const tags = lib.tagsOf(model.id)
  return (
    <CardChrome selected={selected}>
      <ModelThumb model={model} sx={{ aspectRatio: '4 / 3', width: '100%' }} />
      <Typography variant="subtitle2" noWrap sx={{ mt: 1, fontWeight: 600 }}>{model.name}</Typography>
      <Typography variant="body2" noWrap color={model.designer ? 'text.secondary' : 'text.disabled'}>{model.designer || t('cards.unknownDesigner')}</Typography>
      <Stack direction="row" alignItems="center" sx={{ mt: 1 }}>
        <StatusChip status={lib.status(model)} />
        <Box sx={{ flex: 1 }} />
        <Stars value={model.rating} />
      </Stack>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mt: 1, color: 'text.secondary', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden' }}>
        <Tooltip title={t('cards.modelFiles', { count: models })}><Stack direction="row" alignItems="center" spacing={0.25}><ViewInArOutlined sx={{ fontSize: 13 }} /><span>{models}</span></Stack></Tooltip>
        <Tooltip title={t('cards.gcodeFiles', { count: g.count })}><Stack direction="row" alignItems="center" spacing={0.25} sx={{ color: g.count ? 'success.main' : undefined }}><PrintOutlined sx={{ fontSize: 13 }} /><span>{g.count}</span></Stack></Tooltip>
        <PrintTime t={time} />
        {g.grams > 0 && <Tooltip title={t('cards.gcodeFilament')}><Stack direction="row" alignItems="center" spacing={0.25}><ScaleOutlined sx={{ fontSize: 13 }} /><span>{fmt.roundedWeight(g.grams)}</span></Stack></Tooltip>}
        <Box sx={{ flex: 1 }} />
        <Box component="span" sx={{ color: 'text.disabled' }}>{fmt.bytes(size)}</Box>
      </Stack>
      <Box sx={{ mt: 1, height: 24, overflow: 'hidden', display: 'flex', gap: 0.5 }}>
        {tags.map((t) => <Chip key={t.id} label={t.name} size="small" variant="outlined" sx={{ height: 20, fontSize: 11 }} />)}
      </Box>
    </CardChrome>
  )
}

function CardChrome({ selected, children }: { selected: boolean; children: ReactNode }) {
  return (
    <Box sx={{
      p: 1, borderRadius: 2.5, cursor: 'default', height: '100%',
      bgcolor: selected ? 'action.selected' : 'transparent',
      outline: 2, outlineColor: selected ? 'primary.main' : 'transparent', outlineOffset: -2,
      transition: 'background-color 120ms',
      '&:hover': { bgcolor: selected ? 'action.selected' : 'action.hover' },
    }}>
      {children}
    </Box>
  )
}

/** グリッド（カードの並び）。選択・ダブルクリックで開く・右クリックで一括操作。 */
export function ModelGrid({ models, mode, sel, renderBadge, extraMenu }: {
  models: Model[]
  mode: 'grid' | 'detail'
  sel: ReturnType<typeof useSelection>
  renderBadge?: (m: Model) => ReactNode
  /** 右クリックメニューに足す項目（その画面だけの操作） */
  extraMenu?: (targets: Model[]) => ReactNode
}) {
  const { openModel } = useStore()
  const times = usePrintTimes(models)
  const [menu, setMenu] = useState<{ x: number; y: number; targets: Model[] } | null>(null)
  const min = mode === 'grid' ? 168 : 260
  return (
    <Box
      sx={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 1.5, p: 2, alignContent: 'start', minHeight: '100%' }}
      onClick={(e) => { if (e.target === e.currentTarget) sel.setSelection(new Set()) }}
    >
      {models.map((m) => (
        <Box key={m.id}
          onClick={(e) => sel.click(m.id, e)}
          onDoubleClick={() => openModel(m.id)}
          onContextMenu={(e) => {
            e.preventDefault()
            const targets = sel.selection.has(m.id) ? models.filter((x) => sel.selection.has(x.id)) : [m]
            if (!sel.selection.has(m.id)) sel.setSelection(new Set([m.id]))
            setMenu({ x: e.clientX, y: e.clientY, targets })
          }}
        >
          {mode === 'grid'
            ? <GridCard model={m} selected={sel.selection.has(m.id)} time={times(m)} badge={renderBadge?.(m)} />
            : <DetailCard model={m} selected={sel.selection.has(m.id)} time={times(m)} />}
        </Box>
      ))}
      <BulkMenu anchor={menu} onClose={() => setMenu(null)} extra={extraMenu} />
    </Box>
  )
}

// ---------- 一括操作 ----------

export function BulkMenu({ anchor, onClose, extra }: { anchor: { x: number; y: number; targets: Model[] } | null; onClose: () => void; extra?: (targets: Model[]) => ReactNode }) {
  const { t } = useTranslation()
  const { lib, run, openModel } = useStore()
  const actions = useActions()
  const [dialog, setDialog] = useState<null | 'tags' | 'collections'>(null)
  const [targets, setTargets] = useState<Model[]>([])
  const picked = anchor?.targets ?? []
  const ids = picked.map((m) => m.id)
  const close = () => onClose()
  const allStatus = (s: string) => picked.length > 0 && picked.every((m) => lib.status(m) === s)
  const rating = picked.length && picked.every((m) => m.rating === picked[0].rating) ? picked[0].rating : null

  return (
    <>
      <Menu open={!!anchor} onClose={close} anchorReference="anchorPosition" anchorPosition={anchor ? { top: anchor.y, left: anchor.x } : undefined}
        slotProps={{ paper: { sx: { minWidth: 240 } } }}>
        {picked.length > 1 && <ListSubheader sx={{ lineHeight: '28px' }}>{t('cards.selected', { count: picked.length })}</ListSubheader>}
        <MenuItem onClick={() => { close(); openModel(picked[0].id) }}>{t('file.open')}</MenuItem>
        <MenuItem onClick={() => { close(); picked.forEach((m) => actions.reveal(modelFolder(lib.snap.root, m))) }}>{t('file.reveal')}</MenuItem>
        <Divider />
        <MenuItem onClick={() => { setTargets(picked); close(); setDialog('tags') }}>{t('cards.tagsEllipsis')}</MenuItem>
        <MenuItem onClick={() => { setTargets(picked); close(); setDialog('collections') }}>{t('cards.collectionsEllipsis')}</MenuItem>
        <Divider />
        <ListSubheader sx={{ lineHeight: '28px' }}>{t('library.col.status')}</ListSubheader>
        {STATUSES.map((s) => (
          <MenuItem key={s.value} dense onClick={() => { close(); void actions.setStatus(picked, s.value) }}>
            <ListItemIcon>{allStatus(s.value) && <Check fontSize="small" />}</ListItemIcon>{statusLabel(s.value)}
          </MenuItem>
        ))}
        <ListSubheader sx={{ lineHeight: '28px' }}>{t('library.col.rating')}</ListSubheader>
        <Box sx={{ px: 2, pb: 1 }}>
          <Stars value={rating} onChange={(v) => { close(); void run(() => api.updateModels(ids, { rating: v })) }} />
        </Box>
        {extra && <Box onClick={close}>{extra(picked)}</Box>}
        <Divider />
        <MenuItem sx={{ color: 'error.main' }} onClick={() => { close(); void actions.deleteModels(picked) }}>{t('common.deleteEllipsis')}</MenuItem>
      </Menu>
      <TagChecklistDialog open={dialog === 'tags'} models={targets} onClose={() => setDialog(null)} />
      <CollectionChecklistDialog open={dialog === 'collections'} models={targets} onClose={() => setDialog(null)} />
    </>
  )
}

type Tri = 'all' | 'some' | 'none'

/** 選んだモデルにまとめてタグを付け外しする（全部に付いている = ✓、一部 = −）。 */
function TagChecklistDialog({ open, models, onClose }: { open: boolean; models: Model[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const actions = useActions()
  const [query, setQuery] = useState('')
  const ids = models.map((m) => m.id)
  const state = (tagId: number): Tri => {
    const n = models.filter((m) => lib.tagsOf(m.id).some((t) => t.id === tagId)).length
    return n === 0 ? 'none' : n === models.length ? 'all' : 'some'
  }
  const q = query.trim().toLowerCase()
  const tags = lib.tagsByUsage.filter((t) => !q || t.name.toLowerCase().includes(q))
  const canCreate = q && normalizeTag(query) && !lib.snap.tags.some((t) => t.name.toLowerCase() === q)
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth TransitionProps={{ onExited: () => setQuery('') }}>
      <DialogTitle>{models.length > 1 ? t('cards.tagsFor', { count: models.length }) : t('nav.tags')}</DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        <TextField autoFocus fullWidth size="small" placeholder={t('cards.tagFilterPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && canCreate) { void actions.addTag(ids, query); setQuery('') } }} />
        <List dense sx={{ maxHeight: 360, overflowY: 'auto', mt: 1 }}>
          {canCreate && (
            <ListItemButton onClick={() => { void actions.addTag(ids, query); setQuery('') }}>
              <ListItemText primary={t('cards.createAndAttach', { name: normalizeTag(query) })} />
            </ListItemButton>
          )}
          {tags.map((t) => {
            const s = state(t.id)
            return (
              <ListItemButton key={t.id} onClick={() => run(() => (s === 'all' ? api.detachTag(ids, t.id) : api.attachTag(ids, t.id)))}>
                <ListItemIcon sx={{ minWidth: 36 }}><Checkbox edge="start" size="small" checked={s === 'all'} indeterminate={s === 'some'} tabIndex={-1} disableRipple /></ListItemIcon>
                <ListItemText primary={t.name} />
                <Typography variant="caption" color="text.secondary">{lib.tagUsage(t.id)}</Typography>
              </ListItemButton>
            )
          })}
        </List>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{t('common.close')}</Button></DialogActions>
    </Dialog>
  )
}

export function collectionPathName(lib: Library, id: number) {
  return lib.collectionPath(id).map((c) => c.name).join(' › ')
}

function CollectionChecklistDialog({ open, models, onClose }: { open: boolean; models: Model[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const [name, setName] = useState('')
  const ids = models.map((m) => m.id)
  const all = [...lib.snap.collections].map((c) => ({ c, path: collectionPathName(lib, c.id) })).sort((a, b) => compareText(a.path, b.path))
  const state = (cid: number): Tri => {
    const n = models.filter((m) => lib.collectionsOf(m.id).some((c) => c.id === cid)).length
    return n === 0 ? 'none' : n === models.length ? 'all' : 'some'
  }
  const create = async () => {
    const n = name.trim()
    if (!n) return
    const id = await run(() => api.createCollection(n, null))
    if (id != null) await run(() => api.collectionModels(id, ids, true))
    setName('')
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{models.length > 1 ? t('cards.collectionsFor', { count: models.length }) : t('nav.collections')}</DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        <Stack direction="row" spacing={1}>
          <TextField fullWidth size="small" placeholder={t('cards.newCollectionName')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
          <Button variant="outlined" onClick={create} disabled={!name.trim()}>{t('common.create')}</Button>
        </Stack>
        <List dense sx={{ maxHeight: 360, overflowY: 'auto', mt: 1 }}>
          {all.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>{t('cards.noCollections')}</Typography>}
          {all.map(({ c, path }) => {
            const s = state(c.id)
            return (
              <ListItemButton key={c.id} onClick={() => run(() => api.collectionModels(c.id, ids, s !== 'all'))}>
                <ListItemIcon sx={{ minWidth: 36 }}><Checkbox edge="start" size="small" checked={s === 'all'} indeterminate={s === 'some'} tabIndex={-1} disableRipple /></ListItemIcon>
                <ListItemText primary={path} />
              </ListItemButton>
            )
          })}
        </List>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{t('common.close')}</Button></DialogActions>
    </Dialog>
  )
}
