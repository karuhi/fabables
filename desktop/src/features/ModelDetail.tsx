// モデル詳細。広い画面では左（プレビューとファイル）と右（情報）を別々にスクロールする。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Box, Button, Chip, CircularProgress, Divider, IconButton, InputAdornment, ListItemIcon, Menu, MenuItem, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material'
import AddOutlined from '@mui/icons-material/AddOutlined'
import ArrowBack from '@mui/icons-material/ArrowBack'
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined'
import Check from '@mui/icons-material/Check'
import { useTranslation } from 'react-i18next'
import CloudDownloadOutlined from '@mui/icons-material/CloudDownloadOutlined'
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined'
import DragIndicator from '@mui/icons-material/DragIndicator'
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined'
import ImageOutlined from '@mui/icons-material/ImageOutlined'
import InsertDriveFileOutlined from '@mui/icons-material/InsertDriveFileOutlined'
import IosShareOutlined from '@mui/icons-material/IosShareOutlined'
import LayersOutlined from '@mui/icons-material/LayersOutlined'
import MoreHoriz from '@mui/icons-material/MoreHoriz'
import NoteAddOutlined from '@mui/icons-material/NoteAddOutlined'
import OpenInNew from '@mui/icons-material/OpenInNew'
import PrintOutlined from '@mui/icons-material/PrintOutlined'
import UploadOutlined from '@mui/icons-material/UploadOutlined'
import ViewInArOutlined from '@mui/icons-material/ViewInArOutlined'
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined'
import { api, type FileKind, type LibFile, type Model, type Tag } from '../api'
import { useActions } from '../actions'
import {
  canPreview3D, compareText, findTag, fmt, guessPrintablesId, isImage, isSlicerInput, isSupportedSite, normalizeTag, STATUSES, statusLabel,
} from '../domain'
import { Section, Stars, TagEditor, useDialogs } from '../components/ui'
import { AutoField, TitleField } from '../components/fields'
import { useLib, useStore } from '../store'
import { dragFiles } from '../dragout'
import { ModelPreview } from './ModelPreview'
import { EstimateSection, PrintLogSection } from './Records'
import { copyShareCard, PageImportDialog, VersionsSection } from './DetailParts'
import { collectionPathName, modelFolder } from './shared'

const WIDE = 900

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

export function ModelDetail({ id }: { id: number }) {
  const { t } = useTranslation()
  const { lib, run, openModel, notify } = useStore()
  const actions = useActions()
  const model = lib.model(id)!
  const [ref, width] = useWidth()
  const [share, setShare] = useState<HTMLElement | null>(null)
  const [slicer, setSlicer] = useState<{ installed: boolean; exportDir: string | null } | null>(null)
  useEffect(() => { api.flashStudioStatus().then(setSlicer, () => setSlicer(null)) }, [])

  const files = lib.files(id)
  const save = (fields: Partial<Model>) => run(() => api.updateModels([id], fields))
  const addFiles = async () => actions.importPaths(await actions.pickFiles(t('detail.pickFiles')), { kind: 'model', modelId: id })
  const modelFiles = files.filter((f) => f.kind === 'model')
  const wide = width >= WIDE

  const left = (
    <>
      <PreviewSection model={model} height={wide ? 380 : 300} onPick={addFiles} />
      <FileSection title={t('detail.modelFiles')} kind="model" model={model} onPick={addFiles} slicer={!!slicer?.installed} />
      <FileSection title="G-Code" kind="gcode" model={model} onPick={addFiles} slicer={!!slicer?.installed} />
      {files.some((f) => f.kind === 'image') && <FileSection title={t('detail.images')} kind="image" model={model} onPick={addFiles} slicer={false} />}
      {files.some((f) => f.kind === 'other') && <FileSection title={t('detail.otherFiles')} kind="other" model={model} onPick={addFiles} slicer={false} />}
    </>
  )
  const right = (
    <>
      <HeaderSection model={model} />
      <Section title={t('library.col.status')}>
        <ToggleButtonGroup fullWidth size="small" exclusive value={lib.status(model)} onChange={(_, v) => v && actions.setStatus([model], v)}>
          {STATUSES.map((s) => <ToggleButton key={s.value} value={s.value}>{statusLabel(s.value)}</ToggleButton>)}
        </ToggleButtonGroup>
        <Stack direction="row" alignItems="center" spacing={2} sx={{ mt: 1.5 }}>
          <Typography variant="body2" color="text.secondary" sx={{ width: 56 }}>{t('library.col.rating')}</Typography>
          <Stars size="medium" value={model.rating} onChange={(v) => save({ rating: v })} />
          <Box sx={{ flex: 1 }} />
          {lib.status(model) === 'printed' && (
            <TextField size="small" type="date" label={t('detail.printedOn')} InputLabelProps={{ shrink: true }}
              value={model.printedAt ? new Date(model.printedAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : ''}
              onChange={(e) => e.target.value && save({ printedAt: new Date(`${e.target.value}T12:00`).getTime() })} />
          )}
        </Stack>
      </Section>
      <TagsSection model={model} />
      <CollectionsSection model={model} />
      <Section title={t('detail.recommended')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          {([['nozzle', '0.4mm'], ['layerHeight', '0.2mm'], ['infill', '15%'], ['perimeters', '2'], ['material', 'PLA'], ['supports', t('common.none')]] as const).map(([k, ex]) => (
            <AutoField key={k} label={t(`detail.settings.${k}`)} placeholder={t('detail.example', { value: ex })} InputLabelProps={{ shrink: true }} value={model[k]} onSave={(v) => save({ [k]: v })} />
          ))}
        </Box>
      </Section>
      <EstimateSection model={model} />
      <PrintLogSection model={model} />
      <VersionsSection model={model} />
      <Section title={t('detail.notes')}>
        <AutoField multiline minRows={4} placeholder={t('detail.notesPlaceholder')} value={model.notes} onSave={(v) => save({ notes: v })} />
      </Section>
    </>
  )

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 1, borderBottom: 1, borderColor: 'divider', minHeight: 56 }}>
        <Tooltip title={t('detail.back')}><IconButton onClick={() => openModel(null)}><ArrowBack /></IconButton></Tooltip>
        <Typography variant="subtitle1" noWrap sx={{ flex: 1, fontWeight: 600 }}>{model.name}</Typography>
        <Tooltip title={t('detail.addFilesTooltip')}><Button startIcon={<NoteAddOutlined />} onClick={addFiles}>{t('detail.addFiles')}</Button></Tooltip>
        <Tooltip title={t('file.reveal')}><IconButton onClick={() => actions.reveal(modelFolder(lib.snap.root, model))}><FolderOpenOutlined /></IconButton></Tooltip>
        <Tooltip title={t('detail.share')}><IconButton onClick={(e) => setShare(e.currentTarget)}><IosShareOutlined /></IconButton></Tooltip>
        {slicer?.installed && (
          <>
            <Tooltip title={t('detail.openAllInFlashStudio')}>
              <span><IconButton disabled={!modelFiles.length} onClick={() => run(() => api.flashStudioOpen(modelFiles.filter((f) => isSlicerInput(f.fileName)).map((f) => f.path)))}><LayersOutlined /></IconButton></span>
            </Tooltip>
            <Tooltip title={t('detail.importFromFlashStudio')}><IconButton onClick={() => actions.importFromFlashStudio(id)}><UploadOutlined /></IconButton></Tooltip>
          </>
        )}
      </Stack>
      <Menu anchorEl={share} open={!!share} onClose={() => setShare(null)}>
        <MenuItem onClick={() => {
          setShare(null)
          copyShareCard(lib, model).then(() => notify(t('detail.cardCopied'), 'success'), (e) => notify(t('detail.copyFailed', { detail: String(e) }), 'error'))
        }}>{t('detail.copyCard')}</MenuItem>
        {/^https?:\/\//.test(model.url) && <MenuItem onClick={() => { setShare(null); void navigator.clipboard.writeText(model.url).then(() => notify(t('detail.linkCopied'), 'success')) }}>{t('detail.copyLink')}</MenuItem>}
      </Menu>
      <Box ref={ref} sx={{ flex: 1, minHeight: 0, display: 'flex', overflow: wide ? 'hidden' : 'auto' }}>
        {wide ? (
          <>
            <Stack spacing={2} sx={{ width: Math.min(720, Math.max(400, width * 0.46)), flexShrink: 0, overflowY: 'auto', p: 2, borderRight: 1, borderColor: 'divider' }}>{left}</Stack>
            <Stack spacing={2} sx={{ flex: 1, overflowY: 'auto', p: 2 }}>{right}</Stack>
          </>
        ) : (
          <Stack spacing={2} sx={{ p: 2, width: '100%' }}>
            {right.props.children[0]}
            <PreviewSection model={model} height={300} onPick={addFiles} />
            {right.props.children.slice(1)}
            {left.props.children.slice(1)}
          </Stack>
        )}
      </Box>
    </Box>
  )
}

// ---------- 見出し（名前・作者・URL） ----------

function HeaderSection({ model }: { model: Model }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const actions = useActions()
  const [importing, setImporting] = useState(false)
  const save = (fields: Partial<Model>) => run(() => api.updateModels([model.id], fields))
  const url = model.url.trim()
  // フォルダ名・ファイル名に "名前 - 1234567" の形で残った Printables の ID
  const detected = !url ? [model.folderName, ...lib.files(model.id).map((f) => f.fileName)].map(guessPrintablesId).find(Boolean) : null
  return (
    <Section title="" sx={{ pt: 1 }}>
      <Box sx={{ mt: -2.5 }}>
        <TitleField value={model.name} onSave={(v) => save({ name: v })} />
      </Box>
      <Stack spacing={1.5} sx={{ mt: 1.5 }}>
        <AutoField label={t('library.col.designer')} placeholder={t('detail.designerPlaceholder')} value={model.designer} onSave={(v) => save({ designer: v })} />
        <AutoField label="URL" placeholder={t('detail.urlPlaceholder')} value={model.url} onSave={(v) => save({ url: v.trim() })}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                {!url ? (
                  detected ? (
                    <Tooltip title={t('detail.detectedId', { id: detected })}>
                      <Button size="small" onClick={() => save({ url: `https://www.printables.com/model/${detected}` })}>ID {detected}</Button>
                    </Tooltip>
                  ) : <Tooltip title={t('detail.noUrl')}><WarningAmberOutlined fontSize="small" color="warning" /></Tooltip>
                ) : (
                  <>
                    {/^https?:\/\//.test(url) && <Tooltip title={t('detail.openInBrowser')}><IconButton size="small" onClick={() => actions.openUrl(url)}><OpenInNew fontSize="small" /></IconButton></Tooltip>}
                    {isSupportedSite(url) && <Tooltip title={t('detail.importPage')}><IconButton size="small" onClick={() => setImporting(true)}><CloudDownloadOutlined fontSize="small" /></IconButton></Tooltip>}
                  </>
                )}
              </InputAdornment>
            ),
          }} />
      </Stack>
      <PageImportDialog open={importing} model={model} onClose={() => setImporting(false)} />
    </Section>
  )
}

// ---------- 3D プレビュー ----------

function PreviewSection({ model, height, onPick }: { model: Model; height: number; onPick: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const previewable = lib.files(model.id).filter((f) => f.kind === 'model' && canPreview3D(f.fileName))
  const [name, setName] = useState<string | null>(null)
  const current = previewable.find((f) => f.fileName === name) ?? previewable[0]
  const pending = useRef<number>()
  const [color, setColor] = useState(model.previewColor)
  useEffect(() => setColor(model.previewColor), [model.previewColor])
  // 色を選ぶたびに DB を書かないよう、少し待ってから保存
  const onColor = (hex: string) => {
    setColor(hex)
    clearTimeout(pending.current)
    pending.current = window.setTimeout(() => run(() => api.updateModels([model.id], { previewColor: hex })), 400)
  }
  if (!current) {
    const none = !lib.files(model.id).some((f) => f.kind === 'model')
    return (
      <DropZone height={height} icon={<ViewInArOutlined sx={{ fontSize: 40 }} />} title={none ? t('detail.drop3d') : t('detail.noPreviewable')}
        subtitle={t('detail.drop3dHint')} onClick={onPick} />
    )
  }
  return (
    <Stack spacing={1}>
      <ModelPreview path={current.path} color={color} onColor={onColor} height={height} />
      {previewable.length > 1 && (
        <TextField select size="small" label={t('detail.showing')} value={current.fileName} onChange={(e) => setName(e.target.value)}>
          {previewable.map((f) => <MenuItem key={f.id} value={f.fileName}>{f.fileName}</MenuItem>)}
        </TextField>
      )}
    </Stack>
  )
}

function DropZone({ height, icon, title, subtitle, onClick }: { height?: number; icon: ReactNode; title: string; subtitle?: string; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Stack alignItems="center" justifyContent="center" spacing={0.5} onClick={onClick} sx={{
      height, py: height ? 0 : 3, border: 2, borderStyle: 'dashed', borderColor: 'divider', borderRadius: 2, color: 'text.secondary', cursor: 'pointer',
      '&:hover': { borderColor: 'primary.main', color: 'text.primary' }, textAlign: 'center', px: 2,
    }}>
      {icon}
      <Typography variant="subtitle2">{title}</Typography>
      {subtitle && <Typography variant="caption">{subtitle}</Typography>}
      <Typography variant="caption" color="text.disabled">{t('detail.orClick')}</Typography>
    </Stack>
  )
}

// ---------- ファイル ----------

const KIND_ICON: Record<FileKind, ReactNode> = {
  model: <ViewInArOutlined fontSize="small" />, gcode: <PrintOutlined fontSize="small" />, image: <ImageOutlined fontSize="small" />, other: <InsertDriveFileOutlined fontSize="small" />,
}

function FileSection({ title, kind, model, onPick, slicer }: { title: string; kind: FileKind; model: Model; onPick: () => void; slicer: boolean }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const actions = useActions()
  const files = lib.files(model.id).filter((f) => f.kind === kind).sort((a, b) => compareText(a.fileName, b.fileName))
  const [menu, setMenu] = useState<{ el: HTMLElement; file: LibFile } | null>(null)
  const [moving, setMoving] = useState<LibFile | null>(null)
  const canDrag = kind === 'model' || kind === 'gcode'
  return (
    <Section title={<>{title} <Typography component="span" variant="body2" color="text.disabled">{files.length || ''}</Typography></>}
      action={<Tooltip title={t('detail.addFiles')}><IconButton size="small" onClick={onPick}><AddOutlined fontSize="small" /></IconButton></Tooltip>}>
      {files.length === 0 ? (
        <DropZone icon={KIND_ICON[kind]} title={kind === 'gcode' ? t('detail.dropGcode') : t('detail.dropFiles')} onClick={onPick} />
      ) : (
        <Stack divider={<Divider flexItem />}>
          {files.map((f) => (
            <Box key={f.id} sx={{ py: 0.75 }}>
              <Stack direction="row" alignItems="center" spacing={1}
                draggable={canDrag}
                onDragStart={(e) => { e.preventDefault(); dragFiles([f.path]) }}
                onDoubleClick={() => actions.openFile(f.path)}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ el: e.currentTarget, file: f }) }}
                sx={{ cursor: canDrag ? 'grab' : 'default', '&:hover .grip': { opacity: 1 } }}>
                {canDrag && <DragIndicator className="grip" fontSize="small" sx={{ color: 'text.disabled', opacity: 0, ml: -1, mr: -0.5 }} />}
                <Box sx={{ color: model.thumbnailFileName === f.fileName ? 'primary.main' : 'text.secondary', display: 'flex' }}>{KIND_ICON[kind]}</Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap title={f.fileName}>{f.fileName}</Typography>
                  <Typography variant="caption" color="text.secondary" component="div" noWrap>
                    {[fmt.bytes(f.size), f.printTime && `⏱ ${f.printTime}`, f.filament && `⚖ ${f.filament}`, model.thumbnailFileName === f.fileName && t('detail.thumbnail')].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
                <IconButton size="small" onClick={(e) => setMenu({ el: e.currentTarget, file: f })}><MoreHoriz fontSize="small" /></IconButton>
              </Stack>
              {kind === 'gcode' && (
                <AutoField variant="standard" placeholder={t('detail.fileNotePlaceholder')} value={f.note}
                  onSave={(v) => run(() => api.updateRow('files', f.id, { note: v }))} sx={{ mt: 0.5, '& input': { fontSize: 12 } }} InputProps={{ disableUnderline: !f.note }} />
              )}
            </Box>
          ))}
          {canDrag && <Typography variant="caption" color="text.secondary" sx={{ pt: 1 }}>{t('detail.dragHint')}</Typography>}
        </Stack>
      )}
      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        {menu && [
          <MenuItem key="open" onClick={() => { setMenu(null); void actions.openFile(menu.file.path) }}>{t('file.open')}</MenuItem>,
          slicer && isSlicerInput(menu.file.fileName) && <MenuItem key="fs" onClick={() => { setMenu(null); void run(() => api.flashStudioOpen([menu.file.path])) }}>{t('detail.openInFlashStudio')}</MenuItem>,
          <MenuItem key="reveal" onClick={() => { setMenu(null); void actions.reveal(menu.file.path) }}>{t('file.reveal')}</MenuItem>,
          isImage(menu.file.fileName) && <MenuItem key="thumb" onClick={() => { setMenu(null); void run(() => api.updateModels([model.id], { thumbnailFileName: menu.file.fileName })) }}>{t('detail.setThumbnail')}</MenuItem>,
          <MenuItem key="move" onClick={() => { setMoving(menu.file); setMenu(null) }}>{t('file.moveToModel')}</MenuItem>,
          <Divider key="d" />,
          <MenuItem key="del" sx={{ color: 'error.main' }} onClick={() => { setMenu(null); void actions.deleteFiles([menu.file]) }}>{t('file.trash')}</MenuItem>,
        ]}
      </Menu>
      <MoveFileDialog file={moving} onClose={() => setMoving(null)} />
    </Section>
  )
}

/** ファイルを別のモデル（または作品なし）へ移す。G-Code 画面からも使う。 */
export function MoveFileDialog({ file, onClose }: { file: LibFile | null; onClose: () => void }) {
  const { t } = useTranslation()
  const { lib, run } = useStore()
  const [q, setQ] = useState('')
  const ql = q.trim().toLowerCase()
  const models = lib.snap.models.filter((m) => m.id !== file?.modelId && (!ql || m.name.toLowerCase().includes(ql))).sort((a, b) => compareText(a.name, b.name)).slice(0, 200)
  const move = async (to: number | null) => { if (file) await run(() => api.moveFiles([file.id], to)); onClose() }
  return (
    <Menu open={!!file} onClose={onClose} anchorReference="anchorPosition" anchorPosition={{ top: window.innerHeight / 3, left: window.innerWidth / 2 - 160 }}
      slotProps={{ paper: { sx: { width: 320, maxHeight: 440 } } }} TransitionProps={{ onEnter: () => setQ('') }}>
      <Box sx={{ px: 1.5, pb: 1 }} onKeyDown={(e) => e.stopPropagation()}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('detail.moveTo', { name: file?.fileName ?? '' })}</Typography>
        <TextField autoFocus fullWidth size="small" placeholder={t('detail.searchModel')} value={q} onChange={(e) => setQ(e.target.value)} />
      </Box>
      {file?.kind === 'gcode' && file.modelId != null && <MenuItem onClick={() => move(null)}><ListItemIcon><DescriptionOutlined fontSize="small" /></ListItemIcon>{t('detail.noModelGcodeOnly')}</MenuItem>}
      {models.map((m) => <MenuItem key={m.id} onClick={() => move(m.id)}><Typography noWrap>{m.name}</Typography></MenuItem>)}
    </Menu>
  )
}

// ---------- タグ ----------

function TagsSection({ model }: { model: Model }) {
  const { t } = useTranslation()
  const { lib, setView } = useStore()
  const actions = useActions()
  const tags = lib.tagsOf(model.id)
  return (
    <Section title={t('nav.tags')}>
      <TagEditor tags={tags} onAdd={(n) => actions.addTag([model.id], n)} onRemove={(t: Tag) => actions.removeTag([model.id], t)} onOpen={(t) => setView({ kind: 'tag', id: t.id })} />
      <AITagRow model={model} />
    </Section>
  )
}

/** AI にタグを提案させ、選んだものだけ付ける。 */
function AITagRow({ model }: { model: Model }) {
  const { t } = useTranslation()
  const { lib } = useStore()
  const actions = useActions()
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'done'; tags: { name: string; on: boolean }[] }>({ kind: 'idle' })
  const [available, setAvailable] = useState<boolean | null>(null)
  useEffect(() => { api.aiStatus().then((s) => setAvailable(s.available), () => setAvailable(false)) }, [])
  const exists = (n: string) => !!findTag(n, lib.snap.tags, (t) => lib.tagUsage(t.id))

  const generate = async () => {
    setState({ kind: 'loading' })
    try {
      const raw = await api.aiSuggestTags(aiInput(lib, model))
      setState({ kind: 'done', tags: canonicalSuggestions(lib, model, raw).map((name) => ({ name, on: true })) })
    } catch (e) {
      setState({ kind: 'error', message: String(e) })
    }
  }
  const apply = async () => {
    if (state.kind !== 'done') return
    for (const tag of state.tags.filter((x) => x.on)) await actions.addTag([model.id], tag.name)
    setState({ kind: 'idle' })
  }

  if (available === false) {
    return <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>{t('detail.aiNeedsKey')}</Typography>
  }
  return (
    <Box sx={{ mt: 1.5 }}>
      {state.kind === 'done' ? (
        <Stack spacing={1}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {state.tags.length === 0 && <Typography variant="body2" color="text.secondary">{t('detail.aiNoNewTags')}</Typography>}
            {state.tags.map((tag, i) => (
              <Chip key={tag.name} size="small" icon={tag.on ? <Check /> : undefined} label={<>{tag.name}{!exists(tag.name) && <Box component="span" sx={{ opacity: 0.6, ml: 0.5 }}>{t('detail.newTag')}</Box>}</>}
                color={tag.on ? 'primary' : 'default'} variant={tag.on ? 'filled' : 'outlined'}
                onClick={() => setState({ kind: 'done', tags: state.tags.map((x, j) => (j === i ? { ...x, on: !x.on } : x)) })} />
            ))}
          </Box>
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button size="small" onClick={() => setState({ kind: 'idle' })}>{t('common.cancel')}</Button>
            <Button size="small" variant="contained" disabled={!state.tags.some((x) => x.on)} onClick={apply}>{t('detail.applyTags')}</Button>
          </Stack>
        </Stack>
      ) : (
        <Stack direction="row" alignItems="center" spacing={1}>
          <Button size="small" startIcon={state.kind === 'loading' ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={state.kind === 'loading'} onClick={generate}>
            {state.kind === 'loading' ? t('detail.thinking') : t('detail.suggestTags')}
          </Button>
          {state.kind === 'error' && <Typography variant="caption" color="error">{state.message}</Typography>}
        </Stack>
      )}
    </Box>
  )
}

export function aiInput(lib: ReturnType<typeof useLib>, model: Model) {
  return {
    name: model.name,
    designer: model.designer,
    notes: model.notes.slice(0, 1500),
    material: model.material,
    fileNames: lib.files(model.id).map((f) => f.fileName).slice(0, 30),
    existingTags: lib.tagsOf(model.id).map((t) => t.name),
    vocabulary: lib.tagsByUsage.slice(0, 400).map((t) => t.name),
  }
}

/** 既存の語彙と大文字小文字・表記ゆれ違いなら既存の表記に寄せ、付いているものは除く。 */
export function canonicalSuggestions(lib: ReturnType<typeof useLib>, model: Model, raw: string[]) {
  const seen = new Set(lib.tagsOf(model.id).map((t) => t.name.toLowerCase()))
  const out: string[] = []
  for (const r of raw) {
    const n = normalizeTag(r)
    if (!n || [...n].length > 20) continue
    const name = findTag(n, lib.snap.tags, (t) => lib.tagUsage(t.id))?.name ?? n
    if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); out.push(name) }
  }
  return out.slice(0, 6)
}

// ---------- コレクション ----------

function CollectionsSection({ model }: { model: Model }) {
  const { t } = useTranslation()
  const { lib, run, setView } = useStore()
  const dialogs = useDialogs()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const mine = lib.collectionsOf(model.id)
  const all = lib.snap.collections.map((c) => ({ c, path: collectionPathName(lib, c.id) })).sort((a, b) => compareText(a.path, b.path))
  return (
    <Section title={t('nav.collections')} action={<Button size="small" startIcon={<AddOutlined />} onClick={(e) => setMenu(e.currentTarget)}>{t('common.add')}</Button>}>
      {mine.length === 0 ? <Typography variant="body2" color="text.secondary">{t('detail.inNoCollection')}</Typography> : (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {mine.map((c) => <Chip key={c.id} size="small" label={collectionPathName(lib, c.id)} onClick={() => setView({ kind: 'collection', id: c.id })} onDelete={() => run(() => api.collectionModels(c.id, [model.id], false))} />)}
        </Box>
      )}
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} slotProps={{ paper: { sx: { maxHeight: 400, minWidth: 240 } } }}>
        {all.map(({ c, path }) => {
          const has = mine.some((x) => x.id === c.id)
          return (
            <MenuItem key={c.id} dense onClick={() => { setMenu(null); void run(() => api.collectionModels(c.id, [model.id], !has)) }}>
              <ListItemIcon>{has && <Check fontSize="small" />}</ListItemIcon>{path}
            </MenuItem>
          )
        })}
        {all.length > 0 && <Divider />}
        <MenuItem dense onClick={async () => {
          setMenu(null)
          const name = await dialogs.prompt({ title: t('nav.newCollection'), label: t('common.name'), ok: t('detail.createAndAdd') })
          if (!name) return
          const id = await run(() => api.createCollection(name, null))
          if (id != null) await run(() => api.collectionModels(id, [model.id], true))
        }}><ListItemIcon><AddOutlined fontSize="small" /></ListItemIcon>{t('detail.newCollectionEllipsis')}</MenuItem>
      </Menu>
    </Section>
  )
}
