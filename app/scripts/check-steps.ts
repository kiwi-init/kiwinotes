// O filtro de passos dos roteiros de tela (T35326, harry #35304): o bench é um só, e cada um roda só os passos da sua
// task. `ONLY=3a,4e` roda só esses passos, com o mesmo preparo (as notas inventadas e a aba aberta); `LANG_ONLY=pt` roda
// uma língua só. Sem as duas, roda tudo, como antes. Cada passo marca o tempo dele, e a saída diz qual pesa.

export interface StepSpec {
  id: string;
  /** O que o passo diz, para a lista de passos na ajuda. */
  what: string;
  /** Passos que deixam o estado de que este precisa (na mesma língua): entram junto no `ONLY`. */
  needs?: readonly string[];
  /** As línguas em que o passo existe (sem isto, todas): um `ONLY` dele com um `LANG_ONLY` de outra língua é erro. */
  langs?: readonly string[];
}

export interface StepEnv {
  ONLY?: string;
  LANG_ONLY?: string;
}

interface Lap {
  id: string;
  lang: string;
  ms: number;
}

/** O `ONLY` com as dependências de cada passo, ou `null` (todos). Um id que não existe é erro, para o filtro nunca rodar nada calado. */
export function expandOnly(specs: readonly StepSpec[], only: string | undefined): Set<string> | null {
  const ids = (only ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids.length) return null;
  const byId = new Map(specs.map((s) => [s.id, s]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length) throw new Error(`ONLY: passo desconhecido ${unknown.join(", ")}. Os passos: ${specs.map((s) => s.id).join(", ")}`);
  const out = new Set<string>();
  const add = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const n of byId.get(id)?.needs ?? []) add(n);
  };
  ids.forEach(add);
  return out;
}

/**
 * Os passos pedidos que não rodam em nenhuma das línguas da rodada: `ONLY=4a LANG_ONLY=en` não rodaria nada e sairia com
 * exit 0, calado (revisão do T35326). Devolve o motivo de cada um, vazio quando todos rodam.
 */
export function offLang(specs: readonly StepSpec[], only: Set<string> | null, langs: readonly string[]): string[] {
  if (!only) return [];
  return specs
    .filter((s) => only.has(s.id) && s.langs && !s.langs.some((l) => langs.includes(l)))
    .map((s) => `o ${s.id} só roda em ${s.langs!.join(" e ")}`);
}

/** As línguas da rodada: `LANG_ONLY=pt` ou `en`, ou as duas. */
export function langsOf(all: readonly string[], langOnly: string | undefined): string[] {
  const l = langOnly?.trim();
  if (!l) return [...all];
  if (!all.includes(l)) throw new Error(`LANG_ONLY: "${l}" não é uma das línguas (${all.join(", ")})`);
  return [l];
}

export class Steps {
  readonly only: Set<string> | null;
  readonly langs: string[];
  private lap: { id: string; lang: string; t0: number } | null = null;
  private readonly laps: Lap[] = [];
  private readonly done = new Set<string>();
  readonly skipped: string[] = [];

  constructor(
    readonly specs: readonly StepSpec[],
    allLangs: readonly string[],
    env: StepEnv = { ONLY: process.env.ONLY, LANG_ONLY: process.env.LANG_ONLY },
    private readonly now: () => number = () => performance.now(),
  ) {
    this.only = expandOnly(specs, env.ONLY);
    this.langs = langsOf(allLangs, env.LANG_ONLY);
    const off = offLang(specs, this.only, this.langs);
    if (off.length) throw new Error(`ONLY com LANG_ONLY=${env.LANG_ONLY}: ${off.join("; ")}`);
    // O que veio antes do roteiro: o Bun subir e os imports.
    this.laps.push({ id: "início", lang: "—", ms: this.now() });
  }

  /**
   * Uma parte que não é passo e roda sempre (o `cli start`, as notas, a janela com o build): fecha a volta anterior e
   * abre a dela, para o tempo do preparo também sair na conta (lead #35388).
   */
  phase(name: string, lang = "—"): void {
    this.end();
    this.lap = { id: name, lang, t0: this.now() };
  }

  /** O passo entra nesta rodada (o `ONLY` vazio quer todos). */
  wants(id: string): boolean {
    if (!this.specs.some((s) => s.id === id)) throw new Error(`passo sem cadastro: ${id}`);
    return !this.only || this.only.has(id);
  }

  /**
   * Começa o passo, se ele entra: fecha a volta do anterior e abre a dele. `always`: o passo é também o preparo dos
   * outros (abrir a aba), e roda sempre; o tempo dele conta igual. `after`: o passo lê o que o mesmo passo deixou em
   * outra língua (o en do 4c lê o que o pt esticou); sem ele nesta execução, fica de fora, dito na saída e sem tempo.
   */
  run(id: string, lang: string, opts: { always?: boolean; after?: string } = {}): boolean {
    this.end();
    if (!opts.always && !this.wants(id)) return false;
    if (opts.after && !this.ran(id, opts.after)) {
      this.skipped.push(`${lang} ${id}: pulado, precisa do ${id} do ${opts.after} na mesma execução`);
      return false;
    }
    this.lap = { id, lang, t0: this.now() };
    this.done.add(`${lang}:${id}`);
    return true;
  }

  /** O passo `id` já rodou nesta execução, na língua `lang`. */
  ran(id: string, lang: string): boolean {
    return this.done.has(`${lang}:${id}`);
  }

  /** Fecha a volta aberta (o fim de uma língua, ou o fim do roteiro). */
  end(): void {
    if (!this.lap) return;
    this.laps.push({ id: this.lap.id, lang: this.lap.lang, ms: this.now() - this.lap.t0 });
    this.lap = null;
  }

  /** As linhas de tempo, na ordem em que rodaram, e o total. */
  report(): string[] {
    this.end();
    const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
    const steps = this.laps.filter((l) => this.specs.some((p) => p.id === l.id)).reduce((a, l) => a + l.ms, 0);
    const width = Math.max(4, ...this.laps.map((l) => l.id.length));
    return [
      ...this.laps.map((l) => `tempo  ${l.lang.padEnd(5)} ${l.id.padEnd(width)} ${s(l.ms).padStart(7)}`),
      `tempo  passos ${" ".repeat(width)}${s(steps).padStart(7)}${this.only ? `  (ONLY=${[...this.only].join(",")})` : ""}`,
      `tempo  tudo   ${" ".repeat(width)}${s(this.now()).padStart(7)}`,
      ...this.skipped,
    ];
  }
}
