import { REVEAL_MS_PER_WORD } from '@libro/game-core';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useGameAudio } from './GameAudio';
import { prefersReducedMotion } from './motion';
import { paginate, paragraphsOfPage, unitsOf, type TextUnit } from './paginate';

const wordsOf = (text: string) => text.split(' ');

/** Escribe en `probe` una página tal como se vería, para medir su alto. */
function fill(probe: HTMLElement, page: readonly TextUnit[]) {
  probe.replaceChildren(
    ...paragraphsOfPage(page).map((text) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = text;
      return paragraph;
    }),
  );
}

/**
 * Las páginas que caben en la caja. Se mide con el mismo ancho y la misma letra; el paginado solo resta alto cuando va
 * debajo del texto (en un teléfono en horizontal va en la barra). Sin medidas (pruebas sin pantalla) todo es una página.
 */
function usePages(
  units: TextUnit[],
  refs: {
    column: RefObject<HTMLDivElement | null>;
    probe: RefObject<HTMLDivElement | null>;
    notice: RefObject<HTMLDivElement | null>;
    pager: RefObject<HTMLElement | null>;
    lead: RefObject<HTMLDivElement | null>;
    actions: RefObject<HTMLDivElement | null>;
  },
  /** Hay una página más después del texto (el desenlace): el paginado se muestra aunque el texto quepa en una. */
  extra: boolean,
) {
  const [layout, setLayout] = useState<{ pages: TextUnit[][]; oversize: boolean[] }>(() => ({
    pages: units.length > 0 ? [units] : [],
    oversize: [],
  }));
  const { column, probe, notice, pager, lead, actions } = refs;

  useLayoutEffect(() => {
    let cancelled = false;
    const measure = () => {
      const box = column.current;
      const sample = probe.current;
      if (cancelled || !box || !sample || box.clientHeight === 0) return;
      // Lo que va encima o debajo del texto, dentro de la columna, le quita alto.
      const full = [notice, lead, actions].reduce(
        (height, slot) => height - (slot.current?.offsetHeight ?? 0),
        box.clientHeight,
      );
      const split = (height: number) =>
        paginate(units, (page) => {
          fill(sample, page);
          return sample.offsetHeight <= height;
        });
      let height = full;
      let pages = split(height);
      // El alto del paginado es fijo en la hoja de estilos: se conoce aunque ahora esté oculto.
      const bar = pager.current ? getComputedStyle(pager.current) : null;
      if (pages.length + (extra ? 1 : 0) > 1 && bar && bar.position !== 'absolute') {
        height = full - (Number.parseFloat(bar.height) || 0);
        pages = split(height);
      }
      const oversize = pages.map((page) => {
        fill(sample, page);
        return sample.offsetHeight > height;
      });
      sample.replaceChildren();
      setLayout((current) =>
        JSON.stringify(current) === JSON.stringify({ pages, oversize })
          ? current
          : { pages, oversize },
      );
    };
    measure();
    // La letra puede llegar después del primer pintado.
    void document.fonts?.ready.then(measure);
    if (typeof ResizeObserver === 'undefined' || !column.current) {
      return () => {
        cancelled = true;
      };
    }
    const observer = new ResizeObserver(measure);
    observer.observe(column.current);
    if (notice.current) observer.observe(notice.current);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [units, column, probe, notice, pager, lead, actions, extra]);

  return layout;
}

/**
 * El texto de una escena, por páginas que acaban al final de una frase o de un párrafo. Cada página nueva se escribe
 * palabra por palabra (un clic o «Mostrar todo» la completan) y a las ya leídas se puede volver sin esperar. Los lectores
 * de pantalla reciben el texto entero desde el principio (sin escritura, leen cada página según se ve). `closing` es una
 * página más, después del texto (el desenlace).
 */
export function PagedText({
  text,
  closing,
  notice,
  quiet = false,
  typing = true,
  regionLabel = 'Texto de la escena',
  focusOnMount = false,
  lead,
  actions,
  onEnd,
}: {
  text: string;
  closing?: ReactNode;
  /** Aviso fijo encima del texto (qué se eligió al agotarse el tiempo). */
  notice?: ReactNode;
  /** Se escribe sin el sonido del teclado (el reloj ya está corriendo y hay un solo canal). */
  quiet?: boolean;
  /** Con `false` el texto sale entero (la bienvenida). */
  typing?: boolean;
  regionLabel?: string;
  /** El foco entra al texto al aparecer (la decisión que se pulsó ya no existe). */
  focusOnMount?: boolean;
  /** Título que encabeza el texto. Con él, título, texto y acción se ven juntos, centrados en la columna. */
  lead?: ReactNode;
  /** La acción que sigue al texto. Siempre ocupa su sitio (quien la pasa decide cuándo se ve). */
  actions?: ReactNode;
  /** Cambió si la persona tiene delante la última página, ya entera. */
  onEnd?: (atEnd: boolean) => void;
}) {
  const units = useMemo(() => unitsOf(text), [text]);
  const columnRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const leadRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [startsFocused] = useState(focusOnMount);
  // El foco que se pone solo se marca con discreción; en cuanto se usa el teclado, el aro es el de siempre.
  const [softFocus, setSoftFocus] = useState(focusOnMount);
  useEffect(() => {
    if (startsFocused) region.current?.focus({ preventScroll: true });
  }, [startsFocused]);
  const refs = useMemo(
    () => ({
      column: columnRef,
      probe: probeRef,
      notice: noticeRef,
      pager: pagerRef,
      lead: leadRef,
      actions: actionsRef,
    }),
    [],
  );
  const { pages, oversize } = usePages(units, refs, closing !== undefined);
  const total = pages.length + (closing ? 1 : 0);

  // Se recuerda la primera frase de la página: si cambia el tamaño de la pantalla, se sigue donde se estaba.
  const [anchor, setAnchor] = useState(0);
  const firstUnits = useMemo(
    () => pages.map((_, i) => pages.slice(0, i).reduce((sum, page) => sum + page.length, 0)),
    [pages],
  );
  const onClosing = closing !== undefined && anchor >= units.length;
  const index = onClosing
    ? pages.length
    : Math.max(
        0,
        firstUnits.findLastIndex((first) => first <= anchor),
      );
  const page = onClosing ? undefined : pages[index];
  const paragraphs = page ? paragraphsOfPage(page) : [];
  const words = paragraphs.reduce((sum, paragraph) => sum + wordsOf(paragraph).length, 0);

  const [animate] = useState(() => typing && !prefersReducedMotion());
  // Hasta qué frase se ha mostrado ya entero: lo anterior no se vuelve a escribir.
  const [readUpTo, setReadUpTo] = useState(0);
  const lastUnit = page ? (firstUnits[index] ?? 0) + page.length : 0;
  const fresh = animate && lastUnit > readUpTo;
  const [typed, setTyped] = useState({ page: -1, words: 0 });
  const shown = !fresh ? words : typed.page === index ? Math.min(typed.words, words) : 0;
  const done = shown >= words;

  useEffect(() => {
    if (!fresh || done) return;
    const timer = window.setInterval(() => {
      setTyped((current) => ({
        page: index,
        words: current.page === index ? current.words + 1 : 1,
      }));
    }, REVEAL_MS_PER_WORD);
    return () => window.clearInterval(timer);
  }, [fresh, done, index]);

  const audio = useGameAudio();
  useEffect(() => {
    if (!fresh || done || quiet) return;
    audio.play({ kind: 'typing' });
    return () => audio.stop('typing');
  }, [fresh, done, quiet, audio]);

  const last = index >= total - 1;
  const atEnd = done && last;
  const report = useRef(onEnd);
  useEffect(() => {
    report.current = onEnd;
  });
  useEffect(() => {
    report.current?.(atEnd);
  }, [atEnd]);

  const complete = useCallback(
    () => setReadUpTo((current) => Math.max(current, lastUnit)),
    [lastUnit],
  );
  const go = (next: number) => {
    if (next < 0 || next >= total) return;
    complete();
    setAnchor(next >= pages.length ? units.length : (firstUnits[next] ?? 0));
    if (region.current) region.current.scrollTop = 0;
  };
  /** ¿La caja puede seguir desplazándose hacia ese lado? (una frase que no cabe en la pantalla). */
  const canScroll = (key: string) => {
    const box = region.current;
    if (!box) return false;
    if (key === 'PageDown') return box.scrollHeight - box.scrollTop - box.clientHeight > 4;
    return key === 'PageUp' && box.scrollTop > 4;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    setSoftFocus(false);
    // Primero se termina de ver la página; el desplazamiento es el del navegador.
    if (canScroll(event.key)) return;
    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault();
      if (done) go(index + 1);
      else complete();
    }
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      go(index - 1);
    }
  };

  // El botón pulsado puede desaparecer en la última página: el foco vuelve al texto, no al principio de la pantalla.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (!pagerRef.current?.contains(document.activeElement)) {
      region.current?.focus({ preventScroll: true });
    }
  }, [index, done]);

  const paged = total > 1;
  const wordsBefore = (i: number) =>
    paragraphs.slice(0, i).reduce((sum, paragraph) => sum + wordsOf(paragraph).length, 0);
  return (
    <div
      className="game-column"
      ref={columnRef}
      data-grouped={lead !== undefined || onClosing || undefined}
    >
      {lead !== undefined ? (
        <div ref={leadRef} className="game-lead">
          {lead}
        </div>
      ) : null}
      <div
        ref={region}
        className="game-scroll"
        data-soft-focus={softFocus || undefined}
        onBlur={() => setSoftFocus(false)}
        // El desenlace no se pagina: si no cabe, se desplaza.
        data-oversize={oversize[index] || onClosing || undefined}
        // Se recorre con las flechas y, si no se pudo paginar, con el desplazamiento.
        tabIndex={0}
        role="region"
        aria-label={regionLabel}
        onKeyDown={onKeyDown}
      >
        <div ref={noticeRef}>{notice}</div>
        <div className="game-text" onClick={complete}>
          {typing ? (
            // Mientras se escribe por páginas, el lector de pantalla tiene aquí el texto entero.
            <div className="sr-only">
              {paragraphsOfPage(units).map((paragraph, i) => (
                <p key={i}>{paragraph}</p>
              ))}
            </div>
          ) : null}
          <div aria-hidden={typing || undefined}>
            {paragraphs.map((paragraph, i) => {
              const all = wordsOf(paragraph);
              // Las palabras que quedan por mostrar al llegar a este párrafo.
              const left = shown - wordsBefore(i);
              if (left <= 0) return null;
              return (
                <p key={`${index}-${i}`}>
                  {all.slice(0, left).join(' ')}
                  {!done && left <= all.length ? <span className="game-caret" /> : null}
                </p>
              );
            })}
            {!done && shown === 0 ? <span className="game-caret" /> : null}
          </div>
        </div>
        {/* Fuera de la caja de texto: se anuncia al llegar a su página. */}
        <div aria-live="polite">{onClosing ? closing : null}</div>
        <div ref={probeRef} className="game-text game-probe" aria-hidden="true" />
      </div>
      <nav
        ref={pagerRef}
        className="game-pager"
        aria-label="Páginas del texto"
        data-empty={!paged || undefined}
      >
        {paged && index > 0 ? (
          <button
            type="button"
            className="btn btn-secondary game-pager-back"
            onClick={() => {
              pressed.current = true;
              go(index - 1);
            }}
          >
            Anterior
          </button>
        ) : null}
        {paged ? (
          <span role="status" className="game-pager-count">
            <span className="sr-only">Página </span>
            {index + 1} de {total}
          </span>
        ) : null}
        {!done ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              pressed.current = true;
              complete();
            }}
          >
            Mostrar todo
          </button>
        ) : !last ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              pressed.current = true;
              go(index + 1);
            }}
          >
            Seguir leyendo
          </button>
        ) : null}
      </nav>
      {actions !== undefined ? (
        <div ref={actionsRef} className="game-actions">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
