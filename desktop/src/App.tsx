// 画面の骨組み: サイドバー・本体・ウィンドウ全体へのドロップ。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Badge, Box, Button, Collapse, Divider, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Menu, MenuItem,
  Stack, Tooltip, Typography,
} from '@mui/material'
import AddOutlined from '@mui/icons-material/AddOutlined'
import ArrowDropDown from '@mui/icons-material/ArrowDropDown'
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined'
import ChevronRight from '@mui/icons-material/ChevronRight'
import CleaningServicesOutlined from '@mui/icons-material/CleaningServicesOutlined'
import ExploreOutlined from '@mui/icons-material/ExploreOutlined'
import ExpandMore from '@mui/icons-material/ExpandMore'
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined'
import FolderCopyOutlined from '@mui/icons-material/FolderCopyOutlined'
import FolderOutlined from '@mui/icons-material/FolderOutlined'
import GridViewOutlined from '@mui/icons-material/GridViewOutlined'
import LocalOfferOutlined from '@mui/icons-material/LocalOfferOutlined'
import MenuBookOutlined from '@mui/icons-material/MenuBookOutlined'
import NotesOutlined from '@mui/icons-material/NotesOutlined'
import SellOutlined from '@mui/icons-material/SellOutlined'
import SettingsOutlined from '@mui/icons-material/SettingsOutlined'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { api, type Collection } from './api'
import { useActions } from './actions'
import { draggingOut } from './dragout'
import { useDialogs } from './components/ui'
import { useLib, useStore, type View } from './store'
import { LibraryView } from './features/Library'
import { DiscoverDialog } from './features/Discover'
import { ModelDetail } from './features/ModelDetail'
import { GCodeView } from './features/GCode'
import { LedgerView } from './features/Ledger'
import { DuplicatesView } from './features/Duplicates'
import { CollectionView } from './features/Collections'
import { AllTagsView, TagView, TagCleanupDialog, TagsAIBulkDialog } from './features/Tags'
import { SettingsDialog } from './features/Settings'
import type { ThemePreference } from './themeColors'

const SIDEBAR = 248

export function App({ themePreference, onThemePreferenceChange }: {
  themePreference: ThemePreference
  onThemePreferenceChange: (value: ThemePreference) => void
}) {
  const { view, openModelId, setView } = useStore()
  const lib = useLib()
  const actions = useActions()
  const [dragging, setDragging] = useState(false)
  const [settings, setSettings] = useState(false)
  const [discover, setDiscover] = useState(false)

  // ウィンドウへのドロップ: 詳細を開いていればそのモデルへ、G-Code 画面なら作品なしで、それ以外は G-Code だけなら作品なし・他は新しいモデル
  const target = openModelId != null ? 'model' : view.kind === 'gcode' ? 'loose' : 'auto'
  // 購読し直すと取りこぼすので、最新の行き先は ref で渡す
  const onDrop = useRef((_: string[]) => {})
  onDrop.current = (paths) => {
    if (target === 'model' && openModelId != null) void actions.importPaths(paths, { kind: 'model', modelId: openModelId })
    else void actions.importPaths(paths, { kind: target === 'loose' ? 'loose' : 'auto' })
  }
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      // 自分の行を外へドラッグしている最中は、取り込み先として扱わない
      if (draggingOut) return
      if (e.payload.type === 'enter' || e.payload.type === 'over') setDragging(true)
      else if (e.payload.type === 'leave') setDragging(false)
      else if (e.payload.type === 'drop') {
        setDragging(false)
        onDrop.current(e.payload.paths)
      }
    })
    return () => { void un.then((f) => f()) }
  }, [])

  // 現在の画面が消えていたら（コレクションやタグを削除した直後）ライブラリへ戻す
  useEffect(() => {
    if ((view.kind === 'collection' && !lib.collection(view.id)) || (view.kind === 'tag' && !lib.snap.tags.some((t) => t.id === view.id))) setView({ kind: 'library' })
  }, [lib, view, setView])

  let body: ReactNode
  if (openModelId != null && lib.model(openModelId)) body = <ModelDetail key={openModelId} id={openModelId} />
  else if (view.kind === 'library') body = <LibraryView />
  else if (view.kind === 'gcode') body = <GCodeView />
  else if (view.kind === 'ledger') body = <LedgerView />
  else if (view.kind === 'duplicates') body = <DuplicatesView />
  else if (view.kind === 'collection') body = <CollectionView key={view.id} id={view.id} />
  else if (view.kind === 'tags') body = <AllTagsView />
  else body = <TagView key={view.id} id={view.id} />

  const dropLabel = target === 'model' ? 'このモデルにファイルを追加' : target === 'loose' ? '作品なしの G-Code として追加' : '新しいモデルとして追加（G-Code だけなら G-Code 一覧へ）'

  return (
    <Box sx={{ display: 'flex', height: '100vh', bgcolor: 'background.default' }}>
      <Sidebar onSettings={() => setSettings(true)} onDiscover={() => setDiscover(true)} />
      <Box component="main" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', bgcolor: 'background.paper', position: 'relative' }}>
        {body}
        {dragging && (
          <Box sx={{ position: 'absolute', inset: 8, border: 3, borderStyle: 'dashed', borderColor: 'primary.main', borderRadius: 3, bgcolor: 'action.selected', display: 'grid', placeItems: 'center', pointerEvents: 'none', zIndex: 10 }}>
            <Stack alignItems="center" spacing={1}>
              <FileDownloadOutlined color="primary" sx={{ fontSize: 56 }} />
              <Typography variant="h6">{dropLabel}</Typography>
              <Typography variant="body2" color="text.secondary">ZIP やフォルダは中身を展開して取り込みます</Typography>
            </Stack>
          </Box>
        )}
      </Box>
      <SettingsDialog open={settings} onClose={() => setSettings(false)}
        themePreference={themePreference} onThemePreferenceChange={onThemePreferenceChange} />
      <DiscoverDialog open={discover} onClose={() => setDiscover(false)} />
    </Box>
  )
}

// ---------- サイドバー ----------

function Sidebar({ onSettings, onDiscover }: { onSettings: () => void; onDiscover: () => void }) {
  const { view, setView, openModelId, run } = useStore()
  const lib = useLib()
  const dialogs = useDialogs()
  const actions = useActions()
  const [collOpen, setCollOpen] = useState(false)
  const [cleanup, setCleanup] = useState(false)
  const [bulkAI, setBulkAI] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; coll: Collection } | null>(null)
  const [tidyAnchor, setTidyAnchor] = useState<HTMLElement | null>(null)

  const is = (v: View) => openModelId == null && JSON.stringify(v) === JSON.stringify(view)
  const loose = lib.files(null).filter((f) => f.kind === 'gcode').length
  const gcodeCount = lib.snap.files.filter((f) => f.kind === 'gcode').length

  const newCollection = async (parentId: number | null) => {
    const name = await dialogs.prompt({ title: parentId ? 'サブコレクションを作成' : '新しいコレクション', label: '名前', initial: '新しいコレクション', ok: '作成' })
    if (!name) return
    const id = await run(() => api.createCollection(name, parentId))
    if (id != null) { setCollOpen(true); setView({ kind: 'collection', id }) }
  }

  const item = (v: View, label: string, icon: ReactNode, count?: number | string, extra?: ReactNode, depth = 0) => (
    <ListItemButton dense selected={is(v)} onClick={() => setView(v)} sx={{ py: 0.5, pl: 2 + depth * 1.75 }}>
      <ListItemIcon sx={{ minWidth: 32, color: 'text.secondary' }}>{icon}</ListItemIcon>
      <ListItemText primary={label} primaryTypographyProps={{ noWrap: true, fontSize: 13 }} />
      {extra}
      {count != null && <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{count}</Typography>}
    </ListItemButton>
  )

  const inCollection = openModelId == null && view.kind === 'collection'
  const inTags = openModelId == null && (view.kind === 'tags' || view.kind === 'tag')

  const collectionTree = (parentId: number | null, depth: number): ReactNode =>
    lib.children(parentId).map((c) => (
      <Box key={c.id}>
        <ListItemButton dense selected={is({ kind: 'collection', id: c.id })} onClick={() => setView({ kind: 'collection', id: c.id })}
          onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, coll: c }) }}
          sx={{ py: 0.5, pl: 2 + depth * 1.75 }}>
          <ListItemIcon sx={{ minWidth: 32, color: 'text.secondary' }}>{lib.children(c.id).length ? <FolderCopyOutlined fontSize="small" /> : <FolderOutlined fontSize="small" />}</ListItemIcon>
          <ListItemText primary={c.name} primaryTypographyProps={{ noWrap: true, fontSize: 13 }} />
          <Typography variant="caption" color="text.secondary">{lib.collectionEntries(c.id, true).length}</Typography>
        </ListItemButton>
        {collectionTree(c.id, depth + 1)}
      </Box>
    ))

  return (
    <Box component="nav" sx={{ width: SIDEBAR, flexShrink: 0, display: 'flex', flexDirection: 'column', borderRight: 1, borderColor: 'divider' }}>
      <Box sx={{ flex: 1, overflowY: 'auto', px: 1, pt: 1.5 }}>
        {/* コレクション・タグはライブラリを絞り込む切り口なので、G-Code と同じく子として並べる */}
        <List dense disablePadding>
          {item({ kind: 'library' }, 'ライブラリ', <GridViewOutlined fontSize="small" />, lib.snap.models.length)}
          {item({ kind: 'gcode' }, 'G-Code', <NotesOutlined fontSize="small" />, gcodeCount, loose > 0 ? <Tooltip title={`作品なし ${loose} 件`}><Badge color="primary" variant="dot" sx={{ mr: 1 }} /></Tooltip> : undefined, 1)}
          <ListItemButton dense selected={inCollection && !collOpen} onClick={() => setCollOpen(!collOpen)} aria-expanded={collOpen}
            sx={{ py: 0.5, pl: 2 + 1.75, '&:hover .coll-add, &:focus-within .coll-add': { opacity: 1 } }}>
            <ListItemIcon sx={{ minWidth: 32, color: 'text.secondary' }}><FolderOutlined fontSize="small" /></ListItemIcon>
            <ListItemText primary="コレクション" primaryTypographyProps={{ noWrap: true, fontSize: 13 }} />
            <Tooltip title="新しいコレクション">
              <IconButton className="coll-add" size="small" onClick={(e) => { e.stopPropagation(); void newCollection(null) }}
                sx={{ p: 0.25, opacity: 0, transition: 'opacity 120ms' }}><AddOutlined sx={{ fontSize: 16 }} /></IconButton>
            </Tooltip>
            {collOpen ? <ExpandMore sx={{ fontSize: 16, color: 'text.secondary', ml: 0.5 }} /> : <ChevronRight sx={{ fontSize: 16, color: 'text.secondary', ml: 0.5 }} />}
          </ListItemButton>
          <Collapse in={collOpen}>
            {lib.children(null).length ? collectionTree(null, 2) : (
              <ListItemButton dense onClick={() => void newCollection(null)} sx={{ py: 0.5, pl: 2 + 2 * 1.75 }}>
                <ListItemIcon sx={{ minWidth: 32, color: 'text.secondary' }}><AddOutlined fontSize="small" /></ListItemIcon>
                <ListItemText primary="新しいコレクション" primaryTypographyProps={{ noWrap: true, fontSize: 13, color: 'text.secondary' }} />
              </ListItemButton>
            )}
          </Collapse>
          <ListItemButton dense selected={inTags} onClick={() => setView({ kind: 'tags' })} sx={{ py: 0.5, pl: 2 + 1.75 }}>
            <ListItemIcon sx={{ minWidth: 32, color: 'text.secondary' }}><SellOutlined fontSize="small" /></ListItemIcon>
            <ListItemText primary="タグ" primaryTypographyProps={{ noWrap: true, fontSize: 13 }} />
            <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{lib.snap.tags.length}</Typography>
          </ListItemButton>
        </List>

        {/* 履歴は日常の閲覧と分けて下側に */}
        <List dense disablePadding sx={{ mt: 2.5, mb: 1 }}>
          {item({ kind: 'ledger' }, '印刷台帳', <MenuBookOutlined fontSize="small" />, lib.snap.records.length || undefined)}
        </List>
      </Box>
      <Box sx={{ px: 1, py: 0.75, flexShrink: 0 }}>
        <Button size="small" fullWidth variant="outlined" color="inherit"
          aria-haspopup="dialog" startIcon={<ExploreOutlined fontSize="small" />}
          onClick={onDiscover} sx={{ justifyContent: 'flex-start', borderColor: 'divider', px: 1.25 }}>
          モデルを探す
        </Button>
      </Box>
      <Divider />
      <Stack direction="row" sx={{ px: 1, py: 0.5, flexShrink: 0 }} alignItems="center">
        <Tooltip title="設定"><IconButton size="small" onClick={onSettings}><SettingsOutlined fontSize="small" /></IconButton></Tooltip>
        <Box sx={{ flex: 1 }} />
        <Button size="small" color="inherit" aria-haspopup="menu"
          startIcon={<CleaningServicesOutlined fontSize="small" />} endIcon={<ArrowDropDown fontSize="small" />}
          onClick={(e) => setTidyAnchor(e.currentTarget)}
          sx={{ color: is({ kind: 'duplicates' }) ? 'primary.main' : 'text.secondary', fontSize: 12, px: 1 }}>
          整理
        </Button>
      </Stack>
      <Menu open={!!tidyAnchor} anchorEl={tidyAnchor} onClose={() => setTidyAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }} transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
        <MenuItem dense selected={is({ kind: 'duplicates' })} onClick={() => { setTidyAnchor(null); setView({ kind: 'duplicates' }) }}>
          <ListItemIcon><FolderCopyOutlined fontSize="small" /></ListItemIcon>重複を探す
        </MenuItem>
        <MenuItem dense onClick={() => { setTidyAnchor(null); setCleanup(true) }}>
          <ListItemIcon><LocalOfferOutlined fontSize="small" /></ListItemIcon>タグの表記ゆれを整理…
        </MenuItem>
        <MenuItem dense onClick={() => { setTidyAnchor(null); setBulkAI(true) }}>
          <ListItemIcon><AutoAwesomeOutlined fontSize="small" /></ListItemIcon>タグなしのモデルに AI でタグ付け…
        </MenuItem>
      </Menu>

      <Menu open={!!menu} onClose={() => setMenu(null)} anchorReference="anchorPosition" anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}>
        {menu && [
          <MenuItem key="sub" onClick={() => { const c = menu.coll; setMenu(null); void newCollection(c.id) }}>サブコレクションを作成…</MenuItem>,
          <MenuItem key="rename" onClick={async () => {
            const c = menu.coll; setMenu(null)
            const name = await dialogs.prompt({ title: 'コレクションの名前を変更', label: '名前', initial: c.name, ok: '変更' })
            if (name) await run(() => api.updateRow('collections', c.id, { name }))
          }}>名前を変更…</MenuItem>,
          <MenuItem key="zip" onClick={() => { const c = menu.coll; setMenu(null); void actions.exportCollection(c.id) }}>ZIP で書き出し…</MenuItem>,
          <Divider key="d" />,
          <MenuItem key="del" sx={{ color: 'error.main' }} onClick={async () => {
            const c = menu.coll; setMenu(null)
            const subs = lib.children(c.id).length
            const ok = await dialogs.confirm({ title: `コレクション「${c.name}」を削除しますか？`, message: `${subs ? 'サブコレクションも一緒に消えます。' : ''}モデル自体は消えません。`, ok: '削除', destructive: true })
            if (ok) await run(() => api.deleteRows('collections', [c.id]))
          }}>削除…</MenuItem>,
        ]}
      </Menu>
      <TagCleanupDialog open={cleanup} onClose={() => setCleanup(false)} />
      <TagsAIBulkDialog open={bulkAI} onClose={() => setBulkAI(false)} />
    </Box>
  )
}
