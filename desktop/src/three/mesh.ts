// Rust が返す三角形のバイナリ（src-tauri/src/mesh.rs の encode）を three.js のジオメトリにする。
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { api } from '../api'

export interface MeshPart { name: string; geometry: THREE.BufferGeometry }

function decode(buf: ArrayBuffer): MeshPart[] {
  const view = new DataView(buf)
  let o = 0
  const count = view.getUint32(o, true); o += 4
  const parts: MeshPart[] = []
  const utf8 = new TextDecoder()
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint32(o, true); o += 4
    const name = utf8.decode(new Uint8Array(buf, o, nameLen)); o += nameLen
    o = (o + 3) & ~3
    const tris = view.getUint32(o, true); o += 4
    const positions = new Float32Array(buf, o, tris * 9); o += tris * 36
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    // 頂点を共有させてから法線を出すと、曲面は滑らかに・角は鋭く見える
    const merged = tris < 1_500_000 ? mergeVertices(g, 1e-4) : g
    if (merged !== g) g.dispose()
    merged.computeVertexNormals()
    merged.computeBoundingBox()
    parts.push({ name, geometry: merged })
  }
  return parts
}

// 直近に開いたものだけ覚えておく（詳細画面の行き来で読み直さないため）
const cache = new Map<string, Promise<MeshPart[]>>()
const LIMIT = 6

export function loadMesh(path: string): Promise<MeshPart[]> {
  const hit = cache.get(path)
  if (hit) {
    cache.delete(path)
    cache.set(path, hit)
    return hit
  }
  const p = api.loadMesh(path).then(decode)
  p.catch(() => cache.delete(path))
  cache.set(path, p)
  while (cache.size > LIMIT) {
    const [oldest, old] = cache.entries().next().value as [string, Promise<MeshPart[]>]
    cache.delete(oldest)
    old.then((parts) => parts.forEach((x) => x.geometry.dispose()), () => {})
  }
  return p
}

/** キャッシュを通さずに読む（サムネイル描画用。使い終わったら dispose する）。 */
export const loadMeshUncached = (path: string) => api.loadMesh(path).then(decode)
