import AppKit
import QuickLookUI
import SceneKit

/// スペースキーの Quick Look で 3MF を回して見る。
final class PreviewViewController: NSViewController, QLPreviewingController {
    private let sceneView = SCNView()

    override func loadView() {
        sceneView.allowsCameraControl = true
        sceneView.autoenablesDefaultLighting = true
        sceneView.backgroundColor = .underPageBackgroundColor
        view = sceneView
        preferredContentSize = NSSize(width: 800, height: 600)
    }

    func preparePreviewOfFile(at url: URL) async throws {
        let scene = await Task.detached { QLShared.scene(url) }.value
        if let scene {
            sceneView.scene = scene
        } else if let image = QLShared.embeddedThumbnail(url) {
            let imageView = NSImageView(image: image)
            imageView.imageScaling = .scaleProportionallyUpOrDown
            view = imageView
        } else {
            throw CocoaError(.fileReadCorruptFile)
        }
    }
}
