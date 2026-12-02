// O ícone da barra de menus trocado na hora (spec #37008, T37021), com um tray falso: nada da engine nem da barra.
import { expect, test } from "bun:test";

import type { TrayIconId } from "../shared/tray-icons.ts";
import { type TrayLike, TrayHost } from "./tray-host.ts";

type Menu = string[];

function rig() {
  const log: string[] = [];
  const trays: { image: string; removed: boolean; menu: Menu | null; click: ((e: unknown) => void) | null }[] = [];
  const clicks: unknown[] = [];
  const host = new TrayHost<Menu>({
    create: (image) => {
      const t = { image, removed: false, menu: null as Menu | null, click: null as ((e: unknown) => void) | null };
      trays.push(t);
      log.push(`create ${image}`);
      const like: TrayLike<Menu> = {
        setMenu: (m) => {
          t.menu = m;
          log.push(`menu ${image}`);
        },
        on: (_name, h) => void (t.click = h),
        remove: () => {
          t.removed = true;
          log.push(`remove ${image}`);
        },
      };
      return like;
    },
    imagePath: (id: TrayIconId) => `/assets/${id}.png`,
    onClick: (e) => clicks.push(e),
  });
  return { host, log, trays, clicks };
}

test("o menu antes do primeiro show fica guardado e vai para o tray quando ele nasce", () => {
  const { host, trays, log } = rig();
  host.setMenu(["Notas"]);
  expect(trays).toEqual([]);
  expect(host.current).toBeNull();
  host.show("waves");
  expect(host.current).toBe("waves");
  expect(trays.map((t) => [t.image, t.menu])).toEqual([["/assets/waves.png", ["Notas"]]]);
  expect(log).toEqual(["create /assets/waves.png", "menu /assets/waves.png"]);
});

test("trocar cria o tray novo com o mesmo menu e o mesmo clique, e só depois tira o antigo", () => {
  const { host, trays, log, clicks } = rig();
  host.show("waves");
  host.setMenu(["Notas", "Sair"]);
  log.length = 0;
  host.show("note");
  expect(log).toEqual(["create /assets/note.png", "menu /assets/note.png", "remove /assets/waves.png"]);
  expect(trays.map((t) => [t.image, t.removed])).toEqual([["/assets/waves.png", true], ["/assets/note.png", false]]);
  expect(trays[1]!.menu).toEqual(["Notas", "Sair"]);
  // O clique no tray novo chega ao mesmo lugar.
  trays[1]!.click?.({ data: { action: "hub" } });
  expect(clicks).toEqual([{ data: { action: "hub" } }]);
  // O menu de depois vai só ao tray de agora.
  host.setMenu(["Sair"]);
  expect(trays[0]!.menu).toEqual(["Notas", "Sair"]);
  expect(trays[1]!.menu).toEqual(["Sair"]);
});

test("o mesmo ícone de novo não recria nada (cada Ajuste salvo chama o show)", () => {
  const { host, trays } = rig();
  host.show("waves");
  host.show("waves");
  host.show("note");
  host.show("note");
  expect(trays.map((t) => t.image)).toEqual(["/assets/waves.png", "/assets/note.png"]);
});

test("ao sair, o tray sai e nenhum show depois o recria", () => {
  const { host, trays } = rig();
  host.show("waves");
  host.remove();
  expect(trays[0]!.removed).toBe(true);
  host.show("note");
  host.setMenu(["x"]);
  expect(trays.length).toBe(1);
});
