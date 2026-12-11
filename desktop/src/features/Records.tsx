// 印刷記録の入力ダイアログ、モデル詳細の「印刷ログ」「見積もり」欄、プリンター追加ダイアログ。
import { useEffect, useMemo, useState } from 'react'
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, InputAdornment, Link, ListSubheader,
  Menu, MenuItem, Stack, Switch, TextField, Tooltip, Typography,
} from '@mui/material'
import AddOutlined from '@mui/icons-material/AddOutlined'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import EditOutlined from '@mui/icons-material/EditOutlined'
import HistoryOutlined from '@mui/icons-material/HistoryOutlined'
import PrintOutlined from '@mui/icons-material/PrintOutlined'
import ViewInArOutlined from '@mui/icons-material/ViewInArOutlined'
import { useTranslation } from 'react-i18next'
import { api, type Filament, type LibFile, type Model, type PrintRecord } from '../api'
import {
  canMeasure, DEFAULT_SPEED, defaultDensity, estimateFactor, estimateGrams, estimateSeconds, filamentGrams, filamentLabel, fmt,
  PRINTER_TEMPLATES, printSeconds, templateFields,
} from '../domain'
import { Section, useDialogs } from '../components/ui'
import { useLib, useStore } from '../store'
import { useMeshStats } from './shared'

// ---------- 入力ダイアログ ----------

const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

export function RecordEditor({ open, model, record, onClose }: { open: boolean; model: Model | null; record: PrintRecord | null; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const gcodes = model ? lib.files(model.id).filter((f) => f.kind === 'gcode') : []
  const [date, setDate] = useState(Date.now())
  const [gcodeId, setGcodeId] = useState<number | ''>('')
  const [printerId, setPrinterId] = useState<number | ''>('')
  const [filamentId, setFilamentId] = useState<number | ''>('')
  const [hours, setHours] = useState('')
  const [minutes, setMinutes] = useState('')
  const [grams, setGrams] = useState('')
  const [succeeded, setSucceeded] = useState(true)
  const [note, setNote] = useState('')

  const prefill = (f: LibFile | undefined) => {
    if (!f) return
    const s = printSeconds(f.printTime)
    if (s > 0) { setHours(String(Math.floor(s / 3600))); setMinutes(String(Math.floor((s % 3600) / 60))) }
    const g = filamentGrams(f.filament)
    if (g > 0) setGrams(String(g))
  }

  // 開いたときに初期値を入れる。新規なら直近の記録・最新の G-Code から
  useEffect(() => {
    if (!open) return
    if (record) {
      setDate(record.date)
      setGcodeId(record.gcodeId ?? '')
      setPrinterId(record.printerId ?? '')
      setFilamentId(record.filamentId ?? '')
      setHours(record.seconds ? String(Math.floor(record.seconds / 3600)) : '')
      setMinutes(record.seconds ? String(Math.floor((record.seconds % 3600) / 60)) : '')
      setGrams(record.grams != null ? String(record.grams) : '')
      setSucceeded(record.succeeded)
      setNote(record.note)
      return
    }
    const last = model ? [...lib.records(model.id)].sort((a, b) => b.date - a.date)[0] : undefined
    setDate(Date.now())
    setPrinterId(last?.printerId ?? (lib.snap.printers.length === 1 ? lib.snap.printers[0].id : ''))
    setFilamentId(last?.filamentId ?? (lib.snap.filaments.length === 1 ? lib.snap.filaments[0].id : ''))
    setHours(''); setMinutes(''); setGrams(''); setSucceeded(true); setNote('')
    const latest = gcodes[gcodes.length - 1]
    setGcodeId(latest?.id ?? '')
    prefill(latest)
  }, [open])

  const filament = lib.snap.filaments.find((f) => f.id === filamentId)
  const g = parseFloat(grams) || 0
  // 編集のときは元の消費分を戻してから引く
  const before = filament ? filament.remainingGrams + (record && record.filamentId === filament.id ? record.grams ?? 0 : 0) : 0

  const save = async () => {
    const seconds = Math.max(0, parseInt(hours) || 0) * 3600 + Math.max(0, parseInt(minutes) || 0) * 60
    const ok = await run(() => api.saveRecord({
      id: record?.id ?? null,
      modelId: record?.modelId ?? model?.id ?? null,
      date,
      gcodeId: gcodeId === '' ? null : gcodeId,
      printerId: printerId === '' ? null : printerId,
      filamentId: filamentId === '' ? null : filamentId,
      grams: g > 0 ? g : null,
      seconds: seconds > 0 ? seconds : null,
      succeeded,
      note,
    }))
    if (ok != null) onClose()
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        {record ? t('records.editTitle') : t('ledger.logPrint')}
        {model && <Typography variant="body2" color="text.secondary">{model.name}</Typography>}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {model && (
            <TextField select size="small" label="G-Code" value={gcodeId} onChange={(e) => {
              const v = e.target.value === '' ? '' : Number(e.target.value)
              setGcodeId(v)
              prefill(gcodes.find((f) => f.id === v))
            }}>
              <MenuItem value="">{t('records.notSet')}</MenuItem>
              {gcodes.map((f) => <MenuItem key={f.id} value={f.id}>{f.fileName}{f.printTime ? t('records.paren', { value: f.printTime }) : ''}</MenuItem>)}
            </TextField>
          )}
          <Stack direction="row" spacing={2} alignItems="center">
            <TextField size="small" type="datetime-local" label={t('ledger.col.date')} value={toLocalInput(date)} onChange={(e) => e.target.value && setDate(new Date(e.target.value).getTime())} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            <FormControlLabel control={<Switch checked={succeeded} onChange={(e) => setSucceeded(e.target.checked)} />} label={t('records.succeeded')} />
          </Stack>
          <Stack direction="row" spacing={2}>
            <TextField select size="small" label={t('ledger.col.printer')} value={printerId} onChange={(e) => setPrinterId(e.target.value === '' ? '' : Number(e.target.value))} sx={{ flex: 1 }}>
              <MenuItem value="">{t('records.notSet')}</MenuItem>
              {lib.snap.printers.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
            <TextField select size="small" label={t('library.stats.filament')} value={filamentId} onChange={(e) => setFilamentId(e.target.value === '' ? '' : Number(e.target.value))} sx={{ flex: 1 }}>
              <MenuItem value="">{t('records.notSet')}</MenuItem>
              {lib.snap.filaments.map((f) => (
                <MenuItem key={f.id} value={f.id}>
                  <Swatch hex={f.colorHex} />{filamentLabel(f)}{t('records.remainingParen', { amount: fmt.weight(Math.max(0, f.remainingGrams)) })}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          {!lib.snap.printers.length && !lib.snap.filaments.length && (
            <Typography variant="caption" color="text.secondary">{t('records.registerHint')}</Typography>
          )}
          <Stack direction="row" spacing={2} alignItems="center">
            <TextField size="small" type="number" label={t('ledger.col.time')} value={hours} onChange={(e) => setHours(e.target.value)} inputProps={{ min: 0 }} sx={{ width: 110 }}
              InputProps={{ endAdornment: <InputAdornment position="end">{t('records.hoursUnit')}</InputAdornment> }} />
            <TextField size="small" type="number" label={t('records.minutes')} value={minutes} onChange={(e) => setMinutes(e.target.value)} inputProps={{ min: 0, max: 59 }} sx={{ width: 100 }}
              InputProps={{ endAdornment: <InputAdornment position="end">{t('records.minutesUnit')}</InputAdornment> }} />
            <TextField size="small" type="number" label={t('ledger.col.used')} value={grams} placeholder="—" onChange={(e) => setGrams(e.target.value)} inputProps={{ min: 0, step: 0.1 }} sx={{ width: 130 }}
              InputProps={{ endAdornment: <InputAdornment position="end">g</InputAdornment> }} />
            {filament && (
              <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {t('records.remainingChange', { before: fmt.weight(Math.max(0, before)), after: fmt.weight(Math.max(0, before - g)) })}
              </Typography>
            )}
          </Stack>
          <TextField size="small" label={t('detail.notes')} placeholder={t('records.notePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="contained" onClick={save}>{record ? t('common.save') : t('records.log')}</Button>
      </DialogActions>
    </Dialog>
  )
}

export const Swatch = ({ hex, size = 12 }: { hex: string; size?: number }) => (
  <Box component="span" sx={{ display: 'inline-block', width: size, height: size, borderRadius: '50%', bgcolor: hex, border: 1, borderColor: 'divider', mr: 1, verticalAlign: 'middle', flexShrink: 0 }} />
)

export const recordTotals = (records: PrintRecord[]) => ({
  count: records.length,
  success: records.filter((r) => r.succeeded).length,
  seconds: records.reduce((s, r) => s + (r.seconds ?? 0), 0),
  grams: records.reduce((s, r) => s + (r.grams ?? 0), 0),
})

// ---------- 印刷ログ（モデル詳細） ----------

export function PrintLogSection({ model }: { model: Model }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const dialogs = useDialogs()
  const [editing, setEditing] = useState<{ record: PrintRecord | null } | null>(null)
  const records = [...lib.records(model.id)].sort((a, b) => b.date - a.date)
  // 記録機能より前に「印刷済み」にしたモデル
  const legacy = records.length === 0 && lib.status(model) === 'printed' && model.printedAt ? model.printedAt : null
  const totals = recordTotals(records)

  const convertLegacy = (date: number) => {
    // G-Code が 1 つだけなら使ったのはそれとみなす
    const g = lib.files(model.id).filter((f) => f.kind === 'gcode')
    const only = g.length === 1 ? g[0] : null
    const s = only ? printSeconds(only.printTime) : 0, gr = only ? filamentGrams(only.filament) : 0
    void run(() => api.saveRecord({ id: null, modelId: model.id, date, gcodeId: only?.id ?? null, printerId: null, filamentId: null, grams: gr || null, seconds: s || null, succeeded: true, note: '' }))
  }

  return (
    <Section title={t('records.printLog')} action={<Button size="small" startIcon={<AddOutlined />} onClick={() => setEditing({ record: null })}>{t('ledger.logPrint')}</Button>}>
      {records.length > 0 && (
        <Stack direction="row" spacing={2} sx={{ color: 'text.secondary', mb: 1, fontSize: 13 }}>
          <span>{t('records.printCount', { count: totals.count })}</span>
          {totals.count > totals.success && <Box component="span" sx={{ color: 'error.main' }}>{t('records.failedCount', { count: totals.count - totals.success })}</Box>}
          {totals.seconds > 0 && <span>{fmt.duration(totals.seconds)}</span>}
          {totals.grams > 0 && <span>{fmt.weight(totals.grams)}</span>}
        </Stack>
      )}
      {legacy && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ color: 'text.secondary', py: 0.5 }}>
          <HistoryOutlined fontSize="small" />
          <Typography variant="body2">{t('records.legacy', { date: fmt.date(legacy) })}</Typography>
          <Box sx={{ flex: 1 }} />
          <Tooltip title={t('records.convertTooltip')}><Button size="small" onClick={() => convertLegacy(legacy)}>{t('records.convert')}</Button></Tooltip>
        </Stack>
      )}
      {records.map((r) => (
        <RecordRow key={r.id} record={r} onEdit={() => setEditing({ record: r })} onDelete={async () => {
          if (await dialogs.confirm({ title: t('ledger.deleteRecordTitle'), message: t('records.deleteRestore'), ok: t('common.delete'), destructive: true })) await run(() => api.deleteRecords([r.id]))
        }} />
      ))}
      {records.length === 0 && !legacy && <Typography variant="body2" color="text.secondary">{t('ledger.noRecordsYet')}</Typography>}
      <RecordEditor open={!!editing} model={model} record={editing?.record ?? null} onClose={() => setEditing(null)} />
    </Section>
  )
}

function RecordRow({ record, onEdit, onDelete }: { record: PrintRecord; onEdit: () => void; onDelete: () => void }) {
  const { t } = useTranslation()
  const lib = useLib()
  const printer = lib.snap.printers.find((p) => p.id === record.printerId)
  const filament = lib.snap.filaments.find((f) => f.id === record.filamentId)
  const gcode = record.gcodeId != null ? lib.file(record.gcodeId) : undefined
  return (
    <Stack direction="row" alignItems="flex-start" spacing={1.5} sx={{ py: 1, borderTop: 1, borderColor: 'divider', '&:hover .acts': { opacity: 1 } }} onDoubleClick={onEdit}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmt.dateTime(record.date)}</Typography>
          {!record.succeeded && <Chip label={t('records.failed')} size="small" color="error" sx={{ height: 18 }} />}
        </Stack>
        <Typography variant="caption" color="text.secondary" component="div" noWrap>
          {[printer?.name, gcode?.fileName].filter(Boolean).join(' · ')}
          {filament && <><Swatch hex={filament.colorHex} size={9} />{filamentLabel(filament)}</>}
        </Typography>
        {record.note && <Typography variant="caption" color="text.secondary" component="div">{record.note}</Typography>}
      </Box>
      <Box sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>
        <div>{record.seconds ? fmt.duration(record.seconds) : '—'}</div>
        <Box sx={{ color: 'text.secondary' }}>{record.grams != null ? fmt.weight(record.grams) : '—'}</Box>
      </Box>
      <Stack direction="row" className="acts" sx={{ opacity: 0, transition: 'opacity 120ms' }}>
        <IconButton size="small" onClick={onEdit}><EditOutlined fontSize="small" /></IconButton>
        <IconButton size="small" onClick={onDelete}><DeleteOutline fontSize="small" /></IconButton>
      </Stack>
    </Stack>
  )
}

// ---------- 見積もり ----------

function densityFor(material: string, filaments: Filament[]) {
  const m = material.trim()
  const match = m ? filaments.find((f) => f.material && m.toLowerCase().includes(f.material.toLowerCase())) : undefined
  if (match) return { density: match.density, source: match.material }
  const g = defaultDensity(m)
  return { density: g.density, source: g.material }
}

export function EstimateSection({ model }: { model: Model }) {
  const { t } = useTranslation()
  const lib = useLib()
  const [addPrinter, setAddPrinter] = useState(false)
  const files = lib.files(model.id).filter((f) => f.kind === 'model' && canMeasure(f.fileName))
  const stats = useMeshStats(files.map((f) => f.path))
  const fill = estimateFactor(model.infill, model.perimeters)
  const density = densityFor(model.material, lib.snap.filaments)
  if (!files.length) return null
  const computing = files.some((f) => !stats.has(f.path))
  const volumes = files.map((f) => stats.get(f.path)?.volume).filter((v): v is number => v != null && v > 0)
  const total = volumes.length ? volumes.reduce((a, b) => a + b, 0) : null
  const grams = (v: number) => t('estimate.about', { value: fmt.weight(estimateGrams(v, fill.factor, density.density)) })
  const time = (speed: number) => (total && speed > 0 ? t('estimate.about', { value: fmt.duration(estimateSeconds(total, fill.factor, speed)) }) : computing ? t('estimate.computing') : '—')
  const printers = lib.snap.printers

  return (
    <Section title={<>{t('estimate.title')} <Chip label={t('estimate.rough')} size="small" sx={{ height: 18, ml: 0.5, fontSize: 11 }} /></>}>
      <Stack spacing={0.75}>
        {files.map((f) => {
          const st = stats.get(f.path)
          return (
            <Row key={f.id} icon={<ViewInArOutlined fontSize="small" />} label={f.fileName}>
              {!stats.has(f.path) ? t('estimate.computing') : st && st.volume > 0 ? (
                <><Box component="span" sx={{ color: 'text.secondary', mr: 1 }}>{(st.volume / 1000).toFixed(1)} cm³</Box>{grams(st.volume)}</>
              ) : <Box component="span" sx={{ color: 'text.disabled' }}>{t('estimate.cannot')}</Box>}
            </Row>
          )
        })}
        {files.length > 1 && total && (
          <Row label={<>{t('estimate.allFiles')}{computing && <Typography variant="caption" color="text.secondary"> {t('estimate.excludingComputing')}</Typography>}</>}>
            <b>{grams(total)}</b>
          </Row>
        )}
        <Box sx={{ borderTop: 1, borderColor: 'divider', my: 0.5 }} />
        {printers.length === 0 ? (
          <Row icon={<PrintOutlined fontSize="small" />} label={<>{t('estimate.standard', { speed: DEFAULT_SPEED })}<br /><Link component="button" variant="caption" onClick={() => setAddPrinter(true)}>{t('estimate.registerPrinter')}</Link></>}>{time(DEFAULT_SPEED)}</Row>
        ) : printers.map((p) => (
          <Row key={p.id} icon={<PrintOutlined fontSize="small" />} label={<>{p.name} <Typography component="span" variant="caption" color="text.secondary">{p.volumetricSpeed} mm³/s</Typography></>}>{time(p.volumetricSpeed)}</Row>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
        {t('estimate.method', { fill: Math.round(fill.factor * 100), perimeters: fill.perimeters, infill: Math.round(fill.infill * 100), density: density.density.toFixed(2), source: density.source })}
      </Typography>
      <NewPrinterDialog open={addPrinter} onClose={() => setAddPrinter(false)} />
    </Section>
  )
}

function Row({ icon, label, children }: { icon?: React.ReactNode; label: React.ReactNode; children: React.ReactNode }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ fontSize: 13 }}>
      {icon && <Box sx={{ color: 'text.secondary', display: 'flex' }}>{icon}</Box>}
      <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
      <Box sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{children}</Box>
    </Stack>
  )
}

// ---------- プリンター追加 ----------

export function NewPrinterDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { run } = useStore()
  const [name, setName] = useState('')
  const [speed, setSpeed] = useState('10')
  const [nozzle, setNozzle] = useState('0.4mm')
  const [notes, setNotes] = useState('')
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const brands = useMemo(() => [...new Set(PRINTER_TEMPLATES.map((t) => t.brand))], [])
  useEffect(() => { if (open) { setName(''); setSpeed('10'); setNozzle('0.4mm'); setNotes('') } }, [open])
  const save = async () => {
    const id = await run(() => api.insertRow('printers', { name: name.trim() || t('ledger.printer'), volumetricSpeed: parseFloat(speed) || DEFAULT_SPEED, nozzle, notes }))
    if (id != null) onClose()
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('ledger.addPrinter')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Button variant="outlined" onClick={(e) => setMenu(e.currentTarget)}>{t('records.pickTemplate')}</Button>
          <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} slotProps={{ paper: { sx: { maxHeight: 420 } } }}>
            {brands.flatMap((b) => [
              <ListSubheader key={b} sx={{ lineHeight: '28px' }}>{b}</ListSubheader>,
              ...PRINTER_TEMPLATES.filter((t) => t.brand === b).map((t) => (
                <MenuItem key={t.model} dense onClick={() => {
                  const f = templateFields(t)
                  setName(f.name); setSpeed(String(f.volumetricSpeed)); setNozzle(f.nozzle); setNotes(f.notes); setMenu(null)
                }}>{t.model}<Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{t.volumetricSpeed} mm³/s</Typography></MenuItem>
              )),
            ])}
          </Menu>
          <TextField size="small" label={t('common.name')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <Stack direction="row" spacing={2}>
            <TextField size="small" label={t('detail.settings.nozzle')} value={nozzle} onChange={(e) => setNozzle(e.target.value)} sx={{ flex: 1 }} />
            <TextField size="small" type="number" label={t('ledger.volumetricSpeed')} value={speed} onChange={(e) => setSpeed(e.target.value)} sx={{ flex: 1 }}
              InputProps={{ endAdornment: <InputAdornment position="end">mm³/s</InputAdornment> }} helperText={t('records.speedHelper')} />
          </Stack>
          <TextField size="small" label={t('detail.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="contained" onClick={save}>{t('common.add')}</Button>
      </DialogActions>
    </Dialog>
  )
}
