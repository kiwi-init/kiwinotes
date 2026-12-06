import CoreGraphics
import Foundation
import XCTest
@testable import KiwiHelperCore

/// A ilha no notch (spec #1957, T2439): a geometria, o hover, os Ajustes e a gravação, sem tela. As telas são inventadas:
/// um MacBook de 14" (o notch de 189 × 32 pt) e um monitor sem notch.
final class IslandTests: XCTestCase {
    /// 1512 × 982 pt, com as duas áreas livres da barra de menus de 661,5 pt (o notch fica com 189 + 4).
    let notch = IslandScreen(frame: CGRect(x: 0, y: 0, width: 1512, height: 982),
                             visibleFrame: CGRect(x: 0, y: 0, width: 1512, height: 950), safeTop: 32,
                             leftArea: CGRect(x: 0, y: 950, width: 661.5, height: 32),
                             rightArea: CGRect(x: 850.5, y: 950, width: 661.5, height: 32))
    /// Um monitor externo à direita, com a barra de 24 pt.
    let external = IslandScreen(frame: CGRect(x: 1512, y: 0, width: 1920, height: 1080),
                                visibleFrame: CGRect(x: 1512, y: 0, width: 1920, height: 1056), safeTop: 0,
                                leftArea: nil, rightArea: nil)

    // MARK: - A tela e a janela

    func testScreenReadsTheNotchFromTheTwoFreeAreasPlusFour() {
        XCTAssertEqual(notch.notch, CGSize(width: 193, height: 32))
        XCTAssertEqual(notch.menuBar, 32)
        XCTAssertNil(external.notch)
        XCTAssertEqual(external.menuBar, 24)
        // Sem as duas áreas, não há notch, mesmo com a margem segura.
        XCTAssertNil(IslandScreen(frame: notch.frame, visibleFrame: notch.frame, safeTop: 32, leftArea: nil, rightArea: nil).notch)
    }

    func testWindowIsFixedCenteredAndSpillsFourPointsAboveTheTop() {
        let w = IslandLayout.windowFrame(on: notch)
        XCTAssertEqual(w.size, IslandLayout.window)
        XCTAssertEqual(w.midX, notch.frame.midX)
        XCTAssertEqual(w.maxY, notch.frame.maxY + 4)
        let e = IslandLayout.windowFrame(on: external)
        XCTAssertEqual(e.midX, external.frame.midX)
        XCTAssertEqual(e.maxY, external.frame.maxY + 4)
        // O tamanho não muda com o estado: só a forma anima dentro dela.
        XCTAssertEqual(IslandLayout.windowFrame(on: notch), w)
    }

    func testPickScreenFallsBackFromChosenToMainToBuiltInToFirst() {
        XCTAssertEqual(IslandLayout.pickScreen([external, notch], chosen: 1, main: 0), 1)
        // A escolhida saiu (desconectada): a principal.
        XCTAssertEqual(IslandLayout.pickScreen([external, notch], chosen: 5, main: 0), 0)
        XCTAssertEqual(IslandLayout.pickScreen([external, notch], chosen: nil, main: nil), 1)
        XCTAssertEqual(IslandLayout.pickScreen([external], chosen: nil, main: nil), 0)
        XCTAssertNil(IslandLayout.pickScreen([], chosen: nil, main: nil))
    }

    // MARK: - A forma

    func testRestShowsNothingAndIsOnlyTheNotch() {
        // Harry #3068: em repouso, sem ponto e sem asa. A forma guarda o notch (para o hover), invisível.
        let s = IslandLayout.shape(notch, stage: .rest, activity: nil)
        XCTAssertFalse(s.visible)
        XCTAssertEqual(s.width - 193, 0, "nenhuma largura além do notch")
        XCTAssertEqual(s.height, 32)
        XCTAssertEqual(s.offsetX, 0)
        XCTAssertFalse(s.shadow)
        let camera = IslandLayout.camera(s, screen: notch)
        XCTAssertEqual(camera.left, 0)
        XCTAssertEqual(camera.width, 193)
        // Sem notch, a pílula do repouso também não aparece.
        XCTAssertFalse(IslandLayout.shape(external, stage: .rest, activity: nil).visible)
        // Com uma atividade (a gravação, o ditado, o Kiwi), a forma aparece, com o ponto dela.
        XCTAssertTrue(IslandLayout.shape(notch, stage: .rest, activity: IslandActivitySize(left: 0, right: 26)).visible)
        XCTAssertTrue(IslandLayout.shape(external, stage: .rest, activity: IslandActivitySize(left: 22, right: 22)).visible)
    }

    func testPeekGrowsEightPointsWithShadow() {
        let rest = IslandLayout.shape(notch, stage: .rest, activity: nil)
        let peek = IslandLayout.shape(notch, stage: .peek, activity: nil)
        XCTAssertEqual(peek.width - rest.width, 8)
        XCTAssertEqual(peek.height - rest.height, 8)
        XCTAssertEqual(peek.offsetX, 0, "o espiar cresce igual para os dois lados do notch")
        XCTAssertTrue(peek.shadow)
        XCTAssertTrue(peek.visible)
        XCTAssertTrue(IslandLayout.shape(notch, stage: .open, activity: nil).visible)
        let pill = IslandLayout.shape(external, stage: .rest, activity: nil)
        let pillPeek = IslandLayout.shape(external, stage: .peek, activity: nil)
        XCTAssertEqual(pill.width, 44)
        XCTAssertEqual(pill.height, 22)
        XCTAssertEqual(pillPeek.width - pill.width, 8)
    }

    func testOpenIsWideWithBiggerShouldersAndNeverPastTheScreen() {
        let s = IslandLayout.shape(notch, stage: .open, activity: nil)
        XCTAssertEqual(s.width, 600)
        XCTAssertEqual(s.height, 32 + 150)
        XCTAssertEqual(s.shoulder, 19)
        XCTAssertEqual(s.corner, 24)
        XCTAssertEqual(s.offsetX, 0)
        XCTAssertTrue(s.wide)
        let small = IslandScreen(frame: CGRect(x: 0, y: 0, width: 500, height: 400), notch: nil, menuBar: 24)
        XCTAssertEqual(IslandLayout.shape(small, stage: .open, activity: nil).width, 500 - 60)
    }

    func testPillWithoutNotchFloatsSixPointsDownWithCapsuleCorners() {
        let s = IslandLayout.shape(external, stage: .rest, activity: nil)
        XCTAssertEqual(s.drop, 6)
        XCTAssertEqual(s.shoulder, 0)
        XCTAssertEqual(s.corner, 11)
        XCTAssertEqual(s.topCorner, 11)
        let open = IslandLayout.shape(external, stage: .open, activity: nil)
        XCTAssertEqual(open.corner, 24)
        XCTAssertEqual(open.topCorner, 24)
        XCTAssertEqual(open.height, 150)
    }

    func testActivityWingsAndItsOwnHoverInsteadOfTheShortcuts() {
        let rec = IslandRecording(kind: .meeting, since: 0)
        let s = IslandLayout.shape(notch, stage: .rest, activity: rec.size)
        XCTAssertEqual(s.width, 193 + IslandRecording.wing * 2)
        XCTAssertEqual(IslandRecording.wing, 72) // o tempo (40 pt) com a margem interna (spec #4418)
        XCTAssertEqual(s.height, 32)
        XCTAssertEqual(s.offsetX, 0)
        let hover = IslandLayout.shape(notch, stage: .open, activity: rec.size)
        XCTAssertEqual(hover.width, 340)
        XCTAssertEqual(hover.height, 32 + 64)
        // Sem notch, os controles ficam abaixo da faixa da pílula, com a altura inteira.
        XCTAssertEqual(IslandLayout.shape(external, stage: .open, activity: rec.size).height, 30 + 64)
        // Uma atividade sem hover próprio abre os atalhos.
        let bare = IslandActivitySize(left: 30, right: 0)
        XCTAssertEqual(IslandLayout.shape(notch, stage: .open, activity: bare).width, 600)
        // De um lado só, a forma sai do centro.
        XCTAssertEqual(IslandLayout.shape(notch, stage: .rest, activity: bare).offsetX, -15)
        // O conteúdo abaixo da câmera (o texto ao vivo da parte B): larga, centrada.
        let below = IslandLayout.shape(notch, stage: .rest, activity: IslandActivitySize(left: 44, right: 44, below: 40, belowWidth: 440))
        XCTAssertEqual(below.width, 440)
        XCTAssertEqual(below.height, 72)
        XCTAssertTrue(below.wide)
    }

    // MARK: - O hover e o clique pela forma, não pela janela

    func testOnlyTheShapeTakesTheMouseAndTheRestPassesThrough() {
        let rest = IslandLayout.shape(notch, stage: .rest, activity: nil)
        let r = IslandLayout.shapeOnScreen(rest, screen: notch)
        XCTAssertEqual(r.midX, notch.frame.midX)
        // No notch: sim. Ao lado dele, onde ficava a asa do ponto (o ícone da barra, #2614): não.
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: 756, y: 975), shape: rest, screen: notch))
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: 756 + 96 - 2, y: 965), shape: rest, screen: notch))
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: 756 + 96 + 20, y: 965), shape: rest, screen: notch))
        // No alto da tela, encostado na borda: sim.
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: 756, y: 982), shape: rest, screen: notch))
        // A barra de menus ao lado, e o que fica debaixo da janela transparente: não.
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: 500, y: 975), shape: rest, screen: notch))
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: 756, y: 900), shape: rest, screen: notch))
        // Aberta, a área cresce com a forma.
        let open = IslandLayout.shape(notch, stage: .open, activity: nil)
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: 756, y: 900), shape: open, screen: notch))
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: 756, y: 790), shape: open, screen: notch))
        // Sem notch, em repouso: a faixa do alto, no centro, da largura da pílula, desde a borda da tela.
        let pill = IslandLayout.shape(external, stage: .rest, activity: nil)
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: external.frame.midX, y: 1080 - 6 - 11), shape: pill, screen: external))
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: external.frame.midX, y: 1080 - 2), shape: pill, screen: external))
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: external.frame.midX + 21, y: 1080), shape: pill, screen: external))
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: external.frame.midX + 30, y: 1080 - 2), shape: pill, screen: external))
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: external.frame.midX, y: 1080 - 6 - 22 - 2), shape: pill, screen: external))
        // À vista (o espiar), os 6 pt acima da pílula solta não são dela.
        let pillPeek = IslandLayout.shape(external, stage: .peek, activity: nil)
        XCTAssertFalse(IslandLayout.hits(CGPoint(x: external.frame.midX, y: 1080 - 2), shape: pillPeek, screen: external))
        // O lugar de fora da forma (a gota, o gato), quando há.
        let extra = CGRect(x: 330, y: 60, width: 100, height: 40)
        XCTAssertTrue(IslandLayout.hits(CGPoint(x: 756, y: 982 + 4 - 80), shape: rest, screen: notch, extra: extra))
    }

    // MARK: - Os tempos do hover

    func testPeekAtOnceOpenAfterPointThreeAndContentDuringTheOpening() {
        var h = IslandHover()
        h.enter(now: 10)
        XCTAssertEqual(h.stage, .peek)
        XCTAssertEqual(h.nextDeadline, 10.3)
        XCTAssertFalse(h.tick(now: 10.29, inside: true))
        XCTAssertTrue(h.tick(now: 10.3, inside: true))
        XCTAssertEqual(h.stage, .open)
        XCTAssertFalse(h.contentShown)
        XCTAssertEqual(h.nextDeadline!, 10.39, accuracy: 1e-9)
        h.tick(now: 10.39, inside: true)
        XCTAssertTrue(h.contentShown)
        XCTAssertNil(h.nextDeadline, "parada, nada a esperar: nenhum relógio")
    }

    func testLeavingBeforePointThreeNeverOpens() {
        var h = IslandHover()
        h.enter(now: 0)
        h.exit(now: 0.2)
        h.tick(now: 0.31, inside: false)
        XCTAssertEqual(h.stage, .rest)
        XCTAssertNil(h.nextDeadline)
    }

    func testClosesPointOneAfterLeavingContentFirstThenTheShape() {
        var h = IslandHover()
        h.click(now: 0)
        h.tick(now: 0.1, inside: true)
        XCTAssertTrue(h.contentShown)
        h.exit(now: 1)
        XCTAssertFalse(h.tick(now: 1.09, inside: false))
        XCTAssertTrue(h.tick(now: 1.101, inside: false))
        XCTAssertFalse(h.contentShown, "o conteúdo some primeiro")
        XCTAssertEqual(h.stage, .open)
        XCTAssertFalse(h.tick(now: 1.17, inside: false))
        h.tick(now: 1.19, inside: false)
        XCTAssertEqual(h.stage, .rest)
    }

    func testComingBackWithinPointOneKeepsItOpen() {
        var h = IslandHover()
        h.click(now: 0)
        h.tick(now: 0.1, inside: true)
        h.exit(now: 1)
        h.enter(now: 1.05)
        h.tick(now: 1.2, inside: true)
        XCTAssertEqual(h.stage, .open)
        XCTAssertTrue(h.contentShown)
    }

    /// A forma cresce debaixo do ponteiro e o macOS avisa um "saiu" sem ele ter se mexido: a posição de verdade decide.
    func testAFalseExitFromTheShapeGrowingIsCheckedAgainstTheRealPointer() {
        var h = IslandHover()
        h.click(now: 0)
        h.tick(now: 0.1, inside: true)
        h.exit(now: 0.2)
        h.tick(now: 0.31, inside: true)
        XCTAssertEqual(h.stage, .open)
        XCTAssertTrue(h.contentShown)
        XCTAssertTrue(h.inside)
    }

    func testCloseAfterAShortcutDoesNotReopenUnderThePointer() {
        var h = IslandHover()
        h.click(now: 0)
        h.tick(now: 0.1, inside: true)
        h.close(now: 0.5)
        h.tick(now: 0.58, inside: true)
        XCTAssertEqual(h.stage, .peek)
        XCTAssertNil(h.nextDeadline)
        h.exit(now: 1)
        h.tick(now: 1.1, inside: false)
        XCTAssertEqual(h.stage, .rest)
    }

    func testCollapseClosesContentAndShapeAtOnce() {
        var h = IslandHover()
        h.click(now: 0)
        h.tick(now: 0.1, inside: true)
        h.collapse(inside: true)
        XCTAssertEqual(h.stage, .peek)
        XCTAssertFalse(h.contentShown)
        XCTAssertNil(h.nextDeadline)
        h.click(now: 1)
        h.collapse(inside: false)
        XCTAssertEqual(h.stage, .rest)
        XCTAssertFalse(h.inside)
    }

    // MARK: - Os Ajustes e a acessibilidade

    func testSettingsDefaultOnAndBlackAndRefuseBadValuesWithoutChangingAnything() {
        let d = IslandSettings.defaults
        XCTAssertTrue(d.on)
        XCTAssertEqual(d.appearance, .black)
        XCTAssertEqual(d.applying(["on": false]), IslandSettings(on: false, appearance: .black))
        XCTAssertEqual(d.applying(["appearance": "glass"]), IslandSettings(on: true, appearance: .glass))
        XCTAssertNil(d.applying(["on": "yes"]))
        XCTAssertNil(d.applying(["on": false, "appearance": "pink"]))
        XCTAssertNil(d.applying("on"))
        // Um campo das partes B e C não é erro aqui.
        XCTAssertEqual(d.applying(["dictation": "drop"]), d)
    }

    func testGlassFallsBackToBlackWithoutTheSystemGlass() {
        XCTAssertEqual(IslandAccessibility(reduceMotion: false, glass: true).appearance(.glass), .glass)
        XCTAssertEqual(IslandAccessibility(reduceMotion: false, glass: false).appearance(.glass), .black)
        XCTAssertEqual(IslandAccessibility(reduceMotion: true, glass: false).appearance(.black), .black)
    }

    // MARK: - A gravação

    func testRecordingClockPauseAndSaved() {
        var r = IslandRecording(kind: .meeting, since: 100)
        XCTAssertEqual(r.elapsed(now: 100 + 725.6), 725)
        XCTAssertEqual(IslandRecording.clock(725), "12:05")
        XCTAssertEqual(IslandRecording.clock(3723), "1:02:03")
        XCTAssertTrue(r.canPauseMine)
        r.setMinePaused(true)
        XCTAssertTrue(r.minePaused)
        XCTAssertEqual(r.elapsed(now: 200), 100, "o tempo segue com o mic pausado: o áudio do Mac continua gravando")
        r.stop(now: 300)
        XCTAssertFalse(r.isRecording)
        XCTAssertNil(r.size.hover, "o Salva não tem controles")
        XCTAssertFalse(r.gone(now: 301))
        XCTAssertTrue(r.gone(now: 301.2))
    }

    func testMacAudioHasNoMicToPause() {
        var r = IslandRecording(kind: .macAudio, since: 0)
        XCTAssertTrue(r.minePaused)
        XCTAssertFalse(r.canPauseMine)
        r.setMinePaused(false)
        XCTAssertTrue(r.minePaused)
    }

    func testShortcutsToRecordAreOffWhileRecording() {
        XCTAssertEqual(IslandShortcut.allCases.filter { $0.available(recording: true) }, [.dictate, .kiwi])
        XCTAssertEqual(IslandShortcut.allCases.filter { $0.available(recording: false) }, IslandShortcut.allCases)
        for s in IslandShortcut.allCases {
            guard let key = s.textKey else { continue }
            for locale in HelperLocale.supported {
                XCTAssertTrue(HelperLocale.has(key, locale: locale), "\(key) em \(locale)")
            }
        }
        XCTAssertEqual(IslandShortcut.kiwi.title, "Kiwi")
    }

    // MARK: - A data e a bateria

    func testDateInTheAppLanguage() {
        let d = Date(timeIntervalSince1970: 1_796_400_000) // 2026-12-04, uma sexta
        let utc = TimeZone(identifier: "UTC")!
        XCTAssertEqual(IslandInfo.date(d, locale: "pt", timeZone: utc), "sex., 4 de dez.")
        XCTAssertEqual(IslandInfo.date(d, locale: "en", timeZone: utc), "Fri, Dec 4")
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = utc
        // 16:00 em UTC: faltam 8 h; às 23:59, 1 min.
        XCTAssertEqual(IslandInfo.untilMidnight(d, calendar: cal), 8 * 3600)
        XCTAssertEqual(IslandInfo.untilMidnight(d.addingTimeInterval(8 * 3600 - 60), calendar: cal), 60)
    }

    func testBatteryFromThePowerSourceDescription() {
        let b = IslandBattery(description: ["Type": "InternalBattery", "Current Capacity": 82, "Max Capacity": 100, "Power Source State": "Battery Power"])
        XCTAssertEqual(b, IslandBattery(percent: 82, charging: false))
        XCTAssertEqual(b?.symbol, "battery.75percent")
        XCTAssertEqual(IslandBattery(description: ["Type": "InternalBattery", "Current Capacity": 40, "Max Capacity": 100, "Is Charging": true])?.charging, true)
        XCTAssertNil(IslandBattery(description: ["Type": "UPS", "Current Capacity": 40, "Max Capacity": 100]))
        XCTAssertNil(IslandBattery(description: ["Type": "InternalBattery", "Current Capacity": 40, "Max Capacity": 0]))
        XCTAssertEqual(IslandBattery(percent: 140, charging: false).percent, 100)
    }
}
