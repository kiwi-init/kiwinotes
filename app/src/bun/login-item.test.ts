// "Abrir ao iniciar a sessão" (issue #3, T36876): o código da dylib no estado do app, o item falso e o carregar sem a
// dylib. Nenhum teste carrega a dylib de verdade nem registra um item de início no Mac.
import { expect, test } from "bun:test";
import path from "node:path";

import { tempDir } from "../../test/tmp.ts";
import { fakeLoginItem, loadLoginItem, loginStateOf, NO_LOGIN_ITEM, parseFakeLoginItem } from "./login-item.ts";

test("o código do Swift (`LoginStatus`) vira o estado do app; o desconhecido é unavailable", () => {
  expect(loginStateOf(0)).toBe("off");
  expect(loginStateOf(1)).toBe("on");
  expect(loginStateOf(2)).toBe("needsApproval");
  expect(loginStateOf(-1)).toBe("unavailable");
  expect(loginStateOf(-2)).toBe("unavailable");
  expect(loginStateOf(7)).toBe("unavailable");
});

test("o falso imita o macOS: liga e desliga; o que espera a permissão só sai ao desligar; o unavailable não muda", () => {
  const item = fakeLoginItem();
  expect(item.state()).toBe("off");
  expect(item.set(true)).toBe("on");
  expect(item.set(true)).toBe("on");
  expect(item.set(false)).toBe("off");
  expect(item.set(false)).toBe("off");

  // Tirado em Ajustes do Sistema: ligar no Kiwi não liga (só a pessoa, lá); desligar tira o registro.
  const waiting = fakeLoginItem("needsApproval");
  expect(waiting.set(true)).toBe("needsApproval");
  expect(waiting.set(false)).toBe("off");
  expect(waiting.set(true)).toBe("on");

  const none = fakeLoginItem("unavailable");
  expect(none.set(true)).toBe("unavailable");
  expect(none.set(false)).toBe("unavailable");
});

test("o falso com `fail` lança no set e fica como estava", () => {
  const seen: boolean[] = [];
  const item = fakeLoginItem("off", { fail: true, onSet: (on) => seen.push(on) });
  expect(() => item.set(true)).toThrow();
  expect(item.state()).toBe("off");
  expect(seen).toEqual([true]);
});

test("o openSettings do falso só conta: nada abre os Ajustes do Sistema, e o estado não muda", () => {
  let opened = 0;
  const item = fakeLoginItem("needsApproval", { onOpenSettings: () => opened++ });
  item.openSettings();
  item.openSettings();
  expect(opened).toBe(2);
  expect(item.state()).toBe("needsApproval");
  expect(() => fakeLoginItem().openSettings()).not.toThrow();
});

test("KIWI_FAKE_LOGIN_ITEM leva os avisos de clique do headless, também no fail", () => {
  const seen: string[] = [];
  const opts = { onSet: (on: boolean) => seen.push(`set ${on}`), onOpenSettings: () => seen.push("open") };
  const item = parseFakeLoginItem("needsApproval", opts);
  item.openSettings();
  item.set(false);
  const fail = parseFakeLoginItem("fail", opts);
  expect(() => fail.set(true)).toThrow();
  expect(seen).toEqual(["open", "set false", "set true"]);
});

test("KIWI_FAKE_LOGIN_ITEM: cada estado, o fail, e o desconhecido lança", () => {
  for (const s of ["off", "on", "needsApproval", "unavailable"] as const) expect(parseFakeLoginItem(s).state()).toBe(s);
  const fail = parseFakeLoginItem("fail");
  expect(fail.state()).toBe("off");
  expect(() => fail.set(true)).toThrow();
  for (const bad of ["", "ligado", "ON", "true"]) expect(() => parseFakeLoginItem(bad)).toThrow(/KIWI_FAKE_LOGIN_ITEM/);
});

test("sem a dylib (a CLI, os testes, um build sem ela), o item que não faz nada, com a linha no log", async () => {
  const dir = tempDir("kn-login-item-");
  const logs: string[] = [];
  const item = await loadLoginItem(path.join(dir, "libKiwiNotify.dylib"), (m) => logs.push(m));
  expect(item).toBe(NO_LOGIN_ITEM);
  expect(item.state()).toBe("unavailable");
  expect(item.set(true)).toBe("unavailable");
  expect(() => item.openSettings()).not.toThrow();
  expect(logs).toEqual([`login item: no libKiwiNotify.dylib at ${path.join(dir, "libKiwiNotify.dylib")}`]);
});
