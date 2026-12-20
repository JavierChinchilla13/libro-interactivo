import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, json, mockApi, renderAt } from '../../../test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const ADMIN = {
  id: '670000000000000000000003',
  name: 'Autora',
  email: 'a@ejemplo.com',
  role: 'ADMIN',
};
const BOOK_ID = '670000000000000000000010';
const QUIZ_ID = '670000000000000000000020';
const stamp = '2026-10-01T10:00:00.000Z';

const book = (over: object = {}) => ({
  id: BOOK_ID,
  slug: 'libro-1',
  title: 'Libro Uno',
  synopsis: '',
  genres: [],
  order: 1,
  status: 'published',
  purchaseLinks: [],
  showInReaderPanel: false,
  wikiSections: [],
  createdAt: stamp,
  updatedAt: stamp,
  ...over,
});
const summary = (over: object = {}) => ({
  id: QUIZ_ID,
  bookId: BOOK_ID,
  slug: 'quiz-1',
  order: 1,
  title: 'Quiz Uno',
  status: 'draft',
  currentVersion: 0,
  allowRetake: true,
  showBreakdown: false,
  updatedAt: stamp,
  hasUnpublishedChanges: false,
  ...over,
});
const draft = (over: object = {}) => ({
  title: 'Quiz Uno',
  instructionsHtml: '',
  settings: { allowRetake: true, showBreakdown: false },
  stages: [],
  results: [],
  ...over,
});
const detail = (over: object = {}) => ({
  ...summary(),
  draft: draft(),
  hasUnpublishedChanges: true,
  ...over,
});

const books = { 'GET /api/admin/books': () => json({ books: [book()] }) };

describe('listado de quizzes', () => {
  it('lista por libro con estado, regla de repetir y versión, y pide el filtro al servidor', async () => {
    const { called } = mockApi(
      {
        ...books,
        [`GET /api/admin/quizzes?bookId=${BOOK_ID}`]: () =>
          json({
            quizzes: [
              summary(),
              summary({
                id: '2'.padStart(24, '0'),
                order: 2,
                title: 'Quiz Dos',
                status: 'published',
                currentVersion: 3,
                allowRetake: false,
              }),
            ],
          }),
        [`GET /api/admin/quizzes?bookId=${BOOK_ID}&status=published`]: () =>
          json({
            quizzes: [summary({ title: 'Quiz Dos', status: 'published', currentVersion: 3 })],
          }),
      },
      { session: ADMIN },
    );
    renderAt('/admin/quizzes');
    expect(
      await screen.findByRole('row', { name: /1.*Quiz Uno.*Borrador.*Sí.*—/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('row', { name: /2.*Quiz Dos.*Publicado.*No \(una sola vez\).*v3/ }),
    ).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Estado'), 'published');
    await waitFor(() =>
      expect(called(`GET /api/admin/quizzes?bookId=${BOOK_ID}&status=published`)).toHaveLength(1),
    );
  });

  it('sin libros invita a crear uno; sin quizzes avisa', async () => {
    mockApi({ 'GET /api/admin/books': () => json({ books: [] }) }, { session: ADMIN });
    const { unmount } = renderAt('/admin/quizzes');
    expect(await screen.findByText('Primero crea un libro')).toBeInTheDocument();
    unmount();
    mockApi(
      { ...books, [`GET /api/admin/quizzes?bookId=${BOOK_ID}`]: () => json({ quizzes: [] }) },
      { session: ADMIN },
    );
    renderAt('/admin/quizzes');
    expect(await screen.findByText('Este libro todavía no tiene quizzes')).toBeInTheDocument();
  });

  it('muestra el error del servidor', async () => {
    mockApi(
      {
        ...books,
        [`GET /api/admin/quizzes?bookId=${BOOK_ID}`]: () =>
          apiError('FORBIDDEN', 'No tienes permiso para realizar esta acción', 403),
      },
      { session: ADMIN },
    );
    renderAt('/admin/quizzes');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('nuevo quiz', () => {
  it('genera el slug del título, valida antes de llamar y crea con las reglas elegidas', async () => {
    const { called } = mockApi(
      {
        ...books,
        'POST /api/admin/quizzes': ({ body }) =>
          json(detail({ title: (body as { title: string }).title }), 201),
        [`GET /api/admin/quizzes/${QUIZ_ID}`]: () => json(detail()),
      },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/nuevo?libro=${BOOK_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Crear quiz' }));
    expect(called('POST /api/admin/quizzes')).toHaveLength(0);
    await userEvent.type(screen.getByRole('textbox', { name: /^Título/ }), '¿Qué poder tienes?');
    expect(screen.getByLabelText(/Dirección web/)).toHaveValue('que-poder-tienes');
    await userEvent.click(screen.getByLabelText(/Se puede repetir/));
    await userEvent.click(screen.getByRole('button', { name: 'Crear quiz' }));
    await waitFor(() => expect(called('POST /api/admin/quizzes')).toHaveLength(1));
    expect(called('POST /api/admin/quizzes')[0]?.body).toMatchObject({
      bookId: BOOK_ID,
      slug: 'que-poder-tienes',
      order: 1,
      title: '¿Qué poder tienes?',
      settings: { allowRetake: false, showBreakdown: false },
    });
  });

  it('muestra el conflicto cuando la dirección ya existe', async () => {
    mockApi(
      {
        ...books,
        'POST /api/admin/quizzes': () =>
          apiError('CONFLICT', 'Ya existe un quiz con esa dirección', 409),
      },
      { session: ADMIN },
    );
    renderAt('/admin/quizzes/nuevo');
    await userEvent.type(await screen.findByRole('textbox', { name: /^Título/ }), 'Repetido');
    await userEvent.click(screen.getByRole('button', { name: 'Crear quiz' }));
    expect(await screen.findByText('Ya existe un quiz con esa dirección')).toBeInTheDocument();
  });
});

describe('editor de quizzes', () => {
  const url = `/api/admin/quizzes/${QUIZ_ID}`;

  it('carga el borrador y no deja guardar hasta que hay cambios', async () => {
    mockApi({ [`GET ${url}`]: () => json(detail()) }, { session: ADMIN });
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    expect(await screen.findByRole('heading', { name: 'Quiz Uno' })).toBeInTheDocument();
    // Una sola etiqueta de estado.
    expect(screen.getByText('Borrador')).toBeInTheDocument();
    expect(screen.getByText(/Lo que editas aquí es un borrador/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: /^Título/ }), ' 2');
    expect(screen.getByText('Tienes cambios sin guardar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeEnabled();
  });

  it('guarda el borrador con PUT y avisa', async () => {
    const { called } = mockApi(
      {
        [`GET ${url}`]: () => json(detail()),
        [`PUT ${url}/draft`]: ({ body }) =>
          json(detail({ draft: body as object, title: 'Quiz Uno 2' })),
      },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await userEvent.type(await screen.findByRole('textbox', { name: /^Título/ }), ' 2');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
    expect(await screen.findByText('Borrador guardado')).toBeInTheDocument();
    expect(called(`PUT ${url}/draft`)[0]?.body).toMatchObject({ title: 'Quiz Uno 2' });
  });

  it('publicar guarda, valida y publica; si hay errores no publica y los muestra', async () => {
    let valid = false;
    const { called } = mockApi(
      {
        [`GET ${url}`]: () => json(detail()),
        [`POST ${url}/validate`]: () =>
          json(
            valid
              ? { valid: true, errors: [], warnings: [{ code: 'W', message: 'Falta una imagen' }] }
              : {
                  valid: false,
                  errors: [{ code: 'E', message: 'La etapa 1 no tiene preguntas' }],
                  warnings: [],
                },
          ),
        [`POST ${url}/publish`]: () =>
          json(
            {
              quizId: QUIZ_ID,
              version: 2,
              publishedAt: stamp,
              warnings: [{ code: 'W', message: 'Falta una imagen' }],
            },
            201,
          ),
      },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Publicar' }));
    expect(
      await screen.findByText('Hay 1 cosa por arreglar antes de publicar'),
    ).toBeInTheDocument();
    expect(screen.getByText('La etapa 1 no tiene preguntas')).toBeInTheDocument();
    expect(called(`POST ${url}/publish`)).toHaveLength(0);

    // Con cosas por arreglar y sin cambios nuevos, Publicar se apaga y dice por qué.
    expect(screen.getByRole('button', { name: 'Publicar' })).toBeDisabled();
    expect(
      screen.getByText(/Hay 1 cosa por arreglar antes de publicar \(mira el aviso/),
    ).toBeInTheDocument();
    valid = true;
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Publicar' }));
    expect(
      await screen.findByText('Publicado: ya es la versión 2 y los lectores la ven.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Falta una imagen')).toBeInTheDocument();
    expect(called(`POST ${url}/publish`)).toHaveLength(1);
  });

  it('la vista previa exige haber publicado al menos una vez', async () => {
    mockApi({ [`GET ${url}`]: () => json(detail()) }, { session: ADMIN });
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    // Con «reducir movimiento», sin desplazamiento suave.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await userEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
    expect(
      await screen.findByText(
        'Todavía no hay nada publicado que probar. Publica el quiz una vez y vuelve.',
      ),
    ).toBeInTheDocument();
    // El botón está abajo y el aviso arriba: la vista va al aviso y el foco queda en él.
    const area = screen.getByRole('region', { name: 'Vista previa como lector' });
    await waitFor(() => expect(area).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    // @ts-expect-error: se quita el simulado (jsdom no lo trae).
    delete Element.prototype.scrollIntoView;
  });

  it('un quiz archivado no se puede editar ni publicar', async () => {
    mockApi(
      { [`GET ${url}`]: () => json(detail({ status: 'archived', currentVersion: 1 })) },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    expect(await screen.findByText('Este quiz está archivado')).toBeInTheDocument();
    for (const name of ['Revisar', 'Publicar', 'Vista previa']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeDisabled();
  });

  it('el borrador permite agregar una etapa con su pregunta y un resultado', async () => {
    mockApi({ [`GET ${url}`]: () => json(detail()) }, { session: ADMIN });
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await screen.findByRole('heading', { name: 'Quiz Uno' });
    await userEvent.click(screen.getByRole('tab', { name: 'Preguntas' }));
    const panel = screen.getByRole('tabpanel');
    await userEvent.click(
      within(panel).getByRole('button', { name: /Agregar etapa|Nueva etapa|\+ Etapa/i }),
    );
    expect(screen.getByText('Tienes cambios sin guardar')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Resultados' }));
    await userEvent.click(
      within(screen.getByRole('tabpanel')).getByRole('button', {
        name: /Agregar resultado|Nuevo resultado|\+ Resultado/i,
      }),
    );
    expect(screen.getByText('Tienes cambios sin guardar')).toBeInTheDocument();
  });

  it('el interruptor de respuestas va junto al de preguntas y «Dejar al final» se guarda por respuesta', async () => {
    const withStage = detail({
      draft: draft({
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
                text: '¿Qué haces?',
                answers: [
                  { id: 'p1a', text: 'Me quedo', resultKey: 'r1' },
                  { id: 'p1b', text: 'Me voy', resultKey: 'r2' },
                  { id: 'p1c', text: 'Ninguna de las anteriores', resultKey: 'r1' },
                ],
              },
            ],
          },
        ],
        results: [
          { key: 'r1', stageId: 'etapa-1', title: 'Uno' },
          { key: 'r2', stageId: 'etapa-1', title: 'Dos' },
        ],
      }),
    });
    const { called } = mockApi(
      {
        [`GET ${url}`]: () => json(withStage),
        [`PUT ${url}/draft`]: ({ body }) => json({ ...withStage, draft: body as object }),
      },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await screen.findByRole('heading', { name: 'Quiz Uno' });
    await userEvent.click(screen.getByRole('tab', { name: 'Preguntas' }));
    const questions = screen.getByRole('checkbox', { name: 'Mezclar el orden de las preguntas' });
    const answers = screen.getByRole('checkbox', {
      name: /^Mezclar el orden de las respuestas/,
    });
    // Mismo grupo de opciones, una tras otra, ambas activas por defecto.
    expect(questions).toBeChecked();
    expect(answers).toBeChecked();
    expect(
      questions.compareDocumentPosition(answers) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.click(screen.getByRole('checkbox', { name: /^Dejar la respuesta 3 al final/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
    await screen.findByText('Borrador guardado');
    const saved = called(`PUT ${url}/draft`)[0]?.body as {
      stages: {
        shuffleAnswers: boolean;
        questions: { answers: { id: string; pinLast?: boolean }[] }[];
      }[];
    };
    expect(saved.stages[0]?.shuffleAnswers).toBe(true);
    expect(saved.stages[0]?.questions[0]?.answers.map((x) => x.pinLast ?? false)).toEqual([
      false,
      false,
      true,
    ]);

    // Con el barajado apagado ya no tiene sentido «Dejar al final»: no se ofrece.
    await userEvent.click(
      screen.getByRole('checkbox', { name: /^Mezclar el orden de las respuestas/ }),
    );
    expect(screen.queryByRole('checkbox', { name: /^Dejar la respuesta/ })).toBeNull();
  });

  it('«Dejar la pregunta al final» se ofrece solo si la etapa mezcla las preguntas y se guarda en el borrador', async () => {
    const withStage = detail({
      draft: draft({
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
                text: '¿Qué haces?',
                answers: [
                  { id: 'p1a', text: 'Me quedo', resultKey: 'r1' },
                  { id: 'p1b', text: 'Me voy', resultKey: 'r2' },
                ],
              },
            ],
          },
        ],
        results: [
          { key: 'r1', stageId: 'etapa-1', title: 'Uno' },
          { key: 'r2', stageId: 'etapa-1', title: 'Dos' },
        ],
      }),
    });
    const { called } = mockApi(
      {
        [`GET ${url}`]: () => json(withStage),
        [`PUT ${url}/draft`]: ({ body }) => json({ ...withStage, draft: body as object }),
      },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await screen.findByRole('heading', { name: 'Quiz Uno' });
    await userEvent.click(screen.getByRole('tab', { name: 'Preguntas' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Dejar la pregunta 1 al final/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
    await screen.findByText('Borrador guardado');
    const saved = called(`PUT ${url}/draft`)[0]?.body as {
      stages: { questions: { pinLast?: boolean }[] }[];
    };
    expect(saved.stages[0]?.questions[0]?.pinLast).toBe(true);

    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Mezclar el orden de las preguntas' }),
    );
    expect(screen.queryByRole('checkbox', { name: /^Dejar la pregunta/ })).toBeNull();
  });

  it('muestra el error cuando el quiz no existe', async () => {
    mockApi(
      { [`GET ${url}`]: () => apiError('NOT_FOUND', 'Quiz no encontrado', 404) },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    expect(await screen.findByText('Quiz no encontrado')).toBeInTheDocument();
  });
});

describe('revisión con enlaces a cada problema', () => {
  const url = `/api/admin/quizzes/${QUIZ_ID}`;
  const question = (stage: string, n: number) => ({
    id: `${stage}-p${n}`,
    text: `Pregunta ${n} de ${stage}`,
    answers: [
      { id: `${stage}-p${n}-a`, text: 'Sí', resultKey: stage === 's1' ? 'r1' : '' },
      { id: `${stage}-p${n}-b`, text: 'No', resultKey: '' },
    ],
  });
  const stage = (id: string, order: number, questions: number) => ({
    id,
    order,
    shuffleQuestions: true,
    shuffleAnswers: true,
    producesFinal: true,
    questions: Array.from({ length: questions }, (_, i) => question(id, i + 1)),
  });
  const withStages = () =>
    detail({
      draft: draft({
        stages: [stage('s1', 1, 4), stage('s2', 2, 1)],
        results: [
          { key: 'r1', stageId: 's1', title: 'Fuego' },
          { key: 'r2', stageId: 's1', title: 'Agua' },
        ],
      }),
    });
  const answerIssue = {
    code: 'ANSWER_NO_RESULT',
    message:
      'Etapa 1 · Pregunta 4 «Pregunta 4 de s1» · Respuesta 2 «No»: elige a qué resultado suma esta respuesta',
    where: {
      tab: 'etapas',
      label: 'Etapa 1 · Pregunta 4 «Pregunta 4 de s1» · Respuesta 2 «No»',
      stageId: 's1',
      questionId: 's1-p4',
      answerId: 's1-p4-b',
      field: 'resultKey',
    },
  };

  it('cada problema es un enlace: abre la pestaña, despliega la pregunta y enfoca el selector', async () => {
    mockApi(
      {
        [`GET ${url}`]: () => json(withStages()),
        [`POST ${url}/validate`]: () =>
          json({
            valid: false,
            errors: [answerIssue],
            warnings: [
              {
                code: 'RESULT_UNREACHABLE',
                message: 'Etapa 1 · Resultado 2 «Agua»: ninguna respuesta suma a este resultado',
                where: {
                  tab: 'resultados',
                  label: 'Etapa 1 · Resultado 2 «Agua»',
                  resultKey: 'r2',
                },
              },
            ],
          }),
      },
      { session: ADMIN },
    );
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar' }));
    await userEvent.click(await screen.findByRole('button', { name: answerIssue.message }));

    expect(screen.getByRole('tab', { name: 'Preguntas' })).toHaveAttribute('aria-selected', 'true');
    // Con 4 preguntas se ven plegadas; la del problema se abre y su selector queda enfocado.
    const row = await waitFor(() => {
      const found = document.getElementById('quiz-a-s1-p4-s1-p4-b');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    await waitFor(() =>
      expect(
        within(row).getByRole('combobox', { name: 'Resultado al que suma esta respuesta' }),
      ).toHaveFocus(),
    );

    // La sugerencia lleva a la pestaña Resultados, al resultado.
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Etapa 1 · Resultado 2 «Agua»: ninguna respuesta suma a este resultado',
      }),
    );
    expect(screen.getByRole('tab', { name: 'Resultados' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() =>
      expect(
        within(document.getElementById('quiz-r-r2') as HTMLElement).getByRole('textbox', {
          name: /^Título/,
        }),
      ).toHaveFocus(),
    );
  });

  it('una etapa sin resultados explica qué hacer en lugar del selector «Ninguno» y lleva a Resultados', async () => {
    mockApi({ [`GET ${url}`]: () => json(withStages()) }, { session: ADMIN });
    renderAt(`/admin/quizzes/${QUIZ_ID}`);
    await userEvent.click(await screen.findByRole('tab', { name: 'Preguntas' }));
    await userEvent.click(screen.getByRole('button', { name: /^s2/ }));
    expect(
      await screen.findByText(/Primero crea los resultados de esta etapa en la pestaña Resultados/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'Resultado al que suma esta respuesta' }),
    ).toBeNull();
    const links = screen.getAllByRole('button', { name: 'Ir a Resultados' });
    await userEvent.click(links.at(-1)!);
    expect(screen.getByRole('tab', { name: 'Resultados' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() =>
      expect(
        within(document.getElementById('quiz-results-s2') as HTMLElement).getByRole('button', {
          name: '+ Resultado en esta etapa',
        }),
      ).toHaveFocus(),
    );
  });
});
