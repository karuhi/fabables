// 画面に依存しない決まりごと（タグ・見積もり・表示の整形など）。
import type { Filament, LibFile, Model, Status } from './api'
import i18n, { locale } from './i18n'

const t = i18n.t.bind(i18n)

// ---------- ステータス ----------

export const STATUSES: { value: Status; color: 'default' | 'info' | 'success' }[] = [
  { value: 'todo', color: 'default' },
  { value: 'sliced', color: 'info' },
  { value: 'printed', color: 'success' },
]
export const statusLabel = (s: Status) => t(`status.${s}`)

/** 明示されていなければ、G-Code があれば「スライス済み」とみなす。 */
export const effectiveStatus = (m: Model, files: LibFile[]): Status => m.status ?? (files.some((f) => f.kind === 'gcode') ? 'sliced' : 'todo')

// ---------- ファイル ----------

export const ext = (name: string) => {
  const lower = name.toLowerCase()
  if (lower.endsWith('.gcode.3mf')) return 'gcode.3mf'
  const i = lower.lastIndexOf('.')
  return i < 0 ? '' : lower.slice(i + 1)
}
export const canPreview3D = (name: string) => ['stl', '3mf', 'obj', 'ply'].includes(ext(name))
export const canMeasure = canPreview3D
export const isImage = (name: string) => ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext(name))
/** Flash Studio（Orca 系）で開けるもの */
export const isSlicerInput = (name: string) => ['stl', '3mf', 'obj', 'step', 'stp', 'amf'].includes(ext(name))

/** "1h 7m 46s" → 4066 */
export const printSeconds = (s: string | null) => {
  if (!s) return 0
  let total = 0
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) {
    const n = parseFloat(m[1])
    total += n * ({ d: 86400, h: 3600, m: 60, s: 1 } as Record<string, number>)[m[2].toLowerCase()]
  }
  return Math.round(total)
}
/** "22.14 g" → 22.14 */
export const filamentGrams = (s: string | null) => {
  const m = s?.match(/^\s*(\d+(?:\.\d+)?)\s*g/i)
  return m ? parseFloat(m[1]) : 0
}

// ---------- 書式 ----------

export const fmt = {
  shortDuration(sec: number) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
    return h > 0 ? `${h}h ${m}m` : `${m}m`
  },
  duration(sec: number) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
    if (h > 0) return m > 0 ? t('format.hoursMinutes', { h, m }) : t('format.hoursOnly', { h })
    return m > 0 ? t('format.minutesOnly', { m }) : t('format.underMinute')
  },
  hours: (sec: number) => t('format.hours', { value: (sec / 3600).toLocaleString(locale(), { maximumFractionDigits: 1 }) }),
  roundedWeight: (g: number) => (g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${Math.round(g)} g`),
  weight: (g: number) =>
    Math.abs(g) >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${g.toLocaleString(locale(), { maximumFractionDigits: 1 })} g`,
  bytes(n: number) {
    if (n < 1000) return t('format.bytes', { n })
    const units = ['KB', 'MB', 'GB', 'TB']
    let v = n / 1000, i = 0
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++ }
    return `${v.toLocaleString(locale(), { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`
  },
  percent: (part: number, total: number) => (total > 0 ? `${Math.round((part / total) * 100)}%` : '—'),
  date: (ms: number) => new Date(ms).toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' }),
  // 日付と時刻を別々に書いてつなぐ（英語の "at" を入れず、表の列に収める）
  dateTime: (ms: number) => {
    const d = new Date(ms)
    const date = d.toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' })
    return `${date} ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
  },
  mm: (v: number) => v.toLocaleString(locale(), { maximumFractionDigits: 1 }),
}

// ---------- 名前の比較 ----------

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })
export const byName = <T extends { name: string }>(a: T, b: T) => collator.compare(a.name, b.name)
export const compareText = (a: string, b: string) => collator.compare(a, b)

/** 大文字小文字・全角半角・アクセントを落とし、英数字（各国の文字を含む）だけ残す。 */
export const foldKey = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

/** "Raspberry Pi 4 case - 5211613 (2)" → "raspberrypi4case"（重複画面の「名前が似ているモデル」） */
export const similarNameKey = (name: string) =>
  foldKey(
    name
      .normalize('NFKC')
      .replace(/\s*\(\d+\)\s*$/, '')
      .replace(/\s*[-_]\s*\d{4,}\s*$/, ''),
  )

// ---------- タグ ----------

/** 前後の空白と先頭の #/＃ を落とす。空なら null。 */
export const normalizeTag = (raw: string) => {
  const s = raw.trim().replace(/^[#＃\s]+/, '').trim()
  return s ? s : null
}

/** 表記ゆれかどうか（キー一致、または長い方から s / es を 1 か所消すと短い方になる）。 */
export const isTagVariant = (a: string, b: string) => {
  const ka = [...foldKey(a)], kb = [...foldKey(b)]
  if (!ka.length || !kb.length) return false
  if (ka.join('') === kb.join('')) return true
  const [long, short] = ka.length > kb.length ? [ka, kb.join('')] : [kb, ka.join('')]
  if ([...short].length < 3) return false
  for (const suffix of ['s', 'es']) {
    if (long.length - [...short].length !== suffix.length) continue
    for (let i = 0; i + suffix.length <= long.length; i++) {
      if (long.slice(i, i + suffix.length).join('') === suffix && [...long.slice(0, i), ...long.slice(i + suffix.length)].join('') === short) return true
    }
  }
  return false
}

/** 表記ゆれ同士をまとめる（2 個以上のみ）。先頭が統合先: 使用数が多い → 名前が短い → 名前順。 */
export function tagVariantGroups<T>(items: T[], name: (t: T) => string, usage: (t: T) => number): T[][] {
  const parent = items.map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] }
    return i
  }
  const keys = items.map((t) => foldKey(name(t)))
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      // 長さが 2 文字以上違えば表記ゆれになりえないので比較を省く
      if (Math.abs(keys[i].length - keys[j].length) > 2) continue
      if (isTagVariant(name(items[i]), name(items[j]))) parent[root(j)] = root(i)
    }
  }
  const groups = new Map<number, T[]>()
  items.forEach((t, i) => {
    const r = root(i)
    groups.set(r, [...(groups.get(r) ?? []), t])
  })
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) =>
      g.sort((a, b) => usage(b) - usage(a) || name(a).length - name(b).length || compareText(name(a), name(b))),
    )
    .sort((a, b) => compareText(name(a[0]), name(b[0])))
}

/** 同じタグを探す。大文字小文字違いを優先し、なければ表記ゆれのうち使用数が最大のもの。 */
export function findTag<T extends { id: number; name: string }>(raw: string, tags: T[], usage: (t: T) => number): T | null {
  const name = normalizeTag(raw)
  if (!name) return null
  const lower = name.toLowerCase()
  return (
    tags.find((t) => t.name.toLowerCase() === lower) ??
    tags.filter((t) => isTagVariant(t.name, name)).sort((a, b) => usage(b) - usage(a))[0] ??
    null
  )
}

// ---------- 見積もり ----------

export const DEFAULT_SPEED = 10

const firstNumber = (s: string) => {
  const m = s.match(/\d+(?:\.\d+)?|\.\d+/)
  return m ? parseFloat(m[0]) : null
}

/**
 * 体積から重さ・時間を出す大づかみな近似。
 * 殻 = 0.18 + 0.06 × 外周数（0.2〜0.6）、充填率 = 殻 + (1 − 殻) × インフィル。インフィル未記入は 15%、外周未記入は 2 本。
 */
export function estimateFactor(infill: string, perimeters: string) {
  const n = firstNumber(infill)
  const fill = n == null ? 0.15 : Math.min(1, Math.max(0, n > 1 ? n / 100 : n))
  const p = firstNumber(perimeters)
  const per = p == null ? 2 : Math.max(1, Math.floor(p))
  const shell = Math.min(0.6, Math.max(0.2, 0.18 + 0.06 * per))
  return { infill: fill, perimeters: per, shell, factor: shell + (1 - shell) * fill }
}
export const estimateSeconds = (volume: number, factor: number, speed: number) => Math.floor((volume * factor) / speed)
export const estimateGrams = (volume: number, factor: number, density: number) => (volume / 1000) * density * factor

const DENSITY: [string, number][] = [['PETG', 1.27], ['PLA', 1.24], ['ABS', 1.04], ['ASA', 1.07], ['TPU', 1.21], ['PC', 1.2], ['PA', 1.14], ['NYLON', 1.14]]
export function defaultDensity(material: string) {
  const upper = material.toUpperCase()
  const hit = DENSITY.find(([k]) => upper.includes(k))
  return hit ? { density: hit[1], material: hit[0] } : { density: 1.24, material: t('domain.assumedPla') }
}

// ---------- フィラメント ----------

export type StockLevel = 'empty' | 'low' | 'ok'
/** 残り 15% 未満または 100g 未満で「わずか」。 */
export const stockLevel = (f: Filament): StockLevel => {
  if (f.remainingGrams <= 0) return 'empty'
  const ratio = f.spoolGrams > 0 ? f.remainingGrams / f.spoolGrams : 1
  return ratio < 0.15 || f.remainingGrams < 100 ? 'low' : 'ok'
}
export const filamentLabel = (f: Filament) => [f.brand, f.material, f.colorName].filter(Boolean).join(' ') || t('domain.filament')

export const SWATCHES = ['#FF8C40', '#F2F2F0', '#2E2E30', '#8E8E93', '#D63A3A', '#2F6FD6', '#3FA34D', '#F2C230']
export const DEFAULT_COLOR = '#FF8C40'

// ---------- プリンターのひな形 ----------

export interface PrinterTemplate { brand: string; model: string; nozzle: string; volumetricSpeed: number; buildVolume: string }
const tp = (brand: string, model: string, volumetricSpeed: number, buildVolume: string): PrinterTemplate => ({ brand, model, nozzle: '0.4mm', volumetricSpeed, buildVolume })
/** 体積速度は外周や加減速を含めた見積もり用の実効値。実測で合わせて調整する前提。 */
export const PRINTER_TEMPLATES: PrinterTemplate[] = [
  tp('Bambu Lab', 'H2D', 22, '350×320×325'),
  tp('Bambu Lab', 'X1 Carbon', 20, '256×256×256'),
  tp('Bambu Lab', 'P1S', 18, '256×256×256'),
  tp('Bambu Lab', 'A1', 15, '256×256×256'),
  tp('Bambu Lab', 'A1 mini', 12, '180×180×180'),
  tp('Prusa', 'CORE One', 18, '250×220×270'),
  tp('Prusa', 'MK4S', 15, '250×210×220'),
  tp('Prusa', 'MINI+', 8, '180×180×180'),
  tp('FLASHFORGE', 'Adventurer 5M', 16, '220×220×220'),
  tp('FLASHFORGE', 'Adventurer 5M Pro', 16, '220×220×220'),
  tp('Creality', 'K1 Max', 18, '300×300×300'),
  tp('Creality', 'K1C', 18, '220×220×250'),
  tp('Creality', 'Ender-3 V3 SE', 10, '220×220×250'),
  tp('Creality', 'Ender-3 V2', 6, '220×220×250'),
  tp('Anycubic', 'Kobra 3', 14, '250×250×260'),
  tp('Elegoo', 'Neptune 4 Pro', 14, '225×225×265'),
  tp('Voron', '2.4 (350)', 20, '350×350×340'),
]
export const templateFields = (tp: PrinterTemplate) => ({
  name: `${tp.brand} ${tp.model}`,
  nozzle: tp.nozzle,
  volumetricSpeed: tp.volumetricSpeed,
  notes: t('domain.buildVolume', { size: tp.buildVolume }),
})

// ---------- 並び順 ----------

export type SortKey = 'newest' | 'oldest' | 'name' | 'status' | 'rating'
export const SORTS: SortKey[] = ['newest', 'oldest', 'name', 'status', 'rating']
export const sortLabel = (s: SortKey) => t(`sort.${s}`)

// ---------- Web ----------

export const isSupportedSite = (url: string) => /printables\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?model\/\d+|makerworld\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?models\/\d+/i.test(url)
/** "名前 - 1234567" の形で残った Printables の ID */
export const guessPrintablesId = (name: string) => name.replace(/\.[^.]+$/, '').match(/^(.+?)\s*-\s*(\d{4,})$/)?.[2] ?? null
