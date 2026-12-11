// アプリ全体の状態。Rust から snapshot を 1 回読み、引きやすい索引を作って配る。
// 変更はすべて run() を通し、終わったら読み直す（DB が正、画面側で二重に持たない）。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Alert, Snackbar } from '@mui/material'
import { api, type Collection, type LibFile, type Model, type PrintRecord, type Snapshot, type Status, type Tag } from './api'
import { byName, effectiveStatus } from './domain'
import i18n from './i18n'

export type View =
  | { kind: 'library' }
  | { kind: 'gcode' }
  | { kind: 'ledger' }
  | { kind: 'duplicates' }
  | { kind: 'collection'; id: number }
  | { kind: 'tags' }
  | { kind: 'tag'; id: number }

export interface Library {
  snap: Snapshot
  model: (id: number) => Model | undefined
  files: (modelId: number | null) => LibFile[]
  file: (id: number) => LibFile | undefined
  tagsOf: (modelId: number) => Tag[]
  modelsWithTag: (tagId: number) => Model[]
  tagUsage: (tagId: number) => number
  /** 使用数の多い順 */
  tagsByUsage: Tag[]
  status: (m: Model) => Status
  thumbFile: (m: Model) => LibFile | undefined
  records: (modelId: number) => PrintRecord[]
  collection: (id: number) => Collection | undefined
  children: (parentId: number | null) => Collection[]
  collectionPath: (id: number) => Collection[]
  collectionsOf: (modelId: number) => Collection[]
  /** コレクション直下（include なら子孫も）のモデルと、どのコレクション由来か */
  collectionEntries: (id: number, include: boolean) => { model: Model; source: Collection }[]
  variants: (modelId: number) => Model[]
}

function buildLibrary(snap: Snapshot): Library {
  const models = new Map(snap.models.map((m) => [m.id, m]))
  const filesByModel = new Map<number | null, LibFile[]>()
  const filesById = new Map<number, LibFile>()
  for (const f of snap.files) {
    filesById.set(f.id, f)
    const list = filesByModel.get(f.modelId) ?? []
    list.push(f)
    filesByModel.set(f.modelId, list)
  }
  const tags = new Map(snap.tags.map((t) => [t.id, t]))
  const tagsByModel = new Map<number, Tag[]>()
  const modelsByTag = new Map<number, Model[]>()
  for (const [mid, tid] of snap.modelTags) {
    const t = tags.get(tid), m = models.get(mid)
    if (!t || !m) continue
    tagsByModel.set(mid, [...(tagsByModel.get(mid) ?? []), t])
    modelsByTag.set(tid, [...(modelsByTag.get(tid) ?? []), m])
  }
  for (const list of tagsByModel.values()) list.sort(byName)
  const usage = (id: number) => modelsByTag.get(id)?.length ?? 0
  const tagsByUsage = [...snap.tags].sort((a, b) => usage(b.id) - usage(a.id) || byName(a, b))

  const colls = new Map(snap.collections.map((c) => [c.id, c]))
  const childrenOf = new Map<number | null, Collection[]>()
  for (const c of snap.collections) childrenOf.set(c.parentId, [...(childrenOf.get(c.parentId) ?? []), c])
  for (const list of childrenOf.values()) list.sort(byName)
  const modelsInColl = new Map<number, Model[]>()
  const collsOfModel = new Map<number, Collection[]>()
  for (const [cid, mid] of snap.collectionModels) {
    const c = colls.get(cid), m = models.get(mid)
    if (!c || !m) continue
    modelsInColl.set(cid, [...(modelsInColl.get(cid) ?? []), m])
    collsOfModel.set(mid, [...(collsOfModel.get(mid) ?? []), c])
  }
  const recordsByModel = new Map<number, PrintRecord[]>()
  for (const r of snap.records) if (r.modelId != null) recordsByModel.set(r.modelId, [...(recordsByModel.get(r.modelId) ?? []), r])
  const variantsOf = new Map<number, Model[]>()
  for (const m of snap.models) if (m.parentId != null) variantsOf.set(m.parentId, [...(variantsOf.get(m.parentId) ?? []), m])

  const collectionPath = (id: number) => {
    const path: Collection[] = []
    let c = colls.get(id)
    const seen = new Set<number>()
    while (c && !seen.has(c.id)) { seen.add(c.id); path.unshift(c); c = c.parentId != null ? colls.get(c.parentId) : undefined }
    return path
  }

  return {
    snap,
    model: (id) => models.get(id),
    files: (mid) => filesByModel.get(mid) ?? [],
    file: (id) => filesById.get(id),
    tagsOf: (mid) => tagsByModel.get(mid) ?? [],
    modelsWithTag: (tid) => modelsByTag.get(tid) ?? [],
    tagUsage: usage,
    tagsByUsage,
    status: (m) => effectiveStatus(m, filesByModel.get(m.id) ?? []),
    thumbFile: (m) => {
      const fs = filesByModel.get(m.id) ?? []
      return (m.thumbnailFileName ? fs.find((f) => f.fileName === m.thumbnailFileName) : undefined) ?? fs.find((f) => f.kind === 'image')
    },
    records: (mid) => recordsByModel.get(mid) ?? [],
    collection: (id) => colls.get(id),
    children: (pid) => childrenOf.get(pid) ?? [],
    collectionPath,
    collectionsOf: (mid) => collsOfModel.get(mid) ?? [],
    collectionEntries: (id, include) => {
      const out: { model: Model; source: Collection }[] = []
      const seen = new Set<number>()
      const walk = (cid: number, depth: number) => {
        const c = colls.get(cid)
        if (!c || depth > 32) return
        for (const m of modelsInColl.get(cid) ?? []) if (!seen.has(m.id)) { seen.add(m.id); out.push({ model: m, source: c }) }
        if (include) for (const ch of childrenOf.get(cid) ?? []) walk(ch.id, depth + 1)
      }
      walk(id, 0)
      return out
    },
    variants: (mid) => variantsOf.get(mid) ?? [],
  }
}

interface Ctx {
  lib: Library
  reload: () => Promise<void>
  /** 変更を実行して読み直す。失敗はトーストで知らせ、例外は投げない（戻り値 undefined）。 */
  run: <T>(fn: () => Promise<T>, done?: string) => Promise<T | undefined>
  notify: (message: string, severity?: 'success' | 'error' | 'info') => void
  view: View
  setView: (v: View) => void
  openModelId: number | null
  openModel: (id: number | null) => void
}

const Context = createContext<Ctx | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ message: string; severity: 'success' | 'error' | 'info'; key: number } | null>(null)
  const [view, setViewState] = useState<View>({ kind: 'library' })
  const [openModelId, setOpenModelId] = useState<number | null>(null)
  const loading = useRef<Promise<void> | null>(null)

  const reload = useCallback(async () => {
    // 連続した変更で読み直しが重ならないようにする
    if (loading.current) await loading.current
    const p = api.snapshot().then(setSnap, (e) => setError(String(e)))
    loading.current = p
    await p
    loading.current = null
  }, [])

  useEffect(() => { void reload() }, [reload])
  // 別のアプリ（Finder など）での変更を拾うため、ウィンドウに戻ったら読み直す
  useEffect(() => {
    const onFocus = () => void reload()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [reload])

  const notify = useCallback((message: string, severity: 'success' | 'error' | 'info' = 'info') => setToast({ message, severity, key: Date.now() }), [])

  const run = useCallback(async <T,>(fn: () => Promise<T>, done?: string) => {
    try {
      const out = await fn()
      await reload()
      if (done) notify(done, 'success')
      return out
    } catch (e) {
      notify(String(e), 'error')
      await reload()
      return undefined
    }
  }, [reload, notify])

  const lib = useMemo(() => (snap ? buildLibrary(snap) : null), [snap])

  const setView = useCallback((v: View) => { setViewState(v); setOpenModelId(null) }, [])

  if (error && !snap) return <Alert severity="error" sx={{ m: 4 }}>{i18n.t('errors.loadFailed', { detail: error })}</Alert>
  if (!lib) return null

  return (
    <Context.Provider value={{ lib, reload, run, notify, view, setView, openModelId, openModel: setOpenModelId }}>
      {children}
      <Snackbar
        key={toast?.key}
        open={!!toast}
        autoHideDuration={toast?.severity === 'error' ? 8000 : 3000}
        onClose={(_, reason) => reason !== 'clickaway' && setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {toast ? <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)} sx={{ maxWidth: 560 }}>{toast.message}</Alert> : undefined}
      </Snackbar>
    </Context.Provider>
  )
}

export const useStore = () => {
  const c = useContext(Context)
  if (!c) throw new Error('useStore must be used inside StoreProvider')
  return c
}
export const useLib = () => useStore().lib
