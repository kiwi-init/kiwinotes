import Foundation

/// As informações da ilha aberta (spec #1957, T2439): a data e a bateria, do próprio sistema, sem nada sair do Mac.
public enum IslandInfo {
    /// A data curta, na língua do app: "qui., 4 de dez." ou "Thu, Dec 4".
    public static func date(_ date: Date, locale: String, timeZone: TimeZone = .current) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: locale == "en" ? "en_US" : "pt_BR")
        f.timeZone = timeZone
        f.setLocalizedDateFormatFromTemplate("EEEMMMd")
        return f.string(from: date)
    }

    /// Quanto falta para a data mudar (a meia-noite de hoje), em segundos: a ilha não tem relógio rodando, só esse.
    public static func untilMidnight(_ date: Date, calendar: Calendar = .current) -> TimeInterval {
        let next = calendar.nextDate(after: date, matching: DateComponents(hour: 0, minute: 0, second: 0), matchingPolicy: .nextTime) ?? date.addingTimeInterval(86_400)
        return max(1, next.timeIntervalSince(date))
    }
}

/// A bateria, como o macOS a informa (`IOPSCopyPowerSourcesInfo`). Num Mac de mesa, nenhuma.
public struct IslandBattery: Equatable {
    /// De 0 a 100.
    public var percent: Int
    public var charging: Bool

    public init(percent: Int, charging: Bool) {
        self.percent = max(0, min(100, percent))
        self.charging = charging
    }

    /// Da descrição de uma fonte de energia (as chaves do `IOPSGetPowerSourceDescription`): a carga atual sobre a máxima.
    public init?(description d: [String: Any]) {
        guard d["Type"] as? String == "InternalBattery",
              let current = d["Current Capacity"] as? Int, let max = d["Max Capacity"] as? Int, max > 0 else { return nil }
        let state = d["Power Source State"] as? String
        self.init(percent: Int((Double(current) / Double(max) * 100).rounded()),
                  charging: (d["Is Charging"] as? Bool) == true || state == "AC Power" && current < max)
    }

    /// O símbolo do SF Symbols do nível.
    public var symbol: String {
        if charging { return "battery.100percent.bolt" }
        switch percent {
        case ..<13: return "battery.0percent"
        case ..<38: return "battery.25percent"
        case ..<63: return "battery.50percent"
        case ..<88: return "battery.75percent"
        default: return "battery.100percent"
        }
    }
}
