// Rust 側（src-tauri/src/lib.rs）のコマンドの型付き呼び出し口。画面からはここ以外で invoke しない。
import { Channel, convertFileSrc, invoke as rawInvoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core'
import { errorText } from './i18n'

/** 失敗は画面の言語の文（string）にして投げる。 */
const invoke = <T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions) =>
  rawInvoke<T>(cmd, args, options).catch((e: unknown) => { throw errorText(e) })

export type Status = 'todo' | 'sliced' | 'printed'
export type FileKind = 'model' | 'gcode' | 'image' | 'other'

export interface Model {
  id: number
  name: string
  url: string
  designer: string
  notes: string
  nozzle: string
  layerHeight: string
  infill: string
  perimeters: string
  material: string
  supports: string
  folderName: string
  createdAt: number
  status: Status | null
  printedAt: number | null
  rating: number | null
  thumbnailFileName: string | null
  previewColor: string | null
  parentId: number | null
  versionLabel: string
}

export interface LibFile {
  id: number
  modelId: number | null
  fileName: string
  kind: FileKind
  size: number
  addedAt: number
  note: string
  printTime: string | null
  filament: string | null
  path: string
}

export interface Tag { id: number; name: string; createdAt: number }
export interface Collection { id: number; name: string; createdAt: number; parentId: number | null }
export interface Printer { id: number; name: string; nozzle: string; volumetricSpeed: number; notes: string; createdAt: number }
export interface Filament {
  id: number
  brand: string
  material: string
  colorName: string
  colorHex: string
  spoolGrams: number
  remainingGrams: number
  density: number
  notes: string
  createdAt: number
}
export interface PrintRecord {
  id: number
  date: number
  modelId: number | null
  gcodeId: number | null
  printerId: number | null
  filamentId: number | null
  grams: number | null
  seconds: number | null
  succeeded: boolean
  note: string
}

export interface Snapshot {
  root: string
  models: Model[]
  files: LibFile[]
  tags: Tag[]
  modelTags: [number, number][]
  collections: Collection[]
  collectionModels: [number, number][]
  printers: Printer[]
  filaments: Filament[]
  records: PrintRecord[]
}

export interface MeshStats { size: [number, number, number]; triangles: number; volume: number }
export interface PageInfo {
  site: 'printables' | 'makerworld'
  id: string
  name: string
  designer: string
  summary: string
  category: string
  tags: string[]
  nozzle: string
  layerHeight: string
  material: string
  imageUrls: string[]
}
export interface AppInfo { root: string; dbPath: string; platform: string }
export type ImportTarget = { kind: 'auto' } | { kind: 'model'; modelId: number } | { kind: 'loose' }
interface RecordInput {
  id: number | null
  modelId: number | null
  date: number
  gcodeId: number | null
  printerId: number | null
  filamentId: number | null
  grams: number | null
  seconds: number | null
  succeeded: boolean
  note: string
}
/** タグ整理の進み具合。candidates（候補探し）→ verify（同じものか確認）→ vague（曖昧なタグ探し） */
export interface CleanupProgress { phase: 'candidates' | 'verify' | 'vague'; done: number; total: number }

export type AppleReason = 'deviceNotEligible' | 'notEnabled' | 'notReady' | 'osTooOld' | 'other'
export interface AiStatus {
  available: boolean
  fromEnv: boolean
  /** OS の資格情報ストアにキーを保存しているか */
  keyStored: boolean
  provider: 'apple' | 'claude' | null
  /** Mac で Apple Intelligence が使えない理由。Mac 以外は null */
  appleReason: AppleReason | null
}

interface TagAIInput {
  name: string
  designer: string
  notes: string
  material: string
  fileNames: string[]
  existingTags: string[]
  vocabulary: string[]
}
interface Cleanup { merges: { tags: string[]; into: string }[]; vague: string[] }

type Fields = Record<string, string | number | boolean | null>

/** 画面から読むローカルファイルの URL（asset プロトコル）。 */
export const fileUrl = (path: string) => convertFileSrc(path)

/** バイト列をそのまま Rust へ送る（保存先はヘッダで渡す）。 */
const sendBytes = (cmd: string, path: string, bytes: Uint8Array) =>
  invoke<void>(cmd, bytes, { headers: { 'x-path': encodeURIComponent(path) } })

export const api = {
  snapshot: () => invoke<Snapshot>('snapshot'),

  createModel: (name: string) => invoke<number>('create_model', { name }),
  updateModels: (ids: number[], fields: Partial<Model>) => invoke<void>('update_models', { ids, fields }),
  deleteModels: (ids: number[]) => invoke<void>('delete_models', { ids }),
  createVariant: (id: number) => invoke<number>('create_variant', { id }),

  createTag: (name: string) => invoke<number>('create_tag', { name }),
  attachTag: (modelIds: number[], tagId: number) => invoke<void>('attach_tag', { modelIds, tagId }),
  detachTag: (modelIds: number[], tagId: number) => invoke<void>('detach_tag', { modelIds, tagId }),
  renameTag: (id: number, name: string) => invoke<void>('rename_tag', { id, name }),
  mergeTags: (sources: number[], target: number) => invoke<void>('merge_tags', { sources, target }),
  deleteTags: (ids: number[]) => invoke<void>('delete_tags', { ids }),

  createCollection: (name: string, parentId: number | null) => invoke<number>('create_collection', { name, parentId }),
  collectionModels: (id: number, modelIds: number[], add: boolean) => invoke<void>('collection_models', { id, modelIds, add }),
  exportCollection: (id: number, dest: string) => invoke<{ fileCount: number; missing: number }>('export_collection', { id, dest }),

  insertRow: (table: 'printers' | 'filaments', fields: Fields) => invoke<number>('insert_row', { table, fields }),
  updateRow: (table: 'printers' | 'filaments' | 'collections' | 'files', id: number, fields: Fields) => invoke<void>('update_row', { table, id, fields }),
  deleteRows: (table: 'printers' | 'filaments' | 'collections', ids: number[]) => invoke<void>('delete_rows', { table, ids }),
  filamentAction: (id: number, action: 'empty' | 'refill' | 'duplicate') => invoke<number | null>('filament_action', { id, action }),

  saveRecord: (record: RecordInput) => invoke<number>('save_record', { record }),
  deleteRecords: (ids: number[]) => invoke<void>('delete_records', { ids }),

  importPaths: (paths: string[], target: ImportTarget) => invoke<{ modelId: number | null; added: number }>('import_paths', { paths, target }),
  moveFiles: (ids: number[], to: number | null) => invoke<void>('move_files', { ids, to }),
  deleteFiles: (ids: number[]) => invoke<void>('delete_files', { ids }),

  loadMesh: (path: string) => invoke<ArrayBuffer>('load_mesh', { path }),
  meshStats: (paths: string[]) => invoke<Record<string, MeshStats | null>>('mesh_stats', { paths }),
  scanDuplicates: () => invoke<number[][]>('scan_duplicates'),

  fetchPage: (url: string) => invoke<PageInfo>('fetch_page', { url }),
  importPageImage: (modelId: number, urls: string[], setThumbnail: boolean) => invoke<void>('import_page_image', { modelId, urls, setThumbnail }),

  imageThumb: (path: string, max: number) => invoke<string>('image_thumb', { path, max }),
  modelThumb: (path: string, color: string) => invoke<{ path: string; exists: boolean }>('model_thumb', { path, color }),
  saveModelThumb: (target: string, png: Uint8Array) => sendBytes('save_model_thumb', target, png),

  reveal: (path: string) => invoke<void>('reveal', { path }),
  openPath: (path: string) => invoke<void>('open_path', { path }),
  openUrl: (url: string) => invoke<void>('open_url', { url }),
  flashStudioStatus: () => invoke<{ installed: boolean; exportDir: string | null }>('flash_studio_status'),
  flashStudioOpen: (paths: string[]) => invoke<void>('flash_studio_open', { paths }),

  appInfo: () => invoke<AppInfo>('app_info'),

  aiStatus: () => invoke<AiStatus>('ai_status'),
  aiSetKey: (key: string) => invoke<void>('ai_set_key', { key }),
  aiSuggestTags: (input: TagAIInput) => invoke<string[]>('ai_suggest_tags', { input }),
  /** onProgress は Mac の Apple Intelligence のときだけ呼ばれる（Claude は 1 回で返る） */
  aiTagCleanup: (tags: { name: string; count: number }[], onProgress?: (p: CleanupProgress) => void) => {
    const channel = new Channel<CleanupProgress>()
    if (onProgress) channel.onmessage = onProgress
    return invoke<Cleanup>('ai_tag_cleanup', { tags, onProgress: channel })
  },
}
