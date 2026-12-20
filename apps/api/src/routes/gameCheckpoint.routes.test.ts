import { apiErrorSchema, gameSessionResponseSchema, type GameSessionResponse } from '@libro/shared';
import { CAUGHT_CHOICE_ID, ejemploEstadoStory, type Story } from '@libro/game-core';
import type TestAgent from 'supertest/lib/agent.js';
import { describe, expect, it } from 'vitest';
import { GameSession } from '../models/GameSession.js';
import { seedGameStory } from '../seed/gameStory.js';
import { createTestClock, createTestHarness } from '../test-utils/app.js';
import { createUser, loginAgent } from '../test-utils/auth.js';
import { useTestDb } from '../test-utils/db.js';
import { chooseInGame as choose } from '../test-utils/game.js';
import { createBook } from '../test-utils/quizFixtures.js';

useTestDb();

const NOW = new Date();
const SPAN = { gender: 'viajera', orbColor: 'verde', noTimeLimit: false } as const;

/** Historia de EJEMPLO con dos puntos de control: la sala (tarjeta) y el sótano (tras usar la celda). */
const withCheckpoints = (): Story => {
  const story = structuredClone(ejemploEstadoStory);
  for (const scene of story.scenes) {
    if (scene.id === 'sala' || scene.id === 'sotano') scene.checkpoint = true;
  }
  return story;
};

async function world(story: Story = withCheckpoints()) {
  const clock = createTestClock(NOW);
  const harness = createTestHarness({ clock, random: () => 0 });
  await createUser({ email: 'admin@ejemplo.com', role: 'ADMIN' });
  const user = await createUser();
  const book = await createBook();
  await seedGameStory({ bookId: book.id, story });
  return { ...harness, clock, user, book, agent: await loginAgent(harness.app) };
}

const parse = (body: unknown): GameSessionResponse => gameSessionResponseSchema.parse(body);
const start = async (agent: TestAgent, bookId: string) =>
  parse((await agent.post(`/api/game/${bookId}/sessions`).send(SPAN).expect(200)).body);
const step = async (agent: TestAgent, sessionId: string, choiceId: string) => {
  const res = await choose(agent, sessionId, choiceId);
  expect(res.status).toBe(200);
  return parse(res.body);
};
const restore = (agent: TestAgent, sessionId: string) =>
  agent.post(`/api/game/sessions/${sessionId}/checkpoint-restore`);
const abandon = (agent: TestAgent, sessionId: string) =>
  agent.post(`/api/game/sessions/${sessionId}/abandon`);
const code = (body: unknown) => apiErrorSchema.parse(body).error.code;

/** sala (punto de control con tarjeta) → pasillo → archivo → pasillo (2.ª detección: celda) → forzar → muerte. */
async function dieAfterSala(agent: TestAgent, bookId: string) {
  const first = await start(agent, bookId);
  await step(agent, first.sessionId, 'sala');
  await step(agent, first.sessionId, 'pasillo');
  await step(agent, first.sessionId, 'seguir');
  await step(agent, first.sessionId, 'regresar'); // 2.ª detección: solo queda «ser atrapado»
  await step(agent, first.sessionId, CAUGHT_CHOICE_ID);
  await step(agent, first.sessionId, 'forzar'); // queda herido
  const dead = await step(agent, first.sessionId, 'continuar');
  expect(dead.status).toBe('failed');
  return dead;
}

describe('puntos de control: lo guarda el servidor al entrar a una escena marcada', () => {
  it('guarda el estado al entrar y nunca lo manda al jugador', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id);
    expect((await GameSession.findById(first.sessionId).lean())?.checkpoint).toBeUndefined();
    const sala = await step(agent, first.sessionId, 'sala');
    const stored = await GameSession.findById(first.sessionId).lean();
    expect(stored?.checkpoint).toMatchObject({
      sceneId: 'sala',
      detections: 0,
      items: ['tarjeta'],
      jailUsed: false,
      wounded: false,
      pathLength: 1,
    });
    // Único dato nuevo y a propósito: un booleano transitorio («acabo de guardar»). No lleva el id de la escena ni cuántos
    // puntos hay, así que no revela nada del grafo; el resto del payload sigue sin nada del punto guardado.
    expect(sala.checkpointReached).toBe(true);
    const json = JSON.stringify({ ...sala, checkpointReached: undefined });
    for (const word of ['checkpoint', 'pathLength', 'resumedFrom', 'takenAt']) {
      expect(json).not.toContain(word);
    }
    expect(sala.checkpointAvailable).toBeUndefined();
  });

  it('avisa solo al entrar: no en escenas sin punto, ni al reanudar, ni al volver', async () => {
    const { agent, book, clock } = await world();
    const first = await start(agent, book.id);
    expect(first.checkpointReached).toBeUndefined();
    expect((await step(agent, first.sessionId, 'sala')).checkpointReached).toBe(true);
    // Escena sin marca: no hay aviso aunque el servidor conserve el punto anterior.
    expect((await step(agent, first.sessionId, 'pasillo')).checkpointReached).toBeUndefined();
    // Reanudar (recargar) no repite el aviso.
    const again = parse(
      (await agent.post(`/api/game/${book.id}/sessions`).send(SPAN).expect(200)).body,
    );
    expect(again.sessionId).toBe(first.sessionId);
    expect(again.checkpointReached).toBeUndefined();
    const current = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    expect(JSON.stringify(current.body)).not.toContain('checkpointReached');
    // Perder y volver al punto tampoco avisa: la persona ya sabe que vuelve a él.
    await step(agent, first.sessionId, 'seguir');
    await step(agent, first.sessionId, 'regresar');
    await step(agent, first.sessionId, CAUGHT_CHOICE_ID);
    await step(agent, first.sessionId, 'forzar');
    const dead = await step(agent, first.sessionId, 'continuar');
    expect(dead.checkpointReached).toBeUndefined();
    clock.advance(1000);
    const back = parse((await restore(agent, dead.sessionId).expect(200)).body);
    expect(back.checkpointReached).toBeUndefined();
  });

  it('el aviso también llega en el modo prueba del equipo', async () => {
    const { app, book } = await world();
    const staff = await loginAgent(app, 'admin@ejemplo.com');
    const first = await start(staff, book.id);
    expect(first.isTest).toBe(true);
    expect((await step(staff, first.sessionId, 'sala')).checkpointReached).toBe(true);
  });

  it('solo conserva el último y las escenas sin marca no lo cambian', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id);
    await step(agent, first.sessionId, 'sala');
    await step(agent, first.sessionId, 'pasillo');
    await step(agent, first.sessionId, 'seguir');
    expect((await GameSession.findById(first.sessionId).lean())?.checkpoint?.sceneId).toBe('sala');
    await step(agent, first.sessionId, 'regresar'); // 2.ª detección
    await step(agent, first.sessionId, CAUGHT_CHOICE_ID); // celda
    await step(agent, first.sessionId, 'esperar'); // sótano: nuevo punto de control
    const stored = await GameSession.findById(first.sessionId).lean();
    expect(stored?.checkpoint).toMatchObject({
      sceneId: 'sotano',
      detections: 2,
      jailUsed: true,
      items: ['tarjeta', 'mapa'],
      met: ['doctora'],
    });
  });
});

describe('volver al último punto de control', () => {
  it('tras morir abre otra partida con el estado guardado y deja la perdida tal cual', async () => {
    const { agent, book, clock } = await world();
    const dead = await dieAfterSala(agent, book.id);
    expect(dead.checkpointAvailable).toBe(true);
    const lost = await GameSession.findById(dead.sessionId).lean();

    clock.advance(60_000);
    const res = await restore(agent, dead.sessionId);
    expect(res.status).toBe(200);
    const back = parse(res.body);
    expect(back.sessionId).not.toBe(dead.sessionId);
    expect(back.status).toBe('in_progress');
    expect(back.scene.id).toBe('sala');
    expect(back.attemptNumber).toBe(2);
    expect(back.profile).toEqual({ gender: 'viajera', orbColor: 'verde', noTimeLimit: false });
    expect(back.timer).toBeUndefined();
    expect(back.pendingTimer).toBeDefined(); // el reloj espera el aviso de lectura
    expect(back.checkpointAvailable).toBeUndefined();
    expect(back.report).toBeUndefined();
    expect(res.headers['cache-control']).toContain('no-store');

    const stored = await GameSession.findById(back.sessionId).lean();
    expect(stored).toMatchObject({
      currentSceneId: 'sala',
      detections: 0,
      items: ['tarjeta'],
      jailUsed: false,
      wounded: false,
      met: [],
      rev: 0,
      isTest: false,
    });
    expect(String(stored?.resumedFromId)).toBe(dead.sessionId);
    expect(stored?.path).toHaveLength(1);
    expect(stored?.startedAt).toEqual(lost?.startedAt);
    expect(stored?.endingKey).toBeUndefined();
    expect(stored?.checkpoint?.sceneId).toBe('sala');
    expect(JSON.stringify(back)).not.toMatch(/checkpoint|resumedFrom|pathLength|nextSceneId/); // ni el aviso de «llegaste»

    // La perdida se queda como estaba: su final y su fecha de cierre.
    const after = await GameSession.findById(dead.sessionId).lean();
    expect(after).toMatchObject({ status: 'failed', endingKey: 'muerte-ejemplo' });
    expect(after?.endedAt).toEqual(lost?.endedAt);
    expect(after?.path).toHaveLength(lost?.path.length ?? -1);
  });

  it('el final de la partida cerrada sigue contando en «finales descubiertos»', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    expect(dead.report?.endingsDiscovered).toEqual({ found: 1, total: 3 });
    const back = parse((await restore(agent, dead.sessionId).expect(200)).body);
    const done = await step(agent, back.sessionId, 'puerta'); // con la tarjeta y sin detecciones: escapa
    expect(done.status).toBe('completed');
    expect(done.report?.endingsDiscovered).toEqual({ found: 2, total: 3 });
  });

  it('tras el encierro conserva la celda ya usada: la siguiente detección sigue yendo al encierro', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id);
    await step(agent, first.sessionId, 'pasillo');
    await step(agent, first.sessionId, 'seguir');
    await step(agent, first.sessionId, 'regresar'); // 2.ª detección
    await step(agent, first.sessionId, CAUGHT_CHOICE_ID); // celda
    await step(agent, first.sessionId, 'esperar'); // sótano (punto de control, celda usada)
    await step(agent, first.sessionId, 'subir'); // azotea: otra detección, con la celda ya usada
    const locked = await step(agent, first.sessionId, CAUGHT_CHOICE_ID);
    expect(locked).toMatchObject({ status: 'failed' });
    expect(locked.scene.ending?.category).toBe('captured');
    expect(locked.checkpointAvailable).toBe(true);

    const back = parse((await restore(agent, locked.sessionId).expect(200)).body);
    expect(back.scene.id).toBe('sotano');
    const stored = await GameSession.findById(back.sessionId).lean();
    expect(stored).toMatchObject({ detections: 2, jailUsed: true, items: ['mapa'] });
    await step(agent, back.sessionId, 'subir');
    const again = await step(agent, back.sessionId, CAUGHT_CHOICE_ID);
    expect(again.status).toBe('failed');
    expect(again.scene.ending?.category).toBe('captured');
    // Puede volver otra vez: el punto de control se conserva en la partida retomada.
    expect(again.checkpointAvailable).toBe(true);
    const third = parse((await restore(agent, again.sessionId).expect(200)).body);
    expect(third.scene.id).toBe('sotano');
    expect(third.attemptNumber).toBe(3);
  });

  it('sin punto de control responde 409 y no abre nada', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id);
    const dead = await step(agent, first.sessionId, 'frasco');
    expect(dead.status).toBe('failed');
    expect(dead.checkpointAvailable).toBeUndefined();
    const res = await restore(agent, dead.sessionId);
    expect(res.status).toBe(409);
    expect(code(res.body)).toBe('CONFLICT');
    expect(await GameSession.countDocuments({})).toBe(1);
  });

  it('una partida en curso o ajena no se restaura (409 / 404)', async () => {
    const { agent, book, app } = await world();
    const first = await start(agent, book.id);
    await step(agent, first.sessionId, 'sala');
    expect((await restore(agent, first.sessionId)).status).toBe(409);
    await createUser({ email: 'otra@ejemplo.com' });
    const other = await loginAgent(app, 'otra@ejemplo.com');
    expect((await restore(other, first.sessionId)).status).toBe(404);
    expect((await restore(agent, '670000000000000000000001')).status).toBe(404);
    expect((await restore(agent, 'no-es-un-id')).status).toBe(400);
  });

  it('el doble clic no abre dos partidas', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    const [a, b] = await Promise.all([
      restore(agent, dead.sessionId),
      restore(agent, dead.sessionId),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(parse(a.body).sessionId).toBe(parse(b.body).sessionId);
    expect(await GameSession.countDocuments({})).toBe(2);
  });

  it('con otra partida en curso (empezada aparte) responde 409', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    await start(agent, book.id); // empieza una nueva desde cero
    const res = await restore(agent, dead.sessionId);
    expect(res.status).toBe(409);
    expect(await GameSession.countDocuments({ status: 'in_progress' })).toBe(1);
  });

  it('si el juego cambió de versión no se restaura', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    await seedGameStory({
      bookId: book.id,
      story: { ...withCheckpoints(), title: '[PLACEHOLDER] Otra versión' },
    });
    const res = await restore(agent, dead.sessionId);
    expect(res.status).toBe(409);
  });

  it('el personal juega y restaura partidas de prueba que no cuentan', async () => {
    const { app, book } = await world();
    const staff = await loginAgent(app, 'admin@ejemplo.com');
    const dead = await dieAfterSala(staff, book.id);
    const back = parse((await restore(staff, dead.sessionId).expect(200)).body);
    expect(back.isTest).toBe(true);
    expect((await GameSession.findById(back.sessionId).lean())?.isTest).toBe(true);
  });
});

describe('reiniciar el juego', () => {
  it('cierra la partida en curso como abandonada, no cuenta como final y permite empezar otra', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id);
    await step(agent, first.sessionId, 'sala');
    const res = await abandon(agent, first.sessionId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sessionId: first.sessionId, status: 'abandoned' });
    expect(res.headers['cache-control']).toContain('no-store');
    const stored = await GameSession.findById(first.sessionId).lean();
    expect(stored).toMatchObject({ status: 'abandoned' });
    expect(stored?.endedAt).toBeDefined();
    expect(stored?.endingKey).toBeUndefined();
    expect(stored?.expireAt).toBeUndefined();

    const next = await start(agent, book.id);
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(next.scene.id).toBe('inicio');
    expect(next.attemptNumber).toBe(2);
    const dead = await step(agent, next.sessionId, 'frasco');
    // Solo el final alcanzado cuenta; la abandonada no suma.
    expect(dead.report?.endingsDiscovered).toEqual({ found: 1, total: 3 });
  });

  it('repetirlo no hace daño, una partida terminada responde 409 y una ajena 404', async () => {
    const { agent, book, app } = await world();
    const first = await start(agent, book.id);
    expect((await abandon(agent, first.sessionId)).status).toBe(200);
    expect((await abandon(agent, first.sessionId)).status).toBe(200);

    const next = await start(agent, book.id);
    await createUser({ email: 'otra@ejemplo.com' });
    const other = await loginAgent(app, 'otra@ejemplo.com');
    expect((await abandon(other, next.sessionId)).status).toBe(404);
    const dead = await step(agent, next.sessionId, 'frasco');
    const res = await abandon(agent, dead.sessionId);
    expect(res.status).toBe(409);
    expect(await GameSession.findById(dead.sessionId).lean()).toMatchObject({ status: 'failed' });
    expect((await abandon(agent, 'no-es-un-id')).status).toBe(400);
  });

  it('abandonar no deja volver a un punto de control', async () => {
    const { agent, book } = await world();
    const first = await start(agent, book.id);
    await step(agent, first.sessionId, 'sala');
    await abandon(agent, first.sessionId);
    expect((await restore(agent, first.sessionId)).status).toBe(409);
  });
});

describe('recorridos completos (todo junto)', () => {
  /** Desde la sala: de nuevo hasta morir (mismo camino que `dieAfterSala`, sin empezar). */
  async function dieFromSala(agent: TestAgent, sessionId: string) {
    await step(agent, sessionId, 'pasillo');
    await step(agent, sessionId, 'seguir');
    await step(agent, sessionId, 'regresar');
    await step(agent, sessionId, CAUGHT_CHOICE_ID);
    await step(agent, sessionId, 'forzar');
    const dead = await step(agent, sessionId, 'continuar');
    expect(dead.status).toBe('failed');
    return dead;
  }

  it('llegar a un punto → perder → volver → perder otra vez → volver otra vez', async () => {
    const { agent, book, clock } = await world();
    const dead = await dieAfterSala(agent, book.id);
    clock.advance(1000);
    const second = parse((await restore(agent, dead.sessionId).expect(200)).body);
    expect(second.scene.id).toBe('sala');
    expect(second.checkpointReached).toBeUndefined();
    const dead2 = await dieFromSala(agent, second.sessionId);
    // El punto se conserva en la retomada: puede volver otra vez, y el final repetido no suma.
    expect(dead2.checkpointAvailable).toBe(true);
    expect(dead2.report?.endingsDiscovered).toEqual({ found: 1, total: 3 });
    clock.advance(1000);
    const third = parse((await restore(agent, dead2.sessionId).expect(200)).body);
    expect(third.scene.id).toBe('sala');
    expect(third.attemptNumber).toBe(3);
    expect(await GameSession.countDocuments({ status: 'in_progress' })).toBe(1);
    expect(await GameSession.countDocuments({ status: 'failed' })).toBe(2);
  });

  it('reiniciar a mitad de partida tras volver deja la perdida sin volver a abrirse', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    const back = parse((await restore(agent, dead.sessionId).expect(200)).body);
    await step(agent, back.sessionId, 'pasillo');
    expect((await abandon(agent, back.sessionId)).status).toBe(200);
    // La perdida ya se retomó una vez: no se puede abrir otra a partir de ella.
    expect((await restore(agent, dead.sessionId)).status).toBe(409);
    const fresh = await start(agent, book.id);
    expect(fresh.scene.id).toBe('inicio');
    expect(fresh.attemptNumber).toBe(3);
    // Y el final de la perdida sigue contando.
    const again = await step(agent, fresh.sessionId, 'frasco');
    expect(again.report?.endingsDiscovered).toEqual({ found: 1, total: 3 });
  });

  it('reiniciar desde un final empieza de cero con el mismo perfil y no pierde lo descubierto', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    expect(dead.status).toBe('failed');
    const next = await start(agent, book.id);
    expect(next.sessionId).not.toBe(dead.sessionId);
    expect(next.scene.id).toBe('inicio');
    expect(next.status).toBe('in_progress');
    expect(next.checkpointReached).toBeUndefined();
    expect(next.attemptNumber).toBe(2);
    expect(await GameSession.findById(dead.sessionId).lean()).toMatchObject({ status: 'failed' });
  });

  it('terminar el juego y volver a jugar conserva los finales descubiertos', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    const back = parse((await restore(agent, dead.sessionId).expect(200)).body);
    const done = await step(agent, back.sessionId, 'puerta');
    expect(done.status).toBe('completed');
    expect(done.report?.endingsDiscovered).toEqual({ found: 2, total: 3 });
    const again = await start(agent, book.id);
    const lost = await step(agent, again.sessionId, 'frasco');
    expect(lost.report?.endingsDiscovered).toEqual({ found: 2, total: 3 });
  });

  it('recargar en medio, tras volver, devuelve la misma partida sin repetir el aviso', async () => {
    const { agent, book } = await world();
    const dead = await dieAfterSala(agent, book.id);
    const back = parse((await restore(agent, dead.sessionId).expect(200)).body);
    const current = await agent.get(`/api/game/${book.id}/sessions/current`).expect(200);
    const reloaded = parse(current.body.session);
    expect(reloaded.sessionId).toBe(back.sessionId);
    expect(reloaded.scene.id).toBe('sala');
    expect(reloaded.checkpointReached).toBeUndefined();
    expect(reloaded.checkpointAvailable).toBeUndefined();
  });

  it('en el modo prueba del equipo el recorrido completo no cuenta y no ensucia las cuentas reales', async () => {
    const { app, book, agent } = await world();
    const staff = await loginAgent(app, 'admin@ejemplo.com');
    const dead = await dieAfterSala(staff, book.id);
    const back = parse((await restore(staff, dead.sessionId).expect(200)).body);
    const dead2 = await dieFromSala(staff, back.sessionId);
    expect(dead2.isTest).toBe(true);
    expect(await GameSession.countDocuments({ isTest: true })).toBe(2);
    // La lectora real no ve nada de lo del equipo.
    const mine = await start(agent, book.id);
    expect(mine.isTest).toBe(false);
    expect(mine.attemptNumber).toBe(1);
  });
});
