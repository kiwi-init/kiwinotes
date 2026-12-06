import Foundation

// A margem interna da ilha, medida num quadro (spec #4418, harry #4409). Sala limpa (#1987): só a geometria da própria ilha.

/// A menor distância, em pixels, do conteúdo claro (o texto, os ícones) até a borda da forma, linha por linha: em cada linha
/// de pixels, a forma começa no primeiro pixel opaco e acaba no último, e o conteúdo é o primeiro e o último pixel claro
/// entre eles. Assim o ombro e os cantos redondos contam: onde a borda entra, a margem se mede dali.
public enum IslandMargin {
    public struct Result: Equatable {
        public var left: Int
        public var right: Int
        /// Quantas linhas tinham conteúdo.
        public var rows: Int

        public init(left: Int, right: Int, rows: Int) {
            self.left = left
            self.right = right
            self.rows = rows
        }
    }

    /**
     `data`: RGBA de 8 bits (o alfa por último), `width` pixels por linha, a linha 0 em cima. Mede só dentro de `x0..<x1` ×
     `y0..<y1`. `opaque`: o alfa a partir do qual o pixel é da forma (a sombra dela fica abaixo). `bright`: o canal mais
     claro a partir do qual o pixel é conteúdo (o preto e o vidro sem fundo ficam abaixo). `rim`: os pixels junto da borda
     que não contam como conteúdo (o brilho da borda do vidro). Nil: nenhuma linha com conteúdo.
     */
    public static func measure(_ data: [UInt8], width: Int, height: Int, x0: Int, y0: Int, x1: Int, y1: Int,
                               rim: Int = 0, opaque: UInt8 = 200, bright: UInt8 = 90) -> Result? {
        let x0 = max(0, x0), x1 = min(width, x1), y0 = max(0, y0), y1 = min(height, y1)
        guard x0 < x1, y0 < y1, data.count >= width * height * 4 else { return nil }
        var result = Result(left: .max, right: .max, rows: 0)
        for y in y0..<y1 {
            let row = y * width * 4
            var first = -1, last = -1
            for x in x0..<x1 where data[row + x * 4 + 3] >= opaque {
                if first < 0 { first = x }
                last = x
            }
            guard first >= 0, last - first > 2 * rim else { continue }
            var a = -1, b = -1
            for x in (first + rim)...(last - rim) {
                let i = row + x * 4
                if max(data[i], data[i + 1], data[i + 2]) >= bright {
                    if a < 0 { a = x }
                    b = x
                }
            }
            guard a >= 0 else { continue }
            result.left = min(result.left, a - first)
            result.right = min(result.right, last - b)
            result.rows += 1
        }
        return result.rows > 0 ? result : nil
    }
}
