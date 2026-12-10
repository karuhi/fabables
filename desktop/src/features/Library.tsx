// ライブラリ一覧（グリッド・詳細・表）。検索・ステータス・形式で絞り込み、並べ替え、一括操作。
import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  Box, Button, Divider, InputAdornment, Menu, MenuItem, ListItemIcon, Stack, TextField, ToggleButton, ToggleButtonGroup,
  Tooltip, Typography,
} from '@mui/material'
import { DataGrid, type GridColDef } from '@mui/x-data-grid'
import AddOutlined from '@mui/icons-material/AddOutlined'
import ArrowDropDown from '@mui/icons-material/ArrowDropDown'
import Check from '@mui/icons-material/Check'
import GridViewOutlined from '@mui/icons-material/GridViewOutlined'
import SearchOutlined from '@mui/icons-material/SearchOutlined'
import SortOutlined from '@mui/icons-material/SortOutlined'
import ViewAgendaOutlined from '@mui/icons-material/ViewAgendaOutlined'
import ViewListOutlined from '@mui/icons-material/ViewListOutlined'
import type { Model, Status } from '../api'
import { useActions } from '../actions'
import { compareText, ext, filamentGrams, fmt, printSeconds, SORTS, STATUSES, statusLabel, type SortKey } from '../domain'
import { EmptyState, ModelThumb, PageHeader } from '../components/ui'
import { useLib, useStore, type Library } from '../store'
import { BulkMenu, gcodeTotals, ModelGrid, PrintTime, usePrintTimes, useSelection } from './shared'

type Mode = 'grid' | 'detail' | 'list'
type Format = 'stl' | '3mf' | 'obj' | 'step' | 'gcode' | 'noImage'
const FORMATS: { value: Format; label: string }[] = [
  { value: 'stl', label: 'STL' }, { value: '3mf', label: '3MF' }, { value: 'obj', label: 'OBJ' },
  { value: 'step', label: 'STEP' }, { value: 'gcode', label: 'G-Code' }, { value: 'noImage', label: '画像なし' },
]

function formatsOf(lib: Library, m: Model) {
  const set = new Set<Format>()
  let image = false
  for (const f of lib.files(m.id)) {
    if (f.kind === 'gcode') set.add('gcode')
    else if (f.kind === 'image') image = true
    else if (f.kind === 'model') {
      const e = ext(f.fileName)
      if (e === 'stl' || e === '3mf' || e === 'obj') set.add(e)
      else if (e === 'step' || e === 'stp') set.add('step')
    }
  }
  if (!image) set.add('noImage')
  return set
}

/** 画面ごとの表示設定を覚えておく */
function useStored<T extends string>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T) ?? initial)
  useEffect(() => localStorage.setItem(key, v), [key, v])
  return [v, setV] as const
}

export function sortModels(lib: Library, models: Model[], key: SortKey) {
  const order: Status[] = ['todo', 'sliced', 'printed']
  return [...models].sort((a, b) => {
    switch (key) {
      case 'newest': return b.createdAt - a.createdAt
      case 'oldest': return a.createdAt - b.createdAt
      case 'name': return compareText(a.name, b.name)
      case 'status': return order.indexOf(lib.status(a)) - order.indexOf(lib.status(b)) || b.createdAt - a.createdAt
      case 'rating': return (b.rating ?? 0) - (a.rating ?? 0) || b.createdAt - a.createdAt
    }
  })
}

function matchesQuery(lib: Library, m: Model, q: string) {
  if (!q) return true
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = [m.name, m.designer, m.notes, ...lib.tagsOf(m.id).map((t) => t.name)].join('\n').toLowerCase()
  return words.every((w) => hay.includes(w))
}

export function LibraryView() {
  const lib = useLib()
  const actions = useActions()
  const [mode, setMode] = useStored<Mode>('library.mode', 'grid')
  const [sort, setSort] = useStored<SortKey>('library.sort', 'newest')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<Status | ''>('')
  const [formats, setFormats] = useState<Set<Format>>(new Set())
  const [sortMenu, setSortMenu] = useState<HTMLElement | null>(null)

  const formatIndex = useMemo(() => new Map(lib.snap.models.map((m) => [m.id, formatsOf(lib, m)])), [lib])
  const formatCounts = useMemo(() => {
    const c = new Map<Format, number>()
    for (const s of formatIndex.values()) for (const f of s) c.set(f, (c.get(f) ?? 0) + 1)
    return c
  }, [formatIndex])

  // ステータス以外の条件で絞った集合。ステータスの件数はここから数える
  const base = useMemo(() => lib.snap.models.filter((m) =>
    matchesQuery(lib, m, query.trim()) &&
    // 形式は OR（どれかを含む）
    (formats.size === 0 || [...formats].some((f) => formatIndex.get(m.id)!.has(f))),
  ), [lib, query, formats, formatIndex])
  const statusCounts = useMemo(() => {
    const c = new Map<Status, number>()
    for (const m of base) { const s = lib.status(m); c.set(s, (c.get(s) ?? 0) + 1) }
    return c
  }, [lib, base])

  const rows = useMemo(
    () => sortModels(lib, status ? base.filter((m) => lib.status(m) === status) : base, sort),
    [lib, base, status, sort],
  )

  const sel = useSelection(rows.map((m) => m.id))
  const total = lib.snap.models.length
  const filtered = !!query.trim() || !!status || formats.size > 0
  const clearFilters = () => { setQuery(''); setStatus(''); setFormats(new Set()) }
  const toggleFormat = (f: Format) => setFormats((s) => { const x = new Set(s); x.has(f) ? x.delete(f) : x.add(f); return x })
  const [formatMenu, setFormatMenu] = useState<HTMLElement | null>(null)
  const formatLabel = formats.size === 0 ? '形式' : FORMATS.filter((f) => formats.has(f.value)).map((f) => f.label).join(', ')

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title={
        <Stack direction="row" alignItems="baseline" spacing={1.25}>
          <span>ライブラリ</span>
          <Tooltip title={<LibraryStats models={lib.snap.models} />} placement="bottom-start">
            <Typography component="span" variant="body2" color="text.secondary" sx={{ fontWeight: 400, fontVariantNumeric: 'tabular-nums', cursor: 'default' }}>
              {filtered ? `${rows.length} / ${total}` : total}
            </Typography>
          </Tooltip>
        </Stack>
      }>
        <TextField size="small" placeholder="名前・作者・メモ・タグ" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ width: 260 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchOutlined fontSize="small" /></InputAdornment> }} />
        <Button variant="contained" startIcon={<AddOutlined />} onClick={() => actions.createModel()}>新規モデル</Button>
      </PageHeader>

      {/* 表示条件のツールバー: 左に絞り込み、右に見え方（並び順・表示形式） */}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 3, py: 0.75, borderBottom: 1, borderColor: 'divider', flexShrink: 0, minHeight: 48 }}>
        <ToggleButtonGroup size="small" exclusive value={status || 'all'} onChange={(_, v) => v && setStatus(v === 'all' ? '' : v)}
          sx={{ '& .MuiToggleButton-root': { py: 0.25, px: 1.25, gap: 0.75, whiteSpace: 'nowrap' } }}>
          <ToggleButton value="all">すべて<Count n={base.length} /></ToggleButton>
          {STATUSES.map((s) => (
            <ToggleButton key={s.value} value={s.value}>{s.label}<Count n={statusCounts.get(s.value) ?? 0} /></ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Button size="small" color={formats.size ? 'primary' : 'inherit'} variant={formats.size ? 'outlined' : 'text'}
          endIcon={<ArrowDropDown />} onClick={(e) => setFormatMenu(e.currentTarget)}
          sx={{ color: formats.size ? undefined : 'text.secondary', maxWidth: 220, '& .MuiButton-endIcon': { ml: 0.25 } }}>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{formatLabel}</Box>
        </Button>
        {filtered && <Button size="small" color="inherit" sx={{ color: 'text.secondary' }} onClick={clearFilters}>解除</Button>}
        <Box sx={{ flex: 1 }} />
        {mode !== 'list' && (
          <Button size="small" color="inherit" startIcon={<SortOutlined fontSize="small" />} endIcon={<ArrowDropDown />}
            onClick={(e) => setSortMenu(e.currentTarget)} sx={{ color: 'text.secondary', '& .MuiButton-endIcon': { ml: 0.25 } }}>
            {SORTS.find((s) => s.value === sort)?.label}
          </Button>
        )}
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} sx={{ '& .MuiToggleButton-root': { p: 0.5 } }}>
          <ToggleButton value="grid"><Tooltip title="グリッド"><GridViewOutlined fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="detail"><Tooltip title="詳細"><ViewAgendaOutlined fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="list"><Tooltip title="リスト"><ViewListOutlined fontSize="small" /></Tooltip></ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      <Menu anchorEl={sortMenu} open={!!sortMenu} onClose={() => setSortMenu(null)}>
        {SORTS.map((s) => (
          <MenuItem key={s.value} onClick={() => { setSort(s.value); setSortMenu(null) }}>
            <ListItemIcon>{sort === s.value && <Check fontSize="small" />}</ListItemIcon>{s.label}
          </MenuItem>
        ))}
      </Menu>
      <Menu anchorEl={formatMenu} open={!!formatMenu} onClose={() => setFormatMenu(null)}>
        {FORMATS.map((f) => {
          const on = formats.has(f.value)
          const n = formatCounts.get(f.value) ?? 0
          if (!n && !on) return null
          return (
            <MenuItem key={f.value} onClick={() => toggleFormat(f.value)} sx={{ minWidth: 180 }}>
              <ListItemIcon>{on && <Check fontSize="small" />}</ListItemIcon>
              <Box sx={{ flex: 1 }}>{f.label}</Box>
              <Count n={n} />
            </MenuItem>
          )
        })}
        {formats.size > 0 && <Divider />}
        {formats.size > 0 && <MenuItem onClick={() => { setFormats(new Set()); setFormatMenu(null) }}>形式の指定を解除</MenuItem>}
      </Menu>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: mode === 'list' ? 'hidden' : 'auto' }}>
        {lib.snap.models.length === 0 ? (
          <EmptyState icon={<GridViewOutlined fontSize="inherit" />} title="ライブラリは空です">
            <Typography variant="body2">STL / 3MF / ZIP / フォルダをウィンドウにドロップするか、「新規モデル」から始めます。</Typography>
          </EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState icon={<SearchOutlined fontSize="inherit" />} title={query ? `「${query}」に一致するモデルがありません` : '該当するモデルがありません'}>
            <Button onClick={clearFilters}>絞り込みを解除</Button>
          </EmptyState>
        ) : mode === 'list' ? (
          <ModelTable models={rows} sel={sel} />
        ) : (
          <ModelGrid models={rows} mode={mode} sel={sel} />
        )}
      </Box>
    </Box>
  )
}

function Count({ n }: { n: number }) {
  return <Box component="span" sx={{ opacity: 0.6, fontVariantNumeric: 'tabular-nums' }}>{n}</Box>
}

/** 件数にホバーで出す統計: ファイル数・容量・印刷済み・時間・フィラメント（記録があれば記録、無ければ G-Code の合計）。 */
function LibraryStats({ models }: { models: Model[] }) {
  const lib = useLib()
  const s = useMemo(() => {
    let files = 0, size = 0, printed = 0
    for (const m of models) {
      const fs = lib.files(m.id)
      files += fs.length
      size += fs.reduce((a, f) => a + f.size, 0)
      if (lib.status(m) === 'printed') printed++
    }
    const logged = lib.snap.records.filter((r) => r.seconds != null || r.grams != null)
    const fromRecords = logged.length > 0
    const gcodes = models.flatMap((m) => lib.files(m.id).filter((f) => f.kind === 'gcode'))
    return {
      models: models.length, files, size, printed, fromRecords,
      seconds: fromRecords ? logged.reduce((a, r) => a + (r.seconds ?? 0), 0) : gcodes.reduce((a, f) => a + printSeconds(f.printTime), 0),
      grams: fromRecords ? logged.reduce((a, r) => a + (r.grams ?? 0), 0) : gcodes.reduce((a, f) => a + filamentGrams(f.filament), 0),
    }
  }, [lib, models])
  const src = s.fromRecords ? '記録' : 'G-Code'
  const items: [string, string][] = [
    ['モデル', String(s.models)], ['ファイル', String(s.files)], ['容量', fmt.bytes(s.size)], ['印刷済み', String(s.printed)],
    ['印刷時間', s.seconds > 0 ? fmt.shortDuration(s.seconds) : '—'], ['フィラメント', s.grams > 0 ? fmt.roundedWeight(s.grams) : '—'],
  ]
  return (
    <Box sx={{ py: 0.5 }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'auto auto', columnGap: 2, rowGap: 0.25 }}>
        {items.map(([l, v]) => (
          <Fragment key={l}>
            <span>{l}</span>
            <Box component="span" sx={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</Box>
          </Fragment>
        ))}
      </Box>
      <Box sx={{ mt: 0.75, opacity: 0.7 }}>印刷時間とフィラメントは{src === '記録' ? '印刷記録' : 'G-Code の見積もり'}の合計</Box>
    </Box>
  )
}

function ModelTable({ models, sel }: { models: Model[]; sel: ReturnType<typeof useSelection> }) {
  const lib = useLib()
  const { openModel } = useStore()
  const times = usePrintTimes(models)
  const [menu, setMenu] = useState<{ x: number; y: number; targets: Model[] } | null>(null)
  const order: Status[] = ['todo', 'sliced', 'printed']
  const columns: GridColDef<Model>[] = [
    {
      field: 'name', headerName: '名前', flex: 2, minWidth: 200,
      renderCell: ({ row }) => (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ height: '100%', minWidth: 0 }}>
          <ModelThumb model={row} size={64} radius={0.75} sx={{ width: 28, height: 28, flexShrink: 0 }} />
          <Typography variant="body2" noWrap>{row.name}</Typography>
        </Stack>
      ),
    },
    { field: 'designer', headerName: '作者', flex: 1, minWidth: 100, valueFormatter: (v: string) => v || '—' },
    {
      field: 'status', headerName: 'ステータス', width: 120,
      valueGetter: (_, row) => order.indexOf(lib.status(row)),
      renderCell: ({ row }) => statusLabel(lib.status(row)),
    },
    { field: 'rating', headerName: '評価', width: 90, valueGetter: (v: number | null) => v ?? 0, renderCell: ({ value }) => (value ? <Box component="span" sx={{ color: 'warning.main' }}>{'★'.repeat(value)}</Box> : '—') },
    { field: 'models', headerName: 'モデル', width: 72, type: 'number', valueGetter: (_, row) => lib.files(row.id).filter((f) => f.kind === 'model').length },
    { field: 'gcode', headerName: 'G-Code', width: 76, type: 'number', valueGetter: (_, row) => gcodeTotals(lib, row.id).count },
    {
      field: 'time', headerName: '印刷時間', width: 130,
      valueGetter: (_, row) => times(row)?.seconds ?? -1,
      renderCell: ({ row }) => <Typography variant="body2" color="text.secondary" component="div" sx={{ height: '100%', display: 'flex', alignItems: 'center' }}><PrintTime t={times(row)} /></Typography>,
    },
    { field: 'createdAt', headerName: '追加日', width: 120, valueFormatter: (v: number) => fmt.date(v) },
  ]
  return (
    <>
      <DataGrid
        rows={models}
        columns={columns}
        density="compact"
        rowHeight={40}
        hideFooter={models.length <= 100}
        disableColumnMenu
        rowSelectionModel={[...sel.selection]}
        onRowSelectionModelChange={(m) => sel.setSelection(new Set(m as number[]))}
        onRowDoubleClick={(p) => openModel(p.row.id)}
        slotProps={{
          row: {
            onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
              e.preventDefault()
              const id = Number(e.currentTarget.dataset.id)
              const targets = sel.selection.has(id) ? models.filter((m) => sel.selection.has(m.id)) : models.filter((m) => m.id === id)
              if (!sel.selection.has(id)) sel.setSelection(new Set([id]))
              setMenu({ x: e.clientX, y: e.clientY, targets })
            },
          },
        }}
        sx={{ border: 0, '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within': { outline: 'none' } }}
      />
      <BulkMenu anchor={menu} onClose={() => setMenu(null)} />
    </>
  )
}
