import { describe, expect, it } from 'vitest';
import { paginate, paragraphsOfPage, sentencesOf, unitsOf, type TextUnit } from './paginate';

describe('frases de un párrafo', () => {
  it('separa por punto, interrogación, exclamación y puntos suspensivos', () => {
    expect(sentencesOf('Llueve. ¿Sales? ¡Corre! Espera… Ya está.')).toEqual([
      'Llueve.',
      '¿Sales?',
      '¡Corre!',
      'Espera…',
      'Ya está.',
    ]);
  });

  it('no corta el inciso de un diálogo ni lo que sigue en minúscula', () => {
    expect(sentencesOf('—¿Estás ahí? —preguntó la voz—. No contestes.')).toEqual([
      '—¿Estás ahí? —preguntó la voz—.',
      'No contestes.',
    ]);
    expect(sentencesOf('Contó hasta tres… y abrió los ojos.')).toEqual([
      'Contó hasta tres… y abrió los ojos.',
    ]);
  });

  it('no corta tras una inicial', () => {
    expect(sentencesOf('Llegó J. Prueba ayer. M. A. Ejemplo no. Fin.')).toEqual([
      'Llegó J. Prueba ayer.',
      'M. A. Ejemplo no.',
      'Fin.',
    ]);
  });

  it('no corta en abreviaturas ni en cifras con punto', () => {
    expect(sentencesOf('Llegó la Dra. Prueba con 3.5 litros. Se fue.')).toEqual([
      'Llegó la Dra. Prueba con 3.5 litros.',
      'Se fue.',
    ]);
  });

  it('conserva las comillas de cierre en su frase y no pierde texto', () => {
    const text = '«No pases.» Luego calló.  Nadie   respondió';
    expect(sentencesOf(text)).toEqual(['«No pases.»', 'Luego calló.', 'Nadie respondió']);
    expect(sentencesOf('   ')).toEqual([]);
  });
});

describe('páginas', () => {
  const units = unitsOf('Uno. Dos.\n\nTres. Cuatro.\nCinco.');
  const upTo = (size: number) => (page: readonly TextUnit[]) =>
    page.map((unit) => unit.text).join(' ').length <= size;

  it('cada unidad recuerda su párrafo; los párrafos vacíos no cuentan', () => {
    expect(units.map((unit) => unit.paragraph)).toEqual([0, 0, 1, 1, 2]);
  });

  it('llena cada página con frases enteras, en orden y sin perder ninguna', () => {
    const pages = paginate(units, upTo(16));
    expect(pages.map(paragraphsOfPage)).toEqual([
      ['Uno. Dos.', 'Tres.'],
      ['Cuatro.', 'Cinco.'],
    ]);
    expect(pages.flat()).toEqual(units);
  });

  it('una frase que no cabe ni sola ocupa su propia página, sin partirse', () => {
    const pages = paginate(
      unitsOf('Corta. Esta frase es larguísima para la página. Fin.'),
      upTo(10),
    );
    expect(pages.map(paragraphsOfPage)).toEqual([
      ['Corta.'],
      ['Esta frase es larguísima para la página.'],
      ['Fin.'],
    ]);
  });

  it('si todo cabe hay una sola página; sin texto, ninguna', () => {
    expect(paginate(units, () => true)).toHaveLength(1);
    expect(paginate([], () => true)).toEqual([]);
  });
});
