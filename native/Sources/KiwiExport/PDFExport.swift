import AppKit
import Foundation
import PDFKit
import WebKit

/// O PDF de uma nota (T2684): o HTML que o app gera, aberto num WKWebView que nunca vai para a tela (sem janela) e
/// impresso com `createPDF`, em folhas A4 (issue #2). Tudo local, sem rede: o HTML já vem com as imagens embutidas, e a navegação para fora é
/// bloqueada.
public enum PDFExport {
    public enum Failure: Error, CustomStringConvertible {
        case load(String)
        case timeout
        case empty

        public var description: String {
            switch self {
            case .load(let m): return "load failed: \(m)"
            case .timeout: return "timed out"
            case .empty: return "empty PDF"
            }
        }
    }

    /// A largura da página: A4 a 96 dpi, a mesma em que o CSS de leitura foi pensado.
    public static let pageWidth: CGFloat = 794
    /// A altura de uma folha A4 a 96 dpi, em pixels de CSS.
    public static let pageHeight: CGFloat = 1123
    /// A folha A4 no PDF, em pontos (210 × 297 mm).
    public static let paper = CGSize(width: 595.28, height: 841.89)
    /// A margem de cima e de baixo de cada folha, em pixels de CSS. Na 1ª, em cima, vale o padding da própria nota.
    public static let margin: CGFloat = 48

    /// O PDF do HTML em `htmlFile`, em folhas A4 (issue #2). Roda no main actor (o WebKit pede), com um teto de
    /// `timeout` segundos. Cada folha é um pedaço da nota impresso pelo WebKit (texto de verdade, que se seleciona e se
    /// busca), e a quebra cai entre as linhas (`PDFPages.breaks`), nunca no meio de uma.
    @MainActor
    public static func render(htmlFile: URL, timeout: TimeInterval = 30) async throws -> Data {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight), configuration: config)
        let loader = Loader()
        view.navigationDelegate = loader
        view.loadFileURL(htmlFile, allowingReadAccessTo: htmlFile.deletingLastPathComponent())
        try await loader.wait(timeout: timeout)
        let layout = try await view.evaluateJavaScript(PDFPages.measureScript) as? [String: Any] ?? [:]
        let end = max((layout["end"] as? NSNumber).map { CGFloat($0.doubleValue) } ?? pageHeight, 1)
        let spans = (layout["spans"] as? [[NSNumber]] ?? []).compactMap { pair -> PDFPages.Span? in
            pair.count == 2 ? PDFPages.Span(top: CGFloat(pair[0].doubleValue), bottom: CGFloat(pair[1].doubleValue)) : nil
        }
        let breaks = PDFPages.breaks(spans: spans, end: end, first: pageHeight - margin, rest: pageHeight - 2 * margin)
        // A nota inteira na vista, para o WebKit imprimir qualquer pedaço dela.
        view.frame = CGRect(x: 0, y: 0, width: pageWidth, height: end)
        let background = PDFPages.color(layout["background"] as? [NSNumber])

        let out = NSMutableData()
        var media = CGRect(origin: .zero, size: paper)
        guard let consumer = CGDataConsumer(data: out as CFMutableData),
              let context = CGContext(consumer: consumer, mediaBox: &media, nil) else { throw Failure.empty }
        let scale = paper.width / pageWidth
        for (index, (top, bottom)) in zip(breaks, breaks.dropFirst()).enumerated() {
            let slice = WKPDFConfiguration()
            slice.rect = CGRect(x: 0, y: top, width: pageWidth, height: bottom - top)
            let data = try await view.pdf(configuration: slice)
            guard let provider = CGDataProvider(data: data as CFData), let page = CGPDFDocument(provider)?.page(at: 1) else {
                throw Failure.empty
            }
            context.beginPDFPage(nil)
            // O fundo da nota na folha inteira (o tema escuro não fica com as margens brancas).
            if let background {
                context.setFillColor(background)
                context.fill(media)
            }
            let box = page.getBoxRect(.mediaBox)
            let topMargin = index == 0 ? 0 : margin
            let place = CGAffineTransform(translationX: 0, y: paper.height - (topMargin + box.height) * scale)
                .scaledBy(x: scale, y: scale)
            context.saveGState()
            context.concatenate(place)
            context.drawPDFPage(page)
            context.restoreGState()
            // Os links do pedaço (o drawPDFPage só desenha o conteúdo, sem as anotações): cada um de volta, no mesmo
            // lugar da folha.
            for link in PDFPages.links(in: data) { context.setURL(link.url as CFURL, for: link.rect.applying(place)) }
            context.endPDFPage()
        }
        context.closePDF()
        guard out.length > 0 else { throw Failure.empty }
        return out as Data
    }

    /// Espera a página carregar, e corta qualquer navegação que não seja o próprio arquivo.
    @MainActor
    final class Loader: NSObject, WKNavigationDelegate {
        private var continuation: CheckedContinuation<Void, Error>?
        private var result: Result<Void, Error>?

        func wait(timeout: TimeInterval) async throws {
            if let result { return try result.get() }
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                continuation = c
                DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in self?.finish(.failure(Failure.timeout)) }
            }
        }

        private func finish(_ r: Result<Void, Error>) {
            if result != nil { return }
            result = r
            continuation?.resume(with: r)
            continuation = nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(.success(())) }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            finish(.failure(Failure.load(error.localizedDescription)))
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            finish(.failure(Failure.load(error.localizedDescription)))
        }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            // Só o arquivo da nota (e os data: dele). Um link clicado ou um redirecionamento não sai do Mac.
            let url = action.request.url
            decisionHandler(url?.isFileURL == true || url?.scheme == "about" || url?.scheme == "data" ? .allow : .cancel)
        }
    }
}

/// Issue #2: onde a nota se parte em folhas. Pura, para os testes: as linhas e as imagens que a página mediu (em pixels
/// de CSS, do topo da nota) e quanto cabe em cada folha.
public enum PDFPages {
    /// Um trecho que não se parte: uma linha de texto, uma imagem, uma linha de tabela.
    public struct Span: Equatable, Sendable {
        public let top: CGFloat
        public let bottom: CGFloat
        public init(top: CGFloat, bottom: CGFloat) {
            self.top = top
            self.bottom = bottom
        }
    }

    /// As bordas das folhas, de 0 a `end`: `[0, b1, b2, …, end]`. Cada folha leva até `first` (a 1ª) ou `rest` (as
    /// outras) de altura, e a borda sobe até o topo de um trecho que ela cortaria. Um trecho mais alto que a folha (uma
    /// imagem enorme) não empurra a borda: é cortado onde a folha acaba. A borda fica no meio do vão entre duas linhas.
    public static func breaks(spans: [Span], end: CGFloat, first: CGFloat, rest: CGFloat) -> [CGFloat] {
        var edges: [CGFloat] = [0]
        var at: CGFloat = 0
        while end - at > (edges.count == 1 ? first : rest) {
            let room = edges.count == 1 ? first : rest
            var cut = at + room
            var moved = true
            while moved {
                moved = false
                for span in spans where span.top < cut && span.bottom > cut && span.top > at && span.bottom - span.top <= room {
                    cut = span.top
                    moved = true
                }
            }
            if cut <= at { cut = at + room }
            // No meio do vão entre a última linha que cabe e a próxima: o WebKit leva ao pedaço o texto que encosta na
            // borda, e a linha sairia nas duas folhas. Só quando nada atravessa a borda (uma imagem enorme, cortada).
            if !spans.contains(where: { $0.top < cut && $0.bottom > cut }),
               let above = spans.lazy.map(\.bottom).filter({ $0 <= cut && $0 > at }).max(),
               let below = spans.lazy.map(\.top).filter({ $0 >= cut }).min() {
                let middle = (above + below) / 2
                if middle > at && middle <= at + room { cut = middle }
            }
            edges.append(cut)
            at = cut
        }
        edges.append(end)
        return edges
    }

    /// O que a página mede: as linhas de texto (pelos retângulos de cada linha), as imagens, as linhas de tabela, os
    /// blocos de código, as citações e cada título com o começo do que vem depois dele, onde a nota acaba e a cor de fundo. Sem texto: só números.
    static let measureScript = """
    (() => {
      const spans = [];
      const add = (b) => { if (b.height > 0) spans.push([b.top + scrollY, b.bottom + scrollY]); };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent.trim()) continue;
        range.selectNodeContents(n);
        for (const b of range.getClientRects()) add(b);
      }
      // Inteiros quando cabem numa folha (o que não cabe, o Swift ignora e corta pelas linhas): imagens, linhas de tabela,
      // blocos de código e citações.
      for (const e of document.querySelectorAll('img, svg, canvas, video, iframe, tr, hr, pre, blockquote')) add(e.getBoundingClientRect());
      // O título não fica sozinho no fim da folha: vai junto com a 1ª linha do que vem depois dele.
      for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        const next = h.nextElementSibling;
        if (!next) continue;
        const a = h.getBoundingClientRect(), b = next.getBoundingClientRect();
        const style = getComputedStyle(next);
        // "normal" não é número: aí, 1,2 vez a fonte.
        const line = parseFloat(style.lineHeight) || 1.2 * (parseFloat(style.fontSize) || 16);
        add({ top: a.top, bottom: Math.min(b.bottom, b.top + 2 * line), height: 1 });
      }
      const bg = getComputedStyle(document.documentElement).backgroundColor.match(/[\\d.]+/g) || [];
      // O fim da nota: o fim do body e da margem dele (o scrollHeight nunca é menor que a vista, uma folha inteira).
      const body = document.body;
      const end = body.getBoundingClientRect().bottom + scrollY + parseFloat(getComputedStyle(body).marginBottom || '0');
      return { spans, end: Math.ceil(end), background: bg.map(Number) };
    })()
    """

    /// Os links de um pedaço impresso pelo WebKit: a URL e o retângulo, na 1ª página dele.
    static func links(in data: Data) -> [(url: URL, rect: CGRect)] {
        guard let page = PDFDocument(data: data)?.page(at: 0) else { return [] }
        return page.annotations.compactMap { a in
            guard let url = a.url ?? (a.action as? PDFActionURL)?.url else { return nil }
            return (url, a.bounds)
        }
    }

    /// A cor de fundo que a página deu (`rgb(…)`/`rgba(…)`, de 0 a 255), ou nil se transparente ou ilegível.
    static func color(_ rgba: [NSNumber]?) -> CGColor? {
        guard let rgba, rgba.count >= 3 else { return nil }
        let alpha = rgba.count > 3 ? CGFloat(rgba[3].doubleValue) : 1
        guard alpha > 0 else { return nil }
        return CGColor(srgbRed: CGFloat(rgba[0].doubleValue) / 255, green: CGFloat(rgba[1].doubleValue) / 255,
                       blue: CGFloat(rgba[2].doubleValue) / 255, alpha: alpha)
    }
}
