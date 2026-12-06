// Os desenhos das prévias (spec #4418, T4428): o alto de uma tela pequena, com o notch, e a ilha, a pílula ou o Kiwi
// por cima. Só formas: as palavras são traços, sem texto de verdade. O desenho da ilha segue o modelo dela
// (`IslandDictation.swift`, `IslandKiwi.swift`), na sala limpa de sempre (#1987). O movimento fica no `previews.css`.
import catUrl from "../../kiwicat/assets/preview-cutout.webp";

export type IslandLook = "black" | "glass";

/** A tela pequena: o fundo, a barra de menus e o notch, sempre preto (é a câmera), por cima de tudo. */
function Screen({ look, children }: { look?: IslandLook; children: React.ReactNode }) {
  return (
    <div className="kn-pv-screen" data-look={look}>
      <span className="kn-pv-menubar" />
      {children}
      <span className="kn-pv-notch" />
    </div>
  );
}

/** As barras do nível do microfone. */
function Waves({ n = 5 }: { n?: number }) {
  return (
    <span className="kn-pv-waves">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="kn-pv-bar" style={{ ["--i" as string]: i }} />
      ))}
    </span>
  );
}

/** As palavras, em traços que entram um depois do outro. */
function Words({ widths }: { widths: number[] }) {
  return (
    <span className="kn-pv-words">
      {widths.map((w, i) => (
        <span key={i} className="kn-pv-word" style={{ width: w, ["--i" as string]: i }} />
      ))}
    </span>
  );
}

/** Aparência da ilha: ela abre do notch, com a data, a bateria e os atalhos. */
export function IslandLookDrawing({ look }: { look: IslandLook }) {
  return (
    <Screen look={look}>
      <span className="kn-pv-island kn-pv-island-open">
        <span className="kn-pv-island-top">
          <span className="kn-pv-line" style={{ width: 26 }} />
          <span className="kn-pv-battery" />
        </span>
        <span className="kn-pv-shortcuts">
          <span className="kn-pv-key" />
          <span className="kn-pv-key" />
          <span className="kn-pv-key" />
          <span className="kn-pv-key" />
        </span>
      </span>
    </Screen>
  );
}

export type IslandDictationForm = "wings" | "drop" | "center";

/** O ditado na ilha: Asas, Gota ou Centro, ouvindo, com as palavras chegando. */
export function IslandDictationDrawing({ form, look }: { form: IslandDictationForm; look: IslandLook }) {
  return (
    <Screen look={look}>
      {form === "wings" ? (
        <span className="kn-pv-island kn-pv-wings">
          <span className="kn-pv-wing kn-pv-wing-left">
            <span className="kn-pv-mic" />
          </span>
          <span className="kn-pv-wing kn-pv-wing-right">
            <Waves n={4} />
          </span>
          <span className="kn-pv-below">
            <Words widths={[18, 12, 22, 10, 16]} />
          </span>
        </span>
      ) : form === "drop" ? (
        <>
          <span className="kn-pv-island kn-pv-dot-island">
            <span className="kn-pv-dot" />
          </span>
          <span className="kn-pv-drop">
            <Waves n={4} />
            <Words widths={[16, 10, 20]} />
          </span>
        </>
      ) : (
        <span className="kn-pv-island kn-pv-center">
          <span className="kn-pv-center-side kn-pv-center-left">
            <Waves n={5} />
          </span>
          <span className="kn-pv-center-side kn-pv-center-right">
            <Words widths={[14, 10, 16]} />
          </span>
        </span>
      )}
    </Screen>
  );
}

export type IslandKiwiShape = "grow" | "cat";

/** Onde o Kiwi responde: a resposta cresce dentro da ilha, ou o Kiwi desce dela e abre o balão. */
export function IslandKiwiDrawing({ form, look = "black" }: { form: IslandKiwiShape; look?: IslandLook }) {
  return (
    <Screen look={look}>
      {form === "grow" ? (
        <span className="kn-pv-island kn-pv-grow">
          <span className="kn-pv-field" />
          <span className="kn-pv-answer">
            <span className="kn-pv-line" style={{ width: 96 }} />
            <span className="kn-pv-line" style={{ width: 110 }} />
            <span className="kn-pv-line" style={{ width: 64 }} />
          </span>
        </span>
      ) : (
        <>
          <span className="kn-pv-island kn-pv-asas">
            <span className="kn-pv-dot" />
            <span className="kn-pv-dots">
              <span />
              <span />
              <span />
            </span>
          </span>
          <img className="kn-pv-cat" src={catUrl} alt="" draggable={false} />
          <span className="kn-pv-bubble">
            <span className="kn-pv-line" style={{ width: 54 }} />
            <span className="kn-pv-line" style={{ width: 62 }} />
            <span className="kn-pv-line" style={{ width: 34 }} />
          </span>
        </>
      )}
    </Screen>
  );
}

/** O texto ao vivo: a pílula do ditado com as palavras (ela cresce) ou só com as ondas. */
export function LiveTextDrawing({ on }: { on: boolean }) {
  return (
    <div className="kn-pv-screen kn-pv-desk" data-live={on ? "on" : "off"}>
      <span className="kn-pv-menubar" />
      <span className="kn-pv-pill">
        <Waves n={5} />
        {on ? <Words widths={[16, 10, 22, 14]} /> : null}
      </span>
    </div>
  );
}
