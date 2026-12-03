// O que o hook `info-plist.ts` faz em cada .app antes de assinar, fora dele para o `bun test` (T29006): o hook roda ao
// ser importado.
//
// - No Info.plist: as frases do pedido de permissão na língua de reserva, a `CFBundleDevelopmentRegion`, o nome e a
//   versão curta (`bundle-identity.ts`).
// - Ao lado: o `InfoPlist.strings` de cada língua do app (`usage-strings.ts`), que o macOS escolhe pela língua do Mac.

import { spawnSync } from "node:child_process";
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
