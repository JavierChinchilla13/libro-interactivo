import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, BOOK_ID, json, mockApi, renderAt } from '../../test/mockApi';

let restore: (() => void)[] = [];

afterEach(() => {
  for (const undo of restore) undo();
  restore = [];
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

const SESSION_ID = '670000000000000000000050';
const SITE = {
  universe: { introHtml: '' },
  author: { name: 'Autora de prueba', bioHtml: '' },
  social: [],
  lockMessage: 'x',
};

/** Simula `matchMedia`: cada consulta responde según `on(query)`. */
function media(on: (query: string) => boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: on(query),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
/** Escritorio sin pedir menos movimiento (el texto aparece palabra por palabra; los avisos de pantalla no salen). */
const desktop = () => media(() => false);
/** Escritorio con «reducir movimiento»: el texto aparece completo y la cuenta regresiva no se anima. */
const calm = () => media((query) => query.includes('prefers-reduced-motion'));

const scene = (over: Record<string, unknown> = {}) => ({
  id: 's01',
  title: '[PLACEHOLDER] Pasillos',
  background: { type: 'color', color: '#1a1a2e' },
  layers: [
    {
      id: 'l1',
      kind: 'shape',
      x: 50,
      y: 50,
      width: 20,
      shape: 'circle',
      color: '#a89bff',
      animation: { type: 'float' },
    },
  ],
  text: '[PLACEHOLDER] Despiertas en un pasillo.',
  choices: [
    { id: 'derecha', label: 'Ir a la derecha', hotspot: { x: 60, y: 20, w: 20, h: 40 } },
    { id: 'izquierda', label: 'Ir a la izquierda' },
  ],
  ...over,
});

const PROFILE = { gender: 'viajera', orbColor: 'verde', noTimeLimit: false };

const session = (over: Record<string, unknown> = {}) => ({
  sessionId: SESSION_ID,
  bookId: BOOK_ID,
  title: '[PLACEHOLDER] Juego',
  status: 'in_progress',
  attemptNumber: 1,
  isTest: false,
  scene: scene(),
  profile: PROFILE,
  ...over,
});

const REPORT = {
  result: '[PLACEHOLDER] No sobreviviste',
  durationSeconds: 75,
  decisions: 4,
  detections: 2,
  cards: ['la tarjeta', 'la otra tarjeta'],
  mapFound: false,
  met: ['doctora', 'guardia'],
  wounded: true,
  wentToJail: true,
  endingsDiscovered: { found: 2, total: 19 },
  profile: {
    id: 'not-escaped',
    name: '[PLACEHOLDER] Perfil 5',
    message: '[PLACEHOLDER] Esta vez no hubo salida.',
  },
  noTimeLimit: false,
};

const ending = (
  category = 'death',
  kind = 'failed',
  report: Record<string, unknown> = {},
  over: Record<string, unknown> = {},
) =>
  session({
    status: kind === 'completed' ? 'completed' : 'failed',
    scene: scene({
      id: 'fin',
      text: '[PLACEHOLDER] El suelo cede.\n[PLACEHOLDER] Todo se apaga.',
      choices: [],
      ending: {
        key: 'fin',
        kind,
        category,
        title: '[PLACEHOLDER] Derrumbe',
        text: '[PLACEHOLDER] No lo lograste.',
      },
    }),
    report: { ...REPORT, ending: { key: 'fin', kind, category }, ...report },
    ...over,
  });

const INTRO = {
  title: '[PLACEHOLDER] Juego',
  welcome: '[PLACEHOLDER] Bienvenida.\n[PLACEHOLDER] Segundo párrafo.',
  modeQuestion: {
    prompt: '[PLACEHOLDER] ¿Cómo te nombro?',
    options: [
      { gender: 'viajero', label: '[PLACEHOLDER] Trato A' },
      { gender: 'viajera', label: '[PLACEHOLDER] Trato B' },
      { gender: 'neutro', label: '[PLACEHOLDER] Trato C' },
    ],
  },
};

const noSession = {
  [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: null, intro: INTRO }),
};
const resumed = (data: unknown) => ({
  [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: data }),
});

const click = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }));
/** Del final narrado al desenlace (la página que sigue al texto). */
const toClosing = () => click('Seguir leyendo');
/** Del final narrado al informe. */
const toReport = async () => {
  await toClosing();
  await click('Ver informe');
};

/** Define una propiedad que jsdom no calcula y la quita al terminar la prueba. */
function stub(target: object, key: string, get: (element: HTMLElement) => unknown) {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {
    configurable: true,
    get(this: HTMLElement) {
      return get(this);
    },
  });
  restore.push(() => {
    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  });
}
/** Una pantalla imaginaria en la que caben `chars` caracteres por página (jsdom no mide). */
function pagesOf(chars: number) {
  stub(HTMLElement.prototype, 'clientHeight', (element) =>
    element.classList.contains('game-column') ? chars : 0,
  );
  stub(HTMLElement.prototype, 'offsetHeight', (element) =>
    element.classList.contains('game-probe') ? (element.textContent?.length ?? 0) : 0,
  );
}
/** Los párrafos que se ven ahora (la copia para lectores de pantalla va aparte). */
const shownText = () =>
  [...document.querySelectorAll('.game-scroll .game-text:not(.game-probe) [aria-hidden] p')].map(
    (paragraph) => paragraph.textContent,
  );

/** Las filas del informe como pares «término: valor», en el orden en que se leen. */
const reportRows = () => {
  const report = screen.getByRole('region', { name: /Informe de desempeño/ });
  const values = within(report).getAllByRole('definition');
  return within(report)
    .getAllByRole('term')
    .map((term, index) => [term.textContent, values[index]?.textContent]);
};

describe('juego: bienvenida y modo', () => {
  it('muestra la bienvenida de la historia, luego la pregunta de modo con sus textos, y manda el perfil', async () => {
    desktop();
    const api = mockApi({
      ...noSession,
      [`POST /api/game/${BOOK_ID}/sessions`]: () => json(session()),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByText('[PLACEHOLDER] Bienvenida.')).toBeVisible();
    expect(screen.getByText('[PLACEHOLDER] Segundo párrafo.')).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByRole('heading', { name: 'Antes de empezar' })).toHaveFocus();
    expect(screen.getByRole('group', { name: '[PLACEHOLDER] ¿Cómo te nombro?' })).toBeVisible();
    // Tres colores (lista configurable) y cada uno con su nombre, no solo con color.
    expect(screen.getAllByRole('radio', { name: /Azul|Verde|Violeta/ })).toHaveLength(3);
    await userEvent.click(screen.getByRole('radio', { name: '[PLACEHOLDER] Trato B' }));
    await userEvent.click(screen.getByRole('radio', { name: /Verde/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Sin límite de tiempo/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Empezar' }));
    expect(await screen.findByRole('button', { name: 'Ir a la izquierda' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ir a la derecha' })).toBeInTheDocument();
    expect(api.called(`POST /api/game/${BOOK_ID}/sessions`)[0]?.body).toEqual({
      gender: 'viajera',
      orbColor: 'verde',
      noTimeLimit: true,
    });
  });

  it('una historia sin bienvenida ni pregunta de modo usa los textos de siempre', async () => {
    desktop();
    mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({ session: null, intro: { title: '[PLACEHOLDER] Juego' } }),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByRole('heading', { name: 'Antes de empezar' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Viajero' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Neutro' })).toBeChecked();
  });

  it('reanuda la partida en curso sin pasar por la bienvenida', async () => {
    desktop();
    mockApi(resumed(session()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByRole('button', { name: 'Ir a la izquierda' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Antes de empezar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull();
  });

  it('avisa con calma cuando el juego aún está bloqueado', async () => {
    desktop();
    mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        apiError('NOT_UNLOCKED', 'Aún no está disponible', 403),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByText(/todavía no está disponible/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver al panel' })).toBeInTheDocument();
  });
});

describe('juego: texto de la escena', () => {
  it('conserva los párrafos y se puede recorrer con teclado', async () => {
    calm();
    mockApi(resumed(session({ scene: scene({ text: 'Primer párrafo.\nSegundo párrafo.' }) })));
    renderAt(`/panel/juego/${BOOK_ID}`);
    const region = await screen.findByRole('region', { name: 'Texto de la escena' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(
      [...region.querySelectorAll('[aria-hidden="true"] p')].map((p) => p.textContent),
    ).toEqual(['Primer párrafo.', 'Segundo párrafo.']);
    expect(region.querySelectorAll('.sr-only p')).toHaveLength(2);
  });
});

describe('juego: pantalla completa y salida', () => {
  it('se puede salir en todo momento y el botón de pantalla completa solo sale donde existe', async () => {
    desktop();
    mockApi(resumed(session()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('button', { name: 'Ir a la izquierda' });
    expect(screen.getByRole('link', { name: 'Salir' })).toHaveAttribute('href', '/panel');
    // Sin cabecera ni navegación del sitio mientras se juega.
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Panel' })).toBeNull();
    // jsdom (como un iPhone) no ofrece pantalla completa.
    expect(screen.queryByRole('button', { name: 'Pantalla completa' })).toBeNull();
  });

  it('solo mientras se juega, el fondo llega a los bordes de una pantalla con muesca', async () => {
    desktop();
    const viewport = document.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1.0';
    document.head.append(viewport);
    restore.push(() => viewport.remove());
    mockApi(resumed(session()));
    const view = renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('button', { name: 'Ir a la izquierda' });
    expect(viewport.content).toContain('viewport-fit=cover');
    view.unmount();
    expect(viewport.content).toBe('width=device-width, initial-scale=1.0');
  });

  it('donde el navegador la ofrece, el botón la pide', async () => {
    desktop();
    const request = vi.fn(() => Promise.resolve());
    stub(document, 'fullscreenEnabled', () => true);
    stub(document.documentElement, 'requestFullscreen', () => request);
    mockApi(resumed(session()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('button', { name: 'Ir a la izquierda' });
    await click('Pantalla completa');
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('juego: el reloj espera a la lectura', () => {
  const LONG =
    'Uno uno uno uno uno. Dos dos dos dos dos.\nTres tres tres tres. Cuatro cuatro cuatro.';
  const waiting = (over: Record<string, unknown> = {}) =>
    session({
      scene: scene({ timerSeconds: 5, text: LONG }),
      pendingTimer: { seconds: 5 },
      ...over,
    });
  const armed = () =>
    session({
      scene: scene({ timerSeconds: 5, text: LONG }),
      timer: {
        seconds: 5,
        serverNow: new Date().toISOString(),
        deadlineAt: new Date(Date.now() + 5000).toISOString(),
      },
    });
  const READY = `POST /api/game/sessions/${SESSION_ID}/ready`;

  it('las páginas acaban en frases enteras y las opciones solo se abren desde la última', async () => {
    calm();
    pagesOf(45);
    const api = mockApi({ ...resumed(waiting()), [READY]: () => json(armed()) });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByText('Esta decisión tiene 5 segundos.', { exact: false });
    expect(shownText()).toEqual(['Uno uno uno uno uno. Dos dos dos dos dos.']);
    expect(screen.queryByRole('button', { name: 'Ver las opciones' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ir a la izquierda' })).toBeNull();
    expect(document.querySelectorAll('.game-hotspot')).toHaveLength(0);
    expect(screen.queryByTestId('game-timer')).toBeNull();

    await click('Seguir leyendo');
    expect(shownText()).toEqual(['Tres tres tres tres. Cuatro cuatro cuatro.']);
    await click('Anterior');
    expect(shownText()).toEqual(['Uno uno uno uno uno. Dos dos dos dos dos.']);
    // Nada ha avisado al servidor todavía.
    expect(api.called(READY)).toHaveLength(0);
    await click('Seguir leyendo');
    await click('Ver las opciones');

    expect(await screen.findByRole('button', { name: 'Ir a la izquierda' })).toBeInTheDocument();
    expect(api.called(READY)[0]?.body).toEqual({ sceneId: 's01' });
    expect(screen.getByTestId('game-timer')).toBeVisible();
    expect(screen.getByText('Tienes 5 segundos para decidir.')).toBeInTheDocument();
    // El foco pasa a la lista, sin elegir ninguna; y se sigue en la misma página, con vuelta atrás.
    expect(screen.getByRole('list', { name: '¿Qué haces?' })).toHaveFocus();
    expect(shownText()).toEqual(['Tres tres tres tres. Cuatro cuatro cuatro.']);
    await click('Anterior');
    expect(shownText()).toEqual(['Uno uno uno uno uno. Dos dos dos dos dos.']);
    expect(screen.getByRole('button', { name: 'Ir a la izquierda' })).toBeEnabled();
  });

  const CHOICES = `POST /api/game/sessions/${SESSION_ID}/choices`;
  const opened = () =>
    waitFor(() => expect(document.querySelector('.game-choices[data-guarded]')).toBeNull(), {
      timeout: 2000,
    });

  it('el segundo clic de un doble clic al abrirlas no elige nada; un instante después sí', async () => {
    calm();
    const api = mockApi({
      ...resumed(waiting({ scene: scene({ timerSeconds: 5 }) })),
      [READY]: () => json({ ...armed(), scene: scene({ timerSeconds: 5 }) }),
      [CHOICES]: () => json(session({ scene: scene({ id: 's02' }) })),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ver las opciones');
    // Las opciones salen bajo el dedo: los clics inmediatos (botón o zona de la imagen) no cuentan.
    const option = await screen.findByRole('button', { name: 'Ir a la izquierda' });
    expect(document.querySelector('.game-choices')).toHaveAttribute('data-guarded');
    await userEvent.click(option);
    await userEvent.dblClick(option);
    for (const spot of document.querySelectorAll('.game-hotspot')) expect(spot).toBeDisabled();
    expect(api.called(CHOICES)).toHaveLength(0);
    // Siguen a la vista y sin apagarse mientras dura la protección.
    expect(option).toBeEnabled();

    await opened();
    for (const spot of document.querySelectorAll('.game-hotspot')) expect(spot).toBeEnabled();
    await userEvent.click(option);
    expect(api.called(CHOICES)).toHaveLength(1);
  });

  it('sin botón de por medio (una escena sin reloj) las opciones responden de inmediato', async () => {
    calm();
    const api = mockApi({ ...resumed(session()), [CHOICES]: () => json(session()) });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ir a la izquierda');
    expect(api.called(CHOICES)).toHaveLength(1);
  });

  it('el aviso concuerda con el número de segundos', async () => {
    calm();
    mockApi(resumed(waiting({ pendingTimer: { seconds: 1 } })));
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByText(/^Esta decisión tiene 1 segundo\. /)).toBeInTheDocument();
  });

  it('con una página que se desplaza, Av Pág no salta lo que falta por ver', async () => {
    calm();
    pagesOf(45);
    mockApi(resumed(waiting()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    const region = await screen.findByRole('region', { name: 'Texto de la escena' });
    let scrollTop = 0;
    Object.defineProperty(region, 'scrollHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(region, 'clientHeight', { configurable: true, get: () => 100 });
    Object.defineProperty(region, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => (scrollTop = value),
    });
    const first = shownText();
    region.focus();
    await userEvent.keyboard('{PageDown}');
    expect(shownText()).toEqual(first);
    // Ya abajo del todo, pasa de página.
    scrollTop = 200;
    await userEvent.keyboard('{PageDown}');
    expect(shownText()).not.toEqual(first);
  });

  it('mientras el texto se escribe tampoco se pueden abrir', async () => {
    desktop();
    mockApi(resumed(waiting({ scene: scene({ timerSeconds: 5, text: 'palabra '.repeat(60) }) })));
    renderAt(`/panel/juego/${BOOK_ID}`);
    const region = await screen.findByRole('region', { name: 'Texto de la escena' });
    expect(screen.queryByRole('button', { name: 'Ver las opciones' })).toBeNull();
    await userEvent.click(region.querySelector('.game-text')!);
    expect(screen.getByRole('button', { name: 'Ver las opciones' })).toBeInTheDocument();
  });

  it('si el aviso falla, se dice y se puede volver a intentar', async () => {
    calm();
    let calls = 0;
    mockApi({
      ...resumed(waiting()),
      [READY]: () => {
        calls += 1;
        return calls === 1 ? apiError('INTERNAL', '[PLACEHOLDER] Falló', 500) : json(armed());
      },
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ver las opciones');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ir a la izquierda' })).toBeNull();
    await click('Ver las opciones');
    expect(await screen.findByRole('button', { name: 'Ir a la izquierda' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('si la partida ya avanzó en otra pestaña, muestra la escena actual', async () => {
    calm();
    mockApi({
      ...resumed(waiting()),
      [READY]: () =>
        json(session({ scene: scene({ id: 's02', text: '[PLACEHOLDER] Otra escena.' }) })),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ver las opciones');
    await screen.findAllByText('[PLACEHOLDER] Otra escena.');
    expect(screen.queryByTestId('game-timer')).toBeNull();
  });
});

describe('juego: final de la partida', () => {
  const closing = () => screen.queryByRole('heading', { name: '[PLACEHOLDER] Derrumbe' });

  it('narra la escena final; el desenlace es la página siguiente y de ahí se abre el informe', async () => {
    desktop();
    mockApi(resumed(ending()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    const region = await screen.findByRole('region', { name: 'Texto de la escena' });
    // El foco entra a la narración (no la salta) y no se mueve solo después.
    expect(region).toHaveFocus();
    expect(closing()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ver informe' })).toBeNull();
    expect(document.querySelector('.game-mood')).toBeNull();
    // Tocar el texto lo muestra entero; pasar de página es decisión de la persona.
    await userEvent.click(region.querySelector('.game-text')!);
    expect(region).toHaveTextContent('[PLACEHOLDER] Todo se apaga.');
    expect(closing()).toBeNull();
    await toClosing();
    expect(closing()).toBeInTheDocument();
    expect(region).toHaveFocus();
    expect(document.querySelector('.game-mood')).not.toBeNull();
    await click('Ver informe');
    expect(screen.getByRole('heading', { name: 'Informe de desempeño' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Reiniciar el juego' })).toBeInTheDocument();
    // Se puede volver al desenlace, en la misma página y con el foco donde estaba.
    await click('Volver al desenlace');
    expect(closing()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver informe' })).toHaveFocus();
    expect(screen.queryByRole('region', { name: /Informe de desempeño/ })).toBeNull();
  });

  it('si el texto termina de escribirse solo, no pasa de página por su cuenta', async () => {
    desktop();
    mockApi(resumed(ending()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('button', { name: 'Seguir leyendo' }, { timeout: 3000 });
    expect(closing()).toBeNull();
  });

  it('con el teclado se puede mostrar todo el texto y seguir hasta el desenlace', async () => {
    desktop();
    mockApi(resumed(ending()));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Mostrar todo');
    await toClosing();
    expect(closing()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mostrar todo' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Texto de la escena' })).toHaveFocus();
  });

  it('si el tiempo agotado llevó al final, se dice qué se eligió', async () => {
    calm();
    mockApi(
      resumed(
        ending(
          'death',
          'failed',
          {},
          {
            resolution: { timedOut: true, choiceLabel: 'Ir a la izquierda' },
          },
        ),
      ),
    );
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(
      await screen.findByText(/Se acabó el tiempo\. Se eligió: «Ir a la izquierda»/),
    ).toBeInTheDocument();
  });

  it('si reiniciar falla, se avisa', async () => {
    calm();
    mockApi({
      ...resumed(session()),
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () => json(ending()),
      [`POST /api/game/${BOOK_ID}/sessions`]: () => apiError('INTERNAL', 'Algo falló', 500),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ir a la izquierda');
    await toReport();
    await click('Reiniciar el juego');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('el informe sigue el orden pedido, con el nombre de la cuenta y el perfil', async () => {
    calm();
    mockApi(resumed(ending('captured')));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await toClosing();
    expect(screen.getByText('Encierro definitivo')).toBeInTheDocument();
    await click('Ver informe');
    await waitFor(() => expect(reportRows()[0]?.[1]).toBe('Lectora Prueba'));
    expect(reportRows()).toEqual([
      ['Viajera', 'Lectora Prueba'],
      ['Resultado', '[PLACEHOLDER] No sobreviviste'],
      ['Duración', '1 min 15 s'],
      ['Decisiones tomadas', '4'],
      ['Detecciones', '2'],
      ['Tarjetas', 'la tarjeta · la otra tarjeta'],
      ['Mapa', 'No encontrado'],
      ['Encuentro con', 'doctora · guardia · herido'],
      ['Celda', 'Pasaste por ella'],
      ['Finales descubiertos', '2 de 19'],
      ['Perfil de evaluación', '[PLACEHOLDER] Perfil 5[PLACEHOLDER] Esta vez no hubo salida.'],
    ]);
    expect(screen.queryByText('Tiempos agotados')).toBeNull();
    expect(screen.queryByText('Escenas distintas')).toBeNull();
  });

  it('omite las filas que no aplican y anota «sin límite de tiempo» solo si se usó', async () => {
    calm();
    mockApi(
      resumed(
        ending('death', 'failed', {
          cards: [],
          mapFound: undefined,
          met: [],
          wounded: false,
          wentToJail: false,
          profile: undefined,
          noTimeLimit: true,
        }),
      ),
    );
    renderAt(`/panel/juego/${BOOK_ID}`);
    await toReport();
    expect(reportRows().map(([term]) => term)).toEqual([
      'Viajera',
      'Resultado',
      'Duración',
      'Decisiones tomadas',
      'Detecciones',
      'Tarjetas',
      'Encuentro con',
      'Finales descubiertos',
      'Sin límite de tiempo',
    ]);
    expect(screen.getByText('No encontradas')).toBeInTheDocument();
    expect(screen.getByText('Ningún personaje')).toBeInTheDocument();
  });

  it('reiniciar tras perder conserva género, color y modo sin prisa', async () => {
    calm();
    const api = mockApi({
      ...resumed(session()),
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () => json(ending()),
      [`POST /api/game/${BOOK_ID}/sessions`]: () => json(session({ attemptNumber: 2 })),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ir a la izquierda');
    await toReport();
    await click('Reiniciar el juego');
    await screen.findByRole('button', { name: 'Ir a la izquierda' });
    expect(api.called(`POST /api/game/sessions/${SESSION_ID}/choices`)[0]?.body).toEqual({
      choiceId: 'izquierda',
      sceneId: 's01',
    });
    expect(api.called(`POST /api/game/${BOOK_ID}/sessions`)[0]?.body).toEqual(PROFILE);
  });
});

describe('juego: ambiente', () => {
  const image = (name: string) => ({
    url: `https://res.cloudinary.com/demo/image/upload/libro/${name}`,
    alt: '',
    width: 1600,
    height: 900,
  });

  it.each([
    ['death', 'failed', 'gloomy', true],
    ['captured', 'failed', 'gloomy', true],
    ['escape', 'completed', 'bright', false],
  ])('final %s (%s): tinte %s', async (category, kind, mood, orbGone) => {
    calm();
    mockApi(resumed(ending(category, kind)));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await toClosing();
    const layer = document.querySelector('.game-mood');
    expect(layer).toHaveAttribute('data-mood', mood);
    expect(layer).not.toHaveAttribute('data-image');
    expect(document.querySelector('.game-orb-avatar')!.classList.contains('game-orb-gone')).toBe(
      orbGone,
    );
  });

  it('con imágenes en la historia usa la general al jugar', async () => {
    desktop();
    mockApi(resumed(session({ ambience: { general: image('general') } })));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('button', { name: 'Ir a la izquierda' });
    expect(document.querySelector<HTMLElement>('.game-stage')!.style.backgroundImage).toContain(
      'general',
    );
    expect(document.querySelector('.game-mood')).toBeNull();
  });

  it('con imagen del tipo de final la usa en lugar del tinte', async () => {
    calm();
    mockApi(resumed(ending('death', 'failed', {}, { ambience: { mood: image('lugubre') } })));
    renderAt(`/panel/juego/${BOOK_ID}`);
    await toClosing();
    const layer = document.querySelector<HTMLElement>('.game-mood')!;
    expect(layer).toHaveAttribute('data-image');
    expect(layer.style.backgroundImage).toContain('lugubre');
  });
});

describe('juego: decisiones bloqueadas', () => {
  it('se ven deshabilitadas con su aviso, se leen con su explicación y no mandan nada', async () => {
    desktop();
    const api = mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({
              choices: [
                { id: 'libre', label: 'Ir al pasillo' },
                {
                  id: 'puerta',
                  label: 'Abrir la puerta',
                  locked: true,
                  lockedHint: 'Necesitas: la tarjeta',
                  hotspot: { x: 10, y: 10, w: 20, h: 20 },
                },
              ],
            }),
          }),
        }),
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () => json(session()),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    const locked = await screen.findByRole('button', { name: /Abrir la puerta/ });
    expect(locked).toHaveAttribute('aria-disabled', 'true');
    expect(locked).toHaveAccessibleDescription('Necesitas: la tarjeta');
    expect(locked).toHaveClass('game-choice-locked');
    await userEvent.click(locked);
    expect(api.called(`POST /api/game/sessions/${SESSION_ID}/choices`)).toHaveLength(0);
    // La zona clicable de una decisión bloqueada no existe (solo queda el botón explicado).
    expect(document.querySelectorAll('.game-hotspot')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Ir al pasillo' }));
    expect(api.called(`POST /api/game/sessions/${SESSION_ID}/choices`)).toHaveLength(1);
  });
});

describe('juego: cuenta regresiva', () => {
  const timed = (deadlineInMs: number) =>
    session({
      scene: scene({ timerSeconds: 5 }),
      timer: {
        seconds: 5,
        deadlineAt: new Date(Date.now() + deadlineInMs).toISOString(),
        serverNow: new Date().toISOString(),
      },
    });

  it('se anuncia una sola vez, con la barra decorativa, y al agotarse pide la resolución al servidor', async () => {
    calm();
    const api = mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: timed(300) }),
      [`POST /api/game/sessions/${SESSION_ID}/timeout`]: () =>
        json(
          session({
            scene: scene({ id: 's02', text: '[PLACEHOLDER] Otra escena.' }),
            resolution: { timedOut: true, choiceLabel: 'Ir a la izquierda' },
          }),
        ),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    const timer = await screen.findByTestId('game-timer');
    expect(await screen.findByText(/Tienes \d+ segundos? para decidir/)).toBeInTheDocument();
    expect(timer.querySelector('[aria-hidden="true"]')).not.toBeNull();
    await waitFor(
      () => expect(api.called(`POST /api/game/sessions/${SESSION_ID}/timeout`)).toHaveLength(1),
      { timeout: 3000 },
    );
    // Se dice qué eligió el servidor.
    expect(
      await screen.findByText(/Se acabó el tiempo\. Se eligió: «Ir a la izquierda»/),
    ).toBeVisible();
  });

  it('si el servidor aún no da por vencido el tiempo (409), reintenta enseguida', async () => {
    calm();
    let calls = 0;
    const api = mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: timed(100) }),
      [`POST /api/game/sessions/${SESSION_ID}/timeout`]: () => {
        calls += 1;
        return calls === 1
          ? apiError('CONFLICT', 'Todavía no se acaba el tiempo de esta decisión', 409)
          : json(session({ resolution: { timedOut: true, choiceLabel: 'x' } }));
      },
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await waitFor(
      () => expect(api.called(`POST /api/game/sessions/${SESSION_ID}/timeout`)).toHaveLength(2),
      { timeout: 4000 },
    );
  });
});

describe('juego: decidir al filo del tiempo', () => {
  it('el aviso de tiempo se abandona si la decisión avanzó: la escena siguiente queda libre y sin error', async () => {
    calm();
    const next = session({ scene: scene({ id: 's02', text: '[PLACEHOLDER] Otra escena.' }) });
    const api = mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({ timerSeconds: 5 }),
            timer: {
              seconds: 5,
              deadlineAt: new Date(Date.now() + 300).toISOString(),
              serverNow: new Date().toISOString(),
            },
          }),
        }),
      // La decisión sale antes del vencimiento y su respuesta llega después.
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () =>
        new Promise<Response>((resolve) => window.setTimeout(() => resolve(json(next)), 600)),
      [`POST /api/game/sessions/${SESSION_ID}/timeout`]: () =>
        apiError('CONFLICT', 'Todavía no se acaba el tiempo de esta decisión', 409),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Ir a la izquierda' }));
    await screen.findAllByText('[PLACEHOLDER] Otra escena.', {}, { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'Ir a la izquierda' })).toBeEnabled();
    const asked = api.called(`POST /api/game/sessions/${SESSION_ID}/timeout`).length;
    // Más de lo que duraban todos los reintentos.
    await new Promise((resolve) => window.setTimeout(resolve, 3600));
    expect(api.called(`POST /api/game/sessions/${SESSION_ID}/timeout`)).toHaveLength(asked);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Ir a la izquierda' })).toBeEnabled();
  }, 10_000);
});

describe('juego: pestaña atrasada', () => {
  const GET = `GET /api/game/sessions/${SESSION_ID}`;
  const armed = () =>
    session({
      scene: scene({ timerSeconds: 5 }),
      timer: {
        seconds: 5,
        serverNow: new Date().toISOString(),
        deadlineAt: new Date(Date.now() + 5000).toISOString(),
      },
    });
  const waiting = () =>
    session({ scene: scene({ timerSeconds: 5 }), pendingTimer: { seconds: 5 } });
  const stale = () =>
    apiError('CONFLICT', 'El reloj de esta decisión aún no empieza: abre las opciones', 409);

  it('si elegir da 409, pide la partida actual y la muestra: no se queda trabada', async () => {
    calm();
    const api = mockApi({
      ...resumed(armed()),
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: stale,
      [GET]: () => json(waiting()),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await click('Ir a la izquierda');
    expect(await screen.findByRole('button', { name: 'Ver las opciones' })).toBeInTheDocument();
    expect(api.called(GET)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Ir a la izquierda' })).toBeNull();
  });

  it('si el «se acabó el tiempo» sigue dando 409, termina pidiendo la partida actual', async () => {
    calm();
    const api = mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({ timerSeconds: 5 }),
            timer: {
              seconds: 5,
              serverNow: new Date().toISOString(),
              deadlineAt: new Date(Date.now() + 100).toISOString(),
            },
          }),
        }),
      [`POST /api/game/sessions/${SESSION_ID}/timeout`]: stale,
      [GET]: () => json(waiting()),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(
      await screen.findByRole('button', { name: 'Ver las opciones' }, { timeout: 6000 }),
    ).toBeInTheDocument();
    expect(api.called(GET)).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  }, 10_000);
});

describe('juego: avisos de error', () => {
  it('un aviso anterior desaparece cuando la partida vuelve a avanzar', async () => {
    calm();
    mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({ timerSeconds: 5 }),
            timer: {
              seconds: 5,
              deadlineAt: new Date(Date.now() + 100).toISOString(),
              serverNow: new Date().toISOString(),
            },
          }),
        }),
      [`POST /api/game/sessions/${SESSION_ID}/timeout`]: () =>
        apiError('INTERNAL', '[PLACEHOLDER] Falló', 500),
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () => json(session()),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('alert', {}, { timeout: 3000 });
    await userEvent.click(screen.getByRole('button', { name: 'Ir a la izquierda' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('juego: reloj ya en marcha', () => {
  it('las opciones aparecen cuando arranca el reloj del servidor (p. ej. tras los sonidos)', async () => {
    calm();
    const serverNow = new Date();
    mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({ timerSeconds: 5 }),
            timer: {
              seconds: 5,
              // Quedan 5 s de reloj más 1,5 s de lectura y espera.
              deadlineAt: new Date(serverNow.getTime() + 6500).toISOString(),
              serverNow: serverNow.toISOString(),
            },
          }),
        }),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    const timer = await screen.findByTestId('game-timer');
    // La barra espera oculta, pero la región que anunciará los segundos ya está presente.
    expect(timer.querySelector('.game-timer-track')).not.toBeVisible();
    expect(within(timer).getByRole('status')).toHaveTextContent('');
    expect(screen.queryByRole('button', { name: 'Ir a la izquierda' })).toBeNull();
    expect(screen.queryByText(/segundos para decidir/)).toBeNull();
    expect(document.querySelectorAll('.game-hotspot')).toHaveLength(0);
    expect(
      await screen.findByRole('button', { name: 'Ir a la izquierda' }, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(timer.querySelector('.game-timer-track')).toBeVisible();
    expect(screen.getByText(/Tienes 5 segundos para decidir/)).toBeInTheDocument();
  });

  it('la espera cuenta desde que llegó la respuesta, no desde que se pinta la escena (aviso de pantalla)', async () => {
    media(
      (query) => query.includes('max-width: 1023px') || query.includes('prefers-reduced-motion'),
    );
    const serverNow = new Date();
    mockApi({
      'GET /api/site': () => json(SITE),
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({ timerSeconds: 5 }),
            timer: {
              seconds: 5,
              deadlineAt: new Date(serverNow.getTime() + 5900).toISOString(),
              serverNow: serverNow.toISOString(),
            },
          }),
        }),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    const go = await screen.findByRole('button', { name: 'Continuar de todos modos' });
    // La persona se queda en el aviso más que la espera (0,9 s).
    await new Promise((resolve) => window.setTimeout(resolve, 1100));
    await userEvent.click(go);
    expect(
      await screen.findByRole('button', { name: 'Ir a la izquierda' }, { timeout: 400 }),
    ).toBeInTheDocument();
  });

  it('el reloj descuenta lo que la persona pasó en el aviso de pantalla', async () => {
    media(
      (query) => query.includes('max-width: 1023px') || query.includes('prefers-reduced-motion'),
    );
    const serverNow = new Date();
    const api = mockApi({
      'GET /api/site': () => json(SITE),
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json({
          session: session({
            scene: scene({ timerSeconds: 1 }),
            timer: {
              seconds: 1,
              deadlineAt: new Date(serverNow.getTime() + 1500).toISOString(),
              serverNow: serverNow.toISOString(),
            },
          }),
        }),
      [`POST /api/game/sessions/${SESSION_ID}/timeout`]: () => json(session()),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    const go = await screen.findByRole('button', { name: 'Continuar de todos modos' });
    await new Promise((resolve) => window.setTimeout(resolve, 1100));
    await userEvent.click(go);
    // Quedaban 0,4 s, no 1,5 s.
    await waitFor(
      () => expect(api.called(`POST /api/game/sessions/${SESSION_ID}/timeout`)).toHaveLength(1),
      { timeout: 900 },
    );
  });

  it('sin temporizador (o sin límite de tiempo) las opciones salen de inmediato', async () => {
    calm();
    mockApi({ [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: session() }) });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByRole('button', { name: 'Ir a la izquierda' })).toBeInTheDocument();
    expect(screen.queryByTestId('game-timer')).toBeNull();
  });
});

describe('juego: avisos de pantalla', () => {
  it('en pantalla chica avisa que se ve mejor en computadora, con el nombre de la autora, y no bloquea', async () => {
    media((query) => query.includes('max-width: 1023px'));
    mockApi({ ...noSession, 'GET /api/site': () => json(SITE) });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(
      await screen.findByText(
        /El juego se ve mejor en computadora\. Autora de prueba prefiere que se juegue así, pero si quieres, puedes continuar\./,
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar de todos modos' }));
    expect(await screen.findByText('[PLACEHOLDER] Bienvenida.')).toBeVisible();
  });

  it('sin nombre de la autora usa el marcador de posición', async () => {
    media((query) => query.includes('max-width: 1023px'));
    mockApi({
      ...noSession,
      'GET /api/site': () => json({ ...SITE, author: { bioHtml: '' } }),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(
      await screen.findByText(/\[PLACEHOLDER\] Nombre de la autora prefiere/),
    ).toBeInTheDocument();
  });

  it('en un teléfono en vertical pide girarlo, sin bloquear ni usar la API de orientación', async () => {
    media(
      (query) => query.includes('orientation: portrait') || query.includes('max-width: 1023px'),
    );
    mockApi({ ...noSession, 'GET /api/site': () => json(SITE) });
    renderAt(`/panel/juego/${BOOK_ID}`);
    expect(await screen.findByRole('heading', { name: 'Gira tu teléfono' })).toBeVisible();
    expect(screen.queryByText(/Mejor en computadora/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar de todos modos' }));
    expect(await screen.findByText('[PLACEHOLDER] Bienvenida.')).toBeVisible();
  });

  it('en escritorio no sale ningún aviso', async () => {
    desktop();
    mockApi(noSession);
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByText('[PLACEHOLDER] Bienvenida.');
    expect(screen.queryByRole('region', { name: 'Aviso sobre tu pantalla' })).toBeNull();
  });
});
