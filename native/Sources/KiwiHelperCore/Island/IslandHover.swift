import Foundation

/// O hover e o clique da ilha (spec #1957, T2439; os tempos são os da descrição do T1968, seção 3), puro, num relógio que
/// quem chama passa (`now`, em segundos). Sem timer aqui: `nextDeadline` diz quando chamar o `tick`.
///
/// - O ponteiro entra: o espiar na hora. A ilha abre se ele ainda estiver ali 0,3 s depois.
/// - O clique abre na hora.
/// - O ponteiro sai: 0,1 s de espera. Se ele voltar nesse tempo, nada acontece.
/// - **Antes de fechar, a posição de verdade do ponteiro** (`tick(now:inside:)`): quando a forma cresce, a área de hover muda
///   debaixo do ponteiro, e um "saiu" chega sem ele ter se mexido. Sem essa conferência, a ilha abre e fecha sozinha.
/// - Ao abrir, o conteúdo aparece **durante** a abertura (90 ms depois); ao fechar, o conteúdo some primeiro e a forma volta
///   80 ms depois.
public struct IslandHover: Equatable {
    public static let openDelay: TimeInterval = 0.3
    public static let closeDelay: TimeInterval = 0.1
    public static let contentDelay: TimeInterval = 0.09
    public static let shrinkDelay: TimeInterval = 0.08

    public private(set) var stage: IslandStage = .rest
    /// O conteúdo de dentro (os atalhos, ou os controles da atividade) à vista.
    public private(set) var contentShown = false
    /// O ponteiro está na forma, pelo último aviso.
    public private(set) var inside = false

    private var openAt: TimeInterval?
    private var closeAt: TimeInterval?
    private var contentAt: TimeInterval?
    private var shrinkAt: TimeInterval?

    public init() {}

    /// O próximo instante em que o `tick` muda algo, se houver.
    public var nextDeadline: TimeInterval? {
        [openAt, closeAt, contentAt, shrinkAt].compactMap { $0 }.min()
    }

    /// O ponteiro entrou na forma.
    public mutating func enter(now: TimeInterval) {
        inside = true
        closeAt = nil
        if shrinkAt != nil {
            // Voltou enquanto o conteúdo já saía: abre de novo.
            shrinkAt = nil
            stage = .open
            contentAt = now + Self.contentDelay
            return
        }
        guard stage == .rest else { return }
        stage = .peek
        openAt = now + Self.openDelay
    }

    /// O ponteiro saiu da forma.
    public mutating func exit(now: TimeInterval) {
        inside = false
        openAt = nil
        guard stage != .rest, closeAt == nil, shrinkAt == nil else { return }
        closeAt = now + Self.closeDelay
    }

    /// O clique na forma: abre na hora.
    public mutating func click(now: TimeInterval) {
        inside = true
        openAt = nil
        closeAt = nil
        guard stage != .open || shrinkAt != nil else { return }
        open(now: now)
    }

    /// Fecha já, sem esperar o ponteiro sair: depois de um atalho que leva a outra coisa (o ditado, a gravação).
    public mutating func close(now: TimeInterval) {
        openAt = nil
        closeAt = nil
        startClosing(now: now)
    }

    /// Fecha de uma vez, conteúdo e forma juntos: quando a atividade aberta acaba (o Parar da gravação), os controles dela
    /// somem com a forma, e a ilha não passa pelo painel dos atalhos no caminho.
    public mutating func collapse(inside pointer: Bool) {
        openAt = nil
        closeAt = nil
        contentAt = nil
        shrinkAt = nil
        contentShown = false
        stage = pointer ? .peek : .rest
        inside = pointer
    }

    /// O tempo andou. `inside`: o ponteiro de verdade, conferido agora. Devolve se algo mudou.
    @discardableResult
    public mutating func tick(now: TimeInterval, inside pointer: Bool) -> Bool {
        var changed = false
        if let at = openAt, now >= at {
            openAt = nil
            if inside, stage == .peek { open(now: now); changed = true }
        }
        if let at = contentAt, now >= at {
            contentAt = nil
            if stage == .open, !contentShown { contentShown = true; changed = true }
        }
        if let at = closeAt, now >= at {
            closeAt = nil
            if pointer {
                // O "saiu" veio da forma mudando debaixo do ponteiro, e ele continua ali.
                inside = true
            } else {
                startClosing(now: now)
                changed = true
            }
        }
        if let at = shrinkAt, now >= at {
            shrinkAt = nil
            stage = pointer ? .peek : .rest
            inside = pointer
            changed = true
        }
        return changed
    }

    private mutating func open(now: TimeInterval) {
        shrinkAt = nil
        stage = .open
        contentAt = now + Self.contentDelay
    }

    private mutating func startClosing(now: TimeInterval) {
        contentAt = nil
        switch stage {
        case .open:
            contentShown = false
            shrinkAt = now + Self.shrinkDelay
        case .peek:
            stage = .rest
        case .rest:
            break
        }
    }
}
