// "Abrir .md no Kiwi Notes" (spec #1141, parte B, T1338): o Kiwi Notes como o app padrão de `.md` e `.markdown`, pelo
// botão de Ajustes › Geral (D2).
//
// - O macOS fica atrás do `MdSystem`: o de verdade é a dylib das notificações (native/Sources/KiwiNotify/
//   MarkdownDefault.swift, por `bun:ffi`), que sabe se **este** `.app` declara o Markdown; os testes, o headless
//   (`KIWI_FAKE_MD_DEFAULT`) e os builds dos agentes (`KIWI_DEBUG=1`) usam o `fakeMdSystem`. Nenhum deles muda o app
//   padrão do Mac de ninguém.
// - **Ligar** guarda o app que abria `.md` antes, no `md-default.json` da pasta de dados, e faz do Kiwi o padrão.
// - **Desligar** devolve esse app. Se ele sumiu do Mac (ou não havia nenhum), devolve o TextEdit, o editor de texto do
//   sistema.
// - **O estado é o do macOS**, lido a cada vez: a pessoa pode trocar pelo Finder, e o botão acompanha. Desligar quando o
//   Kiwi já não é o padrão não mexe em nada.
// - Só `set()` muda o macOS, e o app só o chama no clique da pessoa no interruptor.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { MdDefaultState, MdDefaultView } from "../shared/md-default.ts";
import { NOTIFY_LIBRARY } from "./notices.ts";

/** O que a dylib diz (`MarkdownDefaultStatus` no Swift). */
export interface MdSystemStatus {
  /** Este `.app` declara o Markdown e o macOS o conhece. */
  available: boolean;
  /** O Kiwi abre `.md` e `.markdown` hoje. */
  isDefault: boolean;
  /** O bundle id deste app, ou null fora de um `.app`. */
  selfId: string | null;
  /** O app que abre `.md` hoje. */
  currentId: string | null;
  currentName: string | null;
}

/** O macOS, pela dylib ou de mentira. */
export interface MdSystem {
  status(): MdSystemStatus;
  /** Faz do app o padrão de `.md` e `.markdown`. Falso se o macOS recusou. */
  setDefault(bundleId: string): boolean;
  /** Se um app com esse bundle id ainda existe no Mac. */
  exists(bundleId: string): boolean;
}

/** O editor de texto do sistema: o padrão que volta quando o app de antes sumiu. */
export const SYSTEM_TEXT_EDITOR = "com.apple.TextEdit";

/** O arquivo, na pasta de dados, com o app que abria `.md` antes de o Kiwi virar o padrão. */
export const MD_DEFAULT_FILE = "md-default.json";

export interface MdDefault {
  view(): MdDefaultView;
  /** Liga ou desliga. Só no clique da pessoa. Devolve o estado depois; lança se o macOS recusou. */
  set(on: boolean): MdDefaultView;
}

/** O estado da tela a partir do que o macOS diz. */
export function mdViewOf(s: MdSystemStatus): MdDefaultView {
  const state: MdDefaultState = !s.available ? "unavailable" : s.isDefault ? "on" : "off";
  return { state, current: state === "on" ? null : s.currentName };
}

const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;

/** O app de antes guardado, ou null (sem o arquivo, ou com um que não se lê). */
function readPrevious(file: string): string | null {
  try {
    const v = (JSON.parse(readFileSync(file, "utf8")) as { previous?: unknown }).previous;
    return typeof v === "string" && BUNDLE_ID.test(v) ? v : null;
  } catch {
    return null;
  }
}

function writePrevious(file: string, previous: string | null): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ previous }) + "\n");
}

/** O botão sobre um `MdSystem`, com o app de antes em `<dados>/md-default.json`. */
export function mdDefault(system: MdSystem, dataDir: string): MdDefault {
  const file = path.join(dataDir, MD_DEFAULT_FILE);
  const view = () => mdViewOf(system.status());
  return {
    view,
    set(on) {
      const s = system.status();
      if (!s.available || !s.selfId) return mdViewOf(s);
      if (on) {
        if (s.isDefault) return mdViewOf(s);
        // O app de antes, para devolver; nunca o próprio Kiwi (uma troca pela metade, num tipo só).
        writePrevious(file, s.currentId && s.currentId !== s.selfId ? s.currentId : null);
        if (!system.setDefault(s.selfId)) throw new Error("md default: the system refused to make the Kiwi the default");
        return view();
      }
      // Desligar só desfaz o que o Kiwi fez: se outro app já é o padrão (a pessoa trocou pelo Finder), nada muda.
      if (!s.isDefault) return mdViewOf(s);
      const previous = existsSync(file) ? readPrevious(file) : null;
      const target = previous && system.exists(previous) ? previous : SYSTEM_TEXT_EDITOR;
      if (!system.setDefault(target)) throw new Error("md default: the system refused to give .md back");
      writePrevious(file, null);
      return view();
    },
  };
}

/** Sem a dylib (ou fora do app): nada a ligar. */
export const NO_MD_SYSTEM: MdSystem = {
  status: () => ({ available: false, isDefault: false, selfId: null, currentId: null, currentName: null }),
  setDefault: () => false,
  exists: () => false,
};

export interface FakeMdApp {
  id: string;
  name: string;
}

/** Os apps de mentira do falso: o Kiwi, um editor qualquer e o TextEdit. Nomes inventados, menos o do sistema. */
export const FAKE_KIWI: FakeMdApp = { id: "com.exemplo.kiwinotes", name: "Kiwi Notes" };
export const FAKE_EDITOR: FakeMdApp = { id: "com.exemplo.editor", name: "Editor Exemplo" };
export const FAKE_TEXTEDIT: FakeMdApp = { id: SYSTEM_TEXT_EDITOR, name: "TextEdit" };

/**
 * Um macOS de mentira, em memória: os testes, o headless e os builds dos agentes. `available: false` é o build de dev;
 * `current` é quem abre `.md` agora; `installed` são os apps que existem (o Kiwi e o TextEdit sempre). Com `fail`, o
 * `setDefault` recusa, como o LaunchServices. `onSet` vê cada troca pedida. `finder(app)` é a pessoa trocando pelo
 * Finder.
 */
export function fakeMdSystem(
  o: { available?: boolean; current?: FakeMdApp | null; installed?: FakeMdApp[]; fail?: boolean; onSet?: (id: string) => void } = {},
): MdSystem & { finder(app: FakeMdApp | null): void; uninstall(id: string): void; current(): FakeMdApp | null } {
  const apps = new Map<string, FakeMdApp>([FAKE_KIWI, FAKE_TEXTEDIT, ...(o.installed ?? [FAKE_EDITOR])].map((a) => [a.id, a]));
  let current = o.current === undefined ? FAKE_EDITOR : o.current;
  const available = o.available ?? true;
  return {
    status: () => ({
      available,
      isDefault: available && current?.id === FAKE_KIWI.id,
      selfId: FAKE_KIWI.id,
      currentId: current?.id ?? null,
      currentName: current?.name ?? null,
    }),
    setDefault(id) {
      o.onSet?.(id);
      const app = apps.get(id);
      if (o.fail || !app) return false;
      current = app;
      return true;
    },
    exists: (id) => apps.has(id),
    finder(app) {
      current = app;
    },
    uninstall(id) {
      apps.delete(id);
    },
    current: () => current,
  };
}

/**
 * O `KIWI_FAKE_MD_DEFAULT` do headless: `off` (outro app abre), `on` (o Kiwi abre), `unavailable` (o build de dev) ou
 * `fail` (desligado, e ligar falha). O que não for nenhum deles lança, para o roteiro errado falhar logo.
 */
export function parseFakeMdSystem(raw: string, onSet?: (id: string) => void): MdSystem {
  if (raw === "off") return fakeMdSystem({ onSet });
  if (raw === "on") return fakeMdSystem({ current: FAKE_KIWI, onSet });
  if (raw === "unavailable") return fakeMdSystem({ available: false, onSet });
  if (raw === "fail") return fakeMdSystem({ fail: true, onSet });
  throw new Error(`KIWI_FAKE_MD_DEFAULT: estado desconhecido: ${raw}`);
}

/** O tamanho do buffer do JSON do estado: o nome de um app cabe com folga. */
const STATUS_CAP = 4096;

/** Carrega a dylib; sem ela, sem os símbolos (uma dylib antiga) ou num erro ao carregar, o macOS que não faz nada. */
export async function loadMdSystem(file: string, log: (m: string) => void = () => {}): Promise<MdSystem> {
  if (!existsSync(file)) {
    log(`md default: no ${NOTIFY_LIBRARY} at ${file}`);
    return NO_MD_SYSTEM;
  }
  try {
    const { dlopen, FFIType, ptr } = await import("bun:ffi");
    const { symbols } = dlopen(file, {
      kiwi_md_status: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
      kiwi_md_set: { args: [FFIType.ptr], returns: FFIType.i32 },
      kiwi_md_app_exists: { args: [FFIType.ptr], returns: FFIType.i32 },
    });
    const cstr = (s: string) => Buffer.from(`${s}\0`, "utf8");
    return {
      status() {
        const buf = Buffer.alloc(STATUS_CAP);
        const n = symbols.kiwi_md_status(ptr(buf), STATUS_CAP);
        if (n < 0) return NO_MD_SYSTEM.status();
        // O Swift deixa de fora o que é nil: aqui ele volta como null.
        const j = JSON.parse(buf.subarray(0, n).toString("utf8")) as Partial<MdSystemStatus>;
        return {
          available: j.available === true,
          isDefault: j.isDefault === true,
          selfId: j.selfId ?? null,
          currentId: j.currentId ?? null,
          currentName: j.currentName ?? null,
        };
      },
      setDefault: (id) => symbols.kiwi_md_set(ptr(cstr(id))) === 0,
      exists: (id) => symbols.kiwi_md_app_exists(ptr(cstr(id))) === 1,
    };
  } catch (e) {
    log(`md default: couldn't load ${file}: ${e instanceof Error ? e.message : String(e)}`);
    return NO_MD_SYSTEM;
  }
}
