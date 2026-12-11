// 複数の画面から呼ぶ操作（タグの付け外し・取り込み・削除・外部アプリ連携など）。
import { open, save } from '@tauri-apps/plugin-dialog'
import { api, type ImportTarget, type LibFile, type Model, type Status, type Tag } from './api'
import { findTag, normalizeTag } from './domain'
import { useDialogs } from './components/ui'
import { useStore } from './store'
import i18n from './i18n'

const t = i18n.t.bind(i18n)

export function useActions() {
  const { lib, run, notify, openModel, setView } = useStore()
  const dialogs = useDialogs()

  /** 名前からタグを探して（無ければ作って）付ける。表記ゆれは既存の表記に寄せる。 */
  const ensureTag = async (name: string): Promise<number | null> => {
    const n = normalizeTag(name)
    if (!n) return null
    const existing = findTag(n, lib.snap.tags, (t) => lib.tagUsage(t.id))
    return existing ? existing.id : api.createTag(n)
  }

  const addTag = (modelIds: number[], name: string) =>
    run(async () => {
      const id = await ensureTag(name)
      if (id != null) await api.attachTag(modelIds, id)
    })

  const removeTag = (modelIds: number[], tag: Tag) => run(() => api.detachTag(modelIds, tag.id))

  /** 名前を変える。別の既存タグと同名（表記ゆれ含む）になるならそちらへ統合する。 */
  const renameTag = async (tag: Tag) => {
    const name = await dialogs.prompt({ title: t('actions.renameTag'), label: t('common.name'), initial: tag.name, ok: t('common.change') })
    const n = name ? normalizeTag(name) : null
    if (!n || n === tag.name) return
    const other = findTag(n, lib.snap.tags.filter((t) => t.id !== tag.id), (t) => lib.tagUsage(t.id))
    if (other && other.name.toLowerCase() === n.toLowerCase()) {
      await run(() => api.mergeTags([tag.id], other.id), t('actions.mergedInto', { name: other.name }))
    } else {
      await run(() => api.renameTag(tag.id, n))
    }
  }

  const mergeTags = (sources: Tag[], target: Tag) =>
    run(() => api.mergeTags(sources.map((s) => s.id), target.id), t('actions.mergedTags', { count: sources.length, name: target.name }))

  const deleteTags = async (tags: Tag[]) => {
    const ok = await dialogs.confirm({
      title: tags.length === 1 ? t('actions.deleteTagTitle', { name: tags[0].name }) : t('actions.deleteTagsTitle', { count: tags.length }),
      message: t('actions.deleteTagsMessage'),
      ok: t('common.delete'),
      destructive: true,
    })
    if (ok) await run(() => api.deleteTags(tags.map((t) => t.id)))
    return ok
  }

  const createModel = async (name = t('domain.newModel')) => {
    const id = await run(() => api.createModel(name))
    if (id != null) openModel(id)
    return id
  }

  const importPaths = async (paths: string[], target: ImportTarget) => {
    if (!paths.length) return
    const r = await run(() => api.importPaths(paths, target))
    if (!r) return
    if (target.kind === 'auto' && r.modelId != null) openModel(r.modelId)
    else if (target.kind === 'auto' && r.modelId == null) { setView({ kind: 'gcode' }); notify(t('actions.addedGcode', { count: r.added }), 'success') }
    else notify(t('actions.addedFiles', { count: r.added }), 'success')
  }

  const pickFiles = async (title: string, defaultPath?: string | null) => {
    const picked = await open({ multiple: true, title, defaultPath: defaultPath ?? undefined })
    return picked == null ? [] : Array.isArray(picked) ? picked : [picked]
  }

  const deleteModels = async (models: Model[]) => {
    const ok = await dialogs.confirm({
      title: models.length === 1 ? t('actions.deleteModelTitle', { name: models[0].name }) : t('actions.deleteModelsTitle', { count: models.length }),
      message: t('actions.deleteModelsMessage'),
      ok: t('common.moveToTrash'),
      destructive: true,
    })
    if (!ok) return false
    await run(() => api.deleteModels(models.map((m) => m.id)))
    openModel(null)
    return true
  }

  const deleteFiles = async (files: LibFile[]) => {
    const ok = await dialogs.confirm({
      title: files.length === 1 ? t('actions.deleteFileTitle', { name: files[0].fileName }) : t('actions.deleteFilesTitle', { count: files.length }),
      ok: t('common.moveToTrash'),
      destructive: true,
    })
    if (ok) await run(() => api.deleteFiles(files.map((f) => f.id)))
    return ok
  }

  /** 「印刷済み」にしたとき、印刷日が無ければ今日にする。 */
  const setStatus = (models: Model[], status: Status) =>
    run(async () => {
      await api.updateModels(models.map((m) => m.id), { status })
      const undated = models.filter((m) => m.printedAt == null).map((m) => m.id)
      if (status === 'printed' && undated.length) await api.updateModels(undated, { printedAt: Date.now() })
    })

  const openFile = (path: string) => run(() => api.openPath(path))
  const reveal = (path: string) => run(() => api.reveal(path))
  const openUrl = (url: string) => run(() => api.openUrl(url))

  /** Flash Studio で書き出した G-Code などを、書き出し先を初期表示したダイアログで選んで取り込む。 */
  const importFromFlashStudio = async (modelId: number) => {
    const st = await api.flashStudioStatus().catch(() => null)
    const paths = await pickFiles(t('actions.pickFlashStudioExport'), st?.exportDir)
    await importPaths(paths, { kind: 'model', modelId })
  }

  const exportCollection = async (id: number) => {
    const c = lib.collection(id)
    if (!c) return
    const dest = await save({ title: t('actions.exportZip'), defaultPath: `${c.name}.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] })
    if (!dest) return
    notify(t('actions.exportingZip'))
    const r = await run(() => api.exportCollection(id, dest))
    if (r) notify(r.missing ? t('actions.exportedWithMissing', { count: r.fileCount, missing: r.missing }) : t('actions.exported', { count: r.fileCount }), 'success')
  }

  return {
    ensureTag, addTag, removeTag, renameTag, mergeTags, deleteTags, createModel, importPaths, pickFiles, deleteModels, deleteFiles,
    setStatus, openFile, reveal, openUrl, importFromFlashStudio, exportCollection,
  }
}
