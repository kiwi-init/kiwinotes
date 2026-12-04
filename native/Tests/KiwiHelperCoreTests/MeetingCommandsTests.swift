import Foundation
import XCTest
@testable import KiwiHelperCore

private final class CommandFakeSource: MeetingAudioSource {
    var starts = 0
    var callback: (([Float], TimeInterval) -> Void)?
    func start(onSamples: @escaping ([Float], TimeInterval) -> Void) throws { starts += 1; callback = onSamples }
    func stop() {}
}

final class MeetingCommandsTests: XCTestCase {
    private func message(_ type: String, _ fields: [String: Any] = [:]) throws -> InboundMessage {
        try InboundMessage.decode(IPC.encode(type, id: "test", fields))
    }
    func testHeadlessAndMissingMicNeverStartEitherSourceOrAskPermission() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("kiwi-command-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let mine = CommandFakeSource(), system = CommandFakeSource()
        let capture = try MeetingCapture(root: root, mine: mine, system: system)
        var reads = 0
        var events: [String] = []
        let headless = MeetingCommands(capture: capture, headless: true, microphonePermission: { reads += 1; return "granted" }, emit: { events.append($0); _ = $1 })
        XCTAssertEqual(headless.handle(try message("meeting.start")).error, "headless_no_mic")
        XCTAssertEqual(headless.handle(try message("meeting.resumeMine")).error, "headless_no_mic")
        XCTAssertEqual(reads, 0)
        let denied = MeetingCommands(capture: capture, headless: false, microphonePermission: { "undetermined" }, emit: { events.append($0); _ = $1 })
        XCTAssertEqual(denied.handle(try message("meeting.start")).error, "microphone_permission")
        XCTAssertEqual(events, ["meeting.error"])
        XCTAssertEqual(mine.starts + system.starts, 0)
    }

    func testCommandsWithFakeTapDeliverSpoolAndWatermarkDrain() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("kiwi-command-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let mine = CommandFakeSource(), system = CommandFakeSource()
        let capture = try MeetingCapture(root: root, mine: mine, system: system, now: { 100 })
        var events: [(String, [String: Any])] = []
        let commands = MeetingCommands(capture: capture, headless: false, microphonePermission: { "granted" }, metadata: { ["output": "speaker"] }, emit: { events.append(($0, $1)) })
        XCTAssertFalse(commands.handle(try message("meeting.start", ["chunkDuration": "bad"])).ok)
        let result = commands.handle(try message("meeting.start", ["app": "Teams", "chunkDuration": 0.1]))
        XCTAssertTrue(result.ok)
        let session = try XCTUnwrap(result.data["session"] as? String)
        XCTAssertEqual(events.last?.0, "meeting.started")
        XCTAssertEqual(events.last?.1["output"] as? String, "speaker")
        mine.callback?(Array(repeating: 0.2, count: 1600), 100)
        system.callback?(Array(repeating: 0.4, count: 1600), 100)
        XCTAssertTrue(commands.handle(try message("meeting.pauseMine")).ok)
        XCTAssertTrue(commands.handle(try message("meeting.resumeMine")).ok)
        XCTAssertTrue(commands.handle(try message("meeting.stop")).ok)
        XCTAssertEqual(events.last?.0, "meeting.stopped")
        XCTAssertEqual((commands.handle(try message("meeting.pending")).data["chunks"] as? [[String: Any]])?.count, 2)
        for channel in ["mine", "system"] {
            XCTAssertTrue(commands.handle(try message("meeting.ack", ["session": session, "channel": channel, "finalThroughFrame": 1600, "contextFrames": 0])).ok)
        }
        XCTAssertTrue(capture.pendingChunks().isEmpty)
        XCTAssertFalse(commands.handle(try message("meeting.ack", ["session": session, "channel": "mine", "finalThroughFrame": -1])).ok)
    }
    /// A ilha (spec #1957, T2439): o "Áudio do Mac" grava só o canal do sistema. O mic da pessoa nem abre, então a
    /// permissão dele nem é pedida, e o canal "você" começa pausado.
    func testMacAudioOnlyNeverOpensTheMicNorNeedsItsPermission() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("kiwi-command-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let mine = CommandFakeSource(), system = CommandFakeSource()
        let capture = try MeetingCapture(root: root, mine: mine, system: system, now: { 100 })
        var events: [(String, [String: Any])] = []
        let commands = MeetingCommands(capture: capture, headless: false, microphonePermission: { "undetermined" }, emit: { events.append(($0, $1)) })
        XCTAssertEqual(commands.handle(try message("meeting.start", ["mine": "no"])).error, "invalid_value")
        XCTAssertEqual(commands.handle(try message("meeting.start", ["mine": true])).error, "microphone_permission")
        events.removeAll()
        XCTAssertTrue(commands.handle(try message("meeting.start", ["mine": false, "chunkDuration": 0.1])).ok)
        XCTAssertEqual(mine.starts, 0, "o mic não abre")
        XCTAssertEqual(system.starts, 1)
        XCTAssertTrue(capture.minePaused)
        XCTAssertEqual(events.last?.0, "meeting.started")
        XCTAssertEqual(events.last?.1["mine"] as? Bool, false)
        XCTAssertTrue(commands.handle(try message("meeting.stop")).ok)
        XCTAssertEqual(mine.starts, 0)
    }

    /// Revisão do T2439 (#2569): o atalho "pausar meu mic" alternava e abria o mic numa gravação só do áudio do Mac, e a
    /// ilha não mostrava. Agora o mic não abre por caminho nenhum: nem pelo atalho (o detector não alterna) nem pelo
    /// `meeting.resumeMine` (a captura recusa).
    func testMacAudioOnlyNeverOpensTheMicByThePauseShortcutNorByResumeMine() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("kiwi-command-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let mine = CommandFakeSource(), system = CommandFakeSource()
        let capture = try MeetingCapture(root: root, mine: mine, system: system, now: { 100 })
        let commands = MeetingCommands(capture: capture, headless: false, microphonePermission: { "granted" }, emit: { _, _ in })
        XCTAssertTrue(commands.handle(try message("meeting.start", ["mine": false, "chunkDuration": 0.1])).ok)
        XCTAssertTrue(capture.macAudioOnly)
        // O detector, como o Helper o chama no `meeting.started {mine: false}`.
        var detector = MeetingDetector()
        _ = detector.recordingStarted(app: nil, at: 0)
        var actions = detector.macAudioOnly()
        XCTAssertEqual(detector.recordingNow?.minePaused, true)
        // A pessoa aperta "pausar meu mic" para ter certeza, duas vezes, e o card do app pede para voltar.
        actions += detector.pauseMineShortcut(at: 1)
        actions += detector.pauseMineShortcut(at: 2)
        actions += detector.setMinePaused(false)
        XCTAssertFalse(actions.contains(.resumeMine), "\(actions)")
        for a in actions {
            if case .resumeMine = a { _ = commands.handle(try message("meeting.resumeMine")) }
        }
        XCTAssertEqual(detector.recordingNow?.minePaused, true)
        // O app manda o `meeting.resumeMine` direto: recusado, e o mic segue fechado.
        XCTAssertEqual(commands.handle(try message("meeting.resumeMine")).error, "mac_audio_only")
        XCTAssertEqual(mine.starts, 0, "o mic não abre")
        // A gravação seguinte, de reunião, volta a ter o mic.
        XCTAssertTrue(commands.handle(try message("meeting.stop")).ok)
        XCTAssertFalse(capture.macAudioOnly)
        XCTAssertTrue(commands.handle(try message("meeting.start", ["chunkDuration": 0.1])).ok)
        XCTAssertEqual(mine.starts, 1)
        XCTAssertTrue(commands.handle(try message("meeting.stop")).ok)
    }
}
