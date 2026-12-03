import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compareVersions, discardOrphanedPrepared, type LocalInfo, preparedUpdate } from "../src/bun/updates.ts";
import { tempDir } from "../test/tmp.ts";
import { stampVersion } from "./update-feed.ts";
import { applyAllowed, channelRootFor, type Manifest, prepareRequest, rehearsalHash, rehearsalVersion, seedOrphanedRecord, snapshot, snapshotDiff, stampRehearsalVersion } from "./update-rehearsal.ts";

const LOCAL: LocalInfo = { identifier: "app.kiwinotes.desktop", channel: "stable", version: "2026.11.17", hash: "aaaa", baseUrl: "http://127.0.0.1:4000" };
const MANIFEST: Manifest = {
  schemaVersion: 1,
  identifier: "app.kiwinotes.desktop",
  channel: "stable",
  version: "2026.11.18-ensaio",
  hash: "bbbb",
  platform: "macos",
  arch: "arm64",
  artifact: { file: "stable-macos-arm64-KiwiNotes.app.tar.zst" },
};

describe("o ensaio do atualizador (T36714)", () => {
  test("a versão do ensaio é mais nova que a de partida, e nunca a de um release", () => {
    expect(rehearsalVersion("2026.11.17")).toBe("2026.11.18-ensaio");
    expect(compareVersions(rehearsalVersion("2026.11.17"), "2026.11.17")).toBe(1);
    // A pré-versão fica abaixo do release de verdade com o mesmo número.
    expect(compareVersions(rehearsalVersion("2026.11.17"), "2026.11.18")).toBe(-1);
    expect(() => rehearsalVersion("0.1")).toThrow("não é ANO.MÊS.N");
  });

  test("o hash do ensaio passa pela regra do helper (`validHash`: até 13, minúsculas e dígitos)", () => {
    for (let i = 0; i < 20; i++) expect(rehearsalHash()).toMatch(/^[a-z0-9]{1,13}$/);
  });

  test("o pedido segue as regras do `prepare_update.zig`: o nome, o canal, o prefixo do artifact e o baseUrl", () => {
    const home = "/tmp/kiwi-ensaio-home-x";
    const channelRoot = channelRootFor(home);
    expect(channelRoot).toBe("/tmp/kiwi-ensaio-home-x/Library/Application Support/app.kiwinotes.desktop/stable");
    const tx = "0123456789abcdef0123456789abcdef";
    const req = prepareRequest({ local: LOCAL, manifest: MANIFEST, channelRoot, appBundle: `${home}/Applications/Kiwi Notes.app`, transactionId: tx });
    expect(req.path).toBe(`${channelRoot}/.electrobun-prepare-${tx}.json`);
    expect(req.body.schema_version).toBe(1);
    expect(req.body.base_hash).toBe("aaaa");
    expect(req.body.base_url).toBe(LOCAL.baseUrl);
    expect(req.body.artifact_file.startsWith(`${req.body.channel}-${req.body.platform}-${req.body.arch}-`)).toBe(true);
    expect(() => prepareRequest({ local: LOCAL, manifest: MANIFEST, channelRoot, appBundle: "/x", transactionId: "curta" })).toThrow("32 hex");
  });

  test("a foto do que não pode mudar acha o que apareceu, mudou ou sumiu", () => {
    const home = tempDir("kn-ensaio-");
    try {
      const support = path.join(home, "Library", "Application Support", "app.kiwinotes.desktop", "stable");
      mkdirSync(support, { recursive: true });
      writeFileSync(path.join(support, "a.json"), "1");
      const before = snapshot(home);
      expect(snapshotDiff(before, snapshot(home))).toEqual([]);
      writeFileSync(path.join(support, "b.json"), "2");
      writeFileSync(path.join(support, "a.json"), "mudou");
      const diff = snapshotDiff(before, snapshot(home));
      expect(diff).toContain(`mudou: ${path.join(support, "a.json")}`);
      expect(diff).toContain(`apareceu: ${path.join(support, "b.json")}`);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("o carimbo do package.json só aceita a versão de ensaio, e só muda o campo version", () => {
    const pkg = `{\n  "name": "kiwinotes",\n  "version": "2026.11.14",\n  "private": true\n}\n`;
    expect(stampRehearsalVersion(pkg, "2026.11.18-ensaio")).toBe(pkg.replace('"2026.11.14"', '"2026.11.18-ensaio"'));
    expect(() => stampRehearsalVersion(pkg, "2026.11.18")).toThrow("não é uma versão de ensaio");
    expect(() => stampRehearsalVersion('{"name":"x"}', "2026.11.18-ensaio")).toThrow('não tem "version"');
  });

  test("o stamp do release segue recusando uma pré-versão: a guarda do caminho do tag não afrouxa", () => {
    const pkg = `{\n  "version": "2026.11.14"\n}\n`;
    expect(() => stampVersion(pkg, "v2026.11.18-ensaio")).toThrow("isn't vANO.MÊS.N");
    expect(() => stampVersion(pkg, "2026.11.18-ensaio")).toThrow("isn't vANO.MÊS.N");
    expect(stampVersion(pkg, "v2026.11.18")).toContain('"version": "2026.11.18"');
  });

  test("o registro órfão (#559): o do Mac do harry, com a receita e sem a pasta preparada; o conserto o tira", () => {
    const home = tempDir("kn-ensaio-orfao-");
    try {
      const channelRoot = channelRootFor(home);
      const appBundle = path.join(home, "Applications", "Kiwi Notes.app");
      const hash = seedOrphanedRecord({ channelRoot, appBundle, installed: LOCAL });
      // A regra do helper para o hash (`validHash`), a mesma do rehearsalHash.
      expect(hash).toMatch(/^[a-z0-9]{1,13}$/);
      const rec = JSON.parse(readFileSync(path.join(channelRoot, "self-extraction", ".electrobun-prepared-update.json"), "utf8"));
      expect(rec).toMatchObject({ schema_version: 2, identifier: LOCAL.identifier, channel: LOCAL.channel, version: LOCAL.version, hash, platform: "macos", arch: "arm64" });
      expect(rec.recipe_path).toBe(path.join(channelRoot, "self-extraction", `${hash}.recipe.json`));
      expect(rec.recipe_sha256).toMatch(/^[a-f0-9]{64}$/);
      // O registro tem a forma certa (o app o leria), mas a pasta dele não existe.
      expect(preparedUpdate(channelRoot, hash)).toBe(`${appBundle}.prepared-${hash}`);
      expect(existsSync(`${appBundle}.prepared-${hash}`)).toBe(false);
      expect(discardOrphanedPrepared(channelRoot)).toEqual({ version: LOCAL.version, hash, why: "its prepared folder is gone" });
      expect(readdirSync(path.join(channelRoot, "self-extraction"))).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("o --apply só no runner do CI: num Mac, ele reabriria o app na tela", () => {
    expect(applyAllowed({ GITHUB_ACTIONS: "true", CI: "true" })).toBe(true);
    expect(applyAllowed({})).toBe(false);
    expect(applyAllowed({ CI: "true" })).toBe(false);
    expect(applyAllowed({ GITHUB_ACTIONS: "true" })).toBe(false);
  });
});

describe("o workflow do ensaio (T36714): nada publica, tagueia ou mexe no latest", () => {
  const root = path.join(import.meta.dirname, "..", "..", ".github", "workflows");
  const rehearsal = readFileSync(path.join(root, "update-rehearsal.yml"), "utf8");
  const release = readFileSync(path.join(root, "release.yml"), "utf8");
  /** Só as linhas de comando, sem os comentários. */
  const code = rehearsal.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

  test("só roda pelo Run workflow, e o token só lê", () => {
    expect(code).toMatch(/^on:\n {2}workflow_dispatch:/m);
    expect(code).not.toMatch(/^\s+(push|pull_request|schedule|release|workflow_run):/m);
    expect(code).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(code).not.toMatch(/contents:\s*write/);
  });

  test("nenhum passo publica, tagueia ou muda um release", () => {
    for (const forbidden of ["gh release create", "gh release upload", "gh release edit", "gh release delete", "git tag", "git push", "--latest", "release-tag.ts"]) {
      expect(code).not.toContain(forbidden);
    }
  });

  test("o package.json leva a versão do ensaio antes do build, a mesma do KIWI_VERSION (run 46280759679)", () => {
    const stamp = code.indexOf("bun scripts/update-rehearsal.ts stamp \"${{ steps.version.outputs.version }}\" package.json");
    const build = code.indexOf("run: bun run build");
    expect(stamp).toBeGreaterThan(0);
    expect(build).toBeGreaterThan(stamp);
    expect(code).toContain("KIWI_VERSION: ${{ steps.version.outputs.version }}");
  });

  test("o artifact com o app assinado fica um dia", () => {
    expect(code).toMatch(/retention-days: 1$/m);
  });

  test("a assinatura é a do release.yml, linha por linha: o keychain e o certificado não divergem", () => {
    const block = (text: string) => {
      const start = text.indexOf('kc="$RUNNER_TEMP/kiwinotes-signing.keychain-db"');
      const end = text.indexOf('export EB_SIGN_KEYCHAIN="$kc" APPLE_API_KEY="$RUNNER_TEMP/apple-api-key.p8"');
      expect(start).toBeGreaterThan(0);
      expect(end).toBeGreaterThan(start);
      return text.slice(start, end).split("\n").map((l) => l.trim()).filter(Boolean);
    };
    expect(block(rehearsal)).toEqual(block(release));
  });
});
