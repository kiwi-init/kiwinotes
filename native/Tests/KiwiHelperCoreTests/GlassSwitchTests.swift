import Combine
import XCTest
@testable import KiwiHelperCore

/// Spec #33 (T1298): "Reduce transparency" turned on with the app open takes the glass off at the next notice, and
/// turned off brings it back; the same for a rule that changes for any other reason. `on` only publishes changes.
final class GlassSwitchTests: XCTestCase {
    private let notice = Notification.Name("test.displayOptionsChanged")

    private func make(_ rule: @escaping () -> GlassRule) -> (GlassSwitch, NotificationCenter) {
        let center = NotificationCenter()
        return (GlassSwitch(center: center, name: notice, queue: nil, rule: rule), center)
    }

    func testReduceTransparencyLiveTurnsTheGlassOffAndBackOn() {
        var rule = GlassRule(osMajor: 26, reduceTransparency: false)
        let (glass, center) = make { rule }
        XCTAssertTrue(glass.on)
        rule.reduceTransparency = true
        XCTAssertTrue(glass.on, "nothing changes before the notice")
        center.post(name: notice, object: nil)
        XCTAssertFalse(glass.on)
        rule.reduceTransparency = false
        center.post(name: notice, object: nil)
        XCTAssertTrue(glass.on)
    }

    func testStartsOffBeforeMacOS26AndStaysOff() {
        var rule = GlassRule(osMajor: 25, reduceTransparency: false)
        let (glass, center) = make { rule }
        XCTAssertFalse(glass.on)
        rule.reduceTransparency = true
        center.post(name: notice, object: nil)
        rule.reduceTransparency = false
        center.post(name: notice, object: nil)
        XCTAssertFalse(glass.on, "no notice turns the glass on before macOS 26")
    }

    func testStartsOffWithReduceTransparencyAndComesOnWhenItGoes() {
        var rule = GlassRule(osMajor: 26, reduceTransparency: true)
        let (glass, center) = make { rule }
        XCTAssertFalse(glass.on)
        rule.reduceTransparency = false
        center.post(name: notice, object: nil)
        XCTAssertTrue(glass.on)
    }

    func testPublishesOnlyChanges() {
        var rule = GlassRule(osMajor: 26, reduceTransparency: false)
        let (glass, center) = make { rule }
        var seen: [Bool] = []
        let sink = glass.$on.dropFirst().sink { seen.append($0) }
        center.post(name: notice, object: nil)
        rule.reduceTransparency = true
        center.post(name: notice, object: nil)
        center.post(name: notice, object: nil)
        rule.reduceTransparency = false
        center.post(name: notice, object: nil)
        XCTAssertEqual(seen, [false, true])
        sink.cancel()
    }

    func testOtherNoticesDoNothing() {
        var rule = GlassRule(osMajor: 26, reduceTransparency: false)
        let (glass, center) = make { rule }
        rule.reduceTransparency = true
        center.post(name: Notification.Name("test.other"), object: nil)
        XCTAssertTrue(glass.on)
    }

    func testStopsListeningWhenGone() {
        var rule = GlassRule(osMajor: 26, reduceTransparency: false)
        var calls = 0
        let center = NotificationCenter()
        var glass: GlassSwitch? = GlassSwitch(center: center, name: notice, queue: nil) { calls += 1; return rule }
        XCTAssertEqual(calls, 1)
        glass = nil
        rule.reduceTransparency = true
        center.post(name: notice, object: nil)
        XCTAssertEqual(calls, 1)
        XCTAssertNil(glass)
    }
}
