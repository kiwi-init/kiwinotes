import CoreGraphics
import Foundation
import XCTest
@testable import KiwiHelperCore

/// A margem interna da ilha (spec #4418, harry #4409): a borda de verdade em cada altura, a margem que as views usam, as
/// asas largas o bastante para ela e a medida dos quadros da sondagem.
final class IslandMarginTests: XCTestCase {
    /// O MacBook de 14" (o notch de 189 + 4 × 32 pt) e um monitor sem notch, como nos outros testes da ilha.
    let notch = IslandScreen(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), notch: CGSize(width: 193, height: 32), menuBar: 32)
    let external = IslandScreen(frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), notch: nil, menuBar: 24)

    // MARK: - A borda

    func testEdgeFollowsTheShoulderTheSideAndTheBottomCorner() {
        let s = IslandShape(width: 600, height: 120, shoulder: 19, corner: 24, topCorner: 0)
        let h: CGFloat = 124
        // O ombro sai do lado do retângulo, em cima, e chega à lateral na altura dele.
        XCTAssertEqual(IslandLayout.edge(s, width: 600, height: h, y: 0), 0, accuracy: 0.001)
        XCTAssertEqual(IslandLayout.edge(s, width: 600, height: h, y: 19), 19, accuracy: 0.001)
        // A curva do ombro: y = o·u², x = o·(2u − u²), com u = ½.
        XCTAssertEqual(IslandLayout.edge(s, width: 600, height: h, y: 19 / 4), 19 * 0.75, accuracy: 0.001)
        XCTAssertEqual(IslandLayout.edge(s, width: 600, height: h, y: 60), 19, accuracy: 0.001)
        // O canto de baixo: na metade dele, o arco entrou c·(1 − √3/2); no fundo, o canto inteiro.
        XCTAssertEqual(IslandLayout.edge(s, width: 600, height: h, y: h - 12), 19 + 24 * (1 - 3.0.squareRoot() / 2), accuracy: 0.001)
        XCTAssertEqual(IslandLayout.edge(s, width: 600, height: h, y: h), 19 + 24, accuracy: 0.001)
    }

    func testEdgeOfThePillWithoutNotchIsRoundOnTop() {
        // A pílula de 30 pt: os cantos de cima e de baixo são meia altura, e o meio encosta no lado.
        let s = IslandLayout.shape(external, stage: .rest, activity: IslandKiwiLayout.wings)
        XCTAssertEqual(s.height, IslandLayout.pillActive)
        XCTAssertEqual(IslandLayout.edge(s, width: s.width, height: s.height, y: 0), 15, accuracy: 0.001)
        XCTAssertEqual(IslandLayout.edge(s, width: s.width, height: s.height, y: 15), 0, accuracy: 0.001)
        XCTAssertEqual(IslandLayout.edge(s, width: s.width, height: s.height, y: 30), 15, accuracy: 0.001)
    }

    func testSideIsTheDeepestEdgeOfTheBandPlusTheInset() {
        let s = IslandShape(width: 600, height: 120, shoulder: 19, corner: 24, topCorner: 0)
        // Uma faixa no meio da lateral: o ombro mais a margem.
        XCTAssertEqual(IslandLayout.side(s, screen: notch, top: 40, bottom: 80), 19 + IslandLayout.inset)
        // Uma faixa que desce até o canto: a margem cresce com ele, nunca encosta.
        let low = IslandLayout.side(s, screen: notch, top: 40, bottom: 118)
        XCTAssertGreaterThan(low, 19 + IslandLayout.inset)
        XCTAssertGreaterThanOrEqual(low, IslandLayout.edge(s, width: 600, height: 124, y: 118) + IslandLayout.inset)
    }

    // MARK: - O que as views usam

    func testKiwiConversationKeepsTheInsetFromTheRealEdge() {
        // Antes: 22 pt do retângulo, e com notch o ombro de 19 pt deixava o texto a 3 pt da borda (harry #4409).
        let withNotch = IslandKiwiLayout.padding(notch: true)
        XCTAssertGreaterThanOrEqual(withNotch - IslandLayout.shoulderWide, IslandLayout.inset)
        XCTAssertEqual(withNotch, 37)
        XCTAssertEqual(IslandKiwiLayout.padding(notch: false), 18)
        XCTAssertEqual(IslandKiwiLayout.textWidth(notch: true), IslandKiwiLayout.width - 2 * 37)
        // A última linha (16 pt acima do fundo) fica pelo menos a margem longe do canto de baixo.
        let s = IslandShape(width: 600, height: 200, shoulder: IslandLayout.shoulderWide, corner: IslandLayout.cornerWide, topCorner: 0)
        XCTAssertGreaterThanOrEqual(withNotch - IslandLayout.edge(s, width: 600, height: 204, y: 204 - IslandKiwiLayout.bottom),
                                    IslandLayout.inset)
    }

    func testTheLiveTextAndTheDropKeepTheInset() {
        XCTAssertGreaterThanOrEqual(IslandLayout.wideSide(notch: true, bottomGap: IslandDictation.belowBottomGap),
                                    IslandLayout.shoulderWide + IslandLayout.inset)
        XCTAssertGreaterThan(IslandDictation.belowBottomGap, 8)
        // A gota de 38 pt: a ponta redonda entra 1,8 pt na altura de um ícone de 16, mais a margem.
        XCTAssertEqual(IslandDictationDrop.side, 18)
    }

    /// Cada asa cabe o conteúdo dela com a margem de fora medida na forma de verdade, nas duas telas, em repouso e no espiar.
    func testEveryWingFitsItsContentWithTheInset() {
        let cases: [(String, IslandActivitySize, left: CGFloat, right: CGFloat)] = [
            ("kiwi", IslandKiwiLayout.wings, 8, 18),
            ("gravação", IslandActivitySize(left: IslandRecording.wing, right: IslandRecording.wing), 14, 40),
            ("ditado", IslandActivitySize(left: IslandDictation.wing, right: IslandDictation.wing), 12, 28),
            ("gota", IslandActivitySize(left: 0, right: IslandLayout.dotWing), 0, 8),
        ]
        for (name, size, left, right) in cases {
            for stage in [IslandStage.rest, .peek] {
                let s = IslandLayout.shape(notch, stage: stage, activity: size)
                let side = IslandLayout.stripSide(s, screen: notch)
                let cam = IslandLayout.camera(s, screen: notch)
                if left > 0 { XCTAssertGreaterThanOrEqual(cam.left, side + left + IslandLayout.cameraGap, "\(name) \(stage) esquerda") }
                XCTAssertGreaterThanOrEqual(s.width - cam.left - cam.width, side + right + IslandLayout.cameraGap, "\(name) \(stage) direita")
            }
        }
    }

    func testWingSideCoversTheShapesOfBothScreens() {
        XCTAssertEqual(IslandLayout.wingSide, 24)
        for screen in [notch, external] {
            let s = IslandLayout.shape(screen, stage: .rest, activity: IslandKiwiLayout.wings)
            XCTAssertLessThanOrEqual(IslandLayout.stripSide(s, screen: screen), IslandLayout.wingSide)
        }
    }

    // MARK: - A medida dos quadros

    /// Uma imagem de `w` × `h`, transparente, com a forma opaca e preta de `x0` a `x1` em todas as linhas.
    private func image(_ w: Int, _ h: Int, shape x0: Int, _ x1: Int) -> [UInt8] {
        var data = [UInt8](repeating: 0, count: w * h * 4)
        for y in 0..<h { for x in x0...x1 { data[(y * w + x) * 4 + 3] = 255 } }
        return data
    }

    private func paint(_ data: inout [UInt8], _ w: Int, _ x: Int, _ y: Int, _ v: UInt8 = 255) {
        let i = (y * w + x) * 4
        data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255
    }

    func testMeasureTakesTheClosestContentToEachSideRowByRow() {
        var data = image(40, 10, shape: 5, 34)
        paint(&data, 40, 12, 3)
        paint(&data, 40, 30, 5)
        paint(&data, 40, 9, 7) // a linha mais perto da esquerda
        let m = IslandMargin.measure(data, width: 40, height: 10, x0: 0, y0: 0, x1: 40, y1: 10)
        XCTAssertEqual(m, IslandMargin.Result(left: 4, right: 4, rows: 3))
    }

    func testMeasureFollowsTheEdgeOfEachRow() {
        // Uma linha onde a forma entra mais (o canto): a margem se mede dali.
        var data = image(40, 4, shape: 5, 34)
        for x in 5..<11 { data[(2 * 40 + x) * 4 + 3] = 0 }
        paint(&data, 40, 14, 2)
        XCTAssertEqual(IslandMargin.measure(data, width: 40, height: 4, x0: 0, y0: 0, x1: 40, y1: 4)?.left, 3)
    }

    func testMeasureIgnoresTheShadowTheDarkAndTheGlassRim() {
        var data = image(40, 3, shape: 5, 34)
        // A sombra (alfa baixo) fora da forma não é forma, e o cinza escuro do vidro sem fundo não é conteúdo.
        data[(1 * 40 + 2) * 4 + 3] = 90
        paint(&data, 40, 20, 1, 40)
        XCTAssertNil(IslandMargin.measure(data, width: 40, height: 3, x0: 0, y0: 0, x1: 40, y1: 3))
        // O brilho da borda do vidro, colado nela: só conta sem o `rim`.
        paint(&data, 40, 5, 1)
        XCTAssertEqual(IslandMargin.measure(data, width: 40, height: 3, x0: 0, y0: 0, x1: 40, y1: 3)?.left, 0)
        XCTAssertNil(IslandMargin.measure(data, width: 40, height: 3, x0: 0, y0: 0, x1: 40, y1: 3, rim: 2))
    }

    func testMeasureStaysInsideTheRect() {
        var data = image(40, 4, shape: 0, 39)
        paint(&data, 40, 2, 1)
        paint(&data, 40, 20, 1)
        // Só de 10 a 30: o pixel claro em 2 fica de fora.
        XCTAssertEqual(IslandMargin.measure(data, width: 40, height: 4, x0: 10, y0: 0, x1: 30, y1: 4), IslandMargin.Result(left: 10, right: 9, rows: 1))
    }
}
