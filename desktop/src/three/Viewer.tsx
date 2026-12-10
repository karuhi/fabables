// 3D プレビュー本体。操作 UI は features/ModelPreview.tsx。
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { loadMesh, type MeshPart } from './mesh'

export type ViewAngle = 'iso' | 'top' | 'front' | 'side'
export type RenderMode = 'solid' | 'wire' | 'xray'
export interface ViewerStats { size: [number, number, number]; vertices: number; triangles: number }

interface Props {
  path: string
  color: string
  mode: RenderMode
  angle: ViewAngle
  /** 角度ボタンを同じ値で押し直したときにも視点を戻すためのカウンタ */
  angleNonce: number
  grid: boolean
  /** 表示するパーツ（null なら全部） */
  part: number | null
  onParts?: (names: string[]) => void
  onStats?: (s: ViewerStats | null) => void
  onError?: (message: string) => void
}

const DIRS: Record<ViewAngle, THREE.Vector3> = {
  iso: new THREE.Vector3(1, 0.75, 1.15),
  top: new THREE.Vector3(0, 1, 0.0001),
  front: new THREE.Vector3(0, 0.0001, 1),
  side: new THREE.Vector3(1, 0.0001, 0),
}

interface Stage {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  group: THREE.Group
  grid: THREE.GridHelper | null
  material: THREE.MeshStandardMaterial
  wire: THREE.LineBasicMaterial
  parts: MeshPart[]
  dirty: boolean
}

export function Viewer(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const latest = useRef(props)
  latest.current = props

  // 描画器は 1 回だけ作る
  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 2.0))
    const key = new THREE.DirectionalLight(0xffffff, 1.7)
    key.position.set(1, 2, 1.5)
    const fill = new THREE.DirectionalLight(0xffffff, 0.5)
    fill.position.set(-1.5, 0.5, -1)
    scene.add(key, fill)
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 10000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    const group = new THREE.Group()
    scene.add(group)
    const s: Stage = {
      renderer, scene, camera, controls, group, grid: null, parts: [], dirty: true,
      material: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide }),
      wire: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.6 }),
    }
    stage.current = s
    controls.addEventListener('change', () => { s.dirty = true })
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      s.dirty = true
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    // 動いていないときは描かない（ノート PC の電池とファンのため）
    renderer.setAnimationLoop(() => {
      const moving = controls.update()
      if (moving || s.dirty) { renderer.render(scene, camera); s.dirty = false }
    })
    return () => {
      ro.disconnect()
      renderer.setAnimationLoop(null)
      controls.dispose()
      clearGroup(s)
      s.material.dispose()
      s.wire.dispose()
      renderer.dispose()
      el.removeChild(renderer.domElement)
      stage.current = null
    }
  }, [])

  // ファイルが変わったら読み直す
  useEffect(() => {
    let cancelled = false
    const s = stage.current!
    s.parts = []
    clearGroup(s)
    s.dirty = true
    latest.current.onStats?.(null)
    loadMesh(props.path).then(
      (parts) => {
        if (cancelled || !stage.current) return
        s.parts = parts
        latest.current.onParts?.(parts.map((p) => p.name))
        build(s, latest.current)
        frame(s, latest.current.angle)
      },
      (e) => !cancelled && latest.current.onError?.(String(e)),
    )
    return () => { cancelled = true }
  }, [props.path])

  // 表示の切り替え（作り直しは軽い）
  useEffect(() => {
    const s = stage.current
    if (s?.parts.length) build(s, props)
  }, [props.color, props.mode, props.grid, props.part])

  useEffect(() => {
    const s = stage.current
    if (s?.parts.length) frame(s, props.angle)
  }, [props.angle, props.angleNonce, props.part])

  return <div ref={host} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }} />
}

function clearGroup(s: Stage) {
  for (const child of [...s.group.children]) {
    s.group.remove(child)
    if (child instanceof THREE.LineSegments) child.geometry.dispose()
  }
  if (s.grid) {
    s.scene.remove(s.grid)
    s.grid.geometry.dispose()
    ;(s.grid.material as THREE.Material).dispose()
    s.grid = null
  }
}

const edgesCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

function build(s: Stage, p: Props) {
  clearGroup(s)
  const parts = p.part == null ? s.parts : s.parts.filter((_, i) => i === p.part)
  const color = new THREE.Color(p.color)
  s.material.color = color
  s.material.wireframe = false
  s.material.transparent = p.mode === 'xray'
  s.material.opacity = p.mode === 'xray' ? 0.35 : 1
  s.material.depthWrite = p.mode !== 'xray'
  s.wire.color = color
  for (const part of parts) {
    if (p.mode === 'wire') {
      // 三角形の対角線まで出すと潰れて見えるので、角度のある辺だけ
      let edges = edgesCache.get(part.geometry)
      if (!edges) { edges = new THREE.EdgesGeometry(part.geometry, 20); edgesCache.set(part.geometry, edges) }
      s.group.add(new THREE.LineSegments(edges.clone(), s.wire))
    } else {
      s.group.add(new THREE.Mesh(part.geometry, s.material))
    }
  }
  s.group.rotation.x = -Math.PI / 2
  s.group.position.set(0, 0, 0)
  s.group.updateMatrixWorld(true)
  // 底面を床に、中心を原点に
  const box = new THREE.Box3().setFromObject(s.group)
  const center = box.getCenter(new THREE.Vector3())
  s.group.position.set(-center.x, -box.min.y, -center.z)
  s.group.updateMatrixWorld(true)
  if (p.grid) {
    const size = box.getSize(new THREE.Vector3())
    const extent = Math.max(size.x, size.z) * 1.6
    const step = niceStep(extent / 12)
    const n = Math.max(2, Math.ceil(extent / step))
    const grid = new THREE.GridHelper(step * n, n, 0x888888, 0x888888)
    ;(grid.material as THREE.LineBasicMaterial).transparent = true
    ;(grid.material as THREE.LineBasicMaterial).opacity = 0.25
    s.scene.add(grid)
    s.grid = grid
  }
  const size = new THREE.Box3().setFromObject(s.group).getSize(new THREE.Vector3())
  let vertices = 0, triangles = 0
  for (const part of parts) {
    vertices += part.geometry.attributes.position.count
    triangles += (part.geometry.index?.count ?? part.geometry.attributes.position.count) / 3
  }
  // three.js の Y-up から元の X / Y / Z（Z-up）へ
  p.onStats?.({ size: [size.x, size.z, size.y], vertices, triangles })
  s.dirty = true
}

function frame(s: Stage, angle: ViewAngle) {
  const box = new THREE.Box3().setFromObject(s.group)
  if (box.isEmpty()) return
  const center = box.getCenter(new THREE.Vector3())
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius || 1
  const dist = (radius / Math.sin(THREE.MathUtils.degToRad(s.camera.fov / 2))) * 1.1
  s.camera.near = radius / 200
  s.camera.far = radius * 200
  s.camera.position.copy(center).addScaledVector(DIRS[angle].clone().normalize(), dist)
  s.camera.updateProjectionMatrix()
  s.controls.target.copy(center)
  s.controls.update()
  s.dirty = true
}

function niceStep(x: number) {
  const p = Math.pow(10, Math.floor(Math.log10(x)))
  const n = x / p
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p
}
