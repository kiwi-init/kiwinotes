import Foundation
import PDFKit
import XCTest
@testable import KiwiExport

final class PDFExportTests: XCTestCase {
    @MainActor
    func testRendersTheNoteTextIntoAPDF() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("kn-pdf-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let html = dir.appendingPathComponent("nota.html")
        try "<!doctype html><meta charset=utf-8><title>Plano</title><article><h1>Plano do Kiwi</h1><p>Abas em cima, no estilo do Channels.</p></article>"
            .write(to: html, atomically: true, encoding: .utf8)

        let data = try await PDFExport.render(htmlFile: html)

        XCTAssertEqual(String(data: data.prefix(5), encoding: .ascii), "%PDF-")
        let doc = try XCTUnwrap(PDFDocument(data: data))
        XCTAssertGreaterThanOrEqual(doc.pageCount, 1)
        let text = doc.string ?? ""
        XCTAssertTrue(text.contains("Plano do Kiwi"), "texto do PDF: \(text)")
        XCTAssertTrue(text.contains("estilo do Channels"))
        XCTAssertEqual(doc.pageCount, 1)
        assertA4(doc)
    }

    // Issue #2: a nota em folhas A4, com a quebra entre as linhas.

    @MainActor
    private func render(_ body: String, style: String = "") async throws -> PDFDocument {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("kn-pdf-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let html = dir.appendingPathComponent("nota.html")
        // O mesmo molde do export.ts: o artigo de 720 px com padding, a fonte de 16 px.
        try """
        <!doctype html><meta charset=utf-8><style>body{margin:0;font:16px/1.6 -apple-system}\
        article{max-width:720px;margin:0 auto;padding:48px 40px 64px}\(style)</style><article>\(body)</article>
        """.write(to: html, atomically: true, encoding: .utf8)
        let data = try await PDFExport.render(htmlFile: html)
        return try XCTUnwrap(PDFDocument(data: data))
    }

    private func assertA4(_ doc: PDFDocument, file: StaticString = #filePath, line: UInt = #line) {
        for i in 0..<doc.pageCount {
            let size = doc.page(at: i)!.bounds(for: .mediaBox).size
            XCTAssertEqual(size.width, 595.28, accuracy: 0.01, "folha \(i + 1)", file: file, line: line)
            XCTAssertEqual(size.height, 841.89, accuracy: 0.01, "folha \(i + 1)", file: file, line: line)
        }
    }

    private func paragraph(_ n: Int) -> String {
        "Parágrafo \(n) do exemplo, um texto inventado que ocupa mais de uma linha na folha para que a quebra possa cair no meio dele se o corte for ingênuo."
    }

    /// Cada linha inteira numa folha só, e o texto todo, na ordem, sem nada perdido nem repetido. Um parágrafo pode
    /// passar de uma folha à outra entre duas linhas, como em qualquer PDF: onde a quebra cai depende das fontes e do
    /// WebKit da máquina (o runner do CI quebra noutro lugar, T37765), então o teste roda em três tamanhos de letra. Em
    /// 14 e 18 px, também no Mac há parágrafos que atravessam a folha (revisão do T37765).
    @MainActor
    func testALongNoteGoesIntoA4PagesWithEveryLineWhole() async throws {
        let squash = { (s: String) in s.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        // A folha leva a margem de 48 px em cima (menos na 1ª) e embaixo: em pontos, 48 × 595,28 / 794.
        let margin: CGFloat = 48 * 595.28 / 794
        for size in [14, 16, 18] {
            let doc = try await render("<h1>Plano</h1>" + (1...90).map { "<p>\(paragraph($0))</p>" }.joined(), style: "article{font-size:\(size)px}")
            XCTAssertGreaterThanOrEqual(doc.pageCount, 4)
            assertA4(doc)
            let pages = (0..<doc.pageCount).map { squash(doc.page(at: $0)!.string ?? "") }
            XCTAssertTrue(pages[0].hasPrefix("Plano"))
            // O texto das folhas, em sequência, é a nota inteira: uma linha cortada sairia nas duas folhas (repetida)
            // ou em nenhuma (perdida), e o parágrafo dela não apareceria uma vez só.
            let all = pages.joined(separator: " ")
            var last = all.startIndex
            for n in 1...90 {
                XCTAssertEqual(all.components(separatedBy: paragraph(n)).count, 2, "\(size) px: parágrafo \(n) perdido, cortado ou repetido")
                if let r = all.range(of: paragraph(n)) { XCTAssertGreaterThanOrEqual(r.lowerBound, last, "\(size) px: parágrafo \(n) fora de ordem"); last = r.lowerBound }
            }
            // Cada linha cabe inteira dentro das margens da folha: uma linha que a quebra cortasse passaria da borda.
            for i in 0..<doc.pageCount {
                let page = doc.page(at: i)!
                let box = page.bounds(for: .mediaBox)
                for line in page.selection(for: box)?.selectionsByLine() ?? [] {
                    guard let text = line.string, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                    let b = line.bounds(for: page)
                    XCTAssertGreaterThanOrEqual(b.minY, margin - 1, "\(size) px, folha \(i + 1): a linha “\(text)” passa da margem de baixo")
                    if i > 0 { XCTAssertLessThanOrEqual(b.maxY, box.height - margin + 1, "\(size) px, folha \(i + 1): a linha “\(text)” passa da margem de cima") }
                }
            }
        }
    }

    /// Um bloco de código que cabe numa folha não se parte, e um título não fica sozinho no fim da folha.
    @MainActor
    func testCodeBlocksAndHeadingsStayWhole() async throws {
        var parts: [String] = []
        for n in 1...12 {
            parts.append("<h2>Etapa \(n)</h2>")
            parts += (1...3).map { "<p>\(paragraph(n * 10 + $0))</p>" }
            let id = String(format: "%02d", n)
            parts.append("<pre><code>linha um do bloco \(id)\nlinha dois do bloco \(id)\nlinha três do bloco \(id)</code></pre>")
        }
        let doc = try await render(parts.joined())
        XCTAssertGreaterThan(doc.pageCount, 2)
        let pages = (0..<doc.pageCount).map { doc.page(at: $0)!.string ?? "" }
        for n in 1...12 {
            let id = String(format: "%02d", n)
            let block = pages.indices.filter { pages[$0].contains("linha um do bloco \(id)") || pages[$0].contains("linha três do bloco \(id)") }
            XCTAssertEqual(block.count, 1, "o bloco \(n) partido nas folhas \(block.map { $0 + 1 })")
            let heading = pages.indices.filter { pages[$0].contains("Etapa \(n)\n") || pages[$0].hasSuffix("Etapa \(n)") }
            XCTAssertEqual(heading.count, 1)
            if let page = heading.first {
                XCTAssertFalse(pages[page].trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("Etapa \(n)"), "título \(n) sozinho no fim da folha \(page + 1)")
            }
        }
    }

    /// Os links continuam clicáveis em cada folha, com a URL certa e dentro da folha (revisão do T36878).
    @MainActor
    func testLinksStayClickableOnEveryPage() async throws {
        let body = (1...60).map { n in
            n % 5 == 0 ? "<p>\(paragraph(n)) Veja <a href=\"https://exemplo.com/\(n)\">o link \(n)</a>.</p>" : "<p>\(paragraph(n))</p>"
        }.joined()
        let doc = try await render(body + "<p><a href=\"mailto:ana@exemplo.com\">escreva</a></p>")
        XCTAssertGreaterThan(doc.pageCount, 2)
        var urls: [String] = []
        for i in 0..<doc.pageCount {
            let page = doc.page(at: i)!
            let box = page.bounds(for: .mediaBox)
            for a in page.annotations {
                guard let url = a.url ?? (a.action as? PDFActionURL)?.url else { continue }
                urls.append(url.absoluteString)
                XCTAssertTrue(box.contains(a.bounds), "o link \(url) fora da folha \(i + 1): \(a.bounds)")
                // O link fica em cima do texto dele: a folha tem o "o link N" daquela URL.
                if url.scheme == "https" {
                    XCTAssertTrue(page.string?.contains("o link \(url.lastPathComponent)") == true, "o link \(url) na folha \(i + 1) sem o texto dele")
                    let words = page.selection(for: a.bounds)?.string ?? ""
                    XCTAssertTrue(words.contains("link"), "o retângulo do link \(url) não cobre o texto: \"\(words)\"")
                }
            }
        }
        XCTAssertEqual(urls.sorted(), ((1...12).map { "https://exemplo.com/\($0 * 5)" } + ["mailto:ana@exemplo.com"]).sorted())
    }

    /// O tema escuro: a folha inteira tem o fundo da nota, também nas margens de cima e de baixo.
    @MainActor
    func testTheNoteBackgroundFillsThePage() async throws {
        let doc = try await render((1...90).map { "<p>\(paragraph($0))</p>" }.joined(),
                                   style: "html{background:rgb(20,24,30);color:rgb(230,230,230)}")
        XCTAssertGreaterThan(doc.pageCount, 1)
        let page = try XCTUnwrap(doc.page(at: 1))
        let image = page.thumbnail(of: NSSize(width: 119, height: 168), for: .mediaBox)
        let bitmap = try XCTUnwrap(NSBitmapImageRep(data: try XCTUnwrap(image.tiffRepresentation)))
        for (x, y) in [(2, 2), (60, 2), (2, bitmap.pixelsHigh - 3), (60, bitmap.pixelsHigh - 3)] {
            let c = try XCTUnwrap(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
            XCTAssertLessThan(c.brightnessComponent, 0.25, "canto (\(x), \(y)) claro: \(c)")
        }
    }

    func testBreaksFallBetweenLines() {
        // Linhas de 20 px a cada 25 px: a folha de 110 px cortaria a linha 100–120, e a borda sobe para o meio do vão
        // entre ela e a de cima (95–100), 97,5. Nenhuma borda encosta numa linha.
        let lines = (0..<20).map { PDFPages.Span(top: CGFloat($0) * 25, bottom: CGFloat($0) * 25 + 20) }
        let edges = PDFPages.breaks(spans: lines, end: 500, first: 110, rest: 90)
        XCTAssertEqual(edges, [0, 97.5, 172.5, 247.5, 322.5, 397.5, 472.5, 500])
        for edge in edges.dropFirst().dropLast() {
            XCTAssertFalse(lines.contains { $0.top <= edge && $0.bottom >= edge }, "a borda \(edge) encosta numa linha")
        }
        // Cabe numa folha: só o começo e o fim.
        XCTAssertEqual(PDFPages.breaks(spans: lines, end: 80, first: 110, rest: 90), [0, 80])
        // Sem nada medido: folhas cheias.
        XCTAssertEqual(PDFPages.breaks(spans: [], end: 250, first: 100, rest: 100), [0, 100, 200, 250])
    }

    func testATallImageIsCutWhereThePageEnds() {
        // Uma imagem de 300 px numa folha de 100 não cabe em folha nenhuma: ela não deixa a 1ª folha quase vazia e é
        // cortada onde cada folha acaba. A linha depois dela (390–410) ainda sobe a borda.
        let spans = [PDFPages.Span(top: 10, bottom: 310), PDFPages.Span(top: 390, bottom: 410)]
        XCTAssertEqual(PDFPages.breaks(spans: spans, end: 420, first: 100, rest: 100), [0, 100, 200, 300, 350, 420])
    }

    func testTheBackgroundColor() {
        XCTAssertNil(PDFPages.color([0, 0, 0, 0]))
        XCTAssertNil(PDFPages.color(nil))
        XCTAssertNotNil(PDFPages.color([20, 24, 30]))
    }

    @MainActor
    func testAMissingFileFails() async {
        do {
            _ = try await PDFExport.render(htmlFile: URL(fileURLWithPath: "/nao/existe.html"), timeout: 5)
            XCTFail("esperava erro")
        } catch {}
    }
}
