import AppKit
import QuickLookThumbnailing

/// Finder のアイコン用サムネイル。埋め込み画像があればそれ、なければ形状を描く。
final class ThumbnailProvider: QLThumbnailProvider {
    override func provideThumbnail(for request: QLFileThumbnailRequest,
                                   _ handler: @escaping (QLThumbnailReply?, Error?) -> Void) {
        let url = request.fileURL
        let size = request.maximumSize
        guard let image = QLShared.embeddedThumbnail(url)
            ?? QLShared.render(url, size: CGSize(width: size.width * request.scale, height: size.height * request.scale))
        else { return handler(nil, nil) }

        // 縦横比を保って枠に収める
        let s = image.size
        let k = min(size.width / max(s.width, 1), size.height / max(s.height, 1))
        let fit = CGSize(width: s.width * k, height: s.height * k)
        handler(QLThumbnailReply(contextSize: fit) {
            image.draw(in: CGRect(origin: .zero, size: fit))
            return true
        }, nil)
    }
}
