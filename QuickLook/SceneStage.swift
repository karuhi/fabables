import AppKit
import SceneKit

/// 3D 表示の舞台（色・カメラ・光）。アプリのプレビュー・一覧サムネイル・共有カードと、
/// Quick Look 拡張（scripts/build-quicklook.sh で別にビルド）の両方で使うので、AppKit / SceneKit 以外に依存しない。
enum SceneStage {
    /// 既定のオレンジ（#FF8C40）。
    static let defaultColor = NSColor(calibratedRed: 1.0, green: 0.55, blue: 0.25, alpha: 1)
    static let defaultColorHex = "#FF8C40"

    /// 斜め上 3/4 ビューの向き（Y-up）。
    static let isoDirection = simd_normalize(SIMD3<Double>(0.7, 0.6, 1.0))

    static func defaultMaterial() -> SCNMaterial {
        let material = SCNMaterial()
        material.diffuse.contents = defaultColor
        material.lightingModel = .physicallyBased
        material.roughness.contents = 0.55
        return material
    }

    /// 縦 FOV 60° に半径 radius の球が収まるカメラ距離。
    static func cameraDistance(radius: CGFloat) -> CGFloat {
        radius / sin(.pi / 6)
    }

    /// Z-up のノードを中心に寄せ、Y-up へ回した入れ物に包む。空なら nil。
    static func centeredHolder(_ node: SCNNode) -> (holder: SCNNode, radius: CGFloat)? {
        let (lo, hi) = node.boundingBox
        node.position = SCNVector3(-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -(lo.z + hi.z) / 2)
        let holder = SCNNode()
        holder.addChildNode(node)
        holder.eulerAngles.x = -.pi / 2   // Z-up → SceneKit の Y-up へ
        let dx = hi.x - lo.x, dy = hi.y - lo.y, dz = hi.z - lo.z
        let radius = sqrt(dx * dx + dy * dy + dz * dz) / 2
        return radius > 0 ? (holder, radius) : nil
    }

    /// 入れ物を置き、斜め上からのカメラと環境光を足したシーンにする。
    static func scene(_ holder: SCNNode, radius: CGFloat) -> SCNScene {
        let scene = SCNScene()
        scene.rootNode.addChildNode(holder)

        let camera = SCNCamera()
        camera.zNear = Double(radius) * 0.02
        camera.zFar = Double(radius) * 40
        let cameraNode = SCNNode()
        cameraNode.camera = camera
        let d = cameraDistance(radius: radius)
        let dir = isoDirection
        cameraNode.position = SCNVector3(CGFloat(dir.x) * d, CGFloat(dir.y) * d, CGFloat(dir.z) * d)
        cameraNode.look(at: SCNVector3Zero)
        scene.rootNode.addChildNode(cameraNode)

        let ambient = SCNNode()
        ambient.light = SCNLight()
        ambient.light?.type = .ambient
        ambient.light?.intensity = 400
        scene.rootNode.addChildNode(ambient)
        return scene
    }

    /// シーンを画面外で 1 枚撮る（背景は透明）。
    /// - defaultLighting: 正面からの補助光を足す（一覧サムネイルは環境光だけの落ち着いた見た目にするため false）。
    static func snapshot(_ scene: SCNScene, size: CGSize, renderer: SCNRenderer? = nil,
                         defaultLighting: Bool = true) -> NSImage {
        scene.background.contents = NSColor.clear
        let renderer = renderer ?? SCNRenderer(device: MTLCreateSystemDefaultDevice(), options: nil)
        renderer.scene = scene
        renderer.autoenablesDefaultLighting = defaultLighting
        renderer.pointOfView = scene.rootNode.childNodes.first { $0.camera != nil }
        return renderer.snapshot(atTime: 0, with: size, antialiasingMode: .multisampling4X)
    }
}
