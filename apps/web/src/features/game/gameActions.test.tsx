import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOK_ID, json, mockApi, renderAt } from '../../test/mockApi';
import { createMusicPlayer, MUSIC_VOLUME, type MusicElement } from './audio/musicPlayer';

/** Menú del juego, reinicio, punto de control, aviso de escena y música. Todo el texto es inventado. */
const SESSION_ID = '670000000000000000000050';
const NEW_ID = '670000000000000000000051';
const MUSIC = 'https://res.cloudinary.com/demo/video/upload/libro/musica.mp3';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  // «Reducir movimiento»: el texto sale completo.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => vi.unstubAllGlobals());

const scene = (over: Record<string, unknown> = {}) => ({
  id: 's01',
  background: { type: 'color', color: '#1a1a2e' },
  layers: [],
  text: '[PLACEHOLDER] Todo está oscuro.',
  choices: [{ id: 'a', label: 'Avanzar' }],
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
  profile: { gender: 'viajera', orbColor: 'verde', noTimeLimit: true },
  ...over,
});
const ending = (category: 'death' | 'escape', over: Record<string, unknown> = {}) => {
  const kind = category === 'escape' ? 'completed' : 'failed';
  return session({
    status: kind,
    scene: scene({
      choices: [],
      ending: { key: 'fin', kind, category, title: '[PLACEHOLDER] Fin', text: 'x' },
    }),
    ...over,
  });
};
const intro = { title: '[PLACEHOLDER] Juego', welcome: '[PLACEHOLDER] Bienvenida.' };

/** La partida ya está en pantalla (la pantalla de carga no tiene título). */
const loaded = () => screen.findByRole('heading', { level: 1 });
const open = async (data: unknown, extra: Parameters<typeof mockApi>[0] = {}) => {
  const api = mockApi({
    [`GET /api/game/${BOOK_ID}/sessions/current`]: () => json({ session: data }),
    ...extra,
  });
  renderAt(`/panel/juego/${BOOK_ID}`);
  await loaded();
  return api;
};
const click = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }));
const ABANDON = `POST /api/game/sessions/${SESSION_ID}/abandon`;
const START = `POST /api/game/${BOOK_ID}/sessions`;
const RESTORE = `POST /api/game/sessions/${SESSION_ID}/checkpoint-restore`;

describe('menú del juego', () => {
  it('reiniciar pide confirmación; cancelar no toca la partida', async () => {
    const api = await open(session());
    await click('Menú del juego');
    const menu = screen.getByRole('dialog', { name: 'Menú del juego' });
    await userEvent.click(within(menu).getByRole('button', { name: 'Reiniciar el juego' }));
    const confirm = screen.getByRole('dialog', { name: '¿Reiniciar el juego?' });
    expect(within(confirm).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('dialog', { name: 'Menú del juego' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Menú del juego' })).toHaveFocus();
    expect(api.called(ABANDON)).toHaveLength(0);
  });

  it('al confirmar cierra la partida y empieza otra con el mismo perfil', async () => {
    const api = await open(session(), {
      [ABANDON]: () => json({ sessionId: SESSION_ID, status: 'abandoned' }),
      [START]: () =>
        json(session({ sessionId: NEW_ID, scene: scene({ text: '[PLACEHOLDER] De nuevo.' }) })),
    });
    await click('Menú del juego');
    await click('Reiniciar el juego');
    await click('Sí, reiniciar');
    expect(await screen.findAllByText('[PLACEHOLDER] De nuevo.')).not.toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.called(ABANDON)).toHaveLength(1);
    expect(api.called(START)[0]?.body).toEqual({
      gender: 'viajera',
      orbColor: 'verde',
      noTimeLimit: true,
    });
  });

  it('si la nueva no llega a abrirse, vuelve a preguntar qué hay y muestra la bienvenida', async () => {
    let closed = false;
    mockApi({
      [`GET /api/game/${BOOK_ID}/sessions/current`]: () =>
        json(closed ? { session: null, intro } : { session: session() }),
      [ABANDON]: () => {
        closed = true;
        return json({ sessionId: SESSION_ID, status: 'abandoned' });
      },
      [START]: () => json({ error: { code: 'INTERNAL', message: 'Algo falló' } }, 500),
    });
    renderAt(`/panel/juego/${BOOK_ID}`);
    await loaded();
    await click('Menú del juego');
    await click('Reiniciar el juego');
    await click('Sí, reiniciar');
    expect(await screen.findByText('[PLACEHOLDER] Bienvenida.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('en una pantalla de final el menú no ofrece reiniciar', async () => {
    await open(ending('death'));
    await click('Menú del juego');
    const menu = screen.getByRole('dialog');
    expect(within(menu).queryByRole('button', { name: 'Reiniciar el juego' })).toBeNull();
  });

  it('la música solo tiene control si la historia trae archivo, y se recuerda apagada', async () => {
    await open(session());
    await click('Menú del juego');
    expect(screen.getByRole('switch', { name: 'Sonidos' })).toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Música' })).toBeNull();
  });

  it('con archivo, ofrece apagar la música', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    await open(session({ sounds: { music: MUSIC } }));
    await click('Menú del juego');
    await waitFor(() => expect(play).toHaveBeenCalled());
    const music = screen.getByRole('switch', { name: 'Música' });
    expect(music).toBeChecked();
    await userEvent.click(music);
    expect(music).not.toBeChecked();
    expect(window.localStorage.getItem('libro_game_music_muted')).toBe('1');
    vi.restoreAllMocks();
  });
});

describe('punto de control', () => {
  it('tras perder, «Volver al último punto de control» abre la partida que da el servidor', async () => {
    const api = await open(ending('death', { checkpointAvailable: true }), {
      [RESTORE]: () =>
        json(session({ sessionId: NEW_ID, scene: scene({ text: '[PLACEHOLDER] Otra vez.' }) })),
    });
    await click('Seguir leyendo');
    expect(screen.getByRole('button', { name: 'Reiniciar el juego' })).toBeInTheDocument();
    await click('Volver al último punto de control');
    expect(await screen.findAllByText('[PLACEHOLDER] Otra vez.')).not.toHaveLength(0);
    expect(api.called(RESTORE)).toHaveLength(1);
  });

  it('el doble clic en «Volver» manda una sola petición', async () => {
    const api = await open(ending('death', { checkpointAvailable: true }), {
      [RESTORE]: async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return json(session({ sessionId: NEW_ID }));
      },
    });
    await click('Seguir leyendo');
    const back = await screen.findByRole('button', { name: 'Volver al último punto de control' });
    await userEvent.dblClick(back);
    await screen.findAllByText('[PLACEHOLDER] Todo está oscuro.');
    expect(api.called(RESTORE)).toHaveLength(1);
  });

  it('reiniciar desde un final empieza otra partida con el mismo perfil', async () => {
    const api = await open(ending('death'), {
      [START]: () =>
        json(session({ sessionId: NEW_ID, scene: scene({ text: '[PLACEHOLDER] De cero.' }) })),
    });
    await click('Seguir leyendo');
    await click('Reiniciar el juego');
    expect(await screen.findAllByText('[PLACEHOLDER] De cero.')).not.toHaveLength(0);
    // Ya terminó: no hay nada que abandonar, solo se empieza otra.
    expect(api.called(ABANDON)).toHaveLength(0);
    expect(api.called(START)[0]?.body).toEqual({
      gender: 'viajera',
      orbColor: 'verde',
      noTimeLimit: true,
    });
  });

  it('sin punto de control solo ofrece reiniciar', async () => {
    await open(ending('death'));
    await click('Seguir leyendo');
    expect(screen.getByRole('button', { name: 'Reiniciar el juego' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /punto de control/ })).toBeNull();
  });

  it('en una salida no se ofrece ninguno de los dos', async () => {
    await open(ending('escape', { checkpointAvailable: true }));
    await click('Seguir leyendo');
    expect(screen.queryByRole('button', { name: /punto de control/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reiniciar el juego' })).toBeNull();
  });
});

describe('aviso al llegar a un punto de control', () => {
  const CHOOSE = `POST /api/game/sessions/${SESSION_ID}/choices`;
  const READY = `POST /api/game/sessions/${SESSION_ID}/ready`;
  const reached = (over: Record<string, unknown> = {}) =>
    session({
      checkpointReached: true,
      scene: scene({ id: 's02', text: '[PLACEHOLDER] Llegaste.' }),
      ...over,
    });
  const toast = () => screen.queryByTestId('game-checkpoint');

  it('sale cuando el servidor lo indica en la respuesta de la decisión y lo anuncia sin interrumpir', async () => {
    await open(session(), { [CHOOSE]: () => json(reached()) });
    expect(toast()).toBeNull();
    await click('Avanzar');
    await waitFor(() => expect(toast()).toBeInTheDocument());
    expect(toast()).toHaveTextContent('Llegaste a un punto de control');
    // Lo visible es decorativo: el lector de pantalla lo oye por una región en vivo educada.
    expect(toast()).toHaveAttribute('aria-hidden', 'true');
    const live = screen.getByRole('status');
    expect(live).toHaveAttribute('aria-live', 'polite');
    await waitFor(() => expect(live).toHaveTextContent('Llegaste a un punto de control'));
    // Vive en la barra de arriba, no sobre el texto ni las decisiones.
    expect(toast()?.closest('.game-bar')).not.toBeNull();
  });

  it('no sale al abrir o recargar una partida, ni en una escena sin punto', async () => {
    await open(session());
    expect(toast()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('con el reloj de la decisión: seguir leyendo no lo quita ni toca el reloj', async () => {
    const waiting = reached({ pendingTimer: { seconds: 10 } });
    const api = await open(session(), {
      [CHOOSE]: () => json(waiting),
      // «Ya leí»: misma escena, ahora con el reloj en marcha y sin el dato transitorio.
      [READY]: () =>
        json({
          ...waiting,
          checkpointReached: undefined,
          pendingTimer: undefined,
          timer: {
            seconds: 10,
            serverNow: new Date().toISOString(),
            deadlineAt: new Date(Date.now() + 10_000).toISOString(),
          },
        }),
    });
    await click('Avanzar');
    await waitFor(() => expect(toast()).toBeInTheDocument());
    await click('Ver las opciones');
    await waitFor(() => expect(api.called(READY)).toHaveLength(1));
    expect(toast()).toBeInTheDocument();
    // El aviso no manda nada al servidor por su cuenta.
    expect(api.called(READY)).toHaveLength(1);
  });

  it('se quita con un toque', async () => {
    await open(session(), { [CHOOSE]: () => json(reached()) });
    await click('Avanzar');
    const shown = await screen.findByTestId('game-checkpoint');
    fireEvent.pointerDown(shown);
    expect(toast()).toBeNull();
  });

  it('se va solo a los 3 segundos', async () => {
    await open(session(), { [CHOOSE]: () => json(reached()) });
    await click('Avanzar');
    await screen.findByTestId('game-checkpoint');
    await waitFor(() => expect(toast()).toBeNull(), { timeout: 4500 });
  });

  it('no se mezcla con el aviso de la escena: este va primero y el otro llega al aceptarlo', async () => {
    const warned = reached({
      scene: scene({
        id: 's02',
        notice: { text: '[PLACEHOLDER] Cuidado.', buttonLabel: 'Entendido' },
      }),
    });
    await open(session(), { [CHOOSE]: () => json(warned) });
    await click('Avanzar');
    await screen.findByText('[PLACEHOLDER] Cuidado.');
    expect(toast()).toBeNull();
    await click('Entendido');
    await waitFor(() => expect(toast()).toBeInTheDocument());
  });

  it('volver al punto de control no lo vuelve a mostrar', async () => {
    await open(ending('death', { checkpointAvailable: true }), {
      [RESTORE]: () => json(session({ sessionId: NEW_ID })),
    });
    await click('Seguir leyendo');
    await click('Volver al último punto de control');
    await screen.findAllByText('[PLACEHOLDER] Todo está oscuro.');
    expect(toast()).toBeNull();
  });

  it('en el modo prueba del equipo también sale', async () => {
    await open(session({ isTest: true }), { [CHOOSE]: () => json(reached({ isTest: true })) });
    await click('Avanzar');
    await waitFor(() => expect(toast()).toBeInTheDocument());
  });
});

describe('aviso de una escena', () => {
  const warned = session({
    scene: scene({
      notice: { text: '[PLACEHOLDER] Cuidado.', buttonLabel: 'Entendido' },
    }),
  });

  it('va antes que el texto, con el ambiente lúgubre, y al aceptarlo se lee la escena', async () => {
    await open(warned);
    expect(await screen.findByText('[PLACEHOLDER] Cuidado.')).toBeInTheDocument();
    expect(screen.queryByText('[PLACEHOLDER] Todo está oscuro.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Avanzar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Entendido' })).toHaveFocus();
    expect(document.querySelector('main')).toHaveAttribute('data-mood', 'gloomy');
    await click('Entendido');
    expect(screen.getByRole('region', { name: 'Texto de la escena' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Avanzar' })).toBeInTheDocument();
  });

  it('con el reloj ya en marcha (al recargar) no se repite', async () => {
    const now = Date.now();
    await open({
      ...warned,
      timer: {
        seconds: 10,
        serverNow: new Date(now).toISOString(),
        deadlineAt: new Date(now + 10_000).toISOString(),
      },
    });
    await screen.findByRole('region', { name: 'Texto de la escena' });
    expect(screen.queryByText('[PLACEHOLDER] Cuidado.')).toBeNull();
  });
});

describe('canal de música', () => {
  const fake = () => {
    const element = {
      paused: true,
      loop: false,
      volume: 1,
      preload: 'auto' as HTMLAudioElement['preload'],
      play: vi.fn(async () => {
        element.paused = false;
      }),
      pause: vi.fn(() => {
        element.paused = true;
      }),
      removeAttribute: vi.fn(),
    };
    return element;
  };

  it('no crea ni descarga nada hasta que puede sonar: archivo, gesto y sin silenciar', () => {
    const element = fake();
    const create = vi.fn(() => element as MusicElement);
    const player = createMusicPlayer(create, true);
    player.setSource(MUSIC);
    player.unlock();
    expect(create).not.toHaveBeenCalled();
    player.setMuted(false);
    expect(create).toHaveBeenCalledWith(MUSIC);
    expect(element).toMatchObject({ loop: true, volume: MUSIC_VOLUME, preload: 'none' });
    expect(element.paused).toBe(false);
  });

  it('se pausa con la pestaña oculta y sigue al volver, sin crear otro', () => {
    const element = fake();
    const create = vi.fn(() => element as MusicElement);
    const player = createMusicPlayer(create, false);
    player.unlock();
    player.setSource(MUSIC);
    player.setHidden(true);
    expect(element.paused).toBe(true);
    player.setHidden(false);
    expect(element.paused).toBe(false);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('al cambiar o soltar el archivo, deja de sonar', () => {
    const element = fake();
    const player = createMusicPlayer(() => element as MusicElement, false);
    player.unlock();
    player.setSource(MUSIC);
    player.dispose();
    expect(element.paused).toBe(true);
    expect(element.removeAttribute).toHaveBeenCalledWith('src');
  });
});
