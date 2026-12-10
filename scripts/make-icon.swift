// アプリアイコンの元画像（1024px）を描き、Tauri の各サイズのアイコンを作り直す。
// usage: swift scripts/make-icon.swift
import AppKit

let px = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8,
                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                           colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

func hex(_ value: UInt32) -> NSColor {
    NSColor(srgbRed: CGFloat((value >> 16) & 0xFF) / 255, green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255, alpha: 1)
}

func polygon(_ points: [NSPoint]) -> NSBezierPath {
    let path = NSBezierPath()
    path.move(to: points[0])
    for point in points.dropFirst() {
        path.line(to: point)
    }
    path.close()
    return path
}

func drawPlate(y: CGFloat, top: UInt32, left: UInt32, right: UInt32, opening: Bool = false) {
    let west = NSPoint(x: 236, y: y)
    let north = NSPoint(x: 512, y: y + 148)
    let east = NSPoint(x: 788, y: y)
    let south = NSPoint(x: 512, y: y - 148)
    let thickness: CGFloat = 62
    let lowerWest = NSPoint(x: west.x, y: west.y - thickness)
    let lowerEast = NSPoint(x: east.x, y: east.y - thickness)
    let lowerSouth = NSPoint(x: south.x, y: south.y - thickness)

    let silhouette = polygon([west, north, east, lowerEast, lowerSouth, lowerWest])
    hex(left).setFill()
    silhouette.fill()

    hex(right).setFill()
    polygon([south, east, lowerEast, lowerSouth]).fill()

    let surface = polygon([west, north, east, south])
    if opening {
        let cavity = polygon([NSPoint(x: 512, y: y + 65), NSPoint(x: 632, y: y),
                              NSPoint(x: 512, y: y - 65), NSPoint(x: 392, y: y)])
        hex(0x124559).setFill()
        cavity.fill()

        hex(0x01161E).setFill()
        polygon([NSPoint(x: 512, y: y + 65), NSPoint(x: 632, y: y),
                 NSPoint(x: 512, y: y - 6), NSPoint(x: 392, y: y)]).fill()

        surface.append(cavity)
        surface.windingRule = .evenOdd
    }
    hex(top).setFill()
    surface.fill()
}

let body = NSRect(x: 100, y: 100, width: 824, height: 824)
let background = NSBezierPath(roundedRect: body, xRadius: 185, yRadius: 185)
NSGradient(starting: hex(0x124559), ending: hex(0x01161E))!.draw(in: background, angle: -55)

// 隙間を残して重ね、縮小しても積層の輪郭が見えるようにする。
drawPlate(y: 416, top: 0x598392, left: 0x598392, right: 0x386274)
drawPlate(y: 528, top: 0xAEC3B0, left: 0x7B9D9D, right: 0x527B8A)
drawPlate(y: 640, top: 0xEFF6E0, left: 0xAEC3B0, right: 0x598392, opening: true)

NSGraphicsContext.restoreGraphicsState()

let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().deletingLastPathComponent()
let temporaryDirectory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: temporaryDirectory, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: temporaryDirectory) }

let master = temporaryDirectory.appendingPathComponent("fabables-icon.png")
try rep.representation(using: .png, properties: [:])!.write(to: master)

let tauri = Process()
tauri.executableURL = URL(fileURLWithPath: "/usr/bin/env")
tauri.arguments = ["npx", "tauri", "icon", master.path]
tauri.currentDirectoryURL = root.appendingPathComponent("desktop")
try tauri.run()
tauri.waitUntilExit()
guard tauri.terminationStatus == 0 else { exit(tauri.terminationStatus) }
print("wrote desktop/src-tauri/icons/")
