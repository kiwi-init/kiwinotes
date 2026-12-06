// A prévia das escolhas visuais nos Ajustes (spec #4418, T4428): um desenho pequeno, só em CSS, dentro da janela dos
// Ajustes. Nunca abre a ilha nem o Kiwi de verdade. Toca a animação da opção uma vez quando a pessoa troca, para no
// quadro final (sem loop) e tem o [Ver de novo]. Ao abrir a janela, mostra o quadro final, parado.
//
// O quadro final é o CSS de base de cada peça; a animação só existe com `data-state="playing"` e anima *a partir* do
// começo. Assim, parado, terminado ou com o Reduzir movimento (do app ou do macOS), a prévia mostra o mesmo quadro final.
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useT } from "../../src/i18n.ts";
import { Button } from "../../src/kit/index.tsx";
import { type PreviewKind, previewMs, reducedMotionNow } from "./previewModel.ts";
import "./previews.css";

export type PreviewState = "rest" | "playing" | "done";

/**
 * `value` é a opção escolhida; trocar o valor toca a prévia uma vez. `name` é o nome visível da opção (para o leitor de
 * tela e o botão). `children` é o desenho da opção (veja `drawings.tsx`).
 */
export function ChoicePreview({ kind, value, name, children }: { kind: PreviewKind; value: string; name: string; children: ReactNode }) {
  const { t } = useT();
  const [run, setRun] = useState(0);
  const [state, setState] = useState<PreviewState>("rest");
  const shown = useRef(value);

  const play = () => {
    setRun((r) => r + 1);
    // Com o Reduzir movimento, o quadro final na hora: nada anima, e o [Ver de novo] não tem o que tocar.
    setState(reducedMotionNow() ? "done" : "playing");
  };

  useEffect(() => {
    if (shown.current === value) return;
    shown.current = value;
    play();
  }, [value]);

  return (
    <div className="kn-pv" data-kind={kind} data-value={value} data-state={state} data-run={run}>
      <div className="kn-pv-stage" role="img" aria-label={t("preview.label", { name })} key={run}>
        {children}
        {state === "playing" ? (
          // O relógio da prévia: quando ele acaba, ela terminou (as peças acabam antes ou junto dele).
          <span className="kn-pv-clock" aria-hidden="true" style={{ animationDuration: `${previewMs(kind)}ms` }} onAnimationEnd={() => setState("done")} />
        ) : null}
      </div>
      <Button className="kn-button kn-pv-again" aria-label={t("preview.againOf", { name })} onClick={play}>
        {t("preview.again")}
      </Button>
    </div>
  );
}

/**
 * A linha de uma escolha com prévia: o título e a frase em cima, na largura toda, e embaixo a prévia ao lado do
 * controle (como Posição e tamanho do Kiwi, #13334).
 */
export function PreviewRow({ label, hint, preview, children }: { label: string; hint?: string; preview: ReactNode; children: ReactNode }) {
  return (
    <div className="kn-row kn-row-stacked kn-pv-row">
      <div className="kn-row-text">
        <div className="kn-row-label">{label}</div>
        {hint ? <div className="kn-row-hint">{hint}</div> : null}
      </div>
      <div className="kn-pv-body">
        {preview}
        <div className="kn-pv-control">{children}</div>
      </div>
    </div>
  );
}
