/**
 * Reparto del texto en páginas. Una página termina SIEMPRE al final de una frase o de un párrafo: la unidad mínima es la
 * frase, así que nunca se corta a media frase.
 */
export interface TextUnit {
  /** Número de párrafo (las frases del mismo párrafo se muestran juntas). */
  paragraph: number;
  text: string;
}

/** Fin de frase: puntuación, cierres (comillas, paréntesis, raya) y el espacio que sigue. */
const SENTENCE_END = /[.!?…]+[»"”’)\]—]*\s+/g;
/** La frase siguiente empieza con mayúscula, cifra o un signo de apertura; si sigue en minúscula, es la misma. */
const SENTENCE_START = /^[«"“‘([¿¡—–-]*\s*[\p{Lu}\p{N}]/u;
/**
 * Lo que lleva punto sin cerrar la frase: abreviaturas e iniciales (una mayúscula sola). Juntar de más no corta nada;
 * separar de más cortaría a media frase.
 */
const ABBREVIATION =
  /(?:^|\s)(?:\p{Lu}|Sr|Sra|Srta|Dr|Dra|Prof|Lic|Ing|Ud|Uds|Vd|núm|aprox|pág|etc)\.$/u;

export function sentencesOf(paragraph: string): string[] {
  const clean = paragraph.split(/\s+/).filter(Boolean).join(' ');
  if (!clean) return [];
  const sentences: string[] = [];
  let start = 0;
  for (const match of clean.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    const head = clean.slice(start, end).trimEnd();
    if (!SENTENCE_START.test(clean.slice(end)) || ABBREVIATION.test(head)) continue;
    sentences.push(head);
    start = end;
  }
  sentences.push(clean.slice(start));
  return sentences.filter(Boolean);
}

export function unitsOf(text: string): TextUnit[] {
  return text
    .split('\n')
    .map((paragraph) => sentencesOf(paragraph))
    .filter((sentences) => sentences.length > 0)
    .flatMap((sentences, paragraph) =>
      sentences.map((sentence) => ({ paragraph, text: sentence })),
    );
}

/** Las frases de una página, juntas por párrafo. */
export function paragraphsOfPage(page: readonly TextUnit[]): string[] {
  const paragraphs: { index: number; text: string }[] = [];
  for (const unit of page) {
    const last = paragraphs.at(-1);
    if (last && last.index === unit.paragraph) last.text += ` ${unit.text}`;
    else paragraphs.push({ index: unit.paragraph, text: unit.text });
  }
  return paragraphs.map((paragraph) => paragraph.text);
}

/**
 * Páginas llenas por orden: cada una recibe frases mientras `fits` diga que caben. Una frase que no cabe ni sola ocupa
 * su propia página (la pantalla la deja desplazar: nunca se parte).
 */
export function paginate(
  units: readonly TextUnit[],
  fits: (page: readonly TextUnit[]) => boolean,
): TextUnit[][] {
  const pages: TextUnit[][] = [];
  let page: TextUnit[] = [];
  for (const unit of units) {
    if (page.length > 0 && !fits([...page, unit])) {
      pages.push(page);
      page = [];
    }
    page.push(unit);
  }
  if (page.length > 0) pages.push(page);
  return pages;
}
