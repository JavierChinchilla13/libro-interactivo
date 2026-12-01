import { apiErrorSchema, gameSessionResponseSchema, type GameSessionResponse } from '@libro/shared';
import { ejemploEstadoStory, type Story } from '@libro/game-core';
import type TestAgent from 'supertest/lib/agent.js';
import { describe, expect, it } from 'vitest';
import { GameSession } from '../models/GameSession.js';
import type { RandomInt } from '../services/quiz-engine.js';
import { seedGameStory } from '../seed/gameStory.js';
import { createTestClock, createTestHarness } from '../test-utils/app.js';
import { createUser, loginAgent } from '../test-utils/auth.js';
import { useTestDb } from '../test-utils/db.js';
import { chooseInGame as choose, readyInGame as ready } from '../test-utils/game.js';
import { createBook } from '../test-utils/quizFixtures.js';

useTestDb();

/** Reglas de la historia de la autora, en el servidor. Solo con la historia de EJEMPLO. */
async function world(options: { random?: RandomInt; story?: Story } = {}) {
  const clock = createTestClock(new Date());
  const harness = createTestHarness({ clock, random: options.random ?? (() => 0) });
  await createUser();
  const book = await createBook();
  await seedGameStory({ bookId: book.id, story: options.story ?? ejemploEstadoStory });
  return { ...harness, clock, book, agent: await loginAgent(harness.app) };
}

const parse = (body: unknown): GameSessionResponse => gameSessionResponseSchema.parse(body);
const start = async (agent: TestAgent, bookId: string, noTimeLimit = false) =>
  parse(
    (
      await agent
        .post(`/api/game/${bookId}/sessions`)
        .send({ gender: 'viajera', orbColor: 'azul', noTimeLimit })
        .expect(200)
    ).body,
  );
const step = async (agent: TestAgent, sessionId: string, choiceId: string) => {
  const res = await choose(agent, sessionId, choiceId);
  expect(res.status).toBe(200);
  return parse(res.body);
};
const ids = (session: GameSessionResponse) => session.scene.choices.map((choice) => choice.id);
const reload = async (agent: TestAgent, sessionId: string) =>
  parse((await agent.get(`/api/game/sessions/${sessionId}`).expect(200)).body);
const TO_JAIL = ['pasillo', 'volver', 'pasillo', 'caught'];

describe('opciones mezcladas por el servidor', () => {
  it('se mezclan con el azar inyectado, se guardan y no cambian al recargar ni al reanudar', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id);
    // Con el azar fijo en 0 el orden de [pasillo, sala, frasco] queda así.
    expect(ids(session)).toEqual(['sala', 'frasco', 'pasillo']);
    expect(ids(await reload(agent, session.sessionId))).toEqual(ids(session));
    expect(ids(await start(agent, book.id))).toEqual(ids(session));
    const current = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(ids(parse(current.body.session))).toEqual(ids(session));
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.choiceOrders).toEqual([
      { sceneId: 'inicio', ids: ['sala', 'frasco', 'pasillo'] },
    ]);
  });

  it('otra partida con otro azar sale en otro orden', async () => {
    const { agent, book } = await world({ random: (max) => max - 1 });
    expect(ids(await start(agent, book.id))).toEqual(['pasillo', 'sala', 'frasco']);
  });

  it('una escena que se vuelve a visitar en la misma partida conserva su orden', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id);
    await step(agent, session.sessionId, 'pasillo');
    const first = await step(agent, session.sessionId, 'volver');
    await step(agent, session.sessionId, 'pasillo');
    const stored = await GameSession.findById(session.sessionId).lean();
    const orders = stored?.choiceOrders.filter((order) => order.sceneId === 'sala');
    expect(orders).toHaveLength(1);
    expect(ids(first)).toEqual(orders?.[0]?.ids);
  });

  it('un «Continuar» y la salida de captura no se mezclan', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id);
    let last = session;
    for (const id of TO_JAIL) last = await step(agent, session.sessionId, id);
    const forced = await step(agent, session.sessionId, 'forzar');
    expect(forced.scene.choices).toEqual([
      expect.objectContaining({ id: 'continuar', auto: true }),
    ]);
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.choiceOrders.map((order) => order.sceneId)).not.toContain('forcejeo');
    expect(last.scene.id).toBe('celda');
  });
});

describe('el reloj empieza cuando se avisa de que ya se leyó', () => {
  it('no suma ninguna espera: vence a los segundos de la escena desde el aviso', async () => {
    const { agent, book, clock } = await world();
    const session = await start(agent, book.id);
    expect(session.pendingTimer).toEqual({ seconds: 10 });
    clock.advance(30_000);
    const res = await ready(agent, session.sessionId);
    expect(Date.parse(parse(res.body).timer!.deadlineAt)).toBe(clock().getTime() + 10 * 1000);
  });

  it('con «sin límite de tiempo» no hay reloj pendiente ni temporizador', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id, true);
    expect(session.timer).toBeUndefined();
    expect(session.pendingTimer).toBeUndefined();
    expect(parse((await ready(agent, session.sessionId)).body).timer).toBeUndefined();
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.deadlineAt).toBeUndefined();
  });
});

describe('«Continuar», herido y detecciones sin reinicio', () => {
  it('el informe no cuenta los «Continuar», suma todas las detecciones y la partida guarda «herido»', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id);
    for (const id of TO_JAIL) await step(agent, session.sessionId, id);
    await step(agent, session.sessionId, 'forzar');
    expect((await GameSession.findById(session.sessionId).lean())?.wounded).toBe(true);
    const done = await step(agent, session.sessionId, 'continuar');
    expect(done.status).toBe('failed');
    // pasillo, volver, pasillo y forzar; «caught» y «continuar» no son decisiones.
    expect(done.report).toMatchObject({ decisions: 4, detections: 2, wounded: true });
    const stored = await GameSession.findById(session.sessionId).lean();
    expect(stored?.path.filter((p) => p.auto).map((p) => p.choiceId)).toEqual([
      'caught',
      'continuar',
    ]);
    // Fuera del informe, el estado interno no sale.
    expect(JSON.stringify({ ...done, report: undefined })).not.toContain('wound');
  });

  it('tras la celda, una decisión con maxDetections 0 sigue bloqueada y el servidor la rechaza', async () => {
    const story = structuredClone(ejemploEstadoStory);
    story.scenes
      .find((scene) => scene.id === 'sotano')!
      .choices.push({
        id: 'sigilo',
        label: '[PLACEHOLDER] Pasar sin ser visto',
        nextSceneId: 'salida',
        requires: { maxDetections: 0 },
      });
    // El validador no deja cargar una decisión que nunca se puede cumplir: se inserta ya cargada.
    const { agent, book } = await world();
    const { GameStory } = await import('../models/GameStory.js');
    await GameStory.updateOne({ bookId: book.id }, { $set: { scenes: story.scenes } });
    const session = await start(agent, book.id);
    for (const id of TO_JAIL) await step(agent, session.sessionId, id);
    const cellar = await step(agent, session.sessionId, 'esperar');
    expect(cellar.scene.choices.find((c) => c.id === 'sigilo')?.locked).toBe(true);
    const refused = await choose(agent, session.sessionId, 'sigilo');
    expect(refused.status).toBe(400);
    expect(apiErrorSchema.parse(refused.body).error.message).toBe(
      'Esa decisión todavía no está disponible',
    );
    expect((await GameSession.findById(session.sessionId).lean())?.detections).toBe(2);
  });
});

describe('decisión por sonido y sonidos de la historia', () => {
  /** La historia de ejemplo con la primera escena convertida en decisión por sonido y sonidos propios. */
  const soundStory = () => {
    const story = structuredClone(ejemploEstadoStory);
    story.scenes
      .find((scene) => scene.id === 'inicio')!
      .choices.forEach((choice, index) => {
        choice.sound = {
          subtitle: `[PLACEHOLDER] Sonido de prueba ${index + 1}`,
          durationMs: 1000 * (index + 1),
        };
      });
    story.sounds = { typing: '/sounds/teclado.mp3', error: 'https://example.com/error.mp3' };
    return story;
  };

  it('el vencimiento suma además lo que duran los tres sonidos y las opciones llegan con su sonido', async () => {
    const { agent, book, clock } = await world();
    await seedGameStory({ bookId: book.id, story: soundStory() });
    const session = await start(agent, book.id);
    const armed = parse((await ready(agent, session.sessionId)).body);
    expect(Date.parse(armed.timer!.deadlineAt)).toBe(clock().getTime() + 6000 + 10 * 1000);
    // Cada opción conserva su sonido en el orden mezclado: se oyen en el mismo orden en que se ven.
    for (const choice of session.scene.choices) {
      expect(choice.sound?.subtitle).toContain('Sonido de prueba');
      expect(choice.sound?.durationMs).toBeGreaterThan(0);
    }
    expect(session.sounds).toEqual({
      typing: '/sounds/teclado.mp3',
      error: 'https://example.com/error.mp3',
    });
  });

  it('sin sonidos propios la respuesta no los nombra', async () => {
    const { agent, book } = await world();
    const session = await start(agent, book.id);
    expect(session.sounds).toBeUndefined();
    expect(session.scene.choices.every((choice) => choice.sound === undefined)).toBe(true);
  });
});
