// "Abrir .md no Kiwi Notes" (spec #1141, parte B, T1338): o Kiwi Notes como o app padrão de `.md` e `.markdown` (D3),
// pelo botão de Ajustes › Geral (D2).
//
// Mora nesta dylib, e não no helper, pelo motivo do item de início: o botão precisa saber se **este** `.app` é um dos
// que abrem Markdown, e a `Bundle.main` só é o Kiwi Notes.app no processo do app (o helper é um executável solto em
// Resources/app/bin). Os builds compartilham o bundle id entre cópias, então a conta é pela URL do `.app`: um build de
// dev ou de worktree não declara o tipo (D4, `KIWI_DOCTYPES` do T1337) e sai como `available: false`.
//
// Regras:
// - Ler o estado não muda nada. Só `kiwi_md_set` troca o app padrão, e o app só a chama no clique da pessoa no botão.
// - O macOS fica atrás do `DefaultAppSystem`: os testes usam um falso, e nenhum teste nem o headless carregam esta
//   dylib para isto (app/src/bun/md-default.ts). Um build dos agentes (`KIWI_DEBUG=1`) também usa o falso.
// - Quem lembra o app de antes é o app (o `md-default.json` dos dados), não esta dylib.

import AppKit
import CoreServices
import Foundation
import UniformTypeIdentifiers

/// Um app que abre um tipo: o bundle id e o nome que a pessoa reconhece.
struct DefaultApp: Equatable {
    var id: String
    var name: String
}

/// O que a dylib pergunta ao macOS. O de verdade é o `LiveDefaultAppSystem`; os testes, um falso.
protocol DefaultAppSystem {
    /// O app que abre o tipo hoje (o duplo clique do Finder), ou nil se o macOS não tem nenhum.
    func defaultApp(for type: String) -> DefaultApp?
    /// As URLs dos apps que dizem abrir o tipo (o "Abrir com" do Finder).
    func candidates(for type: String) -> [URL]
    /// Faz do app o padrão do tipo. Falso se o macOS recusou.
    func setDefault(_ bundleId: String, for type: String) -> Bool
    /// Se um app com esse bundle id ainda existe no Mac.
    func exists(_ bundleId: String) -> Bool
}

/// O estado que vai ao app em JSON (`MdDefaultStatus` em app/src/bun/md-default.ts).
struct MarkdownDefaultStatus: Codable, Equatable {
    /// Este `.app` declara o Markdown e o macOS o conhece: o botão pode ligar.
    var available: Bool
    /// O Kiwi é o padrão de todos os tipos do Markdown.
    var isDefault: Bool
    /// O bundle id deste app, ou nil fora de um `.app`.
    var selfId: String?
    /// O app que abre `.md` hoje (o nome mostrado na dica e o id que o app guarda para devolver).
    var currentId: String?
    var currentName: String?
}

enum MarkdownDefault {
    /// As extensões do D3.
    static let extensions = ["md", "markdown"]

    /// Os tipos das extensões, sem repetir (no macOS 14+ as duas são o `net.daringfireball.markdown`).
    static func types(resolve: (String) -> String?) -> [String] {
        var out: [String] = []
        for ext in extensions {
            if let id = resolve(ext), !out.contains(id) { out.append(id) }
        }
        return out
    }

    private static func same(_ a: URL, _ b: URL) -> Bool {
        a.standardizedFileURL.resolvingSymlinksInPath().path == b.standardizedFileURL.resolvingSymlinksInPath().path
    }

    /// O estado agora. `selfURL` é o `.app` deste processo; sem ele (fora de um `.app`), nada está disponível.
    static func status(selfId: String?, selfURL: URL?, types: [String], system: DefaultAppSystem) -> MarkdownDefaultStatus {
        let current = types.first.flatMap { system.defaultApp(for: $0) }
        guard let selfId, let selfURL, !types.isEmpty else {
            return MarkdownDefaultStatus(available: false, isDefault: false, selfId: selfId, currentId: current?.id, currentName: current?.name)
        }
        let available = types.allSatisfy { type in system.candidates(for: type).contains { same($0, selfURL) } }
        let isDefault = available && types.allSatisfy { system.defaultApp(for: $0)?.id == selfId }
        return MarkdownDefaultStatus(available: available, isDefault: isDefault, selfId: selfId, currentId: current?.id, currentName: current?.name)
    }

    /// Faz de `bundleId` o padrão de todos os tipos. Tenta todos, mesmo depois de uma recusa, e diz se todos passaram.
    static func set(_ bundleId: String, types: [String], system: DefaultAppSystem) -> Bool {
        guard !types.isEmpty else { return false }
        var ok = true
        for type in types where !system.setDefault(bundleId, for: type) { ok = false }
        return ok
    }
}

/// O macOS de verdade. Só no processo do app, e só `setDefault` muda alguma coisa.
struct LiveDefaultAppSystem: DefaultAppSystem {
    func defaultApp(for type: String) -> DefaultApp? {
        guard let ut = UTType(type), let url = NSWorkspace.shared.urlForApplication(toOpen: ut),
              let id = Bundle(url: url)?.bundleIdentifier else { return nil }
        let name = FileManager.default.displayName(atPath: url.path)
        return DefaultApp(id: id, name: name.hasSuffix(".app") ? String(name.dropLast(4)) : name)
    }

    func candidates(for type: String) -> [URL] {
        guard let ut = UTType(type) else { return [] }
        return NSWorkspace.shared.urlsForApplications(toOpen: ut)
    }

    func setDefault(_ bundleId: String, for type: String) -> Bool {
        // O `LSSetDefaultRoleHandlerForContentType` é síncrono e não mostra diálogo para um tipo de documento. O
        // `NSWorkspace.setDefaultApplication` responde num callback, e esperar por ele no fio do Bun arrisca travar.
        LSSetDefaultRoleHandlerForContentType(type as CFString, .all, bundleId as CFString) == noErr
    }

    func exists(_ bundleId: String) -> Bool {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) != nil
    }
}

private func inApp() -> Bool {
    Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
}

private let live = LiveDefaultAppSystem()
private func liveTypes() -> [String] {
    MarkdownDefault.types { UTType(filenameExtension: $0)?.identifier }
}

/// Escreve o JSON em `out` (até `cap` bytes, com o NUL). Devolve o tamanho, ou -1 se não coube.
func writeJSON<T: Encodable>(_ value: T, to out: UnsafeMutablePointer<CChar>?, cap: Int32) -> Int32 {
    guard let out, let data = try? JSONEncoder().encode(value), data.count < Int(cap) else { return -1 }
    data.withUnsafeBytes { raw in
        for (i, byte) in raw.enumerated() { out[i] = CChar(bitPattern: byte) }
    }
    out[data.count] = 0
    return Int32(data.count)
}

/// O estado agora, em JSON (`MarkdownDefaultStatus`), lido sem mudar nada.
@_cdecl("kiwi_md_status")
public func kiwiMdStatus(_ out: UnsafeMutablePointer<CChar>?, _ cap: Int32) -> Int32 {
    let selfURL = inApp() ? Bundle.main.bundleURL : nil
    let status = MarkdownDefault.status(selfId: Bundle.main.bundleIdentifier, selfURL: selfURL, types: liveTypes(), system: live)
    return writeJSON(status, to: out, cap: cap)
}

/// Faz de `bundleId` o padrão de `.md` e `.markdown`. Só no clique da pessoa. 0: feito; -1: fora de um `.app`; -2: o
/// macOS recusou (algum dos tipos).
@_cdecl("kiwi_md_set")
public func kiwiMdSet(_ bundleId: UnsafePointer<CChar>?) -> Int32 {
    guard inApp(), let bundleId, case let id = String(cString: bundleId), !id.isEmpty else { return -1 }
    return MarkdownDefault.set(id, types: liveTypes(), system: live) ? 0 : -2
}

/// 1 se um app com o bundle id existe no Mac (o app de antes pode ter sido apagado), 0 se não.
@_cdecl("kiwi_md_app_exists")
public func kiwiMdAppExists(_ bundleId: UnsafePointer<CChar>?) -> Int32 {
    guard let bundleId else { return 0 }
    return live.exists(String(cString: bundleId)) ? 1 : 0
}
