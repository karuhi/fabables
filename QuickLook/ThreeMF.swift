import Foundation
import SceneKit

/// 3MF を SceneKit のノードにする最小実装。
/// メッシュ・コンポーネント（Production 拡張の p:path による別ファイル参照を含む）・build の transform に対応。
/// 色・マテリアルは無視して形状だけ出す。
enum ThreeMF {
    static let rootPath = "3D/3dmodel.model"

    /// 全ビルドアイテムを 1 つのノードにまとめて返す。
    static func load(_ url: URL) -> SCNNode? {
        withDocument(url) { $0.node($0.rootEntries) }
    }

    /// ビルドアイテムごとに分けて返す（プレビューのパーツ切り替え用）。
    /// アイテムが 1 つでも中身が複数コンポーネントなら、コンポーネント単位で分ける。
    /// 座標はビルド上の位置のまま（Z-up）。名前は object の name 属性、無ければ「パーツ n」。
    static func loadParts(_ url: URL) -> [(name: String, node: SCNNode)] {
        withDocument(url) { doc -> [(name: String, node: SCNNode)] in
            var entries = doc.rootEntries
            if entries.count == 1, let only = entries.first {
                let path = only.path ?? rootPath
                if let obj = doc.object(only.objectID, in: path), obj.triangles.isEmpty, obj.components.count > 1 {
                    entries = obj.components.map {
                        Component(objectID: $0.objectID, path: $0.path ?? path, transform: simd_mul(only.transform, $0.transform))
                    }
                }
            }
            var parts: [(name: String, node: SCNNode)] = []
            for entry in entries {
                guard let node = doc.node([entry]) else { continue }
                let name = doc.object(entry.objectID, in: entry.path ?? rootPath)?.name ?? ""
                parts.append((name.isEmpty ? "パーツ \(parts.count + 1)" : name, node))
            }
            return parts
        } ?? []
    }

    /// .model だけ一時ディレクトリへ展開して読み、終わったら消す。
    private static func withDocument<T>(_ url: URL, _ body: (Document) -> T?) -> T? {
        let fm = FileManager.default
        let tmp = fm.temporaryDirectory.appending(path: "fabables-3mf-\(UUID().uuidString)")
        defer { try? fm.removeItem(at: tmp) }

        let p = Process()
        p.executableURL = URL(filePath: "/usr/bin/unzip")
        p.arguments = ["-q", "-o", url.path, "*.model", "-d", tmp.path]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return nil }
        p.waitUntilExit()

        let doc = Document(dir: tmp)
        guard doc.file(rootPath) != nil else { return nil }
        return body(doc)
    }

    /// 展開済みの .model 群。参照された分だけ遅延で読む。
    private final class Document {
        let dir: URL
        private var files: [String: ModelFile] = [:]

        init(dir: URL) { self.dir = dir }

        func file(_ path: String) -> ModelFile? {
            let key = path.hasPrefix("/") ? String(path.dropFirst()) : path
            if let f = files[key] { return f }
            guard let data = try? Data(contentsOf: dir.appending(path: key)) else { return nil }
            let parsed = ModelFile.parse(data)
            files[key] = parsed
            return parsed
        }

        func object(_ id: String, in path: String) -> Object? {
            file(path)?.objects[id]
        }

        /// build のアイテム。無ければ全オブジェクト。
        var rootEntries: [Component] {
            guard let root = file(ThreeMF.rootPath) else { return [] }
            return root.items.isEmpty
                ? root.objects.keys.sorted().map { Component(objectID: $0, path: nil, transform: matrix_identity_float4x4) }
                : root.items
        }

        /// オブジェクトを再帰的に展開し、ワールド座標の三角形をフラットシェーディングで 1 ジオメトリにする。
        func node(_ entries: [Component]) -> SCNNode? {
            var positions: [SIMD3<Float>] = []
            var normals: [SIMD3<Float>] = []

            func emit(_ id: String, in path: String, transform: simd_float4x4, depth: Int) {
                guard depth < 16, let obj = object(id, in: path) else { return }
                if !obj.triangles.isEmpty {
                    let v = obj.vertices.map { simd_mul(transform, SIMD4($0, 1)) }.map { SIMD3($0.x, $0.y, $0.z) }
                    for t in obj.triangles {
                        guard t.0 < v.count, t.1 < v.count, t.2 < v.count else { continue }
                        let a = v[t.0], b = v[t.1], c = v[t.2]
                        let n = simd_normalize(simd_cross(b - a, c - a))
                        let nn = n.x.isNaN ? SIMD3<Float>(0, 0, 1) : n
                        positions += [a, b, c]
                        normals += [nn, nn, nn]
                    }
                }
                for comp in obj.components {
                    emit(comp.objectID, in: comp.path ?? path, transform: simd_mul(transform, comp.transform), depth: depth + 1)
                }
            }

            for entry in entries {
                emit(entry.objectID, in: entry.path ?? ThreeMF.rootPath, transform: entry.transform, depth: 0)
            }
            guard !positions.isEmpty else { return nil }

            let geometry = SCNGeometry(
                sources: [
                    SCNGeometrySource(vertices: positions.map { SCNVector3($0.x, $0.y, $0.z) }),
                    SCNGeometrySource(normals: normals.map { SCNVector3($0.x, $0.y, $0.z) }),
                ],
                elements: [SCNGeometryElement(indices: (0..<UInt32(positions.count)).map { $0 }, primitiveType: .triangles)]
            )
            return SCNNode(geometry: geometry)
        }
    }

    // MARK: - XML

    struct Component {
        var objectID: String
        var path: String?
        var transform: simd_float4x4
    }

    struct Object {
        var name = ""
        var vertices: [SIMD3<Float>] = []
        var triangles: [(Int, Int, Int)] = []
        var components: [Component] = []
    }

    final class ModelFile: NSObject, XMLParserDelegate {
        var objects: [String: Object] = [:]
        var items: [Component] = []
        private var current: String?

        static func parse(_ data: Data) -> ModelFile {
            let f = ModelFile()
            let parser = XMLParser(data: data)
            parser.delegate = f
            parser.parse()
            return f
        }

        func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                    qualifiedName: String?, attributes a: [String: String] = [:]) {
            switch localName(name) {
            case "object":
                current = a["id"]
                if let id = current { objects[id] = Object(name: a["name"] ?? "") }
            case "vertex":
                guard let id = current else { return }
                objects[id]?.vertices.append(SIMD3(Float(a["x"] ?? "") ?? 0, Float(a["y"] ?? "") ?? 0, Float(a["z"] ?? "") ?? 0))
            case "triangle":
                guard let id = current, let v1 = Int(a["v1"] ?? ""), let v2 = Int(a["v2"] ?? ""), let v3 = Int(a["v3"] ?? "") else { return }
                objects[id]?.triangles.append((v1, v2, v3))
            case "component":
                guard let id = current, let oid = a["objectid"] else { return }
                objects[id]?.components.append(Component(objectID: oid, path: pathAttr(a), transform: matrix(a["transform"])))
            case "item":
                guard let oid = a["objectid"] else { return }
                items.append(Component(objectID: oid, path: pathAttr(a), transform: matrix(a["transform"])))
            default:
                break
            }
        }

        func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
            if localName(name) == "object" { current = nil }
        }

        private func localName(_ n: String) -> String {
            n.split(separator: ":").last.map(String.init) ?? n
        }

        private func pathAttr(_ a: [String: String]) -> String? {
            a.first { $0.key == "path" || $0.key.hasSuffix(":path") }?.value
        }

        /// 3MF の "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32"（行ベクトル × 行列）を列優先の simd 行列へ。
        private func matrix(_ s: String?) -> simd_float4x4 {
            let m = (s ?? "").split(separator: " ").compactMap { Float($0) }
            guard m.count == 12 else { return matrix_identity_float4x4 }
            return simd_float4x4(columns: (
                SIMD4(m[0], m[1], m[2], 0),
                SIMD4(m[3], m[4], m[5], 0),
                SIMD4(m[6], m[7], m[8], 0),
                SIMD4(m[9], m[10], m[11], 1)
            ))
        }
    }
}
