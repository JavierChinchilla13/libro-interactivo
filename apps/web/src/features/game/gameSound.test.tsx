import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, BOOK_ID, json, mockApi, renderAt } from '../../test/mockApi';

/** Motor de audio falso: anota qué empieza y qué se corta. Solo suena después de un gesto. */
const audio = vi.hoisted(() => ({ log: [] as string[], unlocked: false }));
vi.mock('./audio/webAudioEngine', () => ({
  createWebAudioEngine: () => ({
    unlock: () => {
      audio.unlocked = true;
    },
    start: (request: { kind: string; tone?: number }, src: string | undefined) => {
      if (!audio.unlocked) return null;
      const name = request.kind === 'choice' ? `choice-${request.tone}` : request.kind;
      audio.log.push(`+${name}${src ? ` ${src}` : ''}`);
      return { stop: () => audio.log.push(`-${name}`) };
    },
    close: () => undefined,
  }),
}));

// Antes de cada prueba (la anterior aún se desmonta después de su `afterEach`).
beforeEach(() => {
  audio.log.length = 0;
  audio.unlocked = false;
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => vi.unstubAllGlobals());

const SESSION_ID = '670000000000000000000050';
const media = (on: (query: string) => boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: on(query),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
const desktop = () => media(() => false);
const calm = () => media((query) => query.includes('prefers-reduced-motion'));

const scene = (over: Record<string, unknown> = {}) => ({
  id: 's01',
  background: { type: 'color', color: '#1a1a2e' },
  layers: [],
  text: '[PLACEHOLDER] Todo está oscuro.',
  choices: [
    { id: 'a', label: 'Primera' },
    { id: 'b', label: 'Segunda' },
  ],
  ...over,
});
const session = (over: Record<string, unknown> = {}) => ({
  sessionId: SESSION_ID,
  bookId: BOOK_ID,
  title: '[PLACEHOLDER] Juego',
  status: 'in_progress',
  attemptNumber: 1,
  isTest: false,
  scene: scene(),
  profile: { gender: 'neutro', orbColor: 'azul', noTimeLimit: false },
  ...over,
});
const timerIn = (waitMs: number, seconds = 5) => {
  const now = Date.now();
  return {
    seconds,
    serverNow: new Date(now).toISOString(),
    deadlineAt: new Date(now + waitMs + seconds * 1000).toISOString(),
  };
};
const ending = (category: 'death' | 'captured' | 'escape') => {
  const kind = category === 'escape' ? 'completed' : 'failed';
  return session({
    status: kind,
    scene: scene({
      choices: [],
      ending: { key: 'fin', kind, category, title: '[PLACEHOLDER] Fin', text: 'x' },
    }),
  });
};

/** Pantalla de una partida en curso y un primer gesto (sin él el navegador no deja sonar). */
async function resume(data: unknown, extra: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: data }),
    ...extra,
  });
  renderAt(`/panel/juego/${BOOK_ID}`);
  await screen.findByRole('region', { name: 'Texto de la escena' });
  await userEvent.click(document.body);
  return api;
}
const starts = () => audio.log.filter((entry) => entry.startsWith('+'));

describe('sonido: momentos', () => {
  it('suena el teclado mientras se escribe y se corta al terminar', async () => {
    desktop();
    await resume(session({ scene: scene({ text: 'palabra '.repeat(30) }) }));
    expect(starts()).toEqual(['+typing']);
    await waitFor(() => expect(audio.log.at(-1)).toBe('-typing'), { timeout: 4000 });
  });

  it('sin un gesto de la persona no suena nada', async () => {
    desktop();
    mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: session() }),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await screen.findByRole('button', { name: 'Primera' });
    expect(audio.log).toEqual([]);
  });

  it('el reloj suena solo mientras corre y se corta al elegir; el archivo de la historia manda', async () => {
    calm();
    await resume(
      session({
        scene: scene({ timerSeconds: 5 }),
        timer: timerIn(600),
        sounds: { timer: '/sounds/reloj.mp3' },
      }),
      { [`POST /api/game/sessions/${SESSION_ID}/choices`]: () => json(session()) },
    );
    expect(starts()).toEqual([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Primera' }));
    expect(starts()).toEqual(['+timer /sounds/reloj.mp3']);
    await waitFor(() => expect(audio.log).toContain('-timer'));
  });

  it('al reanudar con el reloj ya en marcha el texto sale entero y solo suena el reloj', async () => {
    desktop();
    await resume(
      session({
        scene: scene({ timerSeconds: 30, text: 'palabra '.repeat(20) }),
        timer: timerIn(0, 30),
      }),
    );
    // Nada se reescribe mientras el tiempo corre.
    expect(document.querySelector('.game-caret')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mostrar todo' })).toBeNull();
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(audio.log).toEqual(['+timer']);
  });

  it('si el envío de la decisión falla, el reloj sigue sonando', async () => {
    calm();
    await resume(session({ scene: scene({ timerSeconds: 30 }), timer: timerIn(0, 30) }), {
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () =>
        apiError('INTERNAL', '[PLACEHOLDER] Falló', 500),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Primera' }));
    await screen.findByRole('alert');
    expect(audio.log).toEqual(['+timer']);
  });

  it.each([
    ['death', '+error'],
    ['captured', '+error'],
    ['escape', '+escape'],
  ] as const)('el final %s suena una vez (%s)', async (category, expected) => {
    calm();
    await resume(session(), {
      [`POST /api/game/sessions/${SESSION_ID}/choices`]: () => json(ending(category)),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Primera' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Seguir leyendo' }));
    await screen.findByRole('heading', { name: '[PLACEHOLDER] Fin' });
    expect(starts()).toEqual([expected]);
  });
});

describe('sonido: decisión por sonido', () => {
  const heard = (durationMs: number) =>
    scene({
      timerSeconds: 5,
      choices: [
        { id: '3', label: '[PLACEHOLDER] Goteo', sound: { subtitle: 'Gotas', durationMs } },
        { id: '1', label: '[PLACEHOLDER] Zumbido', sound: { subtitle: 'Zumba', durationMs } },
        { id: '2', label: '[PLACEHOLDER] Pisadas', sound: { subtitle: 'Pasos', durationMs } },
      ],
    });

  it('suenan seguidos con su número y subtítulo; las opciones y el reloj salen al terminar el último', async () => {
    calm();
    // Ya hubo un gesto antes de llegar: el orden no depende de lo que tarde el clic de la prueba.
    audio.unlocked = true;
    const data = session({ scene: heard(600) });
    await resume({ ...data, timer: timerIn(2600) });
    const list = screen.getByRole('list', { name: 'Sonidos' });
    expect(screen.queryByRole('button', { name: /Goteo/ })).toBeNull();
    await waitFor(() => expect(list).toHaveTextContent('Sonido 1: Gotas'), { timeout: 3000 });
    // El orden de los sonidos es el de las opciones que mandó el servidor.
    const buttons = await screen.findAllByRole(
      'button',
      { name: /^\d\.\s*\[PLACEHOLDER\]/ },
      { timeout: 5000 },
    );
    expect(buttons.map((button) => button.textContent)).toEqual([
      '1. [PLACEHOLDER] Goteo',
      '2. [PLACEHOLDER] Zumbido',
      '3. [PLACEHOLDER] Pisadas',
    ]);
    expect(screen.queryByRole('list', { name: 'Sonidos' })).toBeNull();
    expect(audio.log).toEqual([
      '+choice-2',
      '-choice-2',
      '+choice-0',
      '-choice-0',
      '+choice-1',
      '-choice-1',
      '+timer',
    ]);
  }, 10_000);

  it('al recargar con las opciones ya a la vista no repite la secuencia: solo suena el reloj', async () => {
    calm();
    audio.unlocked = true;
    await resume(session({ scene: heard(250), timer: timerIn(0) }));
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    expect(screen.getByRole('button', { name: /Goteo/ })).toBeInTheDocument();
    expect(audio.log).toEqual(['+timer']);
  });

  it('al recargar a mitad de la secuencia suena solo lo que faltaba', async () => {
    calm();
    audio.unlocked = true;
    // Faltan 0,6 s para las opciones: los dos primeros sonidos ya pasaron.
    await resume(session({ scene: heard(1000), timer: timerIn(600) }));
    await waitFor(() => expect(audio.log.at(-1)).toBe('+timer'), { timeout: 3000 });
    expect(audio.log).toEqual(['+choice-1', '-choice-1', '+timer']);
  });

  it('sin límite de tiempo los sonidos esperan a que se pidan, tras leer, y se juega en silencio', async () => {
    calm();
    window.localStorage.setItem('libro_game_muted', '1');
    await resume(session({ scene: heard(100) }));
    expect(screen.queryByRole('button', { name: /Goteo/ })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Sonidos' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ver las opciones' }));
    const list = screen.getByRole('list', { name: 'Sonidos' });
    expect(within(list).queryAllByRole('listitem').length).toBeLessThanOrEqual(1);
    await waitFor(() => expect(list).toHaveTextContent('Sonido 3: Pasos'), { timeout: 5000 });
    expect(
      await screen.findByRole(
        'button',
        { name: /3\.\s*\[PLACEHOLDER\] Pisadas/ },
        { timeout: 2000 },
      ),
    ).toBeInTheDocument();
    expect(audio.log).toEqual([]);
  }, 10_000);
});

describe('sonido: silencio', () => {
  it('el botón silencia, se recuerda en el navegador y al quitarlo vuelve el sonido que tocaba', async () => {
    calm();
    await resume(session({ scene: scene({ timerSeconds: 30 }), timer: timerIn(0, 30) }));
    const mute = screen.getByRole('button', { name: 'Silenciar sonidos' });
    expect(mute).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(mute);
    expect(mute).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('libro_game_muted')).toBe('1');
    expect(audio.log.at(-1)).toBe('-timer');
    await userEvent.click(mute);
    expect(window.localStorage.getItem('libro_game_muted')).toBe('0');
    expect(audio.log.at(-1)).toBe('+timer');
  });

  it('con la pestaña oculta se calla y al volver retoma el reloj', async () => {
    calm();
    await resume(session({ scene: scene({ timerSeconds: 30 }), timer: timerIn(0, 30) }));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    expect(audio.log).toEqual(['+timer', '-timer']);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    expect(audio.log).toEqual(['+timer', '-timer', '+timer']);
    hidden.mockRestore();
  });

  it('quien lo dejó en silencio entra en silencio', async () => {
    calm();
    window.localStorage.setItem('libro_game_muted', '1');
    await resume(session({ scene: scene({ timerSeconds: 30 }), timer: timerIn(0, 30) }));
    expect(screen.getByRole('button', { name: 'Silenciar sonidos' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(audio.log).toEqual([]);
  });
});
