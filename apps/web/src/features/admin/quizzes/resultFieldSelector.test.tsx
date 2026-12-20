import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, json, mockApi, renderAt } from '../../../test/mockApi';

const ADMIN = {
  id: '670000000000000000000001',
  name: 'Admin',
  email: 'a@ejemplo.com',
  role: 'ADMIN',
};
const QUIZ_ID = '670000000000000000000020';
const BOOK_ID = '670000000000000000000010';
const FIELDS_URL = `GET /api/admin/wiki?kind=power_field&bookId=${BOOK_ID}&includeSaga=true`;

const quiz = (fieldSlug?: string) => ({
  id: QUIZ_ID,
  bookId: BOOK_ID,
  slug: 'quiz-poderes',
  order: 3,
  title: 'Quiz de poderes',
  status: 'draft',
  currentVersion: 0,
  allowRetake: true,
  showBreakdown: false,
  updatedAt: '2026-10-01T10:00:00.000Z',
  hasUnpublishedChanges: true,
  draft: {
    title: 'Quiz de poderes',
    instructionsHtml: '',
    settings: { allowRetake: true, showBreakdown: false },
    stages: [
      {
        id: 'etapa-1',
        order: 1,
        shuffleQuestions: true,
        shuffleAnswers: true,
        producesFinal: true,
        questions: [
          {
            id: 'p1',
            text: '¿Pregunta?',
            answers: [{ id: 'p1a', text: 'A', resultKey: 'r1' }],
          },
        ],
      },
    ],
    results: [{ key: 'r1', stageId: 'etapa-1', title: 'Uno', ...(fieldSlug ? { fieldSlug } : {}) }],
  },
});

const entry = (slug: string, name: string, extra: Record<string, unknown> = {}) => ({
  id: `67000000000000000000${slug.length.toString().padStart(4, '0')}`,
  kind: 'power_field',
  slug,
  name,
  letter: name[0],
  fields: [],
  links: [],
  lockedDisplay: 'show',
  order: 1,
  status: 'published',
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
  ...extra,
});

async function openResults() {
  renderAt(`/admin/quizzes/${QUIZ_ID}`);
  await screen.findByRole('heading', { name: 'Quiz de poderes' });
  await userEvent.click(screen.getByRole('tab', { name: 'Resultados' }));
  return screen.findByLabelText('Campo de poder');
}

describe('selector «Campo de poder» del editor de quizzes', () => {
  it('ofrece los campos del libro y los de toda la saga, con su estado', async () => {
    mockApi(
      {
        [`GET /api/admin/quizzes/${QUIZ_ID}`]: () => json(quiz()),
        [FIELDS_URL]: () =>
          json({
            entries: [
              entry('mente', 'Campo de la mente', { bookId: BOOK_ID }),
              entry('virtud', 'Campo de la virtud'),
              entry('borrador', 'Campo en borrador', { status: 'draft' }),
            ],
          }),
      },
      { session: ADMIN },
    );
    const select = await openResults();
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual([
      'Ninguno',
      'Campo de la mente',
      'Campo de la virtud (toda la saga)',
      'Campo en borrador (toda la saga) (sin publicar)',
    ]);
    await userEvent.selectOptions(select, 'virtud');
    expect(select).toHaveValue('virtud');
    expect(screen.getByText(/Solo los campos publicados muestran el fondo/)).toBeInTheDocument();
  });

  it('sin campos explica dónde crearlos en vez de dejar solo «Ninguno»', async () => {
    mockApi(
      {
        [`GET /api/admin/quizzes/${QUIZ_ID}`]: () => json(quiz()),
        [FIELDS_URL]: () => json({ entries: [] }),
      },
      { session: ADMIN },
    );
    await openResults();
    expect(
      await screen.findByText(/Todavía no hay campos de poder para este libro/),
    ).toBeInTheDocument();
  });

  it('si la carga falla lo dice, y un campo elegido que no aparece no se ve como «Ninguno»', async () => {
    mockApi(
      {
        [`GET /api/admin/quizzes/${QUIZ_ID}`]: () => json(quiz('antiguo')),
        [FIELDS_URL]: () => apiError('INTERNAL', 'Error', 500),
      },
      { session: ADMIN },
    );
    const select = await openResults();
    expect(await screen.findByText(/No pudimos cargar los campos de poder/)).toBeInTheDocument();
    expect(select).toHaveValue('antiguo');
    expect(
      within(select).getByRole('option', { name: 'antiguo (no encontrado)' }),
    ).toBeInTheDocument();
  });
});
