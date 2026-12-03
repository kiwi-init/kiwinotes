import Foundation
import XCTest
@testable import KiwiHelperCore

/// Spec #71 B (T601): the Service app's rules and its talk with the Kiwi app over `service.sock`, against a fake app.
final class ServiceLearnTests: XCTestCase {
    // MARK: - the selection (lead #652)

    func testOneWordOrShortLine() {
        XCTAssertEqual(ServiceLearn.selection("Cilo"), "Cilo")
        XCTAssertEqual(ServiceLearn.selection("  cube control  "), "cube control")
    }

    func testEmptyOrSeveralLinesGoBackUntouched() {
        XCTAssertNil(ServiceLearn.selection(nil))
        XCTAssertNil(ServiceLearn.selection(""))
        XCTAssertNil(ServiceLearn.selection("   "))
        XCTAssertNil(ServiceLearn.selection("Cilo\nSilo"))
        XCTAssertNil(ServiceLearn.selection("Cilo\r\n"))
        XCTAssertNil(ServiceLearn.selection(String(repeating: "a", count: LearnOffer.maxLength + 1)))
        XCTAssertNotNil(ServiceLearn.selection(String(repeating: "a", count: LearnOffer.maxLength)))
    }

    func testPrefillIsTheFirstSuggestionOrTheWord() {
        XCTAssertEqual(ServiceLearn.prefill("recieve", suggestions: ["receive", "relieve"]), "receive")
        XCTAssertEqual(ServiceLearn.prefill("Cilo", suggestions: []), "Cilo")
        XCTAssertEqual(ServiceLearn.prefill("Cilo", suggestions: ["Cilo", "Silo"]), "Silo")
        XCTAssertEqual(ServiceLearn.prefill("Cilo", suggestions: [""]), "Cilo")
    }

    func testTimeoutsFitUnderTheCap() {
        XCTAssertLessThan(ServiceLearn.cardTimeout, ServiceLearn.answerTimeout)
        XCTAssertLessThan(ServiceLearn.answerTimeout, ServiceLearn.serviceTimeout)
    }

    // MARK: - the socket path

    func testSocketNextToTheSidecarSocket() {
        XCTAssertEqual(ServiceLearn.socketPath(environment: [:], home: "/Users/ana"),
                       "/Users/ana/Library/Application Support/KiwiNotes/service.sock")
        XCTAssertEqual(ServiceLearn.socketPath(environment: ["KIWI_DATA_DIR": "/tmp/kiwi-x"], home: "/Users/ana"), "/tmp/kiwi-x/service.sock")
        XCTAssertEqual(ServiceLearn.socketPath(environment: ["KIWI_DATA_DIR": ""], home: "/Users/ana"),
                       "/Users/ana/Library/Application Support/KiwiNotes/service.sock")
        XCTAssertNil(ServiceLearn.socketPath(environment: ["KIWI_DATA_DIR": "/tmp/" + String(repeating: "d", count: 120)], home: "/Users/ana"))
    }

    // MARK: - the talk with the app

    func testRequestLine() throws {
        let message = try InboundMessage.decode(try ServiceLearn.request(word: "Cilo").dropLast())
        XCTAssertEqual(message.type, "service.learn")
        XCTAssertEqual(message.id, "1")
        XCTAssertEqual(message.string("word"), "Cilo")
    }

    func testColdNoAppGivesNothingAtOnce() {
        let start = Date()
        XCTAssertNil(ServiceLearnClient.ask("Cilo", path: tempPath(), timeout: 5))
        XCTAssertLessThan(Date().timeIntervalSince(start), 1)
    }

    func testAddedGivesTheRightWord() throws {
        let app = try FakeApp(path: tempPath()) { word in ["to": word == "Cilo" ? "SILO" : "?"] }
        XCTAssertEqual(ServiceLearnClient.ask("Cilo", path: app.path, timeout: 5), "SILO")
        XCTAssertEqual(app.asked, ["Cilo"])
    }

    func testClosedCardGivesNothing() throws {
        let app = try FakeApp(path: tempPath()) { _ in [:] }
        XCTAssertNil(ServiceLearnClient.ask("Cilo", path: app.path, timeout: 5))
    }

    func testFailedAnswerGivesNothing() throws {
        let app = try FakeApp(path: tempPath(), ok: false) { _ in ["to": "SILO"] }
        XCTAssertNil(ServiceLearnClient.ask("Cilo", path: app.path, timeout: 5))
    }

    func testNoAnswerInTimeGivesNothing() throws {
        let app = try FakeApp(path: tempPath(), silent: true) { _ in ["to": "SILO"] }
        let start = Date()
        XCTAssertNil(ServiceLearnClient.ask("Cilo", path: app.path, timeout: 0.4))
        XCTAssertLessThan(Date().timeIntervalSince(start), 2)
    }

    func testAppClosingGivesNothing() throws {
        let app = try FakeApp(path: tempPath(), hangUp: true) { _ in ["to": "SILO"] }
        let start = Date()
        XCTAssertNil(ServiceLearnClient.ask("Cilo", path: app.path, timeout: 5))
        XCTAssertLessThan(Date().timeIntervalSince(start), 2)
    }

    func testBadRightWordGivesNothing() throws {
        let app = try FakeApp(path: tempPath()) { _ in ["to": "uma\nduas"] }
        XCTAssertNil(ServiceLearnClient.ask("Cilo", path: app.path, timeout: 5))
    }

    private func tempPath() -> String {
        "/tmp/kiwi-svc-\(getpid())-\(UUID().uuidString.prefix(8)).sock"
    }
}

/// The Kiwi app's side of `service.sock`, faked: answers each `service.learn` with `data`.
private final class FakeApp {
    let path: String
    private let listener: SocketListener
    private let lock = NSLock()
    private var words: [String] = []
    private var connections: [SocketConnection] = []
    var asked: [String] { lock.lock(); defer { lock.unlock() }; return words }

    init(path: String, ok: Bool = true, silent: Bool = false, hangUp: Bool = false, data: @escaping (String) -> [String: Any]) throws {
        self.path = path
        listener = try SocketListener(path: path)
        let thread = Thread { [listener, weak self] in
            guard let connection = try? listener.accept() else { return }
            self?.lock.lock()
            self?.connections.append(connection)
            self?.lock.unlock()
            connection.onMessage = { message in
                guard message.type == "service.learn", let word = message.string("word"), let id = message.id else { return }
                self?.lock.lock()
                self?.words.append(word)
                self?.lock.unlock()
                if hangUp { return connection.close() }
                guard !silent, let line = try? IPC.result(id: id, ok: ok, error: ok ? nil : "failed", data(word)) else { return }
                connection.send(line)
            }
            connection.start()
        }
        thread.start()
    }

    deinit {
        lock.lock()
        connections.forEach { $0.close() }
        lock.unlock()
    }
}
