// タグ: 一覧（使用数で大きさを変える）、タグごとのモデル、表記ゆれの整理、AI での一括タグ付け。
import { useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, IconButton, InputAdornment, LinearProgress,
  List, ListItem, Menu, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material'
import ArrowForward from '@mui/icons-material/ArrowForward'
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined'
import Check from '@mui/icons-material/Check'
import CleaningServicesOutlined from '@mui/icons-material/CleaningServicesOutlined'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import EditOutlined from '@mui/icons-material/EditOutlined'
import LocalOfferOutlined from '@mui/icons-material/LocalOfferOutlined'
import SearchOutlined from '@mui/icons-material/SearchOutlined'
import { useTranslation } from 'react-i18next'
import { api, type CleanupProgress, type Model, type Tag } from '../api'
import { useActions } from '../actions'
import { byName, findTag, tagVariantGroups } from '../domain'
import { EmptyState, ModelThumb, PageHeader } from '../components/ui'
import { useLib, useStore } from '../store'
import { ModelGrid, useSelection } from './shared'
import { sortModels } from './Library'
import { aiInput, canonicalSuggestions } from './ModelDetail'

// ---------- すべてのタグ ----------

export function AllTagsView() {
  const { t } = useTranslation()
  const { lib, setView } = useStore()
  const actions = useActions()
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState<'usage' | 'name'>('usage')
  const [menu, setMenu] = useState<{ x: number; y: number; tag: Tag } | null>(null)
  const [cleanup, setCleanup] = useState(false)
  const [bulk, setBulk] = useState(false)
  const q = query.trim().toLowerCase()
  const tags = (order === 'usage' ? lib.tagsByUsage : [...lib.snap.tags].sort(byName)).filter((t) => !q || t.name.toLowerCase().includes(q))
  const max = Math.max(1, ...lib.snap.tags.map((t) => lib.tagUsage(t.id)))
  const untagged = lib.snap.models.filter((m) => !lib.tagsOf(m.id).length).length

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title={t('tags.allTitle')} subtitle={untagged ? t('tags.subtitleWithUntagged', { count: lib.snap.tags.length, untagged }) : t('tags.subtitle', { count: lib.snap.tags.length })}>
        <TextField size="small" placeholder={t('tags.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} sx={{ width: 200 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchOutlined fontSize="small" /></InputAdornment> }} />
        <ToggleButtonGroup size="small" exclusive value={order} onChange={(_, v) => v && setOrder(v)}>
          <ToggleButton value="usage">{t('tags.byUsage')}</ToggleButton>
          <ToggleButton value="name">{t('sort.name')}</ToggleButton>
        </ToggleButtonGroup>
        <Button startIcon={<CleaningServicesOutlined />} onClick={() => setCleanup(true)}>{t('tags.cleanup')}</Button>
        <Button startIcon={<AutoAwesomeOutlined />} onClick={() => setBulk(true)} disabled={!untagged}>{t('tags.aiTag')}</Button>
      </PageHeader>
      <Box sx={{ flex: 1, overflowY: 'auto', p: 3 }}>
        {lib.snap.tags.length === 0 ? (
          <EmptyState icon={<LocalOfferOutlined fontSize="inherit" />} title={t('tags.emptyTitle')}>
            <Typography variant="body2">{t('tags.emptyHint')}</Typography>
          </EmptyState>
        ) : (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
            {tags.map((t) => {
              const n = lib.tagUsage(t.id)
              return (
                <Chip key={t.id} clickable variant={n ? 'filled' : 'outlined'} onClick={() => setView({ kind: 'tag', id: t.id })}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, tag: t }) }}
                  label={<>{t.name} <Box component="span" sx={{ opacity: 0.6, ml: 0.5 }}>{n}</Box></>}
                  sx={{ fontSize: 12 + Math.round(Math.sqrt(n / max) * 6), height: 'auto', py: 0.5 }} />
              )
            })}
          </Box>
        )}
      </Box>
      <Menu open={!!menu} onClose={() => setMenu(null)} anchorReference="anchorPosition" anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}>
        <MenuItem onClick={() => { const tag = menu!.tag; setMenu(null); void actions.renameTag(tag) }}>{t('common.renameEllipsis')}</MenuItem>
        <Divider />
        <MenuItem sx={{ color: 'error.main' }} onClick={() => { const tag = menu!.tag; setMenu(null); void actions.deleteTags([tag]) }}>{t('common.deleteEllipsis')}</MenuItem>
      </Menu>
      <TagCleanupDialog open={cleanup} onClose={() => setCleanup(false)} />
      <TagsAIBulkDialog open={bulk} onClose={() => setBulk(false)} />
    </Box>
  )
}

// ---------- タグごとのモデル ----------

export function TagView({ id }: { id: number }) {
  const { t } = useTranslation()
  const { lib, setView } = useStore()
  const actions = useActions()
  const tag = lib.snap.tags.find((x) => x.id === id)
  const models = sortModels(lib, tag ? lib.modelsWithTag(id) : [], 'newest')
  const sel = useSelection(models.map((m) => m.id))
  if (!tag) return null
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title={`# ${tag.name}`} subtitle={t('tags.modelCount', { count: models.length })}>
        <Tooltip title={t('common.rename')}><IconButton onClick={() => actions.renameTag(tag)}><EditOutlined /></IconButton></Tooltip>
        <Tooltip title={t('tags.delete')}><IconButton onClick={async () => { if (await actions.deleteTags([tag])) setView({ kind: 'tags' }) }}><DeleteOutline /></IconButton></Tooltip>
      </PageHeader>
      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        {models.length === 0 ? <EmptyState title={t('tags.noModels')} /> : (
          <ModelGrid models={models} mode="grid" sel={sel}
            extraMenu={(targets: Model[]) => <MenuItem onClick={() => void actions.removeTag(targets.map((m) => m.id), tag)}>{t('tags.remove', { name: tag.name })}</MenuItem>} />
        )}
      </Box>
    </Box>
  )
}

// ---------- 表記ゆれの整理 ----------

interface Proposal { key: string; tags: Tag[]; target: number; merge: Set<number>; from: 'rule' | 'ai' }

/** まとめ先を変える。チェックは引き継ぎ、元のまとめ先は何かチェックしてあるときだけチェックする（AI の提案が勝手に選ばれないように）。 */
function changeTarget(p: Proposal, target: number): Proposal {
  const merge = new Set(p.merge)
  if (merge.size) merge.add(p.target)
  merge.delete(target)
  return { ...p, target, merge }
}

export function TagCleanupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [vague, setVague] = useState<{ tag: Tag; on: boolean }[]>([])
  const [ai, setAI] = useState<'idle' | 'loading' | 'done' | 'unavailable'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<CleanupProgress | null>(null)
  // 数分かかることがあるので、途中で閉じて開き直したら前の回の結果は捨てる
  const session = useRef(0)
  const usage = (t: Tag) => lib.tagUsage(t.id)

  useEffect(() => {
    session.current++
    if (!open) return
    setError(null)
    setVague([])
    setProposals(tagVariantGroups(lib.snap.tags, (t) => t.name, usage).map((g) => ({
      key: g.map((t) => t.id).join('-'), tags: g, target: g[0].id, merge: new Set(g.slice(1).map((t) => t.id)), from: 'rule' as const,
    })))
    setAI('idle')
    api.aiStatus().then((s) => !s.available && setAI('unavailable'), () => setAI('unavailable'))
  }, [open])

  const askAI = async () => {
    const current = session.current
    const stale = () => session.current !== current
    setAI('loading')
    setError(null)
    setProgress(null)
    try {
      const r = await api.aiTagCleanup(lib.tagsByUsage.map((t) => ({ name: t.name, count: usage(t) })), (p) => { if (!stale()) setProgress(p) })
      if (stale()) return
      const byName = new Map(lib.snap.tags.map((t) => [t.name, t]))
      setProposals((prev) => {
        const covered = new Set(prev.flatMap((p) => p.tags.map((t) => t.id)))
        const extra: Proposal[] = []
        for (const m of r.merges) {
          const tags = [...new Set([...m.tags, m.into])].map((n) => byName.get(n)).filter((t): t is Tag => !!t)
          // ルールですでに出ている組み合わせは重ねない
          if (tags.length < 2 || tags.every((t) => covered.has(t.id))) continue
          const target = byName.get(m.into) ?? [...tags].sort((a, b) => usage(b) - usage(a))[0]
          tags.forEach((t) => covered.add(t.id))
          // AI（特にオンデバイス）は外れることがあるので、最初はチェックせず本人に選んでもらう
          extra.push({ key: `ai-${tags.map((t) => t.id).join('-')}`, tags, target: target.id, merge: new Set(), from: 'ai' })
        }
        return [...prev, ...extra]
      })
      setVague(r.vague.map((n) => byName.get(n)).filter((t): t is Tag => !!t).map((tag) => ({ tag, on: false })))
      setAI('done')
    } catch (e) {
      if (stale()) return
      setError(String(e))
      setAI('idle')
    }
  }

  const update = (key: string, f: (p: Proposal) => Proposal) => setProposals((ps) => ps.map((p) => (p.key === key ? f(p) : p)))
  const merges = proposals.map((p) => ({ target: p.target, sources: [...p.merge].filter((id) => id !== p.target) })).filter((m) => m.sources.length)
  const deletes = vague.filter((v) => v.on).map((v) => v.tag.id)

  const apply = async () => {
    await run(async () => {
      for (const m of merges) await api.mergeTags(m.sources, m.target)
      if (deletes.length) await api.deleteTags(deletes)
    }, deletes.length ? t('tags.cleanupDoneWithDelete', { count: merges.reduce((s, m) => s + m.sources.length, 0), deleted: deletes.length }) : t('tags.cleanupDone', { count: merges.reduce((s, m) => s + m.sources.length, 0) }))
    onClose()
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth scroll="paper">
      <DialogTitle>{t('tags.cleanupTitle')}</DialogTitle>
      <DialogContent dividers>
        {ai === 'loading' && <CleanupProgressBar progress={progress} />}
        {proposals.length === 0 && ai !== 'loading' && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>{t('tags.noVariants')}</Typography>
        )}
        <Stack spacing={1.5}>
          {proposals.map((p) => (
            <MergeCard key={p.key} proposal={p} usage={usage}
              onTarget={(id) => update(p.key, (x) => changeTarget(x, id))}
              onToggle={(id, on) => update(p.key, (x) => { const m = new Set(x.merge); on ? m.add(id) : m.delete(id); return { ...x, merge: m } })} />
          ))}
          {vague.length > 0 && (
            <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
              <Typography variant="subtitle2">{t('tags.vagueTitle')}</Typography>
              <Typography variant="caption" color="text.secondary">{t('tags.vagueHint')}</Typography>
              <List dense disablePadding>
                {vague.map((v, i) => (
                  <ListItem key={v.tag.id} disableGutters secondaryAction={<Typography variant="caption" color="text.secondary">{t('tags.usage', { count: usage(v.tag) })}</Typography>}>
                    <Checkbox size="small" checked={v.on} onChange={(e) => setVague((xs) => xs.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                    <Typography variant="body2">{v.tag.name}</Typography>
                  </ListItem>
                ))}
              </List>
            </Paper>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3 }}>
        {ai === 'idle' && (
          <Button startIcon={<AutoAwesomeOutlined />} disabled={lib.snap.tags.length < 2} onClick={askAI}>{t('tags.aiFindSimilar')}</Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>{t('common.close')}</Button>
        <Button variant="contained" disabled={!merges.length && !deletes.length} onClick={apply}>{t('pageImport.apply')}</Button>
      </DialogActions>
    </Dialog>
  )
}

/** 1 組の統合: 左の「まとめるタグ」のうちチェックしたものを、右の「まとめ先」に統合する。 */
function MergeCard({ proposal: p, usage, onTarget, onToggle }: {
  proposal: Proposal
  usage: (t: Tag) => number
  onTarget: (id: number) => void
  onToggle: (id: number, on: boolean) => void
}) {
  const { t } = useTranslation()
  const sources = p.tags.filter((tag) => tag.id !== p.target)
  const label = (tag: Tag) => t('tags.nameWithUsage', { name: tag.name, usage: t('tags.usage', { count: usage(tag) }) })
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.5}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary">{t('tags.mergeFrom')}</Typography>
          {sources.map((tag) => (
            <FormControlLabel key={tag.id} sx={{ display: 'flex', mr: 0 }}
              control={<Checkbox size="small" checked={p.merge.has(tag.id)} onChange={(e) => onToggle(tag.id, e.target.checked)} />}
              label={<Typography variant="body2" noWrap>{label(tag)}</Typography>} />
          ))}
        </Box>
        <ArrowForward fontSize="small" color="action" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" sx={{ mb: 0.5 }}>
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{t('tags.mergeInto')}</Typography>
            {p.from === 'ai' && <Chip size="small" icon={<AutoAwesomeOutlined />} label={t('tags.aiSuggestion')} sx={{ height: 20, fontSize: 11 }} />}
          </Stack>
          <TextField select size="small" fullWidth value={p.target} onChange={(e) => onTarget(Number(e.target.value))}>
            {p.tags.map((tag) => <MenuItem key={tag.id} value={tag.id}>{label(tag)}</MenuItem>)}
          </TextField>
        </Box>
      </Stack>
    </Paper>
  )
}

const PHASES = ['candidates', 'verify', 'vague'] as const

/** AI のタグ整理の進み具合。Apple Intelligence は何十回も問い合わせるので段階と件数を見せる。進み具合が来ない（Claude）ときは流れるバーだけ。 */
function CleanupProgressBar({ progress }: { progress: CleanupProgress | null }) {
  const { t } = useTranslation()
  const value = progress && progress.total > 0 ? (progress.done / progress.total) * 100 : null
  return (
    <Box sx={{ mb: 2 }}>
      <Stack direction="row" alignItems="baseline" sx={{ mb: 0.75 }}>
        <Typography variant="body2" sx={{ flex: 1 }}>
          {progress
            ? t('tags.aiStep', { step: PHASES.indexOf(progress.phase) + 1, total: PHASES.length, label: t(`tags.aiPhase.${progress.phase}`) })
            : t('tags.aiLooking')}
        </Typography>
        {progress && progress.total > 0 && <Typography variant="caption" color="text.secondary">{progress.done} / {progress.total}</Typography>}
      </Stack>
      <LinearProgress variant={value === null ? 'indeterminate' : 'determinate'} value={value ?? 0} sx={{ borderRadius: 1 }} />
      {progress && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>{t('tags.aiSlowHint')}</Typography>}
    </Box>
  )
}

// ---------- AI でまとめてタグ付け ----------

type Suggest = { state: 'waiting' } | { state: 'loading' } | { state: 'error'; message: string } | { state: 'done'; tags: { name: string; on: boolean }[] }

export function TagsAIBulkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { run } = useStore()
  const lib = useLib()
  const [available, setAvailable] = useState<boolean | null>(null)
  const [targets, setTargets] = useState<Model[]>([])
  const [results, setResults] = useState<Map<number, Suggest>>(new Map())
  const [running, setRunning] = useState(false)
  const set = (id: number, s: Suggest) => setResults((r) => new Map(r).set(id, s))

  useEffect(() => {
    if (!open) return
    api.aiStatus().then((s) => setAvailable(s.available), () => setAvailable(false))
    // 開いた時点のタグなしモデル（付けたあとも一覧から消えないよう固定する）
    setTargets(lib.snap.models.filter((m) => !lib.tagsOf(m.id).length).sort((a, b) => b.createdAt - a.createdAt).slice(0, 60))
    setResults(new Map())
  }, [open])

  const start = async () => {
    setRunning(true)
    const queue = targets.filter((m) => results.get(m.id)?.state !== 'done')
    queue.forEach((m) => set(m.id, { state: 'waiting' }))
    // 同時に 3 件ずつ
    const worker = async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        set(m.id, { state: 'loading' })
        try {
          const raw = await api.aiSuggestTags(aiInput(lib, m))
          set(m.id, { state: 'done', tags: canonicalSuggestions(lib, m, raw).map((name) => ({ name, on: true })) })
        } catch (e) {
          set(m.id, { state: 'error', message: String(e) })
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    setRunning(false)
  }

  const chosen = targets.flatMap((m) => { const r = results.get(m.id); return r?.state === 'done' ? r.tags.filter((t) => t.on).map((t) => ({ model: m.id, name: t.name })) : [] })
  const finished = targets.filter((m) => { const s = results.get(m.id)?.state; return s === 'done' || s === 'error' }).length

  const apply = async () => {
    await run(async () => {
      // 新しく作ったタグも同じ名前なら使い回す
      const ids = new Map<string, number>()
      const byTag = new Map<number, number[]>()
      for (const c of chosen) {
        const key = c.name.toLowerCase()
        let id = ids.get(key) ?? findTag(c.name, lib.snap.tags, (t) => lib.tagUsage(t.id))?.id
        if (id == null) id = await api.createTag(c.name)
        ids.set(key, id)
        byTag.set(id, [...(byTag.get(id) ?? []), c.model])
      }
      for (const [tag, models] of byTag) await api.attachTag(models, tag)
    }, t('tags.bulkDone', { count: new Set(chosen.map((c) => c.model)).size }))
    onClose()
  }

  return (
    <Dialog open={open} onClose={running ? undefined : onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>
        {t('tags.bulkTitle')}
        <Typography variant="body2" color="text.secondary">{t('tags.bulkHint')}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        {available === false && <Alert severity="info">{t('tags.needsKey')}</Alert>}
        {available && targets.length === 0 && <Typography variant="body2" color="text.secondary">{t('tags.noUntagged')}</Typography>}
        {running && <LinearProgress variant="determinate" value={(finished / Math.max(1, targets.length)) * 100} sx={{ mb: 2 }} />}
        <Stack divider={<Divider flexItem />}>
          {available && targets.map((m) => {
            const r = results.get(m.id)
            return (
              <Stack key={m.id} direction="row" spacing={1.5} alignItems="center" sx={{ py: 1 }}>
                <ModelThumb model={m} size={64} radius={1} sx={{ width: 40, height: 40, flexShrink: 0 }} />
                <Typography variant="body2" noWrap sx={{ width: 220, flexShrink: 0 }} title={m.name}>{m.name}</Typography>
                <Box sx={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 0.5, alignItems: 'center' }}>
                  {!r && <Typography variant="caption" color="text.disabled">—</Typography>}
                  {(r?.state === 'waiting' || r?.state === 'loading') && <CircularProgress size={14} sx={{ opacity: r.state === 'waiting' ? 0.3 : 1 }} />}
                  {r?.state === 'error' && <Typography variant="caption" color="error">{r.message}</Typography>}
                  {r?.state === 'done' && r.tags.length === 0 && <Typography variant="caption" color="text.secondary">{t('tags.noSuggestions')}</Typography>}
                  {r?.state === 'done' && r.tags.map((t, i) => (
                    <Chip key={t.name} size="small" icon={t.on ? <Check /> : undefined} label={t.name} color={t.on ? 'primary' : 'default'} variant={t.on ? 'filled' : 'outlined'}
                      onClick={() => set(m.id, { state: 'done', tags: r.tags.map((x, j) => (j === i ? { ...x, on: !x.on } : x)) })} />
                  ))}
                </Box>
              </Stack>
            )
          })}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3 }}>
        {available && targets.length > 0 && (
          <Button startIcon={running ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={running} onClick={start}>
            {running ? t('tags.generating', { done: finished, total: targets.length }) : results.size ? t('tags.generateRest') : t('tags.generate', { count: targets.length })}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={running}>{t('common.close')}</Button>
        <Button variant="contained" disabled={running || !chosen.length} onClick={apply}>{chosen.length ? t('tags.applyCount', { count: chosen.length }) : t('tags.apply')}</Button>
      </DialogActions>
    </Dialog>
  )
}
