// Mac 用の AI 補助プログラム。Apple Intelligence（FoundationModels）でタグの提案と整理をする。
// Rust 側（src/ai.rs）がアプリに同梱したこのプログラムを起動し、標準入力に JSON を渡して標準出力の JSON を受け取る。
//   fabables-ai status   → {"available": true} / {"available": false, "reason": "notEnabled"}
//   fabables-ai suggest  ← {"instructions": "...", "prompt": "..."}  → {"tags": [...]}
//   fabables-ai cleanup  ← {"tags": [{"name": "...", "count": 3}]}   → {"pairs": [["a", "b"]], "vague": [...]}
// 失敗したときは {"error": {"code": "...", "detail": "..."}} を出して終了コード 1 で終わる。
// cleanup は時間がかかるので、進み具合を標準エラーに 1 行ずつ出す: {"phase": "verify", "done": 3, "total": 12}
import Foundation
import FoundationModels

func emit(_ value: Any) {
    let data = (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
}

/// 進み具合。phase は candidates（候補探し）→ verify（同じものか確認）→ vague（曖昧なタグ探し）。
func progress(_ phase: String, _ done: Int, _ total: Int) {
    guard let data = try? JSONSerialization.data(withJSONObject: ["phase": phase, "done": done, "total": total]) else { return }
    FileHandle.standardError.write(data + Data("\n".utf8))
}

func fail(_ code: String, _ detail: String = "") -> Never {
    emit(["error": ["code": code, "detail": detail]])
    exit(1)
}

func readInput() -> [String: Any] {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { fail("badInput") }
    return obj
}

func unavailableReason() -> String? {
    guard #available(macOS 26, *) else { return "osTooOld" }
    switch SystemLanguageModel.default.availability {
    case .available: return nil
    case .unavailable(.deviceNotEligible): return "deviceNotEligible"
    case .unavailable(.appleIntelligenceNotEnabled): return "notEnabled"
    case .unavailable(.modelNotReady): return "notReady"
    case .unavailable: return "other"
    }
}

@available(macOS 26, *)
func errorCode(_ error: Error) -> String {
    if let e = error as? LanguageModelSession.GenerationError {
        switch e {
        case .guardrailViolation: return "guardrail"
        case .exceededContextWindowSize: return "contextTooLong"
        case .unsupportedLanguageOrLocale: return "unsupportedLanguage"
        default: break
        }
    }
    return "failed"
}

// MARK: - タグ提案

@available(macOS 26, *)
@Generable
struct TagSuggestionOutput {
    @Guide(description: "3Dプリント用モデルを分類する短いタグ。日本語の名詞で1〜10文字程度。", .count(3...6))
    var tags: [String]
}

@available(macOS 26, *)
func suggest(_ input: [String: Any]) async throws -> [String: Any] {
    let session = LanguageModelSession(instructions: input["instructions"] as? String ?? "")
    let response = try await session.respond(
        to: input["prompt"] as? String ?? "",
        generating: TagSuggestionOutput.self,
        options: GenerationOptions(temperature: 0.3)
    )
    return ["tags": response.content.tags]
}

// MARK: - タグ整理
// オンデバイスのモデルは一度に全体を判断させると外れが多いので、「候補を出す」と「1 組ずつ確かめる」を分けている。

@available(macOS 26, *)
@Generable
struct SynonymCandidates {
    @Guide(description: "1つにまとめられるタグの組。該当がなければ空。", .maximumCount(10))
    var groups: [SynonymCandidate]
}

@available(macOS 26, *)
@Generable
struct SynonymCandidate {
    @Guide(description: "同じものを指すタグ。一覧の表記そのまま。", .count(2...3))
    var tags: [String]
}

@available(macOS 26, *)
@Generable
struct SingleCandidates {
    @Guide(description: "整理対象タグ1つにつき1件。整理対象以外のタグは含めない。", .maximumCount(12))
    var decisions: [SingleCandidate]
}

@available(macOS 26, *)
@Generable
struct SingleCandidate {
    @Guide(description: "整理対象タグの名前（そのまま）")
    var tag: String
    @Guide(description: "同じものを指す『よく使うタグ』の表記。なければ空文字。")
    var mergeInto: String
}

@available(macOS 26, *)
@Generable
struct SameVerdict {
    @Guide(description: "AとBが同じ物を指す言葉なら true（翻訳・カタカナ表記・綴り間違い・同義語を含む）。一方が他方の一種・部品・用途・関連品なら false。")
    var same: Bool
}

@available(macOS 26, *)
@Generable
struct PartOfSpeech {
    @Guide(.anyOf(["名詞", "形容詞", "動詞", "その他"]))
    var partOfSpeech: String
}

/// 比較用のキー。大文字小文字・全角半角・アクセント・空白や記号の違いを落とす。
func foldKey(_ name: String) -> String {
    let folded = name.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    return String(folded.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(Character.init))
}

@available(macOS 26, *)
func synonymCandidates(_ tags: [String]) async throws -> [[String]] {
    let session = LanguageModelSession(instructions: """
        3Dプリント用モデルライブラリのタグを整理します。
        タグ一覧から、同じものを指していて1つにまとめられるタグの組を出してください。
        対象: 同義語・言い換え（keychain と keyring）、英語と日本語（toy と おもちゃ）、綴り間違い（lamp と lampo）。
        対象外: 一方が他方の一種・部品・関連品なだけのもの（gear と gearbox、card と cardholder）。
        1つの組は2〜3個まで。ほとんどのタグはどの組にも入らないのが普通です。自信がないものは出さない。
        """)
    let response = try await session.respond(
        to: "タグ一覧: \(tags.joined(separator: ", "))",
        generating: SynonymCandidates.self,
        options: GenerationOptions(temperature: 0)
    )
    return response.content.groups.map(\.tags)
}

/// 1 件だけのタグそれぞれについて、まとめられそうなよく使うタグの候補（未検証）。
@available(macOS 26, *)
func singleCandidates(singles: [String], common: [String], step: () -> Void) async -> [(String, String)] {
    var result: [(String, String)] = []
    // まとめて渡すと後半の精度が落ちるので小分けにする
    for start in stride(from: 0, to: singles.count, by: 12) {
        let chunk = Array(singles[start..<min(start + 12, singles.count)])
        let session = LanguageModelSession(instructions: """
            3Dプリント用モデルのタグを整理します。整理対象のタグ1つずつについて、
            よく使うタグの中に同じものを指す語（同義語・言い換え・綴り間違い・日本語と英語の違い）があればその表記を答えます。
            例: lamp → ライト、tool → 工具、keyring → keychain。
            上位の分類・関連があるだけの語は選ばない。迷ったら空文字。
            """)
        // 1 回分が失敗しても残りは続ける
        guard let response = try? await session.respond(
            to: "よく使うタグ: \(common.joined(separator: ", "))\n整理対象: \(chunk.joined(separator: ", "))",
            generating: SingleCandidates.self,
            options: GenerationOptions(temperature: 0)
        ) else { step(); continue }
        step()
        result += response.content.decisions
            .filter { chunk.contains($0.tag) && common.contains($0.mergeInto) && $0.tag != $0.mergeInto }
            .map { ($0.tag, $0.mergeInto) }
    }
    return result
}

/// 2 つのタグを 1 つにまとめてよいか。
/// オンデバイスのモデルは「一種・部品」を同じと言いがちなので、
/// 複合語（gear と gearbox）はルールで弾き、残りは向きを入れ替えて 2 回聞いて両方 true のときだけ採る。
@available(macOS 26, *)
func isSame(_ a: String, _ b: String) async throws -> Bool {
    let ka = foldKey(a), kb = foldKey(b)
    if ka != kb, ka.contains(kb) || kb.contains(ka), abs(ka.count - kb.count) >= 3 { return false }
    guard try await askSame(a, b) else { return false }
    return try await askSame(b, a)
}

@available(macOS 26, *)
func askSame(_ a: String, _ b: String) async throws -> Bool {
    let session = LanguageModelSession(instructions: """
        2つのタグが同じ物を指す言葉かを判定します。
        同じ（true）: 英語と日本語の翻訳（toy と おもちゃ）、カタカナ表記（tool と ツール）、綴り間違い（lamp と lampo）、同義語（keychain と keyring）。
        違う（false）: 一方が他方の一種（fidget と fidgetspinner、tool と knife）、部品・付属品（card と cardholder、gear と gearbox）、関連があるだけ（airtag と keyring）。
        """)
    let response = try await session.respond(to: "A: \(a)\nB: \(b)", generating: SameVerdict.self, options: GenerationOptions(temperature: 0))
    return response.content.same
}

/// 物の種類を表さない語（形容詞）か。「曖昧か」と聞くより品詞で聞く方が安定する。
@available(macOS 26, *)
func isVague(_ tag: String) async throws -> Bool {
    let session = LanguageModelSession(instructions: "単語の品詞を答えます。英単語は辞書で最も一般的な品詞を答えます。")
    let response = try await session.respond(to: "単語「\(tag)」", generating: PartOfSpeech.self, options: GenerationOptions(temperature: 0))
    // 動詞は stand / pass のように名詞としても使う語が多いので対象にしない
    return response.content.partOfSpeech == "形容詞"
}

@available(macOS 26, *)
func cleanup(_ input: [String: Any]) async throws -> [String: Any] {
    var usage: [String: Int] = [:]
    for item in input["tags"] as? [[String: Any]] ?? [] {
        if let name = item["name"] as? String { usage[name] = item["count"] as? Int ?? 0 }
    }
    let names = usage.keys.sorted { usage[$0]! != usage[$1]! ? usage[$0]! > usage[$1]! : $0 < $1 }
    let singles = names.filter { usage[$0]! <= 1 }
    let common = names.filter { usage[$0]! >= 2 }

    // 並び順で見落としが変わるので、使用数順と名前順の 2 回聞いて合わせる。候補出しが失敗しても続ける
    let top = Array(names.prefix(120))
    let hasSingles = !common.isEmpty && !singles.isEmpty
    let candidateSteps = 2 + (hasSingles ? (singles.count + 11) / 12 : 0)
    var stepDone = 0
    let step = { stepDone += 1; progress("candidates", stepDone, candidateSteps) }
    progress("candidates", 0, candidateSteps)
    var groups = (try? await synonymCandidates(top)) ?? []
    step()
    groups += (try? await synonymCandidates(top.sorted { $0.localizedStandardCompare($1) == .orderedAscending })) ?? []
    step()
    var candidates: [(String, String)] = []
    for group in groups {
        let valid = group.filter { usage[$0] != nil }
        candidates += valid.dropFirst().map { (valid[0], $0) }
    }
    if hasSingles {
        candidates += await singleCandidates(singles: singles, common: Array(common.prefix(80)), step: step)
    }
    var seen = Set<String>()
    candidates = candidates.filter { $0.0 != $0.1 && seen.insert($0.0 < $0.1 ? "\($0.0)\u{0}\($0.1)" : "\($0.1)\u{0}\($0.0)").inserted }

    var pairs: [[String]] = []
    progress("verify", 0, candidates.count)
    for (i, (a, b)) in candidates.enumerated() {
        if (try? await isSame(a, b)) == true { pairs.append([a, b]) }
        progress("verify", i + 1, candidates.count)
    }
    let merged = Set(pairs.flatMap { $0 })
    let rest = singles.filter { !merged.contains($0) }
    var vague: [String] = []
    progress("vague", 0, rest.count)
    for (i, tag) in rest.enumerated() {
        if (try? await isVague(tag)) == true { vague.append(tag) }
        progress("vague", i + 1, rest.count)
    }
    return ["pairs": pairs, "vague": vague]
}

// MARK: - 入口

let command = CommandLine.arguments.dropFirst().first ?? ""
if command == "status" {
    let reason = unavailableReason()
    emit(reason.map { ["available": false, "reason": $0] } ?? ["available": true])
    exit(0)
}
if let reason = unavailableReason() { fail("unavailable", reason) }

@available(macOS 26, *)
func run(_ command: String, _ input: [String: Any]) async {
    do {
        switch command {
        case "suggest": emit(try await suggest(input))
        case "cleanup": emit(try await cleanup(input))
        default: fail("badInput", command)
        }
    } catch {
        fail(errorCode(error), error.localizedDescription)
    }
}

if #available(macOS 26, *) {
    await run(command, readInput())
}
