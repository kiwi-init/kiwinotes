// O "hoje" dos roteiros do Calendário (T35893). As datas dos roteiros vinham do relógio, e o `calendar-ui-check` caía
// em todo domingo (o "amanhã" ficava na semana seguinte) e perto da meia-noite (#35890). Agora o dia e a hora são fixos:
// a tela recebe `?day=` e `?time=` (o `nowOf` de `ui/calendar/source.ts`), e o headless recebe `KIWI_TODAY` (o "hoje"
// do main, na busca e no Feito de um lembrete repetido). Para provar noutro dia ou noutra hora:
// `KIWI_TODAY=2026-12-07 KIWI_NOW=23:59 bun scripts/calendar-ui-check.ts`. E, para provar que o relógio do Mac não
// importa, `KIWI_CLOCK=2026-12-06T23:59:50` põe o relógio de verdade da página nessa hora (ele anda), com o dia do
// roteiro fixo.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

/** O dia de hoje dos roteiros: uma quarta, no meio da semana, salvo `KIWI_TODAY`. */
export const TODAY = DAY.test(process.env.KIWI_TODAY ?? "") ? process.env.KIWI_TODAY! : "2026-12-02";
/** A hora de agora dos roteiros, salvo `KIWI_NOW`. */
export const NOW = TIME.test(process.env.KIWI_NOW ?? "") ? process.env.KIWI_NOW! : "10:00";

const [Y, M, D] = TODAY.split("-").map(Number) as [number, number, number];
const [H, MIN] = NOW.split(":").map(Number) as [number, number];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Agora, nos roteiros: o dia e a hora fixos. */
export const now = () => new Date(Y, M - 1, D, H, MIN);
/** O dia de hoje mais `n` dias, como `AAAA-MM-DD`. */
export const day = (n = 0) => iso(new Date(Y, M - 1, D + n));
/** O dia `n` às `h` horas, em ISO (UTC), como as reuniões guardam. */
export const at = (n: number, h: number) => new Date(Y, M - 1, D + n, h).toISOString();
/** O dia 10 do mês, daqui a `months` meses: um dia longe de hoje, fora da vista. */
export const far = (months = 4) => iso(new Date(Y, M - 1 + months, 10));
/** O que vai na URL da janela, junto do `section`. */
export const todayQuery = { day: TODAY, time: NOW };
/** O que vai no ambiente do headless. */
export const todayEnv = { KIWI_TODAY: TODAY };
/** O relógio de verdade da página, com `KIWI_CLOCK` (hora local, `AAAA-MM-DDTHH:MM[:SS]`); sem ele, o do Mac. */
const CLOCK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(process.env.KIWI_CLOCK ?? "") ? new Date(process.env.KIWI_CLOCK!).getTime() : undefined;
/** O que vai nas opções do `openWindow`: o relógio da página, quando o `KIWI_CLOCK` pede. */
export const pageClock: { clockTime?: number } = CLOCK === undefined ? {} : { clockTime: CLOCK };
