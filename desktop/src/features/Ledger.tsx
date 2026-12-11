// 印刷台帳: 印刷の履歴・プリンター・フィラメント（在庫）。
import { useMemo, useState } from 'react'
import {
  Box, Button, Chip, Divider, FormControlLabel, IconButton, InputAdornment, LinearProgress, Link, Menu, MenuItem, Paper, Stack, Switch, Tab, Tabs,
  TextField, Tooltip, Typography,
} from '@mui/material'
import { DataGrid, type GridColDef } from '@mui/x-data-grid'
import AddOutlined from '@mui/icons-material/AddOutlined'
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import HighlightOff from '@mui/icons-material/HighlightOff'
import MenuBookOutlined from '@mui/icons-material/MenuBookOutlined'
import MoreHoriz from '@mui/icons-material/MoreHoriz'
import SearchOutlined from '@mui/icons-material/SearchOutlined'
import { useTranslation } from 'react-i18next'
import { locale } from '../i18n'
import { api, type Filament, type PrintRecord, type Printer } from '../api'
import { DEFAULT_COLOR, DEFAULT_SPEED, defaultDensity, filamentLabel, fmt, stockLevel } from '../domain'
import { EmptyState, PageHeader, useDialogs } from '../components/ui'
import { AutoField } from '../components/fields'
import { useStore } from '../store'
import { NewPrinterDialog, RecordEditor, recordTotals, Swatch } from './Records'

type TabKey = 'history' | 'printers' | 'filaments'

export function LedgerView() {
  const { t } = useTranslation()
  const { lib } = useStore()
  const [tab, setTab] = useState<TabKey>(() => (localStorage.getItem('ledger.tab') as TabKey) || 'history')
  const select = (k: TabKey) => { setTab(k); localStorage.setItem('ledger.tab', k) }
  const low = lib.snap.filaments.filter((f) => stockLevel(f) === 'low').length
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title={t('nav.ledger')}>
        <Tabs value={tab} onChange={(_, v) => select(v)} sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, py: 0 } }}>
          <Tab value="history" label={`${t('ledger.history')} ${lib.snap.records.length || ''}`} />
          <Tab value="printers" label={`${t('ledger.printers')} ${lib.snap.printers.length || ''}`} />
          <Tab value="filaments" label={<span>{t('library.stats.filament')} {lib.snap.filaments.length || ''}{low > 0 && <Box component="span" sx={{ color: 'warning.main', ml: 0.5 }}>●</Box>}</span>} />
        </Tabs>
      </PageHeader>
      {tab === 'history' ? <History /> : tab === 'printers' ? <Printers /> : <Filaments />}
    </Box>
  )
}

// ---------- 履歴 ----------

function History() {
  const { t } = useTranslation()
  const { lib, run, openModel } = useStore()
  const dialogs = useDialogs()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ record: PrintRecord | null } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; record: PrintRecord } | null>(null)
  const printer = (id: number | null) => (id != null ? lib.snap.printers.find((p) => p.id === id) : undefined)
  const filament = (id: number | null) => (id != null ? lib.snap.filaments.find((f) => f.id === id) : undefined)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return lib.snap.records
    return lib.snap.records.filter((r) => [
      r.modelId != null ? lib.model(r.modelId)?.name : '', printer(r.printerId)?.name, filament(r.filamentId) && filamentLabel(filament(r.filamentId)!), r.note,
    ].some((s) => s?.toLowerCase().includes(q)))
  }, [lib, query])
  const totals = recordTotals(rows)

  const remove = async (r: PrintRecord) => {
    const ok = await dialogs.confirm({ title: t('ledger.deleteRecordTitle'), message: r.filamentId != null && r.grams ? t('ledger.deleteRecordRestore', { amount: fmt.weight(r.grams) }) : undefined, ok: t('common.delete'), destructive: true })
    if (ok) await run(() => api.deleteRecords([r.id]))
  }

  const columns: GridColDef<PrintRecord>[] = [
    { field: 'date', headerName: t('ledger.col.date'), width: 160, valueFormatter: (v: number) => fmt.dateTime(v) },
    {
      field: 'succeeded', headerName: t('ledger.col.result'), width: 64, align: 'center', headerAlign: 'center',
      renderCell: ({ value }) => (value ? <CheckCircleOutline fontSize="small" color="success" sx={{ verticalAlign: 'middle' }} /> : <HighlightOff fontSize="small" color="error" sx={{ verticalAlign: 'middle' }} />),
    },
    {
      field: 'model', headerName: t('gcode.col.model'), flex: 1.5, minWidth: 160,
      valueGetter: (_, r) => (r.modelId != null ? lib.model(r.modelId)?.name ?? '' : ''),
      renderCell: ({ row, value }) => row.modelId != null && value
        ? <Link component="button" variant="body2" underline="hover" onClick={() => openModel(row.modelId)} sx={{ textAlign: 'left' }}>{value}</Link>
        : <Typography variant="body2" color="text.disabled" sx={{ lineHeight: 'inherit' }}>—</Typography>,
    },
    { field: 'printer', headerName: t('ledger.col.printer'), flex: 1, minWidth: 110, valueGetter: (_, r) => printer(r.printerId)?.name ?? '—' },
    {
      field: 'filament', headerName: t('library.stats.filament'), flex: 1, minWidth: 130,
      valueGetter: (_, r) => { const f = filament(r.filamentId); return f ? filamentLabel(f) : '—' },
      renderCell: ({ row, value }) => { const f = filament(row.filamentId); return <>{f && <Swatch hex={f.colorHex} />}{value}</> },
    },
    { field: 'seconds', headerName: t('ledger.col.time'), width: 90, valueGetter: (v: number | null) => v ?? -1, renderCell: ({ row }) => (row.seconds ? fmt.shortDuration(row.seconds) : '—') },
    { field: 'grams', headerName: t('ledger.col.used'), width: 90, valueGetter: (v: number | null) => v ?? -1, renderCell: ({ row }) => (row.grams != null ? fmt.weight(row.grams) : '—') },
    { field: 'note', headerName: t('gcode.col.note'), flex: 1.2, minWidth: 120 },
  ]

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={3} sx={{ px: 3, py: 1.5, borderBottom: 1, borderColor: 'divider', flexWrap: 'wrap', rowGap: 1 }}>
        {([[String(totals.count), t('ledger.prints')], [fmt.percent(totals.success, totals.count), t('ledger.successRate')], [totals.seconds ? fmt.hours(totals.seconds) : '—', t('ledger.totalTime')], [totals.grams ? fmt.roundedWeight(totals.grams) : '—', t('ledger.col.used')]] as const).map(([v, l]) => (
          <Box key={l}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>
            <Typography variant="caption" color="text.secondary">{l}</Typography>
          </Box>
        ))}
        <MonthlyChart records={lib.snap.records} />
        <Box sx={{ flex: 1 }} />
        <TextField size="small" placeholder={t('ledger.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} sx={{ width: 220 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchOutlined fontSize="small" /></InputAdornment> }} />
        <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setEditing({ record: null })}>{t('ledger.logPrint')}</Button>
      </Stack>
      {lib.snap.records.length === 0 ? (
        <EmptyState icon={<MenuBookOutlined fontSize="inherit" />} title={t('ledger.emptyTitle')}>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>{t('ledger.emptyHint')}</Typography>
        </EmptyState>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0 }}>
          <DataGrid rows={rows} columns={columns} density="compact" disableColumnMenu hideFooter={rows.length <= 100}
            initialState={{ sorting: { sortModel: [{ field: 'date', sort: 'desc' }] } }}
            onRowDoubleClick={(p) => setEditing({ record: p.row })}
            slotProps={{
              row: {
                onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
                  e.preventDefault()
                  const r = lib.snap.records.find((x) => x.id === Number(e.currentTarget.dataset.id))
                  if (r) setMenu({ x: e.clientX, y: e.clientY, record: r })
                },
              },
            }}
            sx={{ border: 0, '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within': { outline: 'none' } }} />
        </Box>
      )}
      <Menu open={!!menu} onClose={() => setMenu(null)} anchorReference="anchorPosition" anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}>
        <MenuItem onClick={() => { setEditing({ record: menu!.record }); setMenu(null) }}>{t('ledger.editEllipsis')}</MenuItem>
        {menu?.record.modelId != null && <MenuItem onClick={() => { const id = menu.record.modelId; setMenu(null); openModel(id) }}>{t('file.openModel')}</MenuItem>}
        <Divider />
        <MenuItem sx={{ color: 'error.main' }} onClick={() => { const r = menu!.record; setMenu(null); void remove(r) }}>{t('common.deleteEllipsis')}</MenuItem>
      </Menu>
      <RecordEditor open={!!editing} model={editing?.record?.modelId != null ? lib.model(editing.record.modelId) ?? null : null} record={editing?.record ?? null} onClose={() => setEditing(null)} />
    </Box>
  )
}

/** 直近 6 か月の印刷数（成功・失敗の積み上げ）。 */
function MonthlyChart({ records }: { records: PrintRecord[] }) {
  const { t } = useTranslation()
  const months = useMemo(() => {
    const now = new Date()
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1)
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime()
      const inMonth = records.filter((r) => r.date >= d.getTime() && r.date < end)
      return { label: d.toLocaleDateString(locale(), { month: 'short' }), ok: inMonth.filter((r) => r.succeeded).length, ng: inMonth.filter((r) => !r.succeeded).length }
    })
  }, [records])
  const max = Math.max(1, ...months.map((m) => m.ok + m.ng))
  if (!records.length) return null
  return (
    <Stack direction="row" spacing={0.75} alignItems="flex-end" sx={{ height: 44, pl: 1 }}>
      {months.map((m) => (
        <Tooltip key={m.label} title={t('ledger.monthTooltip', { month: m.label, ok: m.ok, ng: m.ng })}>
          <Stack alignItems="center" sx={{ width: 22 }}>
            <Stack justifyContent="flex-end" sx={{ height: 30, width: 12 }}>
              {m.ng > 0 && <Box sx={{ height: (m.ng / max) * 30, bgcolor: 'error.light', borderRadius: '2px 2px 0 0' }} />}
              <Box sx={{ height: Math.max(m.ok ? 2 : 1, (m.ok / max) * 30), bgcolor: m.ok ? 'primary.main' : 'divider', borderRadius: m.ng ? 0 : '2px 2px 0 0' }} />
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10, lineHeight: 1.4 }}>{m.label}</Typography>
          </Stack>
        </Tooltip>
      ))}
    </Stack>
  )
}

// ---------- プリンター ----------

function Printers() {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const dialogs = useDialogs()
  const [adding, setAdding] = useState(false)
  const save = (p: Printer, fields: Record<string, string | number>) => run(() => api.updateRow('printers', p.id, fields))
  const remove = async (p: Printer) => {
    const ok = await dialogs.confirm({ title: t('ledger.deletePrinterTitle', { name: p.name }), message: t('ledger.deletePrinterMessage'), ok: t('common.delete'), destructive: true })
    if (ok) await run(() => api.deleteRows('printers', [p.id]))
  }
  return (
    <Box sx={{ flex: 1, overflowY: 'auto', p: 3 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{t('ledger.speedHint')}</Typography>
        <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setAdding(true)}>{t('ledger.addPrinter')}</Button>
      </Stack>
      {lib.snap.printers.length === 0 ? (
        <EmptyState title={t('ledger.noPrinters')}><Typography variant="body2">{t('ledger.noPrintersHint')}</Typography></EmptyState>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 2 }}>
          {lib.snap.printers.map((p) => {
            const pt = recordTotals(lib.snap.records.filter((r) => r.printerId === p.id))
            return (
              <Paper key={p.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <AutoField variant="standard" value={p.name} onSave={(v) => save(p, { name: v.trim() || t('ledger.printer') })} sx={{ flex: 1, '& input': { fontWeight: 600, fontSize: 16 } }} />
                  <Tooltip title={t('common.delete')}><IconButton size="small" onClick={() => remove(p)}><DeleteOutline fontSize="small" /></IconButton></Tooltip>
                </Stack>
                <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
                  <AutoField size="small" label={t('detail.settings.nozzle')} value={p.nozzle} onSave={(v) => save(p, { nozzle: v })} sx={{ flex: 1 }} />
                  <AutoField size="small" label={t('ledger.volumetricSpeed')} type="number" value={String(p.volumetricSpeed)} onSave={(v) => save(p, { volumetricSpeed: parseFloat(v) > 0 ? parseFloat(v) : DEFAULT_SPEED })}
                    InputProps={{ endAdornment: <InputAdornment position="end">mm³/s</InputAdornment> }} sx={{ flex: 1 }} />
                </Stack>
                <AutoField size="small" fullWidth label={t('detail.notes')} value={p.notes} onSave={(v) => save(p, { notes: v })} sx={{ mt: 1.5 }} />
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
                  {pt.count ? [t('ledger.printerStats', { count: pt.count, rate: fmt.percent(pt.success, pt.count) }), pt.seconds ? fmt.hours(pt.seconds) : ''].filter(Boolean).join(' · ') : t('ledger.noRecordsYet')}
                </Typography>
              </Paper>
            )
          })}
        </Box>
      )}
      <NewPrinterDialog open={adding} onClose={() => setAdding(false)} />
    </Box>
  )
}

// ---------- フィラメント ----------

function Filaments() {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const [hideEmpty, setHideEmpty] = useState(() => localStorage.getItem('ledger.hideEmpty') === '1')
  const list = lib.snap.filaments.filter((f) => !hideEmpty || f.remainingGrams > 0)
  const stock = lib.snap.filaments.filter((f) => f.remainingGrams > 0)
  const total = stock.reduce((s, f) => s + f.remainingGrams, 0)
  const add = () => run(() => api.insertRow('filaments', { material: 'PLA', colorHex: DEFAULT_COLOR, spoolGrams: 1000, remainingGrams: 1000, density: defaultDensity('PLA').density }))
  return (
    <Box sx={{ flex: 1, overflowY: 'auto', p: 3 }}>
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {t('ledger.stockSummary', { count: stock.length, total: fmt.roundedWeight(total) })}
        </Typography>
        <FormControlLabel control={<Switch size="small" checked={hideEmpty} onChange={(e) => { setHideEmpty(e.target.checked); localStorage.setItem('ledger.hideEmpty', e.target.checked ? '1' : '0') }} />} label={t('ledger.hideEmpty')} />
        <Button variant="contained" startIcon={<AddOutlined />} onClick={add}>{t('ledger.addFilament')}</Button>
      </Stack>
      {lib.snap.filaments.length === 0 ? (
        <EmptyState title={t('ledger.noFilaments')}><Typography variant="body2">{t('ledger.noFilamentsHint')}</Typography></EmptyState>
      ) : (
        <Stack spacing={1.5}>{list.map((f) => <FilamentRow key={f.id} f={f} />)}</Stack>
      )}
    </Box>
  )
}

function FilamentRow({ f }: { f: Filament }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const dialogs = useDialogs()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const save = (fields: Record<string, string | number>) => run(() => api.updateRow('filaments', f.id, fields))
  const level = stockLevel(f)
  const ratio = f.spoolGrams > 0 ? Math.max(0, Math.min(1, f.remainingGrams / f.spoolGrams)) : 0
  const used = lib.snap.records.filter((r) => r.filamentId === f.id).length
  const num = (v: string, fallback: number) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : fallback }
  const action = (a: 'empty' | 'refill' | 'duplicate') => { setMenu(null); void run(() => api.filamentAction(f.id, a)) }
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, opacity: level === 'empty' ? 0.6 : 1 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap>
        <Tooltip title={t('preview.color')}>
          <Box component="label" sx={{ width: 32, height: 32, borderRadius: '50%', bgcolor: f.colorHex, border: 1, borderColor: 'divider', cursor: 'pointer', flexShrink: 0, position: 'relative' }}>
            <input type="color" value={f.colorHex} onChange={(e) => save({ colorHex: e.target.value.toUpperCase() })} style={{ opacity: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'pointer' }} />
          </Box>
        </Tooltip>
        <AutoField size="small" label={t('ledger.brand')} value={f.brand} onSave={(v) => save({ brand: v })} sx={{ width: 130 }} />
        <AutoField size="small" label={t('detail.settings.material')} value={f.material} onSave={(v) => save({ material: v })} sx={{ width: 90 }} />
        <AutoField size="small" label={t('ledger.colorName')} value={f.colorName} onSave={(v) => save({ colorName: v })} sx={{ width: 110 }} />
        <AutoField size="small" label={t('ledger.remaining')} type="number" value={String(Math.round(f.remainingGrams * 10) / 10)} onSave={(v) => save({ remainingGrams: num(v, f.remainingGrams) })}
          InputProps={{ endAdornment: <InputAdornment position="end">g</InputAdornment> }} sx={{ width: 110 }} />
        <AutoField size="small" label={t('ledger.spool')} type="number" value={String(f.spoolGrams)} onSave={(v) => save({ spoolGrams: num(v, f.spoolGrams) })}
          InputProps={{ endAdornment: <InputAdornment position="end">g</InputAdornment> }} sx={{ width: 110 }} />
        <AutoField size="small" label={t('ledger.density')} type="number" value={String(f.density)} onSave={(v) => save({ density: num(v, f.density) || defaultDensity(f.material).density })}
          InputProps={{ endAdornment: <InputAdornment position="end">g/cm³</InputAdornment> }} sx={{ width: 120 }} />
        <Box sx={{ flex: 1, minWidth: 140 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <LinearProgress variant="determinate" value={ratio * 100} color={level === 'ok' ? 'primary' : level === 'low' ? 'warning' : 'inherit'} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
            <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', width: 36, textAlign: 'right' }}>{Math.round(ratio * 100)}%</Typography>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
            {level === 'low' && <Chip size="small" color="warning" label={t('ledger.low')} sx={{ height: 18, fontSize: 11 }} />}
            {level === 'empty' && <Chip size="small" label={t('ledger.empty')} sx={{ height: 18, fontSize: 11 }} />}
            {used > 0 && <Typography variant="caption" color="text.secondary">{t('ledger.usedCount', { count: used })}</Typography>}
          </Stack>
        </Box>
        <IconButton size="small" onClick={(e) => setMenu(e.currentTarget)}><MoreHoriz fontSize="small" /></IconButton>
      </Stack>
      <AutoField variant="standard" fullWidth placeholder={t('ledger.filamentNotePlaceholder')} value={f.notes} onSave={(v) => save({ notes: v })} sx={{ mt: 1, '& input': { fontSize: 12 } }} InputProps={{ disableUnderline: !f.notes }} />
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => action('refill')}>{t('ledger.refill')}</MenuItem>
        <MenuItem onClick={() => action('duplicate')}>{t('ledger.duplicate')}</MenuItem>
        <MenuItem onClick={() => action('empty')} disabled={f.remainingGrams <= 0}>{t('ledger.markEmpty')}</MenuItem>
        <Divider />
        <MenuItem sx={{ color: 'error.main' }} onClick={async () => {
          setMenu(null)
          const ok = await dialogs.confirm({ title: t('actions.deleteModelTitle', { name: filamentLabel(f) }), message: t('ledger.deleteFilamentMessage'), ok: t('common.delete'), destructive: true })
          if (ok) await run(() => api.deleteRows('filaments', [f.id]))
        }}>{t('common.deleteEllipsis')}</MenuItem>
      </Menu>
    </Paper>
  )
}
