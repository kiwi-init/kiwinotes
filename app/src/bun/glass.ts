// O vidro dos balões do hub (spec #33, T543). A regra é uma só, a do helper (`KiwiGlass.on`, T538: macOS 26 e o
// "Reduzir transparência" desligado): ele a manda no `ready` e a cada troca (o evento `glass`). O main guarda o valor e
// o passa às janelas (`app.glass`, `app.glassChanged`). Antes do `ready`, ou sem o helper, sem vidro: o balão de hoje.

export interface GlassHelper {
  onReady(fn: (e: { glass?: boolean }) => void): void;
  onGlass(fn: (on: boolean) => void): void;
}

export interface AttachedGlass {
  readonly on: boolean;
}

/** Segue o vidro do helper; `changed` só quando ele muda. */
export function attachGlass(helper: GlassHelper, changed: (on: boolean) => void): AttachedGlass {
  let on = false;
  const set = (now: boolean) => {
    if (now === on) return;
    on = now;
    changed(on);
  };
  // Um helper novo (depois de uma queda) manda o `ready` de novo; um de antes do T543 não manda o campo: sem vidro.
  helper.onReady((e) => set(e.glass === true));
  helper.onGlass(set);
  return {
    get on() {
      return on;
    },
  };
}
