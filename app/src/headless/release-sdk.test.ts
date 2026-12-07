// O helper com o SDK do release (spec #2980, T2987): a cópia remarcada, o `KIWI_HELPER_SDK=local` e a guarda do
// `release.yml`. Um binário de exemplo compilado num tmp no lugar do helper (o `clang` do Xcode, ~1 s): nada de tela,
// nada de LaunchServices, nada do `.build` de ninguém.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

import { buildVersion, markWithSdk, RELEASE_SDK_FILE, releaseSdk, releaseSdkHelper } from "./release-sdk.ts";
import { tempDir } from "../../test/tmp.ts";

const appDir = path.resolve(import.meta.dirname, "..", "..");
const root = path.resolve(appDir, "..");
const mac = process.platform === "darwin";
// O 1º `xcrun` de um runner frio passa dos 5 s do bun (release da v2026.12.6, #5133): o `beforeAll` que compila tem
// um teto próprio. Aqui, quente, leva ~1 s.
const XCRUN_FRIO_MS = 60_000;

describe("o SDK do release (spec #2980)", () => {
  test("native/release-sdk.txt tem uma versão de SDK", () => {
    expect(releaseSdk()).toMatch(/^\d+\.\d+(\.\d+)?$/);
  });

  test("a guarda do release.yml compara o helper que vai no app com o native/release-sdk.txt", () => {
    const yml = readFileSync(path.join(root, ".github", "workflows", "release.yml"), "utf8");
    expect(yml).toContain("bun scripts/helper-release-sdk.ts --check .helper/kiwi-helper");
  });

  test("um valor de KIWI_HELPER_SDK que não existe falha, em vez de rodar calado com o SDK errado", () => {
    expect(() => releaseSdkHelper("/nao/existe", { KIWI_HELPER_SDK: "26" })).toThrow("release (o padrão) ou local");
  });
});

describe.skipIf(!mac)("a cópia remarcada (spec #2980)", () => {
  const dir = tempDir("kn-sdk-");
  // Um SDK que nenhum Xcode carimba: a cópia sempre precisa ser feita, aqui e no CI.
  const SDK = "25.3";
  const sdkFile = path.join(dir, "release-sdk.txt");
  const bin = path.join(dir, "build", "release", "kiwi-helper");
  let minos = "";

  beforeAll(() => {
    mkdirSync(path.dirname(bin), { recursive: true });
    const src = path.join(dir, "exemplo.c");
    writeFileSync(src, "int main(void) { return 7; }\n");
    const cc = spawnSync("xcrun", ["clang", "-mmacosx-version-min=14.0", "-o", bin, src], { encoding: "utf8" });
    expect(cc.status, cc.stderr).toBe(0);
    writeFileSync(sdkFile, `${SDK}\n`);
    minos = buildVersion(bin).minos!;
  }, XCRUN_FRIO_MS);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("ao lado do helper, com o SDK do arquivo, a mesma versão mínima, assinada e rodando", () => {
    const picked = releaseSdkHelper(bin, {}, sdkFile);
    expect(picked.marked).toBe(true);
    expect(picked.path).toBe(`${bin}-sdk${SDK}`);
    expect(path.dirname(picked.path)).toBe(path.dirname(bin)); // o @rpath do helper de verdade
    expect(buildVersion(picked.path)).toEqual({ minos, sdk: SDK });
    expect(buildVersion(bin).sdk).not.toBe(SDK); // o original fica como estava
    expect(spawnSync("codesign", ["-v", picked.path]).status).toBe(0);
    expect(spawnSync(picked.path).status).toBe(spawnSync(bin).status);
  });

  test("a cópia em dia é reaproveitada; o helper recompilado a refaz, mesmo com uma data mais antiga", () => {
    const first = markWithSdk(bin, SDK);
    const made = statSync(first).ino;
    expect(markWithSdk(bin, SDK)).toBe(first);
    expect(statSync(first).ino).toBe(made);

    // O `swift build` reescreveu o helper, e a data dele ficou para trás da cópia: vale o conteúdo, não a data.
    const src = path.join(dir, "exemplo2.c");
    writeFileSync(src, "int main(void) { return 8; }\n");
    expect(spawnSync("xcrun", ["clang", "-mmacosx-version-min=14.0", "-o", bin, src]).status).toBe(0);
    const past = new Date(Date.now() - 3_600_000);
    utimesSync(bin, past, past);
    markWithSdk(bin, SDK);
    expect(statSync(first).ino).not.toBe(made);
    expect(spawnSync(first).status).toBe(8);
    expect(buildVersion(first).sdk).toBe(SDK);
  });

  test("KIWI_HELPER_SDK=local devolve o helper do build, sem cópia", () => {
    const picked = releaseSdkHelper(bin, { KIWI_HELPER_SDK: "local" }, sdkFile);
    expect(picked).toMatchObject({ path: bin, marked: false });
    expect(picked.sdk).not.toBe(SDK);
  });

  test("o helper que já tem o SDK do release roda como está", () => {
    const copy = markWithSdk(bin, SDK);
    expect(releaseSdkHelper(copy, {}, sdkFile)).toMatchObject({ path: copy, marked: false, sdk: SDK });
  });

  test("dentro de um .app não escreve nada (quebraria a assinatura dele)", () => {
    const inApp = path.join(dir, "Exemplo.app", "Contents", "MacOS", "kiwi-helper");
    mkdirSync(path.dirname(inApp), { recursive: true });
    writeFileSync(inApp, readFileSync(bin), { mode: 0o755 });
    expect(releaseSdkHelper(inApp, {}, sdkFile)).toMatchObject({ path: inApp, marked: false });
  });

  test("um helper falso (um script) roda como está", () => {
    const fake = path.join(dir, "kiwi-helper-exemplo");
    writeFileSync(fake, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    expect(releaseSdkHelper(fake, {}, sdkFile)).toMatchObject({ path: fake, marked: false });
  });

  test("a guarda: --check sai 1 com outro SDK e 0 com o do native/release-sdk.txt", () => {
    const check = (file: string) =>
      spawnSync("bun", [path.join(appDir, "scripts", "helper-release-sdk.ts"), "--check", file], { encoding: "utf8" });
    // O helper de teste vem do clang da máquina: no CI ele já sai com o SDK do release. O errado é marcado à mão.
    const wrong = check(markWithSdk(bin, SDK));
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain(`diz ${releaseSdk()}`);
    const right = markWithSdk(bin, releaseSdk(RELEASE_SDK_FILE));
    const ok = check(right);
    expect(ok.status, ok.stderr).toBe(0);
  });
});
