// T29006: o que o hook do build faz num .app, e o que o `verify-signature.ts` barra. Um .app de mentira: nada abre.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { tempDir } from "../test/tmp.ts";
import {
  applyAppPlist,
  applyDocTypes,
  applyServiceApp,
  docTypesMode,
  MARKDOWN_UTI,
  SERVICE_APP,
  SERVICE_EXECUTABLE,
  SERVICE_MESSAGE,
  SERVICE_PORT,
  SERVICE_TIMEOUT_MS,
  servicesMode,
} from "./app-plist.ts";
import { pack, signAdHoc, verifyBundle } from "./signing.ts";
import { assertUsageStrings, usageStringsProblems } from "./usage-strings.ts";

let dir: string;
beforeEach(() => {
  dir = tempDir("kiwinotes-app-plist-");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Um "Exemplo.app" como o Electrobun o deixa antes do hook: sem as frases e sem os `.lproj`. */
function fakeApp(parent = dir): string {
  const app = path.join(parent, "Exemplo.app");
  mkdirSync(path.join(app, "Contents", "MacOS"), { recursive: true });
  mkdirSync(path.join(app, "Contents", "Resources"), { recursive: true });
  writeFileSync(path.join(app, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>exemplo</string>
<key>CFBundleIdentifier</key><string>app.kiwinotes.test</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1.2.3</string>
</dict></plist>
`);
  copyFileSync("/usr/bin/true", path.join(app, "Contents", "MacOS", "exemplo"));
  return app;
}

test("antes do hook, o verify-signature barra: nada das frases", () => {
  const problems = usageStringsProblems(fakeApp());
  expect(problems).toContain("Info.plist: CFBundleDevelopmentRegion is not pt");
  expect(problems).toContain("Contents/Resources/en.lproj/InfoPlist.strings: missing or unreadable");
  expect(problems).toContain("Contents/Resources/pt.lproj/InfoPlist.strings: missing or unreadable");
});

test("o hook põe no .app as frases de cada língua e a língua de reserva, e o verify-signature aceita", () => {
  const app = fakeApp();
  const files = applyAppPlist(path.join(app, "Contents", "Info.plist"));
  expect(files.map((f) => path.relative(app, f))).toEqual([
    "Contents/Resources/pt.lproj/InfoPlist.strings",
    "Contents/Resources/en.lproj/InfoPlist.strings",
  ]);
  expect(usageStringsProblems(app)).toEqual([]);
  expect(() => assertUsageStrings(app)).not.toThrow();
});

test("um .app sem o en.lproj, ou com uma frase faltando, não passa", () => {
  const app = fakeApp();
  applyAppPlist(path.join(app, "Contents", "Info.plist"));
  writeFileSync(path.join(app, "Contents", "Resources", "pt.lproj", "InfoPlist.strings"), '"NSMicrophoneUsageDescription" = "Exemplo";\n');
  rmSync(path.join(app, "Contents", "Resources", "en.lproj"), { recursive: true });
  expect(usageStringsProblems(app)).toEqual([
    "Contents/Resources/pt.lproj/InfoPlist.strings: no NSAudioCaptureUsageDescription",
    "Contents/Resources/en.lproj/InfoPlist.strings: missing or unreadable",
  ]);
  expect(() => assertUsageStrings(app)).toThrow("Exemplo.app: ");
});

test("o app de dentro do .tar.zst passa pela mesma conferência", () => {
  const app = fakeApp();
  applyAppPlist(path.join(app, "Contents", "Info.plist"));
  signAdHoc(app);
  const good = path.join(dir, "bom.tar.zst");
  pack(dir, ["Exemplo.app"], good);
  expect(verifyBundle(good, assertUsageStrings)).toEqual(["Exemplo.app"]);

  rmSync(path.join(app, "Contents", "Resources", "en.lproj"), { recursive: true });
  signAdHoc(app);
  const bad = path.join(dir, "sem-en.tar.zst");
  pack(dir, ["Exemplo.app"], bad);
  expect(verifyBundle(bad)).toEqual(["Exemplo.app"]);
  expect(() => verifyBundle(bad, assertUsageStrings)).toThrow("en.lproj/InfoPlist.strings: missing");
});

// ---------------------------------------------------------------- o Markdown no "Abrir com" (spec #1141 A, T1337)

/**
 * O app de mentira com o tipo declarado mora numa pasta `.noindex`: o Spotlight não a lê, e o app nunca entra no "Abrir
 * com" da sessão de quem roda o teste (spec #1141: nenhum build com o tipo fica à vista do LaunchServices).
 */
const noindex = () => {
  const d = path.join(dir, "exemplo.noindex");
  mkdirSync(d, { recursive: true });
  return d;
};

const plistJson = (app: string) => {
  const r = spawnSync("plutil", ["-convert", "json", "-o", "-", path.join(app, "Contents", "Info.plist")], { encoding: "utf8" });
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout) as Record<string, unknown>;
};

test("KIWI_DOCTYPES: só `1` é o release; vazio, outro valor ou o de serviço não declaram", () => {
  expect(docTypesMode({})).toEqual({ kind: "off" });
  expect(docTypesMode({ KIWI_DOCTYPES: "" })).toEqual({ kind: "off" });
  expect(docTypesMode({ KIWI_DOCTYPES: "true" })).toEqual({ kind: "off" });
  expect(docTypesMode({ KIWI_DOCTYPES: "0" })).toEqual({ kind: "off" });
  expect(docTypesMode({ KIWI_SERVICES: "1" })).toEqual({ kind: "off" });
  expect(docTypesMode({ KIWI_DOCTYPES: "1" })).toEqual({ kind: "release" });
});

test("o release declara o Markdown do sistema, como editor alternativo, e o plist passa no lint", () => {
  const app = fakeApp(noindex());
  applyAppPlist(path.join(app, "Contents", "Info.plist"));
  expect(applyDocTypes(path.join(app, "Contents", "Info.plist"), { KIWI_DOCTYPES: "1" })).toEqual({ kind: "release" });
  const info = plistJson(app);
  expect(info.CFBundleDocumentTypes).toEqual([
    { CFBundleTypeName: "Markdown", CFBundleTypeRole: "Editor", LSHandlerRank: "Alternate", LSItemContentTypes: [MARKDOWN_UTI] },
  ]);
  // Importado, nunca exportado: o tipo é do sistema, o app não inventa outro para a extensão.
  expect(info.UTExportedTypeDeclarations).toBeUndefined();
  const imported = info.UTImportedTypeDeclarations as { UTTypeIdentifier: string; UTTypeConformsTo: string[]; UTTypeTagSpecification: Record<string, string[]> }[];
  expect(imported.map((t) => t.UTTypeIdentifier)).toEqual([MARKDOWN_UTI]);
  expect(imported[0]!.UTTypeConformsTo).toEqual(["public.plain-text"]);
  expect(imported[0]!.UTTypeTagSpecification["public.filename-extension"]).toEqual(["md", "markdown"]);
  // O resto do hook segue igual: as frases, a língua e a versão.
  expect(info.CFBundleDevelopmentRegion).toBe("pt");
  expect(usageStringsProblems(app)).toEqual([]);
});

test("dev e worktree não declaram, e um build reaproveitado perde o que o release tinha posto", () => {
  const app = fakeApp(noindex());
  const plist = path.join(app, "Contents", "Info.plist");
  // O dev: sem a variável, nada.
  expect(applyDocTypes(plist, {})).toEqual({ kind: "off" });
  expect(plistJson(app).CFBundleDocumentTypes).toBeUndefined();
  // A mesma pasta de build, antes um release e agora um dev: as chaves saem.
  applyDocTypes(plist, { KIWI_DOCTYPES: "1" });
  expect(plistJson(app).CFBundleDocumentTypes).toBeDefined();
  applyDocTypes(plist, { KIWI_DOCTYPES: "nao" });
  const info = plistJson(app);
  expect(info.CFBundleDocumentTypes).toBeUndefined();
  expect(info.UTImportedTypeDeclarations).toBeUndefined();
  expect(info.CFBundleIdentifier).toBe("app.kiwinotes.test");
});

test("o .app assinado com o Markdown declarado passa no codesign --strict", () => {
  const app = fakeApp(noindex());
  const plist = path.join(app, "Contents", "Info.plist");
  applyAppPlist(plist);
  applyDocTypes(plist, { KIWI_DOCTYPES: "1" });
  signAdHoc(app);
  const r = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
  expect(r.stderr).toBe("");
  expect(r.status).toBe(0);
});

// ---------------------------------------------------------------- o app do Serviço (spec #71 B, T601)

/** O .app com o `kiwi-service` no bin/, como o `copy` o deixa. Numa pasta `.noindex`: o Spotlight não o registra. */
function fakeAppWithService(): string {
  const base = path.join(dir, "servico.noindex");
  mkdirSync(base, { recursive: true });
  const app = path.join(base, "Exemplo.app");
  mkdirSync(path.join(app, "Contents"), { recursive: true });
  const plain = fakeApp();
  cpSync(plain, app, { recursive: true });
  rmSync(plain, { recursive: true });
  applyAppPlist(path.join(app, "Contents", "Info.plist"));
  const bin = path.join(app, "Contents", "Resources", "app", "bin");
  mkdirSync(bin, { recursive: true });
  copyFileSync("/usr/bin/true", path.join(bin, SERVICE_EXECUTABLE));
  return app;
}

const extract = (plist: string, key: string) => spawnSync("plutil", ["-extract", key, "raw", plist], { encoding: "utf8" });
const servicePlist = (app: string) => path.join(app, "Contents", "Helpers", SERVICE_APP, "Contents", "Info.plist");

test("KIWI_SERVICES: só `1` é o release, e `test:<id>` o build de teste", () => {
  expect(servicesMode({})).toEqual({ kind: "off" });
  expect(servicesMode({ KIWI_SERVICES: "" })).toEqual({ kind: "off" });
  expect(servicesMode({ KIWI_SERVICES: "true" })).toEqual({ kind: "off" });
  expect(servicesMode({ KIWI_SERVICES: "1" })).toEqual({ kind: "release" });
  expect(servicesMode({ KIWI_SERVICES: "test:com.exemplo.cliente" })).toEqual({ kind: "test", client: "com.exemplo.cliente" });
  expect(servicesMode({ KIWI_SERVICES: "test:" })).toEqual({ kind: "off" });
});

test("o build de dev e o das worktrees: o app do Serviço vai no bundle, mas SEM o NSServices (lead #655)", () => {
  const app = fakeAppWithService();
  const service = applyServiceApp(path.join(app, "Contents", "Info.plist"), {});
  expect(service).toBe(path.join(app, "Contents", "Helpers", SERVICE_APP));
  const plist = servicePlist(app);
  expect(extract(plist, "NSServices").status).not.toBe(0);
  expect(extract(plist, "CFBundleIdentifier").stdout.trim()).toBe("app.kiwinotes.test.service");
  expect(extract(plist, "CFBundleExecutable").stdout.trim()).toBe(SERVICE_EXECUTABLE);
  expect(extract(plist, "LSUIElement").stdout.trim()).toBe("true");
  expect(extract(plist, "CFBundleVersion").stdout.trim()).toBe("1.2.3");
  // O executável saiu do bin/ e foi para o app dele; sem Serviço, sem o nome do menu.
  expect(existsSync(path.join(app, "Contents", "Resources", "app", "bin", SERVICE_EXECUTABLE))).toBe(false);
  expect(existsSync(path.join(service!, "Contents", "MacOS", SERVICE_EXECUTABLE))).toBe(true);
  expect(existsSync(path.join(service!, "Contents", "Resources"))).toBe(false);
});

test("o release: o NSServices com o nome em pt, o teto de 30 s e sem NSRequiredContext; o en no ServicesMenu.strings", () => {
  const app = fakeAppWithService();
  const service = applyServiceApp(path.join(app, "Contents", "Info.plist"), { KIWI_SERVICES: "1" })!;
  const plist = servicePlist(app);
  expect(extract(plist, "NSServices.0.NSMenuItem.default").stdout.trim()).toBe("Adicionar ao dicionário do Kiwi");
  expect(extract(plist, "NSServices.0.NSMessage").stdout.trim()).toBe(SERVICE_MESSAGE);
  expect(extract(plist, "NSServices.0.NSPortName").stdout.trim()).toBe(SERVICE_PORT);
  expect(extract(plist, "NSServices.0.NSTimeout").stdout.trim()).toBe(String(SERVICE_TIMEOUT_MS));
  expect(extract(plist, "NSServices.0.NSRequiredContext").status).not.toBe(0);
  const en = readFileSync(path.join(service, "Contents", "Resources", "en.lproj", "ServicesMenu.strings"), "utf8");
  expect(en).toBe('"Adicionar ao dicionário do Kiwi" = "Add to Kiwi\'s dictionary";\n');
  rmSync(app, { recursive: true });
});

test("o build de teste: o Serviço só aparece para o app do teste (NSRequiredContext)", () => {
  const app = fakeAppWithService();
  applyServiceApp(path.join(app, "Contents", "Info.plist"), { KIWI_SERVICES: "test:com.exemplo.cliente" });
  expect(extract(servicePlist(app), "NSServices.0.NSRequiredContext.NSApplicationIdentifier").stdout.trim()).toBe("com.exemplo.cliente");
  rmSync(app, { recursive: true });
});

test("o hook roda duas vezes (postBuild e postWrap), e um build sem o kiwi-service não ganha app do Serviço", () => {
  const app = fakeAppWithService();
  const plist = path.join(app, "Contents", "Info.plist");
  applyServiceApp(plist, {});
  expect(applyServiceApp(plist, {})).toBe(path.join(app, "Contents", "Helpers", SERVICE_APP));
  expect(existsSync(path.join(app, "Contents", "Helpers", SERVICE_APP, "Contents", "MacOS", SERVICE_EXECUTABLE))).toBe(true);
  const plain = fakeApp();
  expect(applyServiceApp(path.join(plain, "Contents", "Info.plist"), {})).toBeNull();
  expect(existsSync(path.join(plain, "Contents", "Helpers"))).toBe(false);
});

test("assinado de dentro para fora, o .app com o do Serviço passa no codesign --verify --deep --strict", () => {
  const app = fakeAppWithService();
  applyServiceApp(path.join(app, "Contents", "Info.plist"), {});
  signAdHoc(path.join(app, "Contents", "Helpers", SERVICE_APP));
  expect(() => signAdHoc(app)).not.toThrow();
  const r = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
  expect(r.status).toBe(0);
});
