// O campo da repetição (spec #34706, T34775): as prontas (todo dia, toda semana, todo mês, todo ano, nos dias úteis) e
// o "Personalizar…", que monta a regra: a cada N dias/semanas/meses/anos, nos dias da semana escolhidos, até um dia ou
// N vezes. O "+ Novo" e o editor do cartão usam. O valor é o `repeat` do contrato, na forma curta.

import { useEffect, useRef, useState } from "react";

import { CALENDAR_REPEATS, type CalendarRepeat, type CalendarRepeatPreset, isDay, REPEAT_LIMITS, type RepeatRule, repeatOfRule, repeatRule } from "../../src/shared/calendar.ts";
import { useT } from "../src/i18n.ts";
import { useClock, weekOrder } from "./clock.ts";
import { repeatLabel, weekdayNames } from "./format.ts";

type Mode = "" | CalendarRepeatPreset | "custom";
type Ends = "never" | "until" | "count";

/** O que o campo mostra: o seletor, a regra do "Personalizar…" e o fim dela. */
export interface RepeatState {
  mode: Mode;
  rule: RepeatRule;
  ends: Ends;
  until: string;
  count: number;
}

/** Os dias da semana, de segunda a domingo, como o `Date.getDay` (0 = domingo). */

/** O dia da semana de um dia (0 = domingo); sem um dia certo, a segunda. */
const weekdayOf = (day: string) => (isDay(day) ? new Date(`${day}T12:00`).getDay() : 1);

/** A regra que o "Personalizar…" mostra para uma repetição (a pronta vira a regra dela). */
export const ruleFor = (r: CalendarRepeat | null): RepeatRule => repeatRule(r ?? "weekly") ?? { every: 1, unit: "w", days: [], until: null, count: null };

/** Na semana sem dias escolhidos, a regra quer dizer "o dia do começo": a tela mostra esse dia marcado (#35473). */
export const withStartDay = (rule: RepeatRule, day: string): RepeatRule => (rule.unit === "w" && !rule.days.length ? { ...rule, days: [weekdayOf(day)] } : rule);

/**
 * O Dia mudou (T35521, #35519): na semana, se o único dia marcado era o dia da semana do começo antigo, ele passa para o
 * do começo novo, porque a regra gravada (sem dias) segue o começo. Os dias que a pessoa escolheu ficam. `null`: nada muda.
 */
export function followDay(rule: RepeatRule, was: string, day: string): RepeatRule | null {
  if (was === day || rule.unit !== "w" || rule.days.length !== 1 || rule.days[0] !== weekdayOf(was)) return null;
  const now = weekdayOf(day);
  return now === rule.days[0] ? null : { ...rule, days: [now] };
}

/** O modo do seletor para uma repetição: a pronta, ou "custom". */
export const modeOf = (r: CalendarRepeat | null): Mode => (!r ? "" : (CALENDAR_REPEATS as readonly string[]).includes(r) ? (r as CalendarRepeatPreset) : "custom");

/** O campo inteiro para uma repetição que já existe (ou nenhuma), com o dia do começo. */
export function stateOf(r: CalendarRepeat | null, day: string): RepeatState {
  const rule = withStartDay(ruleFor(r), day);
  return { mode: modeOf(r), rule, ends: rule.until ? "until" : rule.count !== null ? "count" : "never", until: rule.until ?? "", count: rule.count ?? 10 };
}

/**
 * A repetição de uma regra montada; `null` quando falta algo (o dia do fim vazio). Na semana, só o dia do começo
 * marcado é o mesmo que nenhum: `1w:mo` num item de segunda vira "toda semana".
 */
export function repeatOfForm(rule: RepeatRule, ends: Ends, until: string, count: number, day?: string): CalendarRepeat | null {
  if (ends === "until" && !isDay(until)) return null;
  const every = Math.min(REPEAT_LIMITS.every, Math.max(1, Math.round(rule.every) || 1));
  const n = Math.min(REPEAT_LIMITS.count, Math.max(1, Math.round(count) || 1));
  const onlyStart = day !== undefined && rule.days.length === 1 && rule.days[0] === weekdayOf(day);
  const days = rule.unit === "w" && !onlyStart ? rule.days : [];
  return repeatOfRule({ ...rule, every, days, until: ends === "until" ? until : null, count: ends === "count" ? n : null });
}

/** O que o campo lembra do `value`: o último que viu, e os que ele mesmo mandou e ainda não voltaram. */
export interface RepeatMemo {
  seen: CalendarRepeat | null | undefined;
  sent: (CalendarRepeat | null)[];
}

/**
 * Um `value` novo (#35473): se é um dos que o campo mandou, ele segue como está (os mandados antes desse já passaram);
 * se veio de fora (o ⌥ + seta andou a série e girou os dias), o campo volta a mostrar o que o item tem. O `undefined` é
 * o "Personalizar…" com algo faltando, que o próprio campo avisou: nada muda.
 */
export function resync(memo: RepeatMemo, value: CalendarRepeat | null | undefined, day: string): { memo: RepeatMemo; state: RepeatState | null } {
  if (value === memo.seen || value === undefined) return { memo: { ...memo, seen: value }, state: null };
  const i = memo.sent.indexOf(value);
  if (i >= 0) return { memo: { seen: value, sent: memo.sent.slice(i + 1) }, state: null };
  return { memo: { seen: value, sent: [] }, state: stateOf(value, day) };
}

export function RepeatField({ value, onChange, day }: { /** `null`: não repete; `undefined`: o "Personalizar…" com algo faltando. */ value: CalendarRepeat | null | undefined; onChange(r: CalendarRepeat | null | undefined): void; day: string }) {
  const { t, locale } = useT();
  useClock();
  const [s, setS] = useState<RepeatState>(() => stateOf(value ?? null, day));
  const [memo, setMemo] = useState<RepeatMemo>({ seen: value, sent: [] });
  if (value !== memo.seen) {
    const r = resync(memo, value, day);
    setMemo(r.memo);
    if (r.state) setS(r.state);
  }
  const { mode, rule, ends, until, count } = s;
  const names = weekdayNames(locale);
  const send = (r: CalendarRepeat | null | undefined) => {
    if (r !== undefined) setMemo((m) => ({ ...m, sent: [...m.sent, r] }));
    onChange(r);
  };
  const push = (next: Omit<RepeatState, "mode">) => {
    setS({ ...next, mode: "custom" });
    send(repeatOfForm(next.rule, next.ends, next.until, next.count, day) ?? undefined);
  };
  // O dia marcado do começo segue o Dia novo, e o "Personalizar…" em uso manda a regra de novo (T35521): o que a tela
  // mostra é o que se grava.
  const lastDay = useRef(day);
  useEffect(() => {
    const was = lastDay.current;
    lastDay.current = day;
    const rule = followDay(s.rule, was, day);
    if (!rule) return;
    if (s.mode === "custom") push({ ...s, rule });
    else setS({ ...s, rule });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);
  return (
    <div className="kn-cal-repeat">
      <label>
        {t("calendar.repeat.title")}
        <select
          name="repeat"
          value={mode}
          onChange={(e) => {
            const m = e.target.value as Mode;
            if (m !== "custom") {
              setS({ ...s, mode: m });
              return send(m || null);
            }
            // O "Personalizar…" parte da repetição de agora (a pronta vira a regra dela, com o dia do começo marcado),
            // não da regra montada antes: no cartão, depois de um "todo mês", ele abre em "a cada 1 mês", sem o fim antigo.
            if (mode === "custom") return push(s);
            const from = stateOf(value ?? null, day);
            push({ ...from, until: from.until || until, count: from.rule.count ?? count });
          }}
        >
          <option value="">{t("calendar.repeat.none")}</option>
          {CALENDAR_REPEATS.map((r) => (
            <option key={r} value={r}>
              {t(`calendar.repeat.${r}`)}
            </option>
          ))}
          <option value="custom">{t("calendar.repeat.custom")}</option>
        </select>
      </label>
      {mode === "custom" ? (
        <fieldset className="kn-cal-repeat-custom" aria-label={t("calendar.repeat.custom")}>
          <div className="kn-cal-repeat-every">
            <span aria-hidden>{t("calendar.repeat.everyLabel")}</span>
            <input type="number" name="every" aria-label={t("calendar.repeat.everyLabel")} min={1} max={REPEAT_LIMITS.every} value={rule.every} onChange={(e) => push({ ...s, rule: { ...rule, every: Number(e.target.value) } })} />
            <select name="unit" aria-label={t("calendar.repeat.everyLabel")} value={rule.unit} onChange={(e) => push({ ...s, rule: withStartDay({ ...rule, unit: e.target.value as RepeatRule["unit"] }, day) })}>
              {(["d", "w", "m", "y"] as const).map((u) => (
                <option key={u} value={u}>
                  {t(`calendar.repeat.unit.${u}`)}
                </option>
              ))}
            </select>
          </div>
          {rule.unit === "w" ? (
            <div className="kn-cal-repeat-days" role="group" aria-label={t("calendar.repeat.onDays")}>
              {weekOrder().map((wd, i) => (
                <button
                  type="button"
                  key={wd}
                  data-weekday={wd}
                  aria-pressed={rule.days.includes(wd)}
                  onClick={() => push({ ...s, rule: { ...rule, days: rule.days.includes(wd) ? rule.days.filter((d) => d !== wd) : [...rule.days, wd] } })}
                >
                  {names[i]}
                </button>
              ))}
            </div>
          ) : null}
          <div className="kn-cal-repeat-ends" role="radiogroup" aria-label={t("calendar.repeat.ends")}>
            <span className="kn-cal-repeat-head">{t("calendar.repeat.ends")}</span>
            {(["never", "until", "count"] as const).map((e) => (
              <label key={e}>
                <input type="radio" name="ends" value={e} checked={ends === e} onChange={() => push({ ...s, ends: e, until: e === "until" && !until ? day : until })} />
                {t(`calendar.repeat.ends.${e}`)}
                {e === "until" ? <input type="date" name="until" value={until} min={day} disabled={ends !== "until"} onChange={(ev) => push({ ...s, until: ev.target.value })} /> : null}
                {e === "count" ? (
                  <>
                    <input type="number" name="count" min={1} max={REPEAT_LIMITS.count} value={count} disabled={ends !== "count"} onChange={(ev) => push({ ...s, count: Number(ev.target.value) })} />
                    {t("calendar.repeat.ends.countUnit")}
                  </>
                ) : null}
              </label>
            ))}
          </div>
          {value ? <p className="kn-cal-muted kn-cal-repeat-says">{repeatLabel(value, locale, t)}</p> : null}
        </fieldset>
      ) : null}
    </div>
  );
}
