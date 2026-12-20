import type { Condition, GameState, Scene } from './types.js';

/**
 * Condiciones de las variantes, los prefijos y el aviso de una escena. Son DATOS (nada de funciones): cada campo se
 * comprueba con una función de la tabla de abajo; uno nuevo es un campo en `Condition` y una función aquí. Todos los
 * campos presentes deben cumplirse. El estado que se mira es el de la escena ya ENTRADA: `detections` ya cuenta la
 * entrada a esta escena; el «origen» es la escena anterior en `visited` (la propia no cuenta); y `viaChoice` es la última
 * decisión tomada, también la elegida al agotarse el tiempo y el «Continuar» automático.
 */
const CHECKS: {
  [K in keyof Condition]-?: (value: NonNullable<Condition[K]>, state: GameState) => boolean;
} = {
  fromScene: (ids, state) => {
    const origin = state.visited.at(-2);
    return origin !== undefined && ids.includes(origin);
  },
  viaChoice: (options, state) => {
    const last = state.decisions.at(-1);
    return (
      last !== undefined &&
      options.some((o) => o.sceneId === last.sceneId && o.choiceId === last.choiceId)
    );
  },
  detections: (range, state) =>
    (range.eq === undefined || state.detections === range.eq) &&
    (range.min === undefined || state.detections >= range.min) &&
    (range.max === undefined || state.detections <= range.max),
  jailUsed: (value, state) => state.jailUsed === value,
  hasItem: (ids, state) => ids.every((id) => state.items.includes(id)),
};

/** Los campos que reconoce una condición (para que la validación rechace uno desconocido). */
export const CONDITION_KEYS = Object.keys(CHECKS) as (keyof Condition)[];

/** ¿Se cumple la condición con este estado? Una condición vacía no se cumple nunca (sería «siempre»: se escribe sin `when`). */
export function matchesCondition(condition: Condition, state: GameState): boolean {
  const keys = CONDITION_KEYS.filter((key) => condition[key] !== undefined);
  if (keys.length === 0) return false;
  return keys.every((key) =>
    (CHECKS[key] as (value: unknown, state: GameState) => boolean)(condition[key], state),
  );
}

/** Índice del primero que cumple su condición (el orden de la historia manda), o -1. */
export function firstMatch(list: readonly { when: Condition }[], state: GameState): number {
  return list.findIndex((entry) => matchesCondition(entry.when, state));
}

/** Fin de frase: puntuación, cierres (comillas, paréntesis, raya) y el espacio que sigue. */
const SENTENCE_END = /[.!?…]+[»"”’)\]—]*\s+/g;
/** La frase siguiente empieza con mayúscula, cifra o un signo de apertura; si sigue en minúscula, es la misma. */
const SENTENCE_START = /^[«"“‘([¿¡—–-]*\s*[\p{Lu}\p{N}]/u;
const ABBREVIATION =
  /(?:^|\s)(?:\p{Lu}|Sr|Sra|Srta|Dr|Dra|Prof|Lic|Ing|Ud|Uds|Vd|núm|aprox|pág|etc)\.$/u;

/**
 * El texto sin su primera oración (la del primer párrafo). Si el primer párrafo tiene una sola oración, se quita el
 * párrafo entero. Así una variante puede reusar el texto base sin copiarlo. Devuelve cadena vacía si no queda nada.
 */
export function dropFirstSentence(text: string): string {
  const paragraphs = text.split('\n');
  const at = paragraphs.findIndex((paragraph) => paragraph.trim() !== '');
  if (at < 0) return '';
  const clean = (paragraphs[at] as string).split(/\s+/).filter(Boolean).join(' ');
  let rest = '';
  for (const match of clean.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    const head = clean.slice(0, end).trimEnd();
    if (!SENTENCE_START.test(clean.slice(end)) || ABBREVIATION.test(head)) continue;
    rest = clean.slice(end);
    break;
  }
  const kept = [rest, ...paragraphs.slice(at + 1)].filter((paragraph) => paragraph.trim() !== '');
  return kept.join('\n');
}

/** Separa el prefijo del texto de la escena: un párrafo nuevo (la web reparte el texto por saltos de línea). */
export const PARAGRAPH_BREAK = '\n';

/** ¿La escena usa variantes, prefijos o aviso? (para los conteos del verificador) */
export const usesVariants = (scene: Scene): boolean =>
  (scene.variants?.length ?? 0) > 0 ||
  (scene.prefix?.length ?? 0) > 0 ||
  scene.notice !== undefined;
