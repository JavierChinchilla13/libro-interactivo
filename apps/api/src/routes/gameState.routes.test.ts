import { apiErrorSchema, gameSessionResponseSchema, type GameSessionResponse } from '@libro/shared';
import { ejemploEstadoStory, resolveGenderText } from '@libro/game-core';
import { Types } from 'mongoose';
import type TestAgent from 'supertest/lib/agent.js';
import { describe, expect, it } from 'vitest';
import { Book } from '../models/Book.js';
import { GameSession } from '../models/GameSession.js';
import { User } from '../models/User.js';
import { UserProgress } from '../models/UserProgress.js';
import { TIMEOUT_EARLY_MS, TIMER_NETWORK_TOLERANCE_MS } from '../services/game.service.js';
import { seedGameStory } from '../seed/gameStory.js';
import { createTestHarness, createTestClock } from '../test-utils/app.js';
import { createUser, loginAgent } from '../test-utils/auth.js';
import { useTestDb } from '../test-utils/db.js';
import { chooseInGame as choose, readyInGame as ready } from '../test-utils/game.js';
import { createBook } from '../test-utils/quizFixtures.js';

useTestDb();

const NOW = new Date();

/** Mundo con la historia de ejemplo con estado, un reloj que se adelanta y un azar fijo (siempre la primera opción). */
async function world(env: Record<string, string> = {}) {
  const clock = createTestClock(NOW);
  const harness = createTestHarness({ env, clock, random: () => 0 });
  const admin = await createUser({ email: 'admin@ejemplo.com', role: 'ADMIN' });
  const user = await createUser();
  const book = await createBook();
  const story = await seedGameStory({ bookId: book.id, story: ejemploEstadoStory });
  return { ...harness, clock, admin, user, book, story, agent: await loginAgent(harness.app) };
}

const parse = (body: unknown): GameSessionResponse => gameSessionResponseSchema.parse(body);

const start = async (agent: TestAgent, bookId: string, body?: object) => {
  const res = agent.post(`/api/game/${bookId}/sessions`);
  return parse((await (body ? res.send(body) : res).expect(200)).body);
};
const timeout = (agent: TestAgent, sessionId: string) =>
  agent.post(`/api/game/sessions/${sessionId}/timeout`);
const step = async (agent: TestAgent, sessionId: string, choiceId: string) => {
  const res = await choose(agent, sessionId, choiceId);
  expect(res.status).toBe(200);
  return parse(res.body);
};

/** Arranca el reloj de la escena actual y devuelve la partida con su temporizador. */
const arm = async (agent: TestAgent, sessionId: string) => {
  const res = await ready(agent, sessionId);
  expect(res.status).toBe(200);
  return parse(res.body);
};
/** Empieza una partida y arranca el reloj de la primera decisión (como quien ya la leyó). */
const startTimed = async (agent: TestAgent, bookId: string) =>
  arm(agent, (await start(agent, bookId, SPAN)).sessionId);

const SPAN = { gender: 'viajera', orbColor: 'verde', noTimeLimit: false } as const;
const inicio = ejemploEstadoStory.scenes[0]!;

describe('juego v2: perfil al empezar', () => {
  it('guarda el género y el color y resuelve las variantes de género del texto', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    expect(session.profile).toEqual({ gender: 'viajera', orbColor: 'verde', noTimeLimit: false });
    expect(session.scene.text).toBe(resolveGenderText(inicio.text, 'viajera'));
    expect(session.scene.text).toContain('una viajera');
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored).toMatchObject({ gender: 'viajera', orbColor: 'verde', noTimeLimit: false });
  });

  it('sin cuerpo usa los valores por defecto', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id);
    expect(session.profile).toEqual({ gender: 'neutro', orbColor: 'azul', noTimeLimit: false });
  });

  it.each([
    [{ gender: 'otro' }],
    [{ orbColor: 'rojo' }],
    [{ noTimeLimit: 'sí' }],
    [{ gender: 'viajero', userId: '670000000000000000000001' }],
  ])('rechaza un perfil inválido %j con 400 y no crea la partida', async (body) => {
    const { agent, book } = await world();
    const res = await agent.post(`/api/game/${book.id}/sessions`).send(body);
    expect(res.status).toBe(400);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('VALIDATION');
    expect(await GameSession.countDocuments({})).toBe(0);
  });
});

describe('juego v2: decisiones bloqueadas', () => {
  it('se muestran bloqueadas con su aviso y el servidor las rechaza; nada revela destinos ni requisitos', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id, SPAN);
    await step(agent, first.sessionId, 'pasillo'); // 1.ª detección
    const sala = await step(agent, first.sessionId, 'volver');
    expect(sala.scene.id).toBe('sala');
    const locked = sala.scene.choices.find((c) => c.id === 'puerta');
    expect(locked).toMatchObject({
      locked: true,
      lockedHint: '[PLACEHOLDER] Necesitas la tarjeta y que nadie te haya detectado',
    });
    expect(Object.keys(locked ?? {}).sort()).toEqual(['id', 'label', 'locked', 'lockedHint']);
    const refused = await choose(agent, sala.sessionId, 'puerta');
    expect(refused.status).toBe(400);
    expect(apiErrorSchema.parse(refused.body).error.message).toBe(
      'Esa decisión todavía no está disponible',
    );
    const stored = await GameSession.findById(sala.sessionId).lean();
    expect(stored?.currentSceneId).toBe('sala');
    for (const word of [
      'nextSceneId',
      'requires',
      'effects',
      'grantItem',
      'maxDetections',
      'jail',
      'celda',
    ]) {
      expect(JSON.stringify(sala)).not.toContain(word);
    }
  });

  it('una decisión desbloqueada con el objeto y sin detecciones lleva a la salida y termina la partida', async () => {
    const { agent, book, user } = await world();
    const first = await start(agent, book.id, SPAN);
    await step(agent, first.sessionId, 'sala');
    const done = await step(agent, first.sessionId, 'puerta');
    expect(done.status).toBe('completed');
    expect(done.scene.ending).toMatchObject({ category: 'escape', kind: 'completed' });
    const progress = await UserProgress.findOne({ userId: user._id }).lean();
    expect(progress?.completed.map((c) => c.kind)).toContain('game');
  });
});

describe('juego v2: temporizador del servidor', () => {
  it('al servir la escena el reloj queda pendiente: el tiempo no corre hasta que se avisa', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    expect(session.pendingTimer).toEqual({ seconds: inicio.timerSeconds });
    expect(session.timer).toBeUndefined();
    expect(session.scene.timerSeconds).toBe(10);
    clock.advance(10 * 60_000);
    // Esperar, reanudar por cualquier vía o avisar de «tiempo agotado» no resuelve nada.
    expect((await timeout(agent, session.sessionId)).status).toBe(409);
    expect((await start(agent, book.id)).pendingTimer).toEqual({ seconds: 10 });
    const current = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(parse(current.body.session).scene.id).toBe('inicio');
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.deadlineAt).toBeUndefined();
    expect(stored?.path).toHaveLength(0);
  });

  it('el aviso de «ya leí» arranca el reloj: vence a los segundos de la escena, con la hora del servidor', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    clock.advance(45_000);
    const armed = await arm(agent, session.sessionId);
    expect(armed.pendingTimer).toBeUndefined();
    expect(armed.timer).toEqual({
      seconds: 10,
      deadlineAt: new Date(NOW.getTime() + 55_000).toISOString(),
      serverNow: new Date(NOW.getTime() + 45_000).toISOString(),
    });
    // Solo cambia el vencimiento: la escena, sus opciones y su orden son los mismos.
    expect(armed.scene).toEqual(session.scene);
  });

  it('avisar otra vez no mueve el vencimiento, y dos avisos a la vez arrancan un solo reloj', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    const [a, b] = await Promise.all([
      arm(agent, session.sessionId),
      arm(agent, session.sessionId),
    ]);
    expect(a.timer?.deadlineAt).toBe(b.timer?.deadlineAt);
    clock.advance(3_000);
    const again = await arm(agent, session.sessionId);
    expect(again.timer?.deadlineAt).toBe(a.timer?.deadlineAt);
    expect(again.timer?.serverNow).toBe(new Date(NOW.getTime() + 3_000).toISOString());
    const read = parse(
      (await agent.get(`/api/game/sessions/${session.sessionId}`).expect(200)).body,
    );
    expect(read.timer?.deadlineAt).toBe(a.timer?.deadlineAt);
  });

  it('un aviso desde una escena que ya pasó no arranca el reloj de la actual', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'pasillo');
    const res = await ready(agent, session.sessionId, 'inicio');
    expect(res.status).toBe(200);
    const now = parse(res.body);
    expect(now.scene.id).toBe('pasillo');
    expect(now.timer).toBeUndefined();
    expect((await GameSession.findById(session.sessionId).lean())?.deadlineAt).toBeUndefined();
  });

  it('el aviso exige la escena y rechaza campos de más', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    const url = `/api/game/sessions/${session.sessionId}/ready`;
    for (const body of [{}, { sceneId: '' }, { sceneId: 'inicio', seconds: 60 }]) {
      const res = await agent.post(url).send(body);
      expect(res.status).toBe(400);
      expect(apiErrorSchema.parse(res.body).error.code).toBe('VALIDATION');
    }
    expect((await GameSession.findById(session.sessionId).lean())?.deadlineAt).toBeUndefined();
  });

  it('la escena siguiente vuelve a quedar con el reloj pendiente', async () => {
    const { agent, book } = await world();
    const session = await startTimed(agent, book.id);
    const next = await step(agent, session.sessionId, 'pasillo');
    expect(next.timer).toBeUndefined();
    expect(next.pendingTimer).toEqual({ seconds: 5 });
    expect((await GameSession.findById(session.sessionId).lean())?.deadlineAt).toBeUndefined();
  });

  /** La decisión tal cual llega al servidor, sin el aviso de «ya leí» que manda la web antes. */
  const decideNow = (agent: TestAgent, sessionId: string, choiceId: string, sceneId: string) =>
    agent.post(`/api/game/sessions/${sessionId}/choices`).send({ choiceId, sceneId });

  it('con el reloj sin arrancar se rechaza la decisión (409) y no cambia nada; tras el aviso, vale', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    clock.advance(10 * 60_000);
    const refused = await decideNow(agent, session.sessionId, 'sala', 'inicio');
    expect(refused.status).toBe(409);
    expect(apiErrorSchema.parse(refused.body).error).toEqual({
      code: 'CONFLICT',
      message: 'El reloj de esta decisión aún no empieza: abre las opciones antes de elegir',
    });
    expect(refused.body.scene).toBeUndefined();
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored).toMatchObject({ currentSceneId: 'inicio', rev: 0 });
    expect(stored?.path).toHaveLength(0);
    expect(stored?.deadlineAt).toBeUndefined();

    await arm(agent, session.sessionId);
    const ok = await decideNow(agent, session.sessionId, 'sala', 'inicio');
    expect(ok.status).toBe(200);
    expect(parse(ok.body).scene.id).toBe('sala');
  });

  it('la escena siguiente con reloj también exige su propio aviso', async () => {
    const { agent, book } = await world();
    const session = await startTimed(agent, book.id);
    const next = await step(agent, session.sessionId, 'pasillo');
    expect(next.pendingTimer).toBeDefined();
    const refused = await decideNow(agent, session.sessionId, 'volver', 'pasillo');
    expect(refused.status).toBe(409);
    expect((await GameSession.findById(session.sessionId).lean())?.path).toHaveLength(1);
  });

  it('una decisión desconocida con el reloj sin arrancar tampoco avanza', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    expect((await decideNow(agent, session.sessionId, 'no-existe', 'inicio')).status).toBe(409);
  });

  it('un envío atrasado desde otra escena no es un error: devuelve la actual sin aplicarlo', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'pasillo');
    const res = await decideNow(agent, session.sessionId, 'sala', 'inicio');
    expect(res.status).toBe(200);
    expect(parse(res.body).scene.id).toBe('pasillo');
    expect((await GameSession.findById(session.sessionId).lean())?.path).toHaveLength(1);
  });

  it('sin límite de tiempo se decide sin avisar, como siempre', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, { ...SPAN, noTimeLimit: true });
    const res = await decideNow(agent, session.sessionId, 'pasillo', 'inicio');
    expect(res.status).toBe(200);
    expect(parse(res.body).scene.id).toBe('pasillo');
    const next = await decideNow(agent, session.sessionId, 'volver', 'pasillo');
    expect(next.status).toBe(200);
  });

  it('en una escena sin reloj y en la salida de captura se decide sin avisar', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'pasillo');
    await step(agent, session.sessionId, 'seguir');
    // «archivo» no tiene reloj.
    const back = await decideNow(agent, session.sessionId, 'regresar', 'archivo');
    expect(back.status).toBe(200);
    const caught = parse(back.body);
    expect(caught.scene.choices.map((c) => c.id)).toEqual(['caught']);
    expect((await decideNow(agent, session.sessionId, 'caught', caught.scene.id)).status).toBe(200);
  });

  it('no hay temporizador en una escena sin límite ni en un final, aunque se avise', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'pasillo');
    const archivo = await step(agent, session.sessionId, 'seguir');
    expect(archivo.scene.id).toBe('archivo');
    expect(archivo.timer).toBeUndefined();
    expect(archivo.pendingTimer).toBeUndefined();
    const armed = await arm(agent, session.sessionId);
    expect(armed.timer).toBeUndefined();
    expect((await GameSession.findById(session.sessionId).lean())?.deadlineAt).toBeUndefined();
  });

  it('el aviso de «se acabó el tiempo» antes del vencimiento da 409 y no cambia nada', async () => {
    const { agent, book } = await world();
    const session = await startTimed(agent, book.id);
    const res = await timeout(agent, session.sessionId);
    expect(res.status).toBe(409);
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.currentSceneId).toBe('inicio');
    expect(stored?.path).toHaveLength(0);
  });

  it('el tiempo agotado a tiempo: elige entre lo disponible, lo registra y muestra qué eligió', async () => {
    const { agent, book, clock } = await world();
    const session = await startTimed(agent, book.id);
    const deadline = new Date(session.timer!.deadlineAt).getTime();
    clock.advance(deadline - NOW.getTime() - TIMEOUT_EARLY_MS + 1);
    const res = parse((await timeout(agent, session.sessionId).expect(200)).body);
    // Con el azar fijo en 0 gana la primera decisión disponible.
    expect(res.scene.id).toBe('pasillo');
    expect(res.resolution).toEqual({ timedOut: true, choiceLabel: '[PLACEHOLDER] Ir al pasillo' });
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.path[0]).toMatchObject({
      sceneId: 'inicio',
      choiceId: 'pasillo',
      timedOut: true,
    });
    // La escena nueva espera su propio aviso antes de correr.
    expect(res.pendingTimer).toEqual({ seconds: 5 });
    expect(res.timer).toBeUndefined();
  });

  it('elegir dentro de la tolerancia de red cuenta', async () => {
    const a = await world();
    const s1 = await startTimed(a.agent, a.book.id);
    a.clock.advance(
      new Date(s1.timer!.deadlineAt).getTime() - NOW.getTime() + TIMER_NETWORK_TOLERANCE_MS - 1,
    );
    const ok = await step(a.agent, s1.sessionId, 'sala');
    expect(ok.resolution).toBeUndefined();
    expect(ok.scene.id).toBe('sala');
  });

  it('elegir tarde ignora la decisión enviada y resuelve el tiempo agotado', async () => {
    const { agent, book, clock } = await world();
    const session = await startTimed(agent, book.id);
    clock.advance(
      new Date(session.timer!.deadlineAt).getTime() -
        NOW.getTime() +
        TIMER_NETWORK_TOLERANCE_MS +
        1,
    );
    const late = await step(agent, session.sessionId, 'frasco');
    // 'frasco' mataba; el azar fijo eligió 'pasillo' y quedó registrado como tiempo agotado.
    expect(late.status).toBe('in_progress');
    expect(late.scene.id).toBe('pasillo');
    expect(late.resolution?.timedOut).toBe(true);
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.path.map((p) => [p.choiceId, p.timedOut])).toEqual([['pasillo', true]]);
  });

  it('al reanudar con el reloj vencido (pestaña cerrada) se resuelve lo vencido, por GET y por «empezar»', async () => {
    const { agent, book, clock } = await world();
    const session = await startTimed(agent, book.id);
    clock.advance(60_000);
    const viaStart = await start(agent, book.id);
    expect(viaStart.sessionId).toBe(session.sessionId);
    expect(viaStart.scene.id).toBe('pasillo');
    expect(viaStart.resolution?.timedOut).toBe(true);
    await arm(agent, session.sessionId);
    clock.advance(60_000);
    const viaGet = parse(
      (await agent.get(`/api/game/sessions/${session.sessionId}`).expect(200)).body,
    );
    expect(viaGet.scene.id).not.toBe('pasillo');
    expect(await GameSession.countDocuments({})).toBe(1);
  });

  it('cuando solo queda la captura no hay reloj ni «tiempo agotado»', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'pasillo');
    await step(agent, session.sessionId, 'volver');
    const caught = await step(agent, session.sessionId, 'pasillo');
    expect(caught.scene.choices.map((c) => c.id)).toEqual(['caught']);
    expect(caught.timer).toBeUndefined();
    expect(caught.pendingTimer).toBeUndefined();
    expect(caught.scene.timerSeconds).toBeUndefined();
    expect((await arm(agent, session.sessionId)).timer).toBeUndefined();
    clock.advance(60_000);
    expect((await timeout(agent, session.sessionId)).status).toBe(409);
    const res = await step(agent, session.sessionId, 'caught');
    expect(res.scene.id).toBe('celda');
    expect(res.resolution).toBeUndefined();
  });
});

describe('juego v2: concurrencia y límites', () => {
  it('un doble envío no avanza dos veces (revisión atómica)', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    const [a, b] = await Promise.all([
      choose(agent, session.sessionId, 'sala', 'inicio'),
      choose(agent, session.sessionId, 'sala', 'inicio'),
    ]);
    expect([a.status, b.status].every((s) => s === 200 || s === 400)).toBe(true);
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.path).toHaveLength(1);
    expect(stored?.rev).toBe(1);
  });

  it('un doble aviso de tiempo agotado resuelve una sola vez', async () => {
    const { agent, book, clock } = await world();
    const session = await startTimed(agent, book.id);
    clock.advance(60_000);
    await Promise.all([timeout(agent, session.sessionId), timeout(agent, session.sessionId)]);
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.path).toHaveLength(1);
  });

  it('la partida de otra persona responde 404 en todas sus rutas', async () => {
    const { app, agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await createUser({ email: 'otra@ejemplo.com' });
    const other = await loginAgent(app, 'otra@ejemplo.com');
    expect((await other.get(`/api/game/sessions/${session.sessionId}`)).status).toBe(404);
    expect((await choose(other, session.sessionId, 'sala')).status).toBe(404);
    expect((await timeout(other, session.sessionId)).status).toBe(404);
    expect((await ready(other, session.sessionId)).status).toBe(404);
    expect((await GameSession.findById(session.sessionId).lean())?.deadlineAt).toBeUndefined();
  });

  it('una partida terminada no acepta decisiones ni avisos de tiempo (409)', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'frasco');
    expect((await choose(agent, session.sessionId, 'sala')).status).toBe(409);
    expect((await timeout(agent, session.sessionId)).status).toBe(409);
    expect((await ready(agent, session.sessionId)).status).toBe(409);
  });

  it('exige sesión en las rutas del reloj', async () => {
    const { app } = await world();
    const request = (await import('supertest')).default;
    for (const path of ['timeout', 'ready']) {
      await request(app)
        .post(`/api/game/sessions/670000000000000000000001/${path}`)
        .send({ sceneId: 'inicio' })
        .expect(401);
    }
  });
});

describe('juego v2: modo sin prisa', () => {
  it('no pone vencimiento, el tiempo no corre y queda anotado en el informe', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, { ...SPAN, noTimeLimit: true });
    expect(session.profile.noTimeLimit).toBe(true);
    expect(session.timer).toBeUndefined();
    expect(session.pendingTimer).toBeUndefined();
    expect(session.scene.timerSeconds).toBe(10);
    expect((await arm(agent, session.sessionId)).timer).toBeUndefined();
    clock.advance(10 * 60_000);
    const again = parse(
      (await agent.get(`/api/game/sessions/${session.sessionId}`).expect(200)).body,
    );
    expect(again.scene.id).toBe('inicio');
    expect((await timeout(agent, session.sessionId)).status).toBe(409);
    const done = await step(agent, session.sessionId, 'frasco');
    expect(done.report?.noTimeLimit).toBe(true);
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.deadlineAt).toBeUndefined();
  });
});

describe('juego v2: informe de desempeño', () => {
  /** Inserta una partida ya terminada con el final indicado (de la persona, real salvo que se diga). */
  const finished = (
    userId: unknown,
    bookId: unknown,
    storyId: unknown,
    endingKey: string,
    over: Record<string, unknown> = {},
  ) =>
    GameSession.collection.insertOne({
      userId,
      bookId,
      storyId,
      storyVersion: 1,
      attemptNumber: 1,
      status: 'failed',
      currentSceneId: 'muerte',
      endingKey,
      path: [],
      isTest: false,
      startedAt: NOW,
      endedAt: NOW,
      ...over,
    });

  it('se calcula del historial: resultado, duración, decisiones, detecciones, objetos, personajes y perfil', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    clock.advance(1_000);
    await step(agent, session.sessionId, 'pasillo'); // detección 1
    await step(agent, session.sessionId, 'seguir'); // mapa + doctora
    await step(agent, session.sessionId, 'regresar'); // detección 2 → celda
    const caught = await step(agent, session.sessionId, 'caught');
    expect(caught.scene.id).toBe('celda');
    await step(agent, session.sessionId, 'esperar');
    clock.advance(4_000);
    await step(agent, session.sessionId, 'subir'); // detección 3 (1 tras la celda)
    const done = await step(agent, session.sessionId, 'caught');
    expect(done.status).toBe('failed');
    expect(done.scene.ending).toMatchObject({ category: 'captured', kind: 'failed' });
    expect(done.timer).toBeUndefined();
    expect(done.report).toEqual({
      result: '[PLACEHOLDER] Quedaste en el encierro',
      durationSeconds: 5,
      // 7 pasos, 2 de ellos son «Continuar» de captura (no cuentan).
      decisions: 5,
      detections: 3,
      cards: [],
      mapFound: true,
      met: ['doctora'],
      wounded: false,
      wentToJail: true,
      endingsDiscovered: { found: 1, total: 3 },
      profile: {
        id: 'not-escaped',
        name: '[PLACEHOLDER] Perfil 5',
        message: '[PLACEHOLDER] Esta vez no hubo salida.',
      },
      noTimeLimit: false,
      ending: { key: 'encierro-ejemplo', kind: 'failed', category: 'captured' },
    });
    // Un final fallido no cuenta como juego completado.
    const progress = await UserProgress.countDocuments({});
    expect(progress).toBe(0);
  });

  it('un tiempo agotado cuenta como decisión tomada; las tarjetas salen con su nombre', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    expect(session.report).toBeUndefined();
    await arm(agent, session.sessionId);
    clock.advance(60_000);
    const first = parse((await timeout(agent, session.sessionId).expect(200)).body);
    expect(first.report).toBeUndefined();
    expect(first.scene.id).toBe('pasillo');
    await step(agent, session.sessionId, 'volver'); // sala: tarjeta
    await step(agent, session.sessionId, 'pasillo'); // detección 2
    await step(agent, session.sessionId, 'caught');
    await step(agent, session.sessionId, 'esperar');
    await step(agent, session.sessionId, 'subir');
    const done = await step(agent, session.sessionId, 'caught');
    expect(done.report).toMatchObject({
      decisions: 5,
      cards: ['la tarjeta'],
      mapFound: false,
      met: [],
    });
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.path.filter((p) => p.timedOut)).toHaveLength(1);
  });

  it('anota que quedó herido y resuelve el perfil con el género elegido', async () => {
    const { agent, book } = await world();
    const hurt = await start(agent, book.id, SPAN);
    for (const id of ['pasillo', 'seguir', 'regresar', 'caught', 'forzar']) {
      await step(agent, hurt.sessionId, id);
    }
    const dead = await step(agent, hurt.sessionId, 'continuar');
    // La palabra la trae la historia y sigue el modo elegido.
    expect(dead.report).toMatchObject({
      wounded: true,
      woundedLabel: 'herida',
      wentToJail: true,
      decisions: 4,
    });

    const out = await start(agent, book.id, SPAN);
    for (const id of ['pasillo', 'seguir', 'regresar', 'caught', 'esperar']) {
      await step(agent, out.sessionId, id);
    }
    const escaped = await step(agent, out.sessionId, 'tunel');
    expect(escaped.report).not.toHaveProperty('woundedLabel');
    expect(escaped.report).toMatchObject({
      result: '[PLACEHOLDER] Escapaste del observatorio',
      wounded: false,
      profile: {
        id: 'escaped-after-jail',
        name: '[PLACEHOLDER] Perfil 1 lista',
        message: '[PLACEHOLDER] Saliste después de estar preso.',
      },
    });
  });

  it('cuenta los finales distintos de la persona: sin repetir, sin los ajenos y sin partidas sin terminar', async () => {
    const { agent, book, story, admin, user } = await world();
    await finished(admin._id, book._id, story.id, 'encierro-ejemplo');
    // De otro libro, aunque la clave del final se llame igual.
    await finished(user._id, new Types.ObjectId(), story.id, 'encierro-ejemplo');
    const one = await start(agent, book.id, SPAN);
    expect((await step(agent, one.sessionId, 'frasco')).report?.endingsDiscovered).toEqual({
      found: 1,
      total: 3,
    });
    const again = await start(agent, book.id, SPAN);
    expect((await step(agent, again.sessionId, 'frasco')).report?.endingsDiscovered.found).toBe(1);
    const third = await start(agent, book.id, SPAN);
    await step(agent, third.sessionId, 'sala');
    const escaped = await step(agent, third.sessionId, 'puerta');
    expect(escaped.report?.endingsDiscovered.found).toBe(2);
    // Volver a abrir una partida anterior muestra la cuenta al día.
    const reopened = await agent.get(`/api/game/sessions/${one.sessionId}`).expect(200);
    expect(parse(reopened.body).report?.endingsDiscovered.found).toBe(2);
  });

  it('no mezcla las partidas de prueba con las reales', async () => {
    const { app, agent, book, story, admin, user } = await world();
    await finished(user._id, book._id, story.id, 'encierro-ejemplo', { isTest: true });
    const real = await start(agent, book.id, SPAN);
    expect((await step(agent, real.sessionId, 'frasco')).report?.endingsDiscovered.found).toBe(1);

    await finished(admin._id, book._id, story.id, 'encierro-ejemplo');
    const staff = await loginAgent(app, 'admin@ejemplo.com');
    const test = await start(staff, book.id, SPAN);
    expect((await step(staff, test.sessionId, 'frasco')).report?.endingsDiscovered.found).toBe(1);
  });

  it('al recargar la historia se conservan los finales que siguen existiendo', async () => {
    const { agent, book, story, user } = await world();
    await finished(user._id, book._id, story.id, 'encierro-ejemplo');
    await finished(user._id, book._id, story.id, 'final-que-ya-no-existe');
    await seedGameStory({
      bookId: book.id,
      story: { ...ejemploEstadoStory, title: '[PLACEHOLDER] Otra versión' },
    });
    const session = await start(agent, book.id, SPAN);
    const done = await step(agent, session.sessionId, 'frasco');
    expect(done.report?.endingsDiscovered).toEqual({ found: 2, total: 3 });
  });
});

describe('juego v2: bienvenida y ambiente', () => {
  const image = (name: string) => ({
    url: `https://res.cloudinary.com/demo/image/upload/libro/${name}`,
    alt: '',
    width: 1600,
    height: 900,
  });

  it('sin partida entrega la bienvenida y la pregunta de modo de la historia; con partida no', async () => {
    const { agent, book } = await world();
    const none = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(none.body).toEqual({
      session: null,
      intro: {
        title: ejemploEstadoStory.title,
        welcome: ejemploEstadoStory.welcome,
        modeQuestion: ejemploEstadoStory.modeQuestion,
      },
    });
    await start(agent, book.id, SPAN);
    const open = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(open.body.intro).toBeUndefined();
  });

  it('sin imágenes de ambiente la respuesta no las nombra', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    expect(session.ambience).toBeUndefined();
    expect((await step(agent, session.sessionId, 'frasco')).ambience).toBeUndefined();
  });

  it('entrega la imagen general al jugar y, solo al terminar, la del tipo de final', async () => {
    const { agent, book } = await world();
    const ambience = {
      general: image('general'),
      gloomy: image('lugubre'),
      bright: image('claro'),
    };
    await seedGameStory({ bookId: book.id, story: { ...ejemploEstadoStory, ambience } });
    const session = await start(agent, book.id, SPAN);
    expect(session.ambience).toEqual({ general: ambience.general });
    const dead = await step(agent, session.sessionId, 'frasco');
    expect(dead.ambience).toEqual({ general: ambience.general, mood: ambience.gloomy });
    const next = await start(agent, book.id, SPAN);
    await step(agent, next.sessionId, 'sala');
    const out = await step(agent, next.sessionId, 'puerta');
    expect(out.ambience).toEqual({ general: ambience.general, mood: ambience.bright });
  });
});

describe('juego v2: sin filtraciones y modo prueba del equipo', () => {
  it('ninguna respuesta del juego filtra destinos, requisitos, efectos ni estado interno', async () => {
    const { agent, book, clock } = await world();
    // Cuerpos EN CRUDO: pasarlos por el esquema escondería una clave de más.
    const seen: string[] = [];
    const keep = (res: { body: unknown }) => {
      seen.push(JSON.stringify(res.body));
      return res;
    };
    const current = () => agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    keep(await current());
    const created = keep(await agent.post(`/api/game/${book.id}/sessions`).send(SPAN).expect(200));
    const { sessionId } = parse(created.body);
    keep(await current());
    keep(await agent.get(`/api/game/sessions/${sessionId}`).expect(200));
    for (const id of ['pasillo', 'volver', 'pasillo', 'caught', 'esperar', 'tunel']) {
      keep(await choose(agent, sessionId, id));
    }
    // Una partida nueva para ver también la respuesta del tiempo agotado.
    await GameSession.updateMany({ status: 'in_progress' }, { $set: { status: 'abandoned' } });
    const other = parse(
      keep(await agent.post(`/api/game/${book.id}/sessions`).send(SPAN).expect(200)).body,
    );
    keep(await ready(agent, other.sessionId));
    clock.advance(60_000);
    keep(await timeout(agent, other.sessionId).expect(200));
    for (const body of seen) {
      for (const word of [
        'nextSceneId',
        'requires',
        'effects',
        'grantItem',
        'maxDetections',
        'jailSceneId',
        'jailExitChoiceIds',
        'lockedSceneId',
        '"scenes"',
        '"endings"',
        'choiceOrders',
      ]) {
        expect(body).not.toContain(word);
      }
      // El estado interno (detecciones, objetos, revisión) nunca sale; solo el informe, al terminar, trae cifras.
      if (!body.includes('"report"')) {
        for (const key of ['"detections"', '"items"', '"rev"', '"jailUsed"', '"deadlineAt":null']) {
          expect(body).not.toContain(key);
        }
      }
    }
  });

  it('el personal juega igual (temporizador y bloqueos) con partidas de prueba que no cuentan', async () => {
    const { app, admin, book } = await world();
    const staff = await loginAgent(app, 'admin@ejemplo.com');
    const session = await start(staff, book.id, SPAN);
    expect(session.isTest).toBe(true);
    expect(session.pendingTimer?.seconds).toBe(10);
    expect((await arm(staff, session.sessionId)).timer?.seconds).toBe(10);
    await step(staff, session.sessionId, 'sala');
    const done = await step(staff, session.sessionId, 'puerta');
    expect(done.status).toBe('completed');
    expect(done.isTest).toBe(true);
    expect(await UserProgress.countDocuments({ userId: admin._id })).toBe(0);
  });

  it('una partida guardada antes de la v2 (sin estado) sigue funcionando', async () => {
    const { agent, book, user, story } = await world();
    const legacy = await GameSession.collection.insertOne({
      userId: user._id,
      bookId: book._id,
      storyId: story.id,
      storyVersion: 1,
      attemptNumber: 1,
      status: 'in_progress',
      currentSceneId: 'inicio',
      path: [],
      isTest: false,
      startedAt: NOW,
    });
    const res = parse(
      (await agent.get(`/api/game/sessions/${legacy.insertedId.toString()}`).expect(200)).body,
    );
    expect(res.profile.gender).toBe('neutro');
    expect(res.timer).toBeUndefined();
    // Su primera escena tiene reloj: también espera el aviso antes de aceptar una decisión.
    expect(res.pendingTimer).toEqual({ seconds: 10 });
    const early = await agent
      .post(`/api/game/sessions/${legacy.insertedId.toString()}/choices`)
      .send({ choiceId: 'sala', sceneId: 'inicio' });
    expect(early.status).toBe(409);
    const moved = await step(agent, legacy.insertedId.toString(), 'sala');
    expect(moved.scene.id).toBe('sala');
  });
});

describe('juego v2: partida en curso (reanudar sin crear)', () => {
  it('devuelve null sin partida, la partida en curso con su perfil y resuelve lo vencido; exige sesión', async () => {
    const { app, agent, book, clock } = await world();
    const none = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(none.body.session).toBeNull();
    expect(await GameSession.countDocuments({})).toBe(0);
    const session = await start(agent, book.id, SPAN);
    const found = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(parse(found.body.session).sessionId).toBe(session.sessionId);
    expect(parse(found.body.session).profile.gender).toBe('viajera');
    await arm(agent, session.sessionId);
    clock.advance(60_000);
    const resolved = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(parse(resolved.body.session).resolution?.timedOut).toBe(true);
    const request = (await import('supertest')).default;
    await request(app).get(`/api/game/${book.id}/sessions/current`).expect(401);
  });
});

describe('juego v2: acceso en cada petición', () => {
  const routes = (agent: TestAgent, sessionId: string) => [
    () => agent.get(`/api/game/sessions/${sessionId}`),
    () => choose(agent, sessionId, 'sala'),
    () => timeout(agent, sessionId),
    () => ready(agent, sessionId),
  ];

  it('si el libro deja de estar publicado, la partida en curso no entrega ni avanza nada', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id, SPAN);
    await arm(agent, session.sessionId);
    await Book.updateOne({ _id: book._id }, { $set: { status: 'draft' } });
    clock.advance(60_000);
    for (const request of routes(agent, session.sessionId)) {
      const res = await request();
      expect(res.status).toBe(404);
      expect(res.body.scene).toBeUndefined();
    }
    expect((await GameSession.findById(session.sessionId).lean())?.path).toHaveLength(0);
  });

  it('quien deja de ser del equipo ya no puede seguir su partida de prueba', async () => {
    const { app, admin, book } = await world();
    const staff = await loginAgent(app, 'admin@ejemplo.com');
    const session = await start(staff, book.id, SPAN);
    await User.updateOne({ _id: admin._id }, { $set: { role: 'USER' } });
    const reader = await loginAgent(app, 'admin@ejemplo.com');
    for (const request of routes(reader, session.sessionId)) {
      expect((await request()).status).toBe(404);
    }
  });

  it('una partida terminada sigue mostrando su informe', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    await step(agent, session.sessionId, 'frasco');
    await Book.updateOne({ _id: book._id }, { $set: { status: 'draft' } });
    const res = await agent.get(`/api/game/sessions/${session.sessionId}`).expect(200);
    expect(parse(res.body).report).toBeDefined();
  });
});

describe('juego v2: envíos atrasados y versión', () => {
  it('una decisión enviada desde una escena que ya pasó no se aplica: devuelve la escena actual', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    const send = async (choiceId: string, sceneId: string) => {
      const res = await choose(agent, session.sessionId, choiceId, sceneId);
      expect(res.status).toBe(200);
      return res;
    };
    expect(parse((await send('sala', 'inicio')).body).scene.id).toBe('sala');
    // Una segunda pestaña, aún en «inicio», pulsa una opción que también existe en la escena nueva.
    expect(parse((await send('puerta', 'inicio')).body).scene.id).toBe('sala');
    expect((await GameSession.findById(session.sessionId).lean())?.path).toHaveLength(1);
    expect(parse((await send('puerta', 'sala')).body).status).toBe('completed');
  });

  it('la partida anota la versión de la historia con la que empezó', async () => {
    const { agent, book } = await world();
    await seedGameStory({
      bookId: book.id,
      story: { ...ejemploEstadoStory, title: '[PLACEHOLDER] Otra versión' },
    });
    const session = await start(agent, book.id, SPAN);
    expect((await GameSession.findById(session.sessionId).lean())?.storyVersion).toBe(2);
  });
});

describe('juego v2: la historia se recarga con una partida abierta', () => {
  it('la partida sigue con la suya, la pantalla ofrece empezar y la nueva deja la vieja abandonada', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, SPAN);
    const old = await step(agent, session.sessionId, 'sala');
    const changed = structuredClone(ejemploEstadoStory);
    changed.scenes.find((scene) => scene.id === 'sala')!.text = '[PLACEHOLDER] Texto nuevo.';
    await seedGameStory({ bookId: book.id, story: changed });

    const reopened = await agent.get(`/api/game/sessions/${session.sessionId}`).expect(200);
    expect(parse(reopened.body).scene.text).toBe(old.scene.text);
    const current = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(current.body.session).toBeNull();
    expect(current.body.intro).toBeDefined();

    const next = await start(agent, book.id, SPAN);
    expect(next.sessionId).not.toBe(session.sessionId);
    expect((await step(agent, next.sessionId, 'sala')).scene.text).toBe(
      '[PLACEHOLDER] Texto nuevo.',
    );
    expect((await GameSession.findById(session.sessionId).lean())?.status).toBe('abandoned');
  });
});
