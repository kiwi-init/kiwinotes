import CoreGraphics
import Foundation
import XCTest
@testable import KiwiHelperCore

/// O Kiwi na ilha (spec #1957, parte C, T2441): a escolha nos Ajustes, quem mostra o gato, o tamanho da conversa e o gato
/// embaixo da ilha. As telas e os textos são inventados.
final class IslandKiwiTests: XCTestCase {
    func testSettingsKiwiFormDefaultsToGrowAndRefusesBadValues() {
        let d = IslandSettings.defaults
        XCTAssertEqual(d.kiwi, .grow)
        XCTAssertEqual(d.applying(["kiwi": "cat"])?.kiwi, .cat)
        XCTAssertEqual(d.applying(["kiwi": "cat", "appearance": "glass"]), IslandSettings(on: true, appearance: .glass, kiwi: .cat))
        XCTAssertNil(d.applying(["kiwi": "dog"]))
        XCTAssertNil(d.applying(["kiwi": true]))
    }

    func testTheIslandTakesTheKiwiOnlyWhenOnRunningAndOnThisSpace() {
        let on = IslandSettings(on: true, appearance: .black, kiwi: .cat)
        XCTAssertEqual(IslandKiwiLayout.route(settings: on, running: true, onActiveSpace: true), .cat)
        XCTAssertEqual(IslandKiwiLayout.route(settings: IslandSettings.defaults, running: true, onActiveSpace: true), .grow)
        // Desligada nos Ajustes, ainda não de pé, ou fora desta mesa (a tela cheia): a janela do gato de hoje.
        XCTAssertNil(IslandKiwiLayout.route(settings: IslandSettings(on: false, appearance: .black, kiwi: .cat), running: true, onActiveSpace: true))
        XCTAssertNil(IslandKiwiLayout.route(settings: on, running: false, onActiveSpace: true))
        XCTAssertNil(IslandKiwiLayout.route(settings: on, running: true, onActiveSpace: false))
    }

    func testMoodFromTheCatState() {
        XCTAssertEqual(IslandKiwi.Mood(estado: "pronto"), .done)
        XCTAssertEqual(IslandKiwi.Mood(estado: "erro"), .error)
        for e in ["acordou", "ouvindo", "thinking", "agindo", "outro"] { XCTAssertEqual(IslandKiwi.Mood(estado: e), .working, e) }
    }

    func testGrowFormGrowsDownAndKeepsItOnHover() {
        // O campo aberto: só ele, na largura da ilha aberta.
        let field = IslandKiwi(field: true)
        let f = IslandKiwiLayout.size(field, form: .grow, answer: 0)
        XCTAssertEqual(f.belowWidth, IslandLayout.open.width)
        XCTAssertEqual(f.below, 40 + 8 + 16)
        XCTAssertEqual(f.hover, CGSize(width: IslandLayout.open.width, height: f.below), "o hover não troca a conversa pelos atalhos")
        // Enviado: o pedido em cima e o "Pensando…" embaixo.
        let thinking = IslandKiwi(question: "Quanto tempo o bolo fica no forno?")
        XCTAssertEqual(IslandKiwiLayout.size(thinking, form: .grow, answer: 0).below, 18 + 10 + 18 + 8 + 16)
        // A resposta cresce com o texto, até o teto, e o resto rola.
        var answered = thinking
        answered.bubble = .init(text: "Uns 40 minutos.")
        let small = IslandKiwiLayout.size(answered, form: .grow, answer: 36).below
        let big = IslandKiwiLayout.size(answered, form: .grow, answer: 900).below
        XCTAssertEqual(small, 18 + 10 + 36 + 8 + 16)
        XCTAssertEqual(big, 18 + 10 + IslandKiwiLayout.answerMax + 8 + 16)
        // Cabe na janela da ilha, com o notch em cima.
        XCTAssertLessThan(32 + 4 + big, IslandLayout.window.height - 20)
    }

    func testCatFormAndARoutineWithoutTextStayInTheWings() {
        var k = IslandKiwi(question: "Oi")
        k.bubble = .init(text: "Olá!")
        XCTAssertEqual(IslandKiwiLayout.size(k, form: .cat, answer: 40), IslandKiwiLayout.wings)
        // O campo cresce também na forma B: só depois de enviar a ilha volta às asas.
        XCTAssertEqual(IslandKiwiLayout.size(IslandKiwi(field: true), form: .cat, answer: 0).below, 40 + 8 + 16)
        // Um pedido sem campo, sem pedido e sem balão (uma rotina): o ponto e o andamento, nas duas formas.
        XCTAssertEqual(IslandKiwiLayout.size(IslandKiwi(), form: .grow, answer: 0), IslandKiwiLayout.wings)
        XCTAssertNil(IslandKiwiLayout.wings.hover)
        // O pedido da fala aparece como a linha de cima.
        let heard = IslandKiwi(bubble: .init(text: "Lendo 3 notas", progress: true, heard: "“Abre a receita”"))
        XCTAssertEqual(heard.asked, "“Abre a receita”")
    }

    func testCatComesOutUnderTheIslandWithTheBubbleBelowAndToTheRight() {
        let p = CatPlacement.island
        XCTAssertEqual(p.position, .topLeft)
        XCTAssertTrue(p.bubbleBelow)
        XCTAssertFalse(p.bubbleLeft)
        let visible = CGRect(x: 0, y: 0, width: 1512, height: 950)
        // A ilha nas asas, no alto do 14": 193 + 30 + 44 de largura e 32 de altura.
        let anchor = CGRect(x: 756 - 133.5, y: 950, width: 267, height: 32)
        let w = p.islandWindowFrame(visible: visible, anchor: anchor)
        let cat = p.catRect(in: w)
        let L = CatOverlayLayout.self
        // O corpo centrado na ilha, 12 pt abaixo dela.
        XCTAssertEqual(cat.minX + cat.width * (L.bodyX0 + L.bodyX1) / 2, anchor.midX, accuracy: 1)
        XCTAssertEqual(cat.maxY - cat.height * L.bodyY0, anchor.minY - CatPlacement.islandGap, accuracy: 1)
        // O balão aberto tem o espaço dele embaixo e à direita, dentro da área útil.
        XCTAssertEqual(p.bubbleRoom(in: w), CatPlacement.openBubbleMaxHeight)
        XCTAssertGreaterThanOrEqual(w.minY, visible.minY)
        XCTAssertEqual(p.openShellWidth(in: w), CatPlacement.openBubbleWidth - CatPlacement.bubbleShellInset)
        // A saída: a mesma janela, subida até o corpo sumir atrás da ilha.
        let hidden = p.islandHiddenFrame(w)
        XCTAssertEqual(hidden.size, w.size)
        XCTAssertGreaterThanOrEqual(hidden.maxY - cat.height * L.bodyY1, anchor.minY)
    }

    func testAnswerTextLosesHeadingsListsQuotesAndLinksButKeepsInlineMarks() {
        let md = "# Bolo\n\n> Dica\n- **40 min** a 180 °C\n* veja [a receita](notas/Bolo.md)\n\n\n\n```\nforno()\n```"
        XCTAssertEqual(IslandKiwiText.plain(md), "Bolo\n\nDica\n• **40 min** a 180 °C\n• veja a receita\n\nforno()")
    }

    func testTheNotesAndTheWebAddARowUnderTheAnswer() {
        let plain = IslandKiwi(question: "Oi", mood: .done, bubble: .init(text: "Uns 40 minutos."))
        var withNotes = plain
        withNotes.bubble?.links = [.init(text: "Bolo", path: "Receitas/Bolo.md")]
        var withWeb = plain
        withWeb.bubble?.web = .off
        let base = IslandKiwiLayout.below(plain, answer: 18)
        XCTAssertEqual(IslandKiwiLayout.below(withNotes, answer: 18), base + IslandKiwiLayout.actions + IslandKiwiLayout.spacing)
        XCTAssertEqual(IslandKiwiLayout.below(withWeb, answer: 18), base + IslandKiwiLayout.actions + IslandKiwiLayout.spacing)
        // O andamento ("Lendo 3 notas") não tem a linha.
        var progress = withNotes
        progress.bubble?.progress = true
        XCTAssertFalse(progress.bubble!.hasActions)
    }

    /// Sem o ✕ (spec #4418, parte 4, harry #4943): o Esc com o ponteiro na conversa, o clique fora e o mouse saindo.
    func testTheEscClosesTheConversationOnlyWithThePointerOnIt() {
        let thinking = IslandKiwi(question: "Oi")
        let answer = IslandKiwi(question: "Oi", mood: .done, bubble: .init(text: "Uns 40 minutos."))
        XCTAssertTrue(IslandKiwiClose.escape(answer, form: .grow, shown: true, pointerInside: true))
        // No meio do pedido também: o Esc cancela, como o ✕ fazia.
        XCTAssertTrue(IslandKiwiClose.escape(thinking, form: .grow, shown: true, pointerInside: true))
        // Fora da ilha, o Esc é dos outros apps; com o campo aberto, é do campo; nas asas (o gato), é do balão dele.
        XCTAssertFalse(IslandKiwiClose.escape(answer, form: .grow, shown: true, pointerInside: false))
        XCTAssertFalse(IslandKiwiClose.escape(IslandKiwi(field: true), form: .grow, shown: true, pointerInside: true))
        XCTAssertFalse(IslandKiwiClose.escape(answer, form: .cat, shown: true, pointerInside: true))
        XCTAssertFalse(IslandKiwiClose.escape(answer, form: .grow, shown: false, pointerInside: true))
        XCTAssertFalse(IslandKiwiClose.escape(IslandKiwi(), form: .grow, shown: true, pointerInside: true))
    }

    func testTheClickOutsideAndTheMouseLeavingCloseOnlyTheAnswer() {
        let answer = IslandKiwi(question: "Oi", mood: .done, bubble: .init(text: "Uns 40 minutos."))
        XCTAssertTrue(IslandKiwiClose.answer(answer, form: .grow, shown: true))
        var error = answer
        error.bubble = .init(text: "Não deu.", error: true)
        XCTAssertTrue(IslandKiwiClose.answer(error, form: .grow, shown: true))
        // O pensando e o andamento não: passar pela ilha ou clicar em outro app no meio do pedido não o cancela.
        XCTAssertFalse(IslandKiwiClose.answer(IslandKiwi(question: "Oi"), form: .grow, shown: true))
        var progress = answer
        progress.bubble = .init(text: "Lendo 3 notas", progress: true)
        XCTAssertFalse(IslandKiwiClose.answer(progress, form: .grow, shown: true))
        XCTAssertFalse(IslandKiwiClose.answer(answer, form: .cat, shown: true))
        XCTAssertFalse(IslandKiwiClose.answer(answer, form: .grow, shown: false))
    }
}
