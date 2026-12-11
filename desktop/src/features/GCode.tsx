// G-Code 一覧。モデルに属するものと「作品なし」（スライスだけ持ってきたもの）をまとめて見る。
import { useMemo, useState } from 'react'
import { Box, Button, Divider, FormControlLabel, InputAdornment, Link, Menu, MenuItem, Switch, TextField, Typography } from '@mui/material'
import { DataGrid, type GridColDef } from '@mui/x-data-grid'
import { useTranslation } from 'react-i18next'
import NoteAddOutlined from '@mui/icons-material/NoteAddOutlined'
import NotesOutlined from '@mui/icons-material/NotesOutlined'
import SearchOutlined from '@mui/icons-material/SearchOutlined'
import { api, type LibFile } from '../api'
import { useActions } from '../actions'
import { filamentGrams, fmt, printSeconds } from '../domain'
import { EmptyState, PageHeader } from '../components/ui'
import { useStore } from '../store'
import { dragFiles } from '../dragout'
import { MoveFileDialog } from './ModelDetail'

export function GCodeView() {
  const { t } = useTranslation()
  const { lib, run, openModel } = useStore()
  const actions = useActions()
  const [looseOnly, setLooseOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; file: LibFile } | null>(null)
  const [moving, setMoving] = useState<LibFile | null>(null)

  const all = lib.snap.files.filter((f) => f.kind === 'gcode')
  const loose = all.filter((f) => f.modelId == null).length
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((f) => (!looseOnly || f.modelId == null) && (!q || f.fileName.toLowerCase().includes(q) || f.note.toLowerCase().includes(q) ||
      (f.modelId != null && lib.model(f.modelId)?.name.toLowerCase().includes(q))))
  }, [all, looseOnly, query, lib])

  const add = async () => actions.importPaths(await actions.pickFiles(t('gcode.pickLoose')), { kind: 'loose' })

  const columns: GridColDef<LibFile>[] = [
    { field: 'fileName', headerName: t('gcode.col.file'), flex: 2, minWidth: 200 },
    {
      field: 'model', headerName: t('gcode.col.model'), flex: 1.2, minWidth: 140,
      valueGetter: (_, f) => (f.modelId != null ? lib.model(f.modelId)?.name ?? '' : ''),
      renderCell: ({ row, value }) => row.modelId != null
        ? <Link component="button" variant="body2" underline="hover" onClick={() => openModel(row.modelId)} sx={{ textAlign: 'left' }}>{value}</Link>
        : <Typography variant="body2" color="text.disabled" sx={{ lineHeight: 'inherit' }}>{t('gcode.noModel')}</Typography>,
    },
    { field: 'time', headerName: t('library.col.printTime'), width: 100, valueGetter: (_, f) => printSeconds(f.printTime) ?? -1, renderCell: ({ row }) => row.printTime ?? '—' },
    { field: 'grams', headerName: t('library.stats.filament'), width: 110, valueGetter: (_, f) => filamentGrams(f.filament) ?? -1, renderCell: ({ row }) => row.filament ?? '—' },
    { field: 'size', headerName: t('gcode.col.size'), width: 90, valueFormatter: (v: number) => fmt.bytes(v) },
    { field: 'addedAt', headerName: t('library.col.added'), width: 120, valueFormatter: (v: number) => fmt.date(v) },
    {
      field: 'note', headerName: t('gcode.col.note'), flex: 1.2, minWidth: 140, editable: true,
      renderCell: ({ value }) => value || <Typography variant="body2" color="text.disabled" sx={{ lineHeight: 'inherit' }}>{t('gcode.doubleClickToEdit')}</Typography>,
    },
  ]

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title="G-Code" subtitle={loose ? t('gcode.subtitleWithLoose', { count: all.length, loose }) : t('gcode.subtitle', { count: all.length })}>
        <TextField size="small" placeholder={t('gcode.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} sx={{ width: 220 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchOutlined fontSize="small" /></InputAdornment> }} />
        <FormControlLabel control={<Switch size="small" checked={looseOnly} onChange={(e) => setLooseOnly(e.target.checked)} />} label={t('gcode.looseOnly')} sx={{ mr: 1 }} />
        <Button variant="contained" startIcon={<NoteAddOutlined />} onClick={add}>{t('gcode.add')}</Button>
      </PageHeader>
      {all.length === 0 ? (
        <EmptyState icon={<NotesOutlined fontSize="inherit" />} title={t('gcode.emptyTitle')}>
          <Typography variant="body2">{t('gcode.emptyHint')}</Typography>
        </EmptyState>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0 }}>
          <DataGrid
            rows={rows}
            columns={columns}
            density="compact"
            disableColumnMenu
            hideFooter={rows.length <= 100}
            initialState={{ sorting: { sortModel: [{ field: 'addedAt', sort: 'desc' }] } }}
            onRowDoubleClick={(p, e) => { if (!(e.target as HTMLElement).closest('[data-field="note"]')) void actions.openFile(p.row.path) }}
            processRowUpdate={async (row: LibFile, old: LibFile) => {
              if (row.note !== old.note) await run(() => api.updateRow('files', row.id, { note: row.note.trim() }))
              return row
            }}
            slotProps={{
              row: {
                draggable: true,
                onDragStart: (e: React.DragEvent<HTMLElement>) => {
                  e.preventDefault()
                  const f = lib.file(Number(e.currentTarget.dataset.id))
                  if (f) dragFiles([f.path])
                },
                onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
                  e.preventDefault()
                  const f = lib.file(Number(e.currentTarget.dataset.id))
                  if (f) setMenu({ x: e.clientX, y: e.clientY, file: f })
                },
              },
            }}
            sx={{ border: 0, '& .MuiDataGrid-row': { cursor: 'grab' }, '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within': { outline: 'none' } }}
          />
        </Box>
      )}
      <Menu open={!!menu} onClose={() => setMenu(null)} anchorReference="anchorPosition" anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}>
        {menu && [
          <MenuItem key="open" onClick={() => { setMenu(null); void actions.openFile(menu.file.path) }}>{t('file.open')}</MenuItem>,
          <MenuItem key="reveal" onClick={() => { setMenu(null); void actions.reveal(menu.file.path) }}>{t('file.reveal')}</MenuItem>,
          menu.file.modelId != null && <MenuItem key="model" onClick={() => { setMenu(null); openModel(menu.file.modelId) }}>{t('file.openModel')}</MenuItem>,
          <Divider key="d1" />,
          <MenuItem key="move" onClick={() => { setMoving(menu.file); setMenu(null) }}>{menu.file.modelId == null ? t('file.putInModel') : t('file.moveToModel')}</MenuItem>,
          menu.file.modelId != null && <MenuItem key="detach" onClick={() => { const f = menu.file; setMenu(null); void run(() => api.moveFiles([f.id], null)) }}>{t('file.detach')}</MenuItem>,
          <Divider key="d2" />,
          <MenuItem key="del" sx={{ color: 'error.main' }} onClick={() => { setMenu(null); void actions.deleteFiles([menu.file]) }}>{t('file.trash')}</MenuItem>,
        ]}
      </Menu>
      <MoveFileDialog file={moving} onClose={() => setMoving(null)} />
    </Box>
  )
}
