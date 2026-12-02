// "Abrir ao iniciar a sessão" (issue #3, T36876): o item de início do macOS pelo `SMAppService.mainApp`, na mesma dylib
// da notificação (native/Sources/KiwiNotify/LoginItem.swift), que o processo do app carrega por `bun:ffi`. O helper não
// serve: o `mainApp` registra o `.app` de quem chama, e o helper é um executável solto em bin/.
//
// Só `set()` mexe no macOS, e o app só o chama no clique da pessoa no interruptor (registrar mostra o aviso "Item de
// início adicionado"). Os testes, o headless e os builds dos agentes (`KIWI_DEBUG=1`) nunca carregam a dylib para isto:
// usam o `fakeLoginItem`.

import { existsSync } from "node:fs";

import { isLoginItemState, type LoginItemState } from "../shared/login-item.ts";
import { NOTIFY_LIBRARY } from "./notices.ts";

export interface LoginItem {
  /** O estado agora, lido do macOS a cada vez (a pessoa pode mudar em Ajustes do Sistema). */
  state(): LoginItemState;
  /** Liga ou desliga. Só no clique da pessoa. Devolve o estado depois; lança se o macOS recusou. */
  set(on: boolean): LoginItemState;
  /** Abre o painel de itens de início dos Ajustes do Sistema. Só no clique em "Abrir Ajustes do Sistema". */
  openSettings(): void;
}

/** Sem a dylib (ou fora do app): nada a ligar. */
export const NO_LOGIN_ITEM: LoginItem = {
  state: () => "unavailable",
  set: () => "unavailable",
  openSettings: () => {},
};

/** O código da dylib (`LoginStatus` no Swift) no estado do app. Um código desconhecido é `unavailable`. */
export function loginStateOf(code: number): LoginItemState {
  if (code === 0) return "off";
  if (code === 1) return "on";
  if (code === 2) return "needsApproval";
  return "unavailable";
}

/** O `kiwi_login_set` devolve -2 quando o `register()`/`unregister()` do macOS lança. */
const SET_FAILED = -2;

/**
 * Um item de início de mentira, em memória: os testes, o headless (`KIWI_FAKE_LOGIN_ITEM`) e os builds dos agentes.
 * Imita o macOS: `unavailable` não muda; ligar um item que espera a permissão (`needsApproval`) não o liga (só a pessoa,
 * em Ajustes do Sistema); desligar sempre tira. Com `fail`, o `set()` lança, como o `register()` recusado. O
 * `openSettings()` só conta (`onOpenSettings`): nada abre os Ajustes do Sistema.
 */
export function fakeLoginItem(
  initial: LoginItemState = "off",
  opts: { fail?: boolean; onSet?: (on: boolean) => void; onOpenSettings?: () => void } = {},
): LoginItem {
  let now = initial;
  return {
    state: () => now,
    set: (on) => {
      opts.onSet?.(on);
      if (opts.fail) throw new Error("login item: the system refused (fake)");
      if (now === "unavailable") return now;
      if (!on) now = "off";
      else if (now !== "needsApproval") now = "on";
      return now;
    },
    openSettings: () => opts.onOpenSettings?.(),
  };
}

/**
 * O `KIWI_FAKE_LOGIN_ITEM` do headless: um estado (`off`, `on`, `needsApproval`, `unavailable`) ou `fail` (desligado, e
 * ligar falha). O que não for nenhum deles lança, para o roteiro errado falhar logo.
 */
export function parseFakeLoginItem(raw: string, opts: { onSet?: (on: boolean) => void; onOpenSettings?: () => void } = {}): LoginItem {
  if (raw === "fail") return fakeLoginItem("off", { ...opts, fail: true });
  if (!isLoginItemState(raw)) throw new Error(`KIWI_FAKE_LOGIN_ITEM: estado desconhecido: ${raw}`);
  return fakeLoginItem(raw, opts);
}

/** Carrega a dylib; sem ela, sem os símbolos (uma dylib antiga) ou num erro ao carregar, o item que não faz nada. */
export async function loadLoginItem(file: string, log: (m: string) => void = () => {}): Promise<LoginItem> {
  if (!existsSync(file)) {
    log(`login item: no ${NOTIFY_LIBRARY} at ${file}`);
    return NO_LOGIN_ITEM;
  }
  try {
    const { dlopen, FFIType } = await import("bun:ffi");
    const { symbols } = dlopen(file, {
      kiwi_login_status: { args: [], returns: FFIType.i32 },
      kiwi_login_set: { args: [FFIType.i32], returns: FFIType.i32 },
      kiwi_login_open_settings: { args: [], returns: FFIType.void },
    });
    return {
      state: () => loginStateOf(symbols.kiwi_login_status()),
      set: (on) => {
        const code = symbols.kiwi_login_set(on ? 1 : 0);
        if (code === SET_FAILED) throw new Error(`login item: the system refused to turn it ${on ? "on" : "off"}`);
        return loginStateOf(code);
      },
      openSettings: () => void symbols.kiwi_login_open_settings(),
    };
  } catch (e) {
    log(`login item: couldn't load ${file}: ${e instanceof Error ? e.message : String(e)}`);
    return NO_LOGIN_ITEM;
  }
}
