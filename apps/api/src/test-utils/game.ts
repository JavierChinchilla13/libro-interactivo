import type TestAgent from 'supertest/lib/agent.js';
import { GameSession } from '../models/GameSession.js';

/**
 * Decide como la web: manda la escena desde la que se elige y, si el reloj de esa escena aún no arrancó, avisa antes de
 * que ya se leyó. Sin `sceneId` usa aquella en la que está la partida (si la partida no existe, cualquiera: la petición
 * debe fallar por otro motivo). Para probar el servidor sin ese aviso hay que llamar a la ruta directamente.
 */
export async function chooseInGame(
  agent: TestAgent,
  sessionId: string,
  choiceId: string,
  sceneId?: string,
) {
  const stored = await GameSession.findById(sessionId).lean();
  const from = sceneId ?? stored?.currentSceneId ?? 'inicio';
  if (stored && !stored.deadlineAt && from === stored.currentSceneId) {
    await readyInGame(agent, sessionId, from);
  }
  return agent.post(`/api/game/sessions/${sessionId}/choices`).send({ choiceId, sceneId: from });
}

/** Avisa como la web de que ya se leyó la escena: arranca el reloj de la decisión actual (o de `sceneId`). */
export async function readyInGame(agent: TestAgent, sessionId: string, sceneId?: string) {
  const from = sceneId ?? (await GameSession.findById(sessionId).lean())?.currentSceneId;
  return agent.post(`/api/game/sessions/${sessionId}/ready`).send({ sceneId: from ?? 'inicio' });
}
