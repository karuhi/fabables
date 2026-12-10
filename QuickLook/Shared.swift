import AppKit
import SceneKit

/// Quick Look 拡張で共有する 3MF の読み込みと描画。
enum QLShared {
    /// 3MF に埋め込まれたサムネイル（スライサーが書き出すもの）を探す。
    static func embeddedThumbnail(_ url: URL) -> NSImage? {
        let candidates = [
            "Metadata/thumbnail.png", "Thumbnails/thumbnail.png", "Metadata/plate_1.png",
            "Metadata/top_1.png", "Metadata/thumbnail_middle.png", "Metadata/plate_1_small.png",
        ]
        for path in candidates {
            if let data = unzipEntry(url, path), let image = NSImage(data: data) { return image }
        }
        return nil
    }

    static func unzipEntry(_ url: URL, _ entry: String) -> Data? {
        let p = Process()
        p.executableURL = URL(filePath: "/usr/bin/unzip")
        p.arguments = ["-p", url.path, entry]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return nil }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return p.terminationStatus == 0 && !data.isEmpty ? data : nil
    }

    /// 形状を斜め上から見たシーンにする（舞台の設定はアプリのプレビューと共通の SceneStage）。
    static func scene(_ url: URL) -> SCNScene? {
        guard let node = ThreeMF.load(url) else { return nil }
        let material = SceneStage.defaultMaterial()
        node.enumerateHierarchy { n, _ in n.geometry?.materials = [material] }
        guard let (holder, radius) = SceneStage.centeredHolder(node) else { return nil }
        return SceneStage.scene(holder, radius: radius)
    }

    static func render(_ url: URL, size: CGSize) -> NSImage? {
        scene(url).map { SceneStage.snapshot($0, size: size) }
    }
}
