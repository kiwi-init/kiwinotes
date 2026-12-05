import XCTest
@testable import KiwiHelperCore

/// Spec #71, part 1: "Mostrar o texto enquanto eu falo" in Ajustes › Ditado.
final class LiveTextSwitchTests: XCTestCase {
    private func fields(_ json: String) throws -> [String: Any] {
        try InboundMessage.decode(Data(#"{"type":"config.set",\#(json)}"#.utf8)).fields
    }
    private func session(_ s: LiveTextSwitch) -> LiveText? {
        s.session(sampleRate: 16_000, interval: LiveText.defaultInterval, window: LiveText.defaultWindow)
    }

    func testOffByDefault() {
        // Harry #3093: off until the app's setting turns it on.
        let s = LiveTextSwitch(environment: [:])
        XCTAssertFalse(s.isOn)
        XCTAssertNil(session(s), "no live text, so no timer and no decode")
    }

    func testOffInSettingsMeansNoDecode() throws {
        var s = LiveTextSwitch(environment: [:])
        s.apply(try fields(#""liveText":false"#))
        XCTAssertFalse(s.isOn)
        XCTAssertNil(session(s), "off: no session, so no timer and no decode during the dictation")
        s.apply(try fields(#""liveText":true"#))
        XCTAssertNotNil(session(s), "back on for the next dictation, without restarting")
    }

    func testAConfigWithoutTheFieldKeepsIt() throws {
        var s = LiveTextSwitch(environment: [:])
        s.apply(try fields(#""liveText":true"#))
        s.apply(try fields(#""cues":true"#))
        XCTAssertTrue(s.isOn, "another config.set doesn't turn it back off")
        s.apply(try fields(#""liveText":false"#))
        s.apply(try fields(#""cues":true"#))
        XCTAssertFalse(s.isOn, "nor back on")
    }

    func testTheEnvironmentStillForcesItOff() throws {
        var s = LiveTextSwitch(environment: ["KIWI_LIVE_TEXT": "off"])
        s.apply(try fields(#""liveText":true"#))
        XCTAssertFalse(s.isOn, "the CPU tests turn it off whatever the setting says")
        XCTAssertNil(session(s))
        // Any other value doesn't force anything: the setting decides (off by default, on once the app says so).
        var other = LiveTextSwitch(environment: ["KIWI_LIVE_TEXT": "on"])
        XCTAssertFalse(other.isOn)
        other.apply(try fields(#""liveText":true"#))
        XCTAssertTrue(other.isOn)
    }

    func testOnlyABooleanIsAccepted() throws {
        XCTAssertNil(LiveTextSwitch.validate(try fields(#""cues":true"#)), "absent is fine")
        XCTAssertNil(LiveTextSwitch.validate(try fields(#""liveText":false"#)))
        XCTAssertEqual(LiveTextSwitch.validate(try fields(#""liveText":"não""#)), "invalid_value")
        XCTAssertEqual(LiveTextSwitch.validate(try fields(#""liveText":null"#)), "invalid_value")
    }
}
