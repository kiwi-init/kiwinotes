import XCTest
@testable import KiwiHelperCore

/// Spec #33 (T538): the glass only on macOS 26 or newer, with "Reduce transparency" off and no `KIWI_GLASS=off`;
/// otherwise each surface keeps today's look (harry #519, D3 a).
final class GlassRuleTests: XCTestCase {
    func testOnFromMacOS26() {
        XCTAssertTrue(GlassRule(osMajor: 26, reduceTransparency: false).on)
        XCTAssertTrue(GlassRule(osMajor: 27, reduceTransparency: false).on)
    }

    func testOffBeforeMacOS26() {
        for major in [14, 15, 25] {
            XCTAssertFalse(GlassRule(osMajor: major, reduceTransparency: false).on, "macOS \(major)")
        }
    }

    func testOffWithReduceTransparency() {
        XCTAssertFalse(GlassRule(osMajor: 26, reduceTransparency: true).on)
        XCTAssertFalse(GlassRule(osMajor: 15, reduceTransparency: true).on)
    }

    func testEnvironmentForcesItOff() {
        XCTAssertFalse(GlassRule(osMajor: 26, reduceTransparency: false, environment: ["KIWI_GLASS": "off"]).on)
        XCTAssertTrue(GlassRule(osMajor: 26, reduceTransparency: false, environment: [:]).on)
        XCTAssertTrue(GlassRule(osMajor: 26, reduceTransparency: false, environment: ["KIWI_GLASS": "on"]).on)
        XCTAssertFalse(GlassRule(osMajor: 15, reduceTransparency: false, environment: ["KIWI_GLASS": "on"]).on,
                       "nothing turns the glass on before macOS 26")
    }
}
