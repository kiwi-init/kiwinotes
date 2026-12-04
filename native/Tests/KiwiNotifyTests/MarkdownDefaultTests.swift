// O app padrão de Markdown (spec #1141 B, T1338) contra um macOS falso: nenhum teste chama o LaunchServices.

import XCTest

@testable import KiwiNotify

private let markdown = "net.daringfireball.markdown"
private let kiwiId = "com.exemplo.kiwi"
private let kiwiURL = URL(fileURLWithPath: "/Applications/Kiwi Notes.app")
private let editor = DefaultApp(id: "com.exemplo.editor", name: "Editor Exemplo")

/// Um macOS de mentira: quem abre cada tipo, quem diz abrir, os apps que existem e as trocas pedidas.
private final class FakeSystem: DefaultAppSystem {
    var defaults: [String: DefaultApp] = [:]
    var candidateURLs: [String: [URL]] = [:]
    var installed: Set<String> = []
    var refuse: Set<String> = []
    var sets: [(String, String)] = []
    var names: [String: String] = [kiwiId: "Kiwi Notes", editor.id: editor.name]

    func defaultApp(for type: String) -> DefaultApp? { defaults[type] }
    func candidates(for type: String) -> [URL] { candidateURLs[type] ?? [] }
    func setDefault(_ bundleId: String, for type: String) -> Bool {
        sets.append((bundleId, type))
        if refuse.contains(type) { return false }
        defaults[type] = DefaultApp(id: bundleId, name: names[bundleId] ?? bundleId)
        return true
    }
    func exists(_ bundleId: String) -> Bool { installed.contains(bundleId) }
}

final class MarkdownDefaultTests: XCTestCase {
    func testTypesComeFromBothExtensionsWithoutRepeating() {
        XCTAssertEqual(MarkdownDefault.extensions, ["md", "markdown"])
        XCTAssertEqual(MarkdownDefault.types { _ in markdown }, [markdown])
        XCTAssertEqual(MarkdownDefault.types { $0 == "md" ? markdown : "com.exemplo.markdown" }, [markdown, "com.exemplo.markdown"])
        XCTAssertEqual(MarkdownDefault.types { $0 == "md" ? markdown : nil }, [markdown])
    }

    func testAnAppThatDeclaresMarkdownCanTurnItOn() {
        let sys = FakeSystem()
        sys.defaults[markdown] = editor
        sys.candidateURLs[markdown] = [URL(fileURLWithPath: "/Applications/Editor Exemplo.app"), kiwiURL]
        let s = MarkdownDefault.status(selfId: kiwiId, selfURL: kiwiURL, types: [markdown], system: sys)
        XCTAssertEqual(s, MarkdownDefaultStatus(available: true, isDefault: false, selfId: kiwiId, currentId: editor.id, currentName: editor.name))
    }

    /// D4: um build de dev ou de worktree tem o mesmo bundle id, mas não declara o tipo. Outra cópia (a do release) estar
    /// na lista não basta: conta a URL deste `.app`.
    func testADevBuildIsNotAvailableEvenWithTheReleaseCopyInTheList() {
        let sys = FakeSystem()
        sys.candidateURLs[markdown] = [kiwiURL]
        let dev = URL(fileURLWithPath: "/tmp/exemplo/build/Kiwi Notes.app")
        let s = MarkdownDefault.status(selfId: kiwiId, selfURL: dev, types: [markdown], system: sys)
        XCTAssertFalse(s.available)
        XCTAssertFalse(s.isDefault)
    }

    func testOutsideAnAppNothingIsAvailable() {
        let sys = FakeSystem()
        sys.defaults[markdown] = editor
        sys.candidateURLs[markdown] = [kiwiURL]
        let s = MarkdownDefault.status(selfId: nil, selfURL: nil, types: [markdown], system: sys)
        XCTAssertEqual(s, MarkdownDefaultStatus(available: false, isDefault: false, selfId: nil, currentId: editor.id, currentName: editor.name))
    }

    func testOnOnlyWhenTheKiwiOpensEveryType() {
        let sys = FakeSystem()
        let other = "com.exemplo.markdown"
        sys.candidateURLs = [markdown: [kiwiURL], other: [kiwiURL]]
        sys.defaults = [markdown: DefaultApp(id: kiwiId, name: "Kiwi Notes"), other: editor]
        XCTAssertFalse(MarkdownDefault.status(selfId: kiwiId, selfURL: kiwiURL, types: [markdown, other], system: sys).isDefault)
        sys.defaults[other] = DefaultApp(id: kiwiId, name: "Kiwi Notes")
        XCTAssertTrue(MarkdownDefault.status(selfId: kiwiId, selfURL: kiwiURL, types: [markdown, other], system: sys).isDefault)
    }

    /// A pessoa trocou pelo Finder ("Abrir com" › "Alterar Tudo"): o estado lido acompanha.
    func testAChangeMadeInTheFinderShowsUp() {
        let sys = FakeSystem()
        sys.candidateURLs[markdown] = [kiwiURL]
        sys.defaults[markdown] = DefaultApp(id: kiwiId, name: "Kiwi Notes")
        XCTAssertTrue(MarkdownDefault.status(selfId: kiwiId, selfURL: kiwiURL, types: [markdown], system: sys).isDefault)
        sys.defaults[markdown] = editor
        let s = MarkdownDefault.status(selfId: kiwiId, selfURL: kiwiURL, types: [markdown], system: sys)
        XCTAssertFalse(s.isDefault)
        XCTAssertEqual(s.currentName, editor.name)
    }

    func testSetChangesEveryTypeAndSaysWhenTheSystemRefused() {
        let sys = FakeSystem()
        let other = "com.exemplo.markdown"
        XCTAssertTrue(MarkdownDefault.set(kiwiId, types: [markdown, other], system: sys))
        XCTAssertEqual(sys.sets.map(\.1), [markdown, other])
        sys.refuse = [markdown]
        sys.sets = []
        XCTAssertFalse(MarkdownDefault.set(editor.id, types: [markdown, other], system: sys))
        // Tenta os dois, mesmo depois da recusa do primeiro.
        XCTAssertEqual(sys.sets.map(\.1), [markdown, other])
        XCTAssertFalse(MarkdownDefault.set(kiwiId, types: [], system: sys))
    }

    func testTheStatusJSONFitsTheBufferOrSaysItDidNot() throws {
        let s = MarkdownDefaultStatus(available: true, isDefault: false, selfId: kiwiId, currentId: editor.id, currentName: "Éditor ✓")
        var buf = [CChar](repeating: 1, count: 512)
        let n = buf.withUnsafeMutableBufferPointer { writeJSON(s, to: $0.baseAddress, cap: Int32($0.count)) }
        XCTAssertGreaterThan(n, 0)
        XCTAssertEqual(buf[Int(n)], 0)
        let back = try JSONDecoder().decode(MarkdownDefaultStatus.self, from: Data(buf[0..<Int(n)].map { UInt8(bitPattern: $0) }))
        XCTAssertEqual(back, s)
        var tiny = [CChar](repeating: 0, count: 8)
        XCTAssertEqual(tiny.withUnsafeMutableBufferPointer { writeJSON(s, to: $0.baseAddress, cap: Int32($0.count)) }, -1)
    }
}
