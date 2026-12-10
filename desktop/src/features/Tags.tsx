// タグ: 一覧（使用数で大きさを変える）、タグごとのモデル、表記ゆれの整理、AI での一括タグ付け。
import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton, InputAdornment, LinearProgress,
  List, ListItem, Menu, MenuItem, Paper, Radio, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material'
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined'
import Check from '@mui/icons-material/Check'
import CleaningServicesOutlined from '@mui/icons-material/CleaningServicesOutlined'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import EditOutlined from '@mui/icons-material/EditOutlined'
import LocalOfferOutlined from '@mui/icons-material/LocalOfferOutlined'
import SearchOutlined from '@mui/icons-material/SearchOutlined'
import { api, type Model, type Tag } from '../api'
import { useActions } from '../actions'
import { byName, findTag, tagVariantGroups } from '../domain'
import { EmptyState, ModelThumb, PageHeader } from '../components/ui'
import { useLib, useStore } from '../store'
import { ModelGrid, useSelection } from './shared'
import { sortModels } from './Library'
import { aiInput, canonicalSuggestions } from './ModelDetail'

// ---------- すべてのタグ ----------

export function AllTagsView() {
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
      <PageHeader title="すべてのタグ" subtitle={`${lib.snap.tags.length} 個${untagged ? ` · タグなしのモデル ${untagged} 件` : ''}`}>
        <TextField size="small" placeholder="タグを検索" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ width: 200 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchOutlined fontSize="small" /></InputAdornment> }} />
        <ToggleButtonGroup size="small" exclusive value={order} onChange={(_, v) => v && setOrder(v)}>
          <ToggleButton value="usage">使用数順</ToggleButton>
          <ToggleButton value="name">名前順</ToggleButton>
        </ToggleButtonGroup>
        <Button startIcon={<CleaningServicesOutlined />} onClick={() => setCleanup(true)}>表記ゆれを整理</Button>
        <Button startIcon={<AutoAwesomeOutlined />} onClick={() => setBulk(true)} disabled={!untagged}>AI でタグ付け</Button>
      </PageHeader>
      <Box sx={{ flex: 1, overflowY: 'auto', p: 3 }}>
        {lib.snap.tags.length === 0 ? (
          <EmptyState icon={<LocalOfferOutlined fontSize="inherit" />} title="タグはまだありません">
            <Typography variant="body2">モデル詳細の「タグ」欄で付けると、ここに並びます。</Typography>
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
        <MenuItem onClick={() => { const t = menu!.tag; setMenu(null); void actions.renameTag(t) }}>名前を変更…</MenuItem>
        <Divider />
        <MenuItem sx={{ color: 'error.main' }} onClick={() => { const t = menu!.tag; setMenu(null); void actions.deleteTags([t]) }}>削除…</MenuItem>
      </Menu>
      <TagCleanupDialog open={cleanup} onClose={() => setCleanup(false)} />
      <TagsAIBulkDialog open={bulk} onClose={() => setBulk(false)} />
    </Box>
  )
}

// ---------- タグごとのモデル ----------

export function TagView({ id }: { id: number }) {
  const { lib, setView } = useStore()
  const actions = useActions()
  const tag = lib.snap.tags.find((t) => t.id === id)
  const models = sortModels(lib, tag ? lib.modelsWithTag(id) : [], 'newest')
  const sel = useSelection(models.map((m) => m.id))
  if (!tag) return null
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title={`# ${tag.name}`} subtitle={`${models.length} 件`}>
        <Tooltip title="名前を変更"><IconButton onClick={() => actions.renameTag(tag)}><EditOutlined /></IconButton></Tooltip>
        <Tooltip title="タグを削除"><IconButton onClick={async () => { if (await actions.deleteTags([tag])) setView({ kind: 'tags' }) }}><DeleteOutline /></IconButton></Tooltip>
      </PageHeader>
      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        {models.length === 0 ? <EmptyState title="このタグの付いたモデルはありません" /> : (
          <ModelGrid models={models} mode="grid" sel={sel}
            extraMenu={(targets: Model[]) => <MenuItem onClick={() => void actions.removeTag(targets.map((m) => m.id), tag)}>「{tag.name}」を外す</MenuItem>} />
        )}
      </Box>
    </Box>
  )
}

// ---------- 表記ゆれの整理 ----------

interface Proposal { key: string; tags: Tag[]; target: number; merge: Set<number>; from: 'rule' | 'ai' }

export function TagCleanupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { lib, run } = useStore()
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [vague, setVague] = useState<{ tag: Tag; on: boolean }[]>([])
  const [ai, setAI] = useState<'idle' | 'loading' | 'done' | 'unavailable'>('idle')
  const [error, setError] = useState<string | null>(null)
  const usage = (t: Tag) => lib.tagUsage(t.id)

  useEffect(() => {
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
    setAI('loading')
    setError(null)
    try {
      const r = await api.aiTagCleanup(lib.tagsByUsage.map((t) => ({ name: t.name, count: usage(t) })))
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
          extra.push({ key: `ai-${tags.map((t) => t.id).join('-')}`, tags, target: target.id, merge: new Set(tags.filter((t) => t.id !== target.id).map((t) => t.id)), from: 'ai' })
        }
        return [...prev, ...extra]
      })
      setVague(r.vague.map((n) => byName.get(n)).filter((t): t is Tag => !!t).map((tag) => ({ tag, on: false })))
      setAI('done')
    } catch (e) {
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
    }, `${merges.reduce((s, m) => s + m.sources.length, 0)} 個を統合${deletes.length ? `・${deletes.length} 個を削除` : ''}しました`)
    onClose()
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth scroll="paper">
      <DialogTitle>
        タグの表記ゆれを整理
        <Typography variant="body2" color="text.secondary">統合すると、元のタグが付いていたモデルには統合先のタグが付きます。</Typography>
      </DialogTitle>
      <DialogContent dividers>
        {proposals.length === 0 && ai !== 'loading' && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>大文字小文字・記号・複数形の違いによる表記ゆれは見つかりませんでした。</Typography>
        )}
        <Stack spacing={1.5}>
          {proposals.map((p) => (
            <Paper key={p.key} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
              <Stack direction="row" alignItems="center" sx={{ mb: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>統合先を選び、まとめるタグにチェック</Typography>
                {p.from === 'ai' && <Chip size="small" icon={<AutoAwesomeOutlined />} label="AI の提案" sx={{ height: 20, fontSize: 11 }} />}
              </Stack>
              {p.tags.map((t) => (
                <Stack key={t.id} direction="row" alignItems="center">
                  <Tooltip title="統合先にする">
                    <Radio size="small" checked={p.target === t.id} onChange={() => update(p.key, (x) => ({ ...x, target: t.id, merge: new Set(x.tags.filter((y) => y.id !== t.id).map((y) => y.id)) }))} />
                  </Tooltip>
                  <Checkbox size="small" disabled={p.target === t.id} checked={p.target !== t.id && p.merge.has(t.id)}
                    onChange={(e) => update(p.key, (x) => { const m = new Set(x.merge); e.target.checked ? m.add(t.id) : m.delete(t.id); return { ...x, merge: m } })} />
                  <Typography variant="body2" sx={{ flex: 1, fontWeight: p.target === t.id ? 600 : 400 }}>{t.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{usage(t)} 件</Typography>
                </Stack>
              ))}
            </Paper>
          ))}
          {vague.length > 0 && (
            <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
              <Typography variant="subtitle2">あいまいで役に立ちにくいタグ（AI の提案）</Typography>
              <Typography variant="caption" color="text.secondary">チェックしたものを削除します。モデル自体は消えません。</Typography>
              <List dense disablePadding>
                {vague.map((v, i) => (
                  <ListItem key={v.tag.id} disableGutters secondaryAction={<Typography variant="caption" color="text.secondary">{usage(v.tag)} 件</Typography>}>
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
        {ai !== 'unavailable' && ai !== 'done' && (
          <Button startIcon={ai === 'loading' ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={ai === 'loading' || lib.snap.tags.length < 2} onClick={askAI}>
            {ai === 'loading' ? 'AI が見ています…' : '意味の近いタグも AI で探す'}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>閉じる</Button>
        <Button variant="contained" disabled={!merges.length && !deletes.length} onClick={apply}>適用</Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------- AI でまとめてタグ付け ----------

type Suggest = { state: 'waiting' } | { state: 'loading' } | { state: 'error'; message: string } | { state: 'done'; tags: { name: string; on: boolean }[] }

export function TagsAIBulkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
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
    }, `${new Set(chosen.map((c) => c.model)).size} 件のモデルにタグを付けました`)
    onClose()
  }

  return (
    <Dialog open={open} onClose={running ? undefined : onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>
        タグなしのモデルに AI でタグ付け
        <Typography variant="body2" color="text.secondary">名前・作者・メモ・ファイル名から、既存のタグを優先して提案します。付けるものだけ選んでください。</Typography>
      </DialogTitle>
      <DialogContent dividers>
        {available === false && <Alert severity="info">設定で Anthropic の API キーを入れると使えます。</Alert>}
        {available && targets.length === 0 && <Typography variant="body2" color="text.secondary">タグなしのモデルはありません。</Typography>}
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
                  {r?.state === 'done' && r.tags.length === 0 && <Typography variant="caption" color="text.secondary">提案なし</Typography>}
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
            {running ? `提案を作っています（${finished}/${targets.length}）` : results.size ? '残りの提案を作る' : `${targets.length} 件の提案を作る`}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={running}>閉じる</Button>
        <Button variant="contained" disabled={running || !chosen.length} onClick={apply}>{chosen.length ? `${chosen.length} 個のタグを付ける` : 'タグを付ける'}</Button>
      </DialogActions>
    </Dialog>
  )
}
