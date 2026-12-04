// O que o hook `info-plist.ts` faz em cada .app antes de assinar, fora dele para o `bun test` (T29006): o hook roda ao
// ser importado.
//
// - No Info.plist: as frases do pedido de permissão na língua de reserva, a `CFBundleDevelopmentRegion`, o nome e a
//   versão curta (`bundle-identity.ts`).
// - Ao lado: o `InfoPlist.strings` de cada língua do app (`usage-strings.ts`), que o macOS escolhe pela língua do Mac.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { identityKeys } from "./bundle-identity.ts";
import { DEVELOPMENT_REGION, usageDescriptions, writeUsageStrings } from "./usage-strings.ts";

/** As frases da língua de reserva e a própria língua, no Info.plist. */
export const USAGE: Record<string, string> = { ...usageDescriptions(DEVELOPMENT_REGION), CFBundleDevelopmentRegion: DEVELOPMENT_REGION };

/** Prepara o .app do `plist` (`<app>/Contents/Info.plist`); devolve os `InfoPlist.strings` gravados. Não assina. */
export function applyAppPlist(plist: string): string[] {
  const read = spawnSync("plutil", ["-extract", "CFBundleVersion", "raw", plist], { encoding: "utf8" });
  if (read.status !== 0) throw new Error(`info-plist: no CFBundleVersion in ${plist}`);
  for (const [key, value] of Object.entries({ ...USAGE, ...identityKeys(read.stdout.trim()) })) {
    // -replace cria a chave quando ela não existe.
    const r = spawnSync("plutil", ["-replace", key, "-string", value, plist], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`info-plist: plutil failed on ${plist}`);
  }
  return writeUsageStrings(path.dirname(path.dirname(plist)));
}

// ---------------------------------------------------------------- o Markdown no "Abrir com" (spec #1141 A, T1337)
//
// O app se declara editor de Markdown (`.md` e `.markdown`, D3): o Finder o oferece no "Abrir com", e o arquivo chega
// pelo `open-url` com um `file://`. Pelo tipo do sistema (`net.daringfireball.markdown`), e não pelo `fileAssociations`
// do Electrobun: aquele exporta um tipo inventado pelo app para a extensão, que só conforma a `public.data`, e brigaria
// com o Markdown do sistema nos outros apps e no Quick Look. O `UTImportedTypeDeclarations` é a reserva de um Mac que
// não conheça o tipo: um importado nunca passa por cima do que o sistema declara.
//
// - `LSHandlerRank` Alternate: o Kiwi entra no "Abrir com", mas nunca vira o padrão sozinho. Virar o padrão é o botão
//   de Ajustes › Geral (D2, T1338).
// - **Só o release declara** (D4, como o `NSServices`, lead #655): o Spotlight registra sozinho um .app novo no disco,
//   e cada build de dev ou de worktree entraria no "Abrir com" da sessão de quem usa o Mac. Sem `KIWI_DOCTYPES=1`, as
//   chaves saem do Info.plist (uma pasta de build reaproveitada não fica com as de antes).

/** O tipo do Markdown no macOS: o `.md` e o `.markdown` já caem nele. */
export const MARKDOWN_UTI = "net.daringfireball.markdown";
export const MARKDOWN_EXTENSIONS = ["md", "markdown"] as const;

export type DocTypesMode = { kind: "off" } | { kind: "release" };

/** `KIWI_DOCTYPES`: `1` no release.yml (e no ensaio do atualizador); qualquer outra coisa, nada. */
export function docTypesMode(env: Record<string, string | undefined> = process.env): DocTypesMode {
  return env.KIWI_DOCTYPES === "1" ? { kind: "release" } : { kind: "off" };
}

/** As chaves do Info.plist que declaram o Markdown, em JSON para o `plutil -replace … -json`. */
export function docTypesKeys(): Record<"CFBundleDocumentTypes" | "UTImportedTypeDeclarations", unknown> {
  return {
    CFBundleDocumentTypes: [
      {
        CFBundleTypeName: "Markdown",
        CFBundleTypeRole: "Editor",
        LSHandlerRank: "Alternate",
        LSItemContentTypes: [MARKDOWN_UTI],
      },
    ],
    UTImportedTypeDeclarations: [
      {
        UTTypeIdentifier: MARKDOWN_UTI,
        UTTypeDescription: "Markdown",
        UTTypeConformsTo: ["public.plain-text"],
        UTTypeReferenceURL: "https://daringfireball.net/projects/markdown/",
        UTTypeTagSpecification: { "public.filename-extension": [...MARKDOWN_EXTENSIONS] },
      },
    ],
  };
}

/**
 * Põe (release) ou tira (o resto) o Markdown do Info.plist de `plist`. Só no app: o wrapper (o extractor do .dmg) não
 * abre arquivo nenhum, e quem chama o pula. Devolve o modo aplicado. Não assina.
 */
export function applyDocTypes(plist: string, env: Record<string, string | undefined> = process.env): DocTypesMode {
  const mode = docTypesMode(env);
  for (const [key, value] of Object.entries(docTypesKeys())) {
    if (mode.kind === "release") {
      const r = spawnSync("plutil", ["-replace", key, "-json", JSON.stringify(value), plist], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(`info-plist: plutil failed on ${plist}: ${r.stderr}`);
    } else {
      // Sem a chave, o `-remove` falha; é o que se quer.
      spawnSync("plutil", ["-remove", key, plist], { encoding: "utf8" });
    }
  }
  const lint = spawnSync("plutil", ["-lint", plist], { encoding: "utf8" });
  if (lint.status !== 0) throw new Error(`info-plist: ${plist}: ${lint.stdout}${lint.stderr}`);
  return mode;
}

// ---------------------------------------------------------------- o app do Serviço (spec #71 B, T601)
//
// O Serviço do macOS "Adicionar ao dicionário do Kiwi" é servido por um app pequeno em `Contents/Helpers/` (o
// `kiwi-service`, de native/): o macOS só entrega um Serviço ao app cujo Info.plist o declara (a prova do T326, #591).
// O `copy` do Electrobun leva o executável para `Resources/app/bin/`; daqui ele vai para o app dele, com o Info.plist.
//
// **Só o release declara o `NSServices`** (lead #655): o Spotlight registra sozinho um .app novo no disco, e cada build
// de dev ou de worktree poria o Serviço na sessão de quem usa o Mac. Sem `KIWI_SERVICES`, o app do Serviço vai no
// bundle (a atualização o leva) mas não oferece nada. `KIWI_SERVICES=test:<bundle id>` é o build de teste explícito: o
// Serviço só aparece para aquele app (`NSRequiredContext`).

export const SERVICE_APP = "Kiwi Notes Service.app";
export const SERVICE_EXECUTABLE = "kiwi-service";
/** O `NSPortName` (o mesmo do `kiwi-service`) e o `NSMessage` (o método do provedor). */
export const SERVICE_PORT = "KiwiNotesService";
export const SERVICE_MESSAGE = "addToDictionary";
/** O teto que o macOS dá ao Serviço, em ms (`ServiceLearn.serviceTimeout`, lead #652). */
export const SERVICE_TIMEOUT_MS = 30_000;

export type ServicesMode = { kind: "off" } | { kind: "release" } | { kind: "test"; client: string };

/** `KIWI_SERVICES`: `1` no release.yml; `test:<bundle id>` no build de teste; qualquer outra coisa, nada. */
export function servicesMode(env: Record<string, string | undefined> = process.env): ServicesMode {
  const v = env.KIWI_SERVICES ?? "";
  if (v === "1") return { kind: "release" };
  const m = /^test:([A-Za-z0-9.-]+)$/.exec(v);
  return m ? { kind: "test", client: m[1]! } : { kind: "off" };
}

/** O nome no menu Serviços, em cada língua do catálogo do helper (a chave `service.menu`). */
export function serviceMenuNames(catalog = path.resolve(import.meta.dir, "..", "..", "native", "Sources", "KiwiHelperCore", "Localizable.xcstrings")): Record<string, string> {
  const json = JSON.parse(readFileSync(catalog, "utf8")) as { strings: Record<string, { localizations?: Record<string, { stringUnit?: { value?: string } }> }> };
  const out: Record<string, string> = {};
  for (const [lang, l] of Object.entries(json.strings["service.menu"]?.localizations ?? {})) {
    if (l.stringUnit?.value) out[lang] = l.stringUnit.value;
  }
  if (!out[DEVELOPMENT_REGION]) throw new Error(`info-plist: no service.menu in ${DEVELOPMENT_REGION} in ${catalog}`);
  return out;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** O Info.plist do app do Serviço. */
export function serviceInfoPlist(o: { identifier: string; version: string; shortVersion: string; mode: ServicesMode; menu: string }): string {
  const services = o.mode.kind === "off" ? "" : `
  <key>NSServices</key>
  <array><dict>
    <key>NSMenuItem</key><dict><key>default</key><string>${xml(o.menu)}</string></dict>
    <key>NSMessage</key><string>${SERVICE_MESSAGE}</string>
    <key>NSPortName</key><string>${SERVICE_PORT}</string>
    <key>NSSendTypes</key><array><string>public.utf8-plain-text</string><string>NSStringPboardType</string></array>
    <key>NSReturnTypes</key><array><string>public.utf8-plain-text</string><string>NSStringPboardType</string></array>
    <key>NSTimeout</key><string>${SERVICE_TIMEOUT_MS}</string>${o.mode.kind === "test" ? `
    <key>NSRequiredContext</key><dict><key>NSApplicationIdentifier</key><string>${xml(o.mode.client)}</string></dict>` : ""}
  </dict></array>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${xml(o.identifier)}</string>
  <key>CFBundleName</key><string>Kiwi Notes Service</string>
  <key>CFBundleExecutable</key><string>${SERVICE_EXECUTABLE}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleDevelopmentRegion</key><string>${DEVELOPMENT_REGION}</string>
  <key>CFBundleVersion</key><string>${xml(o.version)}</string>
  <key>CFBundleShortVersionString</key><string>${xml(o.shortVersion)}</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>${services}
</dict>
</plist>
`;
}

/**
 * Monta `Contents/Helpers/Kiwi Notes Service.app` no .app de `appPlist`, com o executável que o `copy` pôs em
 * `Resources/app/bin/`. Devolve o caminho do app do Serviço, ou `null` se o build não trouxe o `kiwi-service` (um
 * build antigo do helper). Não assina: o hook assina de dentro para fora.
 */
export function applyServiceApp(appPlist: string, env: Record<string, string | undefined> = process.env): string | null {
  const contents = path.dirname(appPlist);
  const exe = path.join(contents, "Resources", "app", "bin", SERVICE_EXECUTABLE);
  const app = path.join(contents, "Helpers", SERVICE_APP);
  const target = path.join(app, "Contents", "MacOS", SERVICE_EXECUTABLE);
  if (!existsSync(exe) && !existsSync(target)) return null;
  const read = (key: string) => spawnSync("plutil", ["-extract", key, "raw", appPlist], { encoding: "utf8" }).stdout.trim();
  const identifier = `${read("CFBundleIdentifier")}.service`;
  const mode = servicesMode(env);
  const names = serviceMenuNames();
  mkdirSync(path.dirname(target), { recursive: true });
  // O executável sai do bin/ (no postWrap ele já pode estar no lugar: o hook roda duas vezes).
  if (existsSync(exe)) {
    rmSync(target, { force: true });
    renameSync(exe, target);
  }
  const plist = path.join(app, "Contents", "Info.plist");
  writeFileSync(plist, serviceInfoPlist({ identifier, version: read("CFBundleVersion"), shortVersion: read("CFBundleShortVersionString"), mode, menu: names[DEVELOPMENT_REGION]! }));
  // O nome no menu em cada língua: o `ServicesMenu.strings` traduz o `default` do NSMenuItem.
  const resources = path.join(app, "Contents", "Resources");
  rmSync(resources, { recursive: true, force: true });
  if (mode.kind !== "off") {
    for (const [lang, name] of Object.entries(names)) {
      const dir = path.join(resources, `${lang}.lproj`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "ServicesMenu.strings"), `${JSON.stringify(names[DEVELOPMENT_REGION])} = ${JSON.stringify(name)};\n`);
    }
  }
  const lint = spawnSync("plutil", ["-lint", plist], { encoding: "utf8" });
  if (lint.status !== 0) throw new Error(`info-plist: ${plist}: ${lint.stdout}${lint.stderr}`);
  return app;
}
