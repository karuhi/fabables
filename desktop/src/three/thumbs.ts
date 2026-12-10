// 画像の無いモデルの一覧サムネイル。1 つの描画器で順番に描き、PNG をキャッシュフォルダに置く（次回からはファイルを読むだけ）。
import * as THREE from 'three'
import { api, fileUrl } from '../api'
import { loadMeshUncached } from './mesh'

const SIZE = 256
let renderer: THREE.WebGLRenderer | null = null
let chain: Promise<unknown> = Promise.resolve()
const memo = new Map<string, Promise<string | null>>()

function getRenderer() {
  if (!renderer) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIZE
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
    renderer.setSize(SIZE, SIZE, false)
  }
  return renderer
}

async function render(path: string, color: string, target: string): Promise<string | null> {
  const parts = await loadMeshUncached(path)
  const r = getRenderer()
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight(0xffffff, 0x666666, 2.0))
  const sun = new THREE.DirectionalLight(0xffffff, 1.8)
  sun.position.set(1, 2, 1.5)
  scene.add(sun)
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 })
  const group = new THREE.Group()
  for (const p of parts) group.add(new THREE.Mesh(p.geometry, material))
  group.rotation.x = -Math.PI / 2
  scene.add(group)
  const box = new THREE.Box3().setFromObject(group)
  const center = box.getCenter(new THREE.Vector3())
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius || 1
  const camera = new THREE.PerspectiveCamera(30, 1, radius / 100, radius * 100)
  const dir = new THREE.Vector3(1, 0.8, 1.2).normalize()
  camera.position.copy(center).addScaledVector(dir, radius / Math.sin(THREE.MathUtils.degToRad(15)) * 1.02)
  camera.lookAt(center)
  r.setClearColor(0x000000, 0)
  r.render(scene, camera)
  const blob = await new Promise<Blob | null>((res) => r.domElement.toBlob(res, 'image/png'))
  parts.forEach((p) => p.geometry.dispose())
  material.dispose()
  if (!blob) return null
  await api.saveModelThumb(target, new Uint8Array(await blob.arrayBuffer()))
  return fileUrl(target) + `?v=${Date.now()}`
}

/** 3D ファイルのサムネイル URL。キャッシュが無ければ描いて保存する（順番待ち）。 */
export function modelThumbUrl(path: string, color: string): Promise<string | null> {
  const key = `${path}|${color}`
  const hit = memo.get(key)
  if (hit) return hit
  const p = api.modelThumb(path, color).then((slot) => {
    if (slot.exists) return fileUrl(slot.path)
    const job = chain.then(() => render(path, color, slot.path)).catch(() => null)
    chain = job
    return job
  })
  memo.set(key, p)
  return p
}
