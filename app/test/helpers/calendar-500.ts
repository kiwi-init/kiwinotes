// 500 itens inventados para o Calendário (T34789, régua 13.3): 10 notas de projeto com 50 linhas cada, todas em
// dezembro de 2026. Tem de tudo o que pesa na tela: pendências com hora, reuniões de 1 h, lembretes, o dia todo, barras
// de 3 dias e itens na mesma hora (lado a lado). O `bun test` (o teto em ms, no CI) e o `calendar-carga-check` (a
// tela de verdade) usam os mesmos.

/** O mês dos itens. */
export const LOAD_MONTH = "2026-12";
/** Quantos itens. */
export const LOAD_ITEMS = 500;

const PROJECTS = ["Horta", "Oficina", "Casa", "Projeto X", "Projeto Y", "Viagem", "Leitura", "Coral", "Bicicleta", "Cozinha"];
const VERBS = ["Regar", "Ligar para", "Revisar", "Comprar", "Pintar", "Arrumar", "Mandar", "Ler", "Trocar", "Separar"];
const THINGS = ["as mudas", "a Ana", "o orçamento", "a tinta", "a cerca", "a estante", "a proposta", "o capítulo", "a lâmpada", "as sementes"];

const two = (n: number) => String(n).padStart(2, "0");

/** As notas, `caminho → conteúdo`, com os 500 itens. */
export function calendar500(): Record<string, string> {
  const files: Record<string, string> = {};
  let k = 0;
  for (const project of PROJECTS) {
    const lines = ["# Pendências", ""];
    for (let i = 0; i < LOAD_ITEMS / PROJECTS.length; i++, k++) {
      const day = `${LOAD_MONTH}-${two(1 + ((k * 7) % 31))}`;
      // Das 7h às 19h; a cada 13 itens a hora se repete no mesmo dia de outro projeto, e eles ficam lado a lado.
      const hour = 7 + ((k * 5) % 13);
      const title = `${VERBS[k % VERBS.length]} ${THINGS[(k * 3) % THINGS.length]} ${k + 1}`;
      switch (k % 10) {
        case 5:
        case 6:
          lines.push(`- ${title} @ ${day} ${two(hour)}:00-${two(hour + 1)}:00 #reuniao`);
          break;
        case 7:
          lines.push(`- [ ] ${title} @ ${day} ${two(hour)}:30 #lembrete`);
          break;
        case 8:
          lines.push(`- [ ] ${title} @ ${day}`);
          break;
        case 9: {
          // Uma barra de 3 dias, dentro do mês.
          const first = 1 + ((k * 7) % 29);
          lines.push(`- [ ] ${title} @ ${LOAD_MONTH}-${two(first)}..${LOAD_MONTH}-${two(first + 2)}`);
          break;
        }
        default:
          lines.push(`- [ ] ${title} @ ${day} ${two(hour)}:00`);
      }
    }
    files[`${project}/Pendências.md`] = `${lines.join("\n")}\n`;
  }
  return files;
}
