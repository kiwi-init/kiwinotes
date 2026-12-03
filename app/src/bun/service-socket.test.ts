// Spec #71 B (T601): o socket do Serviço "Adicionar ao dicionário do Kiwi", com um ajudante falso do outro lado.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, rmSync, statSync } from "node:fs";
import path from "node:path";

import { ServiceSocket, serviceSocketPath } from "./service-socket.ts";
import { tempDir } from "../../test/tmp.ts";

let dir = "";
let server: ServiceSocket | undefined;
beforeEach(() => {
  dir = tempDir("kn-svc-");
});
afterEach(() => {
  server?.stop();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

function start(ask: (word: string) => Promise<string | null>) {
  const logs: string[] = [];
  server = new ServiceSocket(path.join(dir, "service.sock"), ask, (l) => void logs.push(l));
  server.start();
  return { path: server.socketPath, logs };
}

/** O ajudante: uma linha, uma resposta, e a conexão fecha. */
async function call(socketPath: string, line: string): Promise<{ reply: Record<string, unknown> | null; closed: boolean }> {
  let text = "";
  let closed = false;
  const done = Promise.withResolvers<void>();
  // Um socket unix do macOS aceita ~8 KB por vez: o resto vai no `drain`.
  let rest = Buffer.from(line);
  const flush = (sock: { write(b: Buffer): number }) => {
    while (rest.length) {
      const n = sock.write(rest);
      if (n <= 0) return;
      rest = rest.subarray(n);
    }
  };
  const s = await Bun.connect({
    unix: socketPath,
    socket: {
      data: (_s, chunk) => void (text += chunk.toString()),
      drain: (sock) => flush(sock),
      close: () => {
        closed = true;
        done.resolve();
      },
    },
  });
  flush(s);
  await Promise.race([done.promise, Bun.sleep(3000)]);
  s.end();
  return { reply: text ? JSON.parse(text.trim()) : null, closed };
}

const learn = (word: unknown, id = "1") => `${JSON.stringify({ v: 1, type: "service.learn", id, word })}\n`;

describe("ServiceSocket", () => {
  test("Adicionar: a certa volta, e a conexão fecha", async () => {
    const asked: string[] = [];
    const s = start(async (w) => (asked.push(w), w === "Cilo" ? "SILO" : null));
    expect(await call(s.path, learn("Cilo"))).toEqual({ reply: { v: 1, type: "result", id: "1", ok: true, data: { to: "SILO" } }, closed: true });
    expect(asked).toEqual(["Cilo"]);
    expect(s.logs).toEqual(["[learn] service replaced"]);
  });

  test("sem a certa (fechou, o tempo acabou): sem `to`, e o log não leva a palavra", async () => {
    const s = start(async () => null);
    expect((await call(s.path, learn("Cilo"))).reply).toEqual({ v: 1, type: "result", id: "1", ok: true, data: {} });
    expect(s.logs).toEqual(["[learn] service kept"]);
  });

  test("o app falhou no meio: a seleção volta intacta", async () => {
    const s = start(async () => {
      throw new Error("x");
    });
    expect((await call(s.path, learn("Cilo"))).reply).toEqual({ v: 1, type: "result", id: "1", ok: true, data: {} });
  });

  test("uma linha estragada, de outra versão, sem id, de outro tipo ou sem palavra: erro, sem cartão", async () => {
    let asked = 0;
    const s = start(async () => (asked++, "X"));
    expect((await call(s.path, "{não é json\n")).reply).toEqual({ v: 1, type: "result", ok: false, error: "bad_message" });
    expect((await call(s.path, `${JSON.stringify({ v: 2, type: "service.learn", id: "1", word: "Cilo" })}\n`)).reply?.error).toBe("bad_message");
    expect((await call(s.path, `${JSON.stringify({ v: 1, type: "service.learn", word: "Cilo" })}\n`)).reply?.error).toBe("bad_message");
    expect((await call(s.path, `${JSON.stringify({ v: 1, type: "record.start", id: "1" })}\n`)).reply?.error).toBe("unknown_type");
    expect((await call(s.path, learn(42))).reply?.error).toBe("invalid_value");
    expect(asked).toBe(0);
  });

  test("uma linha grande demais: erro, sem esperar o fim dela", async () => {
    const s = start(async () => "X");
    expect((await call(s.path, "x".repeat(20_000))).reply?.error).toBe("bad_message");
  });

  test("só o dono lê o socket (0600), e o stop apaga o arquivo", () => {
    const before = process.umask();
    const s = start(async () => null);
    expect(statSync(s.path).mode & 0o777).toBe(0o600);
    // O umask 0177 só vale durante o listen: o do processo volta.
    expect(process.umask()).toBe(before);
    server!.stop();
    server = undefined;
    expect(existsSync(s.path)).toBe(false);
  });
});

describe("serviceSocketPath", () => {
  test("ao lado do sidecar.sock: o KIWI_DATA_DIR, ou o Application Support", () => {
    expect(serviceSocketPath({}, "/Users/ana")).toBe("/Users/ana/Library/Application Support/KiwiNotes/service.sock");
    expect(serviceSocketPath({ KIWI_DATA_DIR: "/tmp/kiwi-x" }, "/Users/ana")).toBe("/tmp/kiwi-x/service.sock");
    expect(serviceSocketPath({ KIWI_DATA_DIR: "" }, "/Users/ana")).toBe("/Users/ana/Library/Application Support/KiwiNotes/service.sock");
  });

  test("caminho longo demais para um socket unix: sem Serviço (o ajudante usa a mesma regra)", () => {
    expect(serviceSocketPath({ KIWI_DATA_DIR: `/tmp/${"d".repeat(120)}` }, "/Users/ana")).toBeNull();
  });
});
