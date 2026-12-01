import { GENDERS, type Gender } from './types.js';

/**
 * Variantes de género dentro del texto, con el formato de la autora: `{masculino|femenino|neutro}`, tres alternativas
 * separadas por `|`, siempre en ese orden. Los corchetes (como `[PLACEHOLDER]`) no son variantes. Todo el formato vive en
 * este archivo.
 *
 * El sistema NO cambia el texto: solo elige la variante que la autora ya escribió.
 */
const GROUP = /\{([^{}]*)\}/g;
const INDEX: Record<Gender, number> = { viajero: 0, viajera: 1, neutro: 2 };

/** Resuelve las variantes de un texto para un género. Un grupo mal formado se deja sin tocar (la validación lo reporta). */
export function resolveGenderText(text: string, gender: Gender): string {
  return text.replace(GROUP, (whole, inner: string) => {
    const parts = inner.split('|');
    return parts.length === GENDERS.length ? (parts[INDEX[gender]] ?? whole) : whole;
  });
}

/** Grupos que no tienen exactamente tres alternativas y llaves sueltas (para la validación de la historia). */
export function genderVariantErrors(text: string): string[] {
  const bad: string[] = [];
  const rest = text.replace(GROUP, (whole, inner: string) => {
    if (inner.split('|').length !== GENDERS.length) bad.push(whole);
    return '';
  });
  const stray = /[{}][^{}]*/.exec(rest);
  if (stray) bad.push(stray[0].slice(0, 40));
  return bad;
}

/** El peor caso entre variantes: el texto más largo que puede salir de ese texto (para medir el panel de texto). */
export function longestGenderText(text: string): string {
  return GENDERS.map((gender) => resolveGenderText(text, gender)).reduce((a, b) =>
    b.length > a.length ? b : a,
  );
}
