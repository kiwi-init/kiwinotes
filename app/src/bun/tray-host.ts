// O ícone do Kiwi na barra de menus, com a troca na hora (spec #37008, T37021).
//
// O `Tray.setImage` do Electrobun carrega a imagem nova sem o `setTemplate` nem o tamanho de 18 pt (só o `createTray`
// faz os dois): na barra escura, o ícone ficaria preto. Por isso a troca cria um tray novo, com o menu e o clique de
// antes, e só depois tira o antigo. Trocar para o mesmo ícone não faz nada.

import type { TrayIconId } from "../shared/tray-icons.ts";

/** O que o host usa do `Tray` do Electrobun: o testável sem a engine. */
export interface TrayLike<M> {
  setMenu(menu: M): void;
  on(name: "tray-clicked", handler: (event: unknown) => void): void;
  remove(): void;
}

export interface TrayHostOptions<M> {
  /** Cria o tray com esta imagem (template, 18 pt). */
  create(image: string): TrayLike<M>;
  /** O caminho do PNG de um ícone. */
  imagePath(id: TrayIconId): string;
  onClick(event: unknown): void;
}

export class TrayHost<M> {
  private tray: TrayLike<M> | null = null;
  private icon: TrayIconId | null = null;
  private menu: M | null = null;
  private removed = false;

  constructor(private readonly o: TrayHostOptions<M>) {}

  /** O ícone na barra agora (`null` antes do primeiro `show`). */
  get current(): TrayIconId | null {
    return this.icon;
  }

  /** Mostra este ícone: na primeira vez, cria o tray; depois, troca por um novo com o mesmo menu. */
  show(id: TrayIconId): void {
    if (this.removed || id === this.icon) return;
    const before = this.tray;
    const next = this.o.create(this.o.imagePath(id));
    next.on("tray-clicked", (e) => this.o.onClick(e));
    if (this.menu !== null) next.setMenu(this.menu);
    this.tray = next;
    this.icon = id;
    before?.remove();
  }

  /** O menu vale para o tray de agora e para o que vier numa troca; antes do primeiro `show`, fica guardado. */
  setMenu(menu: M): void {
    this.menu = menu;
    this.tray?.setMenu(menu);
  }

  /** Ao sair: tira o tray, e nenhum `show` depois o recria. */
  remove(): void {
    this.removed = true;
    this.tray?.remove();
    this.tray = null;
  }
}
