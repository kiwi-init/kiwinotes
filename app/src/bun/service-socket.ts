// Spec #71 B (T601): o Serviço do macOS "Adicionar ao dicionário do Kiwi" (botão direito › Serviços). Um app pequeno em
// `Contents/Helpers/` recebe a seleção e pergunta ao app por este socket; o app abre o cartão pelo helper
// (`learn.ask`), grava a palavra no dicionário e devolve a certa. O `sidecar.sock` só aceita o helper, então o Serviço
// tem o socket dele, na mesma pasta e com `0600`.
//
// O protocolo é o NDJSON v1 do ADR 0001, uma pergunta por conexão:
//   → {v: 1, type: "service.learn", id, word}
//   ← {v: 1, type: "result", id, ok: true, data: {to?}}   (sem `to`: a seleção volta intacta)
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Socket, UnixSocketListener } from "bun";
import { IPC_VERSION } from "../shared/ipc.ts";

export const SERVICE_SOCKET = "service.sock";
/** Uma linha do Serviço é uma palavra: bem menos que o 1 MB do `sidecar.sock`. */
const MAX_LINE = 16 * 1024;

/**
 * Onde o app escuta o Serviço: a mesma regra do `ServiceLearn.socketPath` do ajudante (o `KIWI_DATA_DIR`, ou a pasta do
 * Application Support). `null` quando o caminho passa do limite de um socket unix: aí não há Serviço.
 */
export function serviceSocketPath(env: Record<string, string | undefined> = process.env, home = os.homedir()): string | null {
  const dir = env.KIWI_DATA_DIR || path.join(home, "Library", "Application Support", "KiwiNotes");
  const p = path.join(dir, SERVICE_SOCKET);
  return Buffer.byteLength(p) <= 100 ? p : null;
}

/** A palavra certa para a seleção, ou `null` (a pessoa fechou o cartão, o tempo acabou, o helper não estava de pé). */
export type AskWord = (word: string) => Promise<string | null>;

type Conn = { buffer: string; answered: boolean };

export class ServiceSocket {
  private server?: UnixSocketListener<Conn>;

  constructor(
    readonly socketPath: string,
    private readonly ask: AskWord,
    private readonly log: (line: string) => void = (l) => console.log(l),
  ) {}

  start(): void {
    if (this.server) return;
    mkdirSync(path.dirname(this.socketPath), { recursive: true, mode: 0o700 });
    rmSync(this.socketPath, { force: true });
    // O socket já nasce 0600 (o umask em volta do listen); o chmod depois só confirma.
    const umask = process.umask(0o177);
    try {
      this.server = Bun.listen<Conn>({
        unix: this.socketPath,
        socket: {
          open: (s) => {
            s.data = { buffer: "", answered: false };
          },
          data: (s, chunk) => this.receive(s, chunk),
        },
      });
    } finally {
      process.umask(umask);
    }
    chmodSync(this.socketPath, 0o600);
  }

  stop(): void {
    this.server?.stop(true);
    this.server = undefined;
    rmSync(this.socketPath, { force: true });
  }

  private receive(s: Socket<Conn>, chunk: Buffer): void {
    const conn = s.data;
    if (conn.answered) return;
    conn.buffer += chunk.toString("utf8");
    if (conn.buffer.length > MAX_LINE) return this.answer(s, undefined, { ok: false, error: "bad_message" });
    const end = conn.buffer.indexOf("\n");
    if (end < 0) return;
    const line = conn.buffer.slice(0, end);
    let message: { v?: unknown; type?: unknown; id?: unknown; word?: unknown };
    try {
      message = JSON.parse(line);
    } catch {
      return this.answer(s, undefined, { ok: false, error: "bad_message" });
    }
    const id = typeof message.id === "string" ? message.id : undefined;
    if (message.v !== IPC_VERSION || !id) return this.answer(s, id, { ok: false, error: "bad_message" });
    if (message.type !== "service.learn") return this.answer(s, id, { ok: false, error: "unknown_type" });
    if (typeof message.word !== "string") return this.answer(s, id, { ok: false, error: "invalid_value" });
    conn.answered = true;
    this.ask(message.word).then(
      (to) => {
        this.log(`[learn] service ${to ? "replaced" : "kept"}`);
        this.answer(s, id, { ok: true, data: to ? { to } : {} });
      },
      () => {
        this.log("[learn] service failed");
        this.answer(s, id, { ok: true, data: {} });
      },
    );
  }

  /** Uma resposta só, e a conexão fecha. */
  private answer(s: Socket<Conn>, id: string | undefined, result: { ok: boolean; error?: string; data?: Record<string, string> }) {
    s.data.answered = true;
    s.write(`${JSON.stringify({ v: IPC_VERSION, type: "result", ...(id ? { id } : {}), ...result })}\n`);
    s.end();
  }
}
