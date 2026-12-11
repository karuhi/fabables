// コレクション: 入れ子のフォルダのような手動の束。サブコレクションの中身もまとめて見られる。
import { useState } from 'react'
import { Box, Breadcrumbs, Button, Chip, FormControlLabel, IconButton, Link, MenuItem, Paper, Stack, Switch, Tooltip, Typography } from '@mui/material'
import AddOutlined from '@mui/icons-material/AddOutlined'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined'
import FolderOutlined from '@mui/icons-material/FolderOutlined'
import { useTranslation } from 'react-i18next'
import { api, type Model } from '../api'
import { useActions } from '../actions'
import { EmptyState, ModelThumb, useDialogs } from '../components/ui'
import { TitleField } from '../components/fields'
import { useStore } from '../store'
import { ModelGrid, useSelection } from './shared'
import { sortModels } from './Library'

export function CollectionView({ id }: { id: number }) {
  const { t } = useTranslation()
  const { lib, run, setView } = useStore()
  const actions = useActions()
  const dialogs = useDialogs()
  const [include, setInclude] = useState(() => localStorage.getItem('collection.include') !== '0')
  const c = lib.collection(id)
  const entries = c ? lib.collectionEntries(id, include) : []
  const models = sortModels(lib, entries.map((e) => e.model), 'name')
  const source = new Map(entries.map((e) => [e.model.id, e.source]))
  const sel = useSelection(models.map((m) => m.id))
  const subs = lib.children(id)
  if (!c) return null
  const path = lib.collectionPath(id)

  const newSub = async () => {
    const name = await dialogs.prompt({ title: t('nav.newSubcollection'), label: t('common.name'), initial: t('nav.newCollection'), ok: t('common.create') })
    if (name) await run(() => api.createCollection(name, id))
  }
  const remove = async () => {
    const ok = await dialogs.confirm({ title: t('nav.deleteCollectionTitle', { name: c.name }), message: subs.length ? t('nav.deleteCollectionWithSubs') : t('nav.deleteCollectionMessage'), ok: t('common.delete'), destructive: true })
    if (ok) { await run(() => api.deleteRows('collections', [id])); setView(c.parentId != null ? { kind: 'collection', id: c.parentId } : { kind: 'library' }) }
  }
  // 子コレクション由来のモデルは、ここからは外せない（入っている方で外す）
  const removeFromThis = (targets: Model[]) => {
    const direct = targets.filter((m) => source.get(m.id)?.id === id)
    return direct.length ? (
      <MenuItem onClick={() => void run(() => api.collectionModels(id, direct.map((m) => m.id), false))}>
        {direct.length < targets.length ? t('collection.removeDirect', { count: direct.length }) : t('collection.remove')}
      </MenuItem>
    ) : null
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 3, py: 1, borderBottom: 1, borderColor: 'divider', minHeight: 60 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {path.length > 1 && (
            <Breadcrumbs sx={{ fontSize: 12 }}>
              {path.slice(0, -1).map((p) => <Link key={p.id} component="button" underline="hover" color="text.secondary" onClick={() => setView({ kind: 'collection', id: p.id })} sx={{ fontSize: 12 }}>{p.name}</Link>)}
            </Breadcrumbs>
          )}
          <TitleField value={c.name} onSave={(v) => run(() => api.updateRow('collections', id, { name: v }))} sx={{ '& input': { fontSize: 20, py: 0.25 } }} />
        </Box>
        {subs.length > 0 && (
          <FormControlLabel control={<Switch size="small" checked={include} onChange={(e) => { setInclude(e.target.checked); localStorage.setItem('collection.include', e.target.checked ? '1' : '0') }} />} label={t('collection.includeSubs')} />
        )}
        <Button startIcon={<AddOutlined />} onClick={newSub}>{t('collection.subcollection')}</Button>
        <Tooltip title={t('collection.exportZip')}><span><IconButton disabled={!entries.length} onClick={() => actions.exportCollection(id)}><FileDownloadOutlined /></IconButton></span></Tooltip>
        <Tooltip title={t('collection.delete')}><IconButton onClick={remove}><DeleteOutline /></IconButton></Tooltip>
      </Stack>
      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        {subs.length > 0 && (
          <Stack direction="row" spacing={1.5} sx={{ px: 2, pt: 2, overflowX: 'auto' }}>
            {subs.map((s) => {
              const inner = lib.collectionEntries(s.id, true)
              return (
                <Paper key={s.id} variant="outlined" onClick={() => setView({ kind: 'collection', id: s.id })}
                  sx={{ p: 1, borderRadius: 2, cursor: 'pointer', width: 200, flexShrink: 0, '&:hover': { borderColor: 'primary.main' } }}>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0.5, mb: 1 }}>
                    {inner.slice(0, 4).map((e) => <ModelThumb key={e.model.id} model={e.model} size={96} radius={0.75} sx={{ aspectRatio: '1' }} />)}
                    {inner.length === 0 && <Box sx={{ gridColumn: 'span 4', height: 42, display: 'grid', placeItems: 'center', color: 'text.disabled' }}><FolderOutlined /></Box>}
                  </Box>
                  <Stack direction="row" alignItems="center">
                    <Typography variant="body2" noWrap sx={{ flex: 1, fontWeight: 500 }}>{s.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{inner.length}</Typography>
                  </Stack>
                </Paper>
              )
            })}
          </Stack>
        )}
        {models.length === 0 ? (
          <EmptyState title={t('collection.emptyTitle')}>
            <Typography variant="body2">{t('collection.emptyHint')}</Typography>
          </EmptyState>
        ) : (
          <ModelGrid models={models} mode="grid" sel={sel} extraMenu={removeFromThis}
            renderBadge={(m) => {
              const s = source.get(m.id)
              return s && s.id !== id ? <Chip size="small" label={s.name} sx={{ height: 20, fontSize: 11, bgcolor: 'background.paper' }} /> : null
            }} />
        )}
      </Box>
    </Box>
  )
}
