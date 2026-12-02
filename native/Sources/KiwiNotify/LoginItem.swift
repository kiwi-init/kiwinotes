// "Abrir ao iniciar a sessão" (issue #3, T36876): o Kiwi Notes como item de início do macOS, pelo `SMAppService.mainApp`.
//
// Mora nesta dylib, e não no helper, pelo mesmo motivo da notificação: o `SMAppService.mainApp` registra o `.app` do
// processo que chama. Carregada no processo do app (Bun), a `Bundle.main` é o Kiwi Notes.app; no helper, um executável
// solto em Resources/app/bin, não seria.
//
// Regras:
// - Ler o estado não pede nada. Só `kiwi_login_set` registra ou tira o item, e o app só a chama no clique da pessoa no
//   interruptor de Ajustes › Geral. Registrar faz o macOS mostrar o aviso "Item de início adicionado".
// - `kiwi_login_open_settings` abre os Ajustes do Sistema, só no clique no botão "Abrir Ajustes do Sistema".
// - Nenhum teste carrega esta dylib: os testes e o headless usam um item falso (app/src/bun/login-item.ts), e um build
//   dos agentes (`KIWI_DEBUG=1`) também.

import Foundation
import ServiceManagement

/// Os estados que o app entende (`loginStateOf` em app/src/bun/login-item.ts).
private enum LoginStatus: Int32 {
    /// Fora de um `.app` (bun test, a CLI headless).
    case unavailable = -1
    case off = 0
    case on = 1
    /// Registrado, mas o macOS espera a permissão da pessoa (ela tirou nos Ajustes do Sistema).
    case needsApproval = 2
}

/// O registro falhou (o `register()`/`unregister()` lançou). O estado se relê depois.
private let failed: Int32 = -2

private func inApp() -> Bool {
    Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
}

private func status() -> LoginStatus {
    guard inApp() else { return .unavailable }
    switch SMAppService.mainApp.status {
    case .enabled: return .on
    // O `.notFound` também pode vir de um app que nunca se registrou: o interruptor fica livre, e um `register()` que
    // falhe mostra "Não deu para salvar" (rodada 1 do T36876).
    case .notRegistered, .notFound: return .off
    case .requiresApproval: return .needsApproval
    @unknown default: return .off
    }
}

/// O estado agora, lido sem pedir nada.
@_cdecl("kiwi_login_status")
public func kiwiLoginStatus() -> Int32 {
    status().rawValue
}

/// Liga (`on` ≠ 0) ou desliga o item de início. Só no clique da pessoa. Devolve o estado depois, ou -2 se falhou.
@_cdecl("kiwi_login_set")
public func kiwiLoginSet(_ on: Int32) -> Int32 {
    guard inApp() else { return LoginStatus.unavailable.rawValue }
    let service = SMAppService.mainApp
    do {
        if on != 0 {
            // Já ligado não registra de novo (o macOS mostraria o aviso outra vez).
            if service.status != .enabled { try service.register() }
        } else if service.status != .notRegistered {
            try service.unregister()
        }
    } catch {
        return failed
    }
    return status().rawValue
}

/// Abre o painel de itens de início dos Ajustes do Sistema (o nome muda entre versões do macOS). Só no clique da pessoa
/// no botão da linha, quando o macOS espera a permissão dela.
@_cdecl("kiwi_login_open_settings")
public func kiwiLoginOpenSettings() {
    guard inApp() else { return }
    SMAppService.openSystemSettingsLoginItems()
}
