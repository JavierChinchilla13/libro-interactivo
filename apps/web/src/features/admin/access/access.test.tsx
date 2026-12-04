import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOK, BOOK_ID, READER, json, mockApi, renderAt } from '../../../test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const ADMIN = { ...READER, id: '670000000000000000000002', name: 'Marisol Quesada', role: 'ADMIN' };
const STAMP = '2026-10-01T15:00:00.000Z';
const STORY_ID = '670000000000000000000050';
const OLD_STORY_ID = '670000000000000000000051';
const adminBook = {
  ...BOOK,
  synopsis: '',
  genres: [],
  purchaseLinks: [],
  showInReaderPanel: false,
  wikiSections: [],
  createdAt: STAMP,
  updatedAt: STAMP,
};
const story = (id: string, status: 'draft' | 'published' | 'archived', version = 1) => ({
  id,
  bookId: BOOK_ID,
  version,
  status,
  title: '[PLACEHOLDER] Juego de ejemplo',
  sceneCount: 12,
  endingCount: 3,
  sourceHash: 'abc123',
});
const gameToken = (refId: string, status: 'active' | 'revoked' = 'active') => ({
  id: '670000000000000000000060',
  bookId: BOOK_ID,
  target: { kind: 'game', refId },
  label: '[PLACEHOLDER] Libro 1 — Juego: [PLACEHOLDER] Juego de ejemplo',
  status,
  redeemCount: 0,
  createdAt: STAMP,
});

function setup({ stories, tokens = [] }: { stories: unknown[]; tokens?: unknown[] }) {
  let list = tokens;
  return mockApi(
    {
      'GET /api/admin/books': () => json({ books: [adminBook] }),
      [`GET /api/admin/quizzes?bookId=${BOOK_ID}`]: () => json({ quizzes: [] }),
      [`GET /api/admin/cards?bookId=${BOOK_ID}`]: () => json({ cards: [] }),
      [`GET /api/admin/game-stories?bookId=${BOOK_ID}`]: () => json({ stories }),
      [`GET /api/admin/access-tokens?bookId=${BOOK_ID}`]: () => json({ tokens: list }),
      'POST /api/admin/access-tokens': () => {
        const created = gameToken(STORY_ID);
        list = [created];
        return json(created, 201);
      },
    },
    { session: ADMIN },
  );
}

const button = () => screen.findByRole('button', { name: 'Crear código del juego' });

describe('«Códigos QR»: el código del juego', () => {
  it('crea el código para la historia publicada y lo marca como «Juego» en la lista', async () => {
    const { called } = setup({
      stories: [story(OLD_STORY_ID, 'archived'), story(STORY_ID, 'published', 2)],
    });
    renderAt('/admin/qr');
    const create = await button();
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    await waitFor(() => expect(called('POST /api/admin/access-tokens')).toHaveLength(1));
    // Siempre la publicada, nunca la archivada.
    expect(called('POST /api/admin/access-tokens')[0]?.body).toEqual({
      kind: 'game',
      refId: STORY_ID,
    });
    const list = await screen.findByRole('list', { name: 'Códigos del libro' });
    expect(within(list).getByText('Juego')).toBeInTheDocument();
    // Con su código activo, ya no deja crear otro.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Crear código del juego' })).toBeDisabled(),
    );
    expect(
      screen.getByText('El juego de este libro ya tiene un código activo.'),
    ).toBeInTheDocument();
  });

  it('sin historia publicada, el botón queda deshabilitado y dice por qué', async () => {
    const { called } = setup({
      stories: [story(OLD_STORY_ID, 'archived'), story(STORY_ID, 'draft')],
    });
    renderAt('/admin/qr');
    const reason = await screen.findByText(
      'Este libro todavía no tiene una historia del juego publicada.',
    );
    const create = await button();
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('aria-describedby', reason.id);
    expect(screen.getByText('Sin historia publicada')).toBeInTheDocument();
    expect(called('POST /api/admin/access-tokens')).toHaveLength(0);
  });

  it('un código activo creado con una versión anterior de la historia sigue contando', async () => {
    setup({
      stories: [story(OLD_STORY_ID, 'archived'), story(STORY_ID, 'published', 2)],
      tokens: [gameToken(OLD_STORY_ID)],
    });
    renderAt('/admin/qr');
    expect(
      await screen.findByText('El juego de este libro ya tiene un código activo.'),
    ).toBeInTheDocument();
    expect(await button()).toBeDisabled();
  });

  it('un código revocado no cuenta: se puede crear uno nuevo', async () => {
    setup({ stories: [story(STORY_ID, 'published')], tokens: [gameToken(STORY_ID, 'revoked')] });
    renderAt('/admin/qr');
    const create = await button();
    await waitFor(() => expect(create).toBeEnabled());
  });

  it('si no se puede consultar la historia, no deja crear el código y lo explica', async () => {
    mockApi(
      {
        'GET /api/admin/books': () => json({ books: [adminBook] }),
        [`GET /api/admin/quizzes?bookId=${BOOK_ID}`]: () => json({ quizzes: [] }),
        [`GET /api/admin/cards?bookId=${BOOK_ID}`]: () => json({ cards: [] }),
        [`GET /api/admin/access-tokens?bookId=${BOOK_ID}`]: () => json({ tokens: [] }),
      },
      { session: ADMIN },
    );
    renderAt('/admin/qr');
    expect(
      await screen.findByText(
        'No pudimos consultar la historia del juego. Recarga la página para intentarlo de nuevo.',
      ),
    ).toBeInTheDocument();
    expect(await button()).toBeDisabled();
  });
});
