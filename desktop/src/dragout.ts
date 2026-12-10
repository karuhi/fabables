// 行をスライサーや Finder / エクスプローラーへドラッグして渡す。
import { startDrag } from '@crabnebula/tauri-plugin-drag'
import { themeColors } from './themeColors'

/** 自分のウィンドウに落とされたときに取り込み直さないための目印。 */
export let draggingOut = false

/** ドラッグ中にカーソルの横に出す小さな札（拡張子入り）。 */
function badge(label: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  g.fillStyle = themeColors.darkTeal
  g.beginPath()
  g.roundRect(6, 10, 52, 44, 10)
  g.fill()
  g.fillStyle = themeColors.beige
  g.font = 'bold 15px -apple-system, "Segoe UI", sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(label.slice(0, 5).toUpperCase(), 32, 32)
  return c.toDataURL('image/png').split(',')[1]
}

export function dragFiles(paths: string[]) {
  if (!paths.length) return
  const ext = paths.length > 1 ? `${paths.length}` : (paths[0].split('.').pop() ?? 'FILE')
  draggingOut = true
  startDrag({ item: paths, icon: badge(ext), mode: 'copy' }, () => { draggingOut = false })
    .catch(() => { draggingOut = false })
}
