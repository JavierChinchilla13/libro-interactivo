import {
  gameAbandonResponseSchema,
  gameCurrentResponseSchema,
  gameSessionResponseSchema,
  type GameStartRequest,
} from '@libro/shared';
import { apiRequest } from '../../shared/api/client';

/** Llamadas del juego. El servidor decide el acceso, el reloj y cada transición; el cliente solo manda ids. */
export const gameApi = {
  /** La partida en curso del libro (`session: null` si no hay y toca elegir el perfil). */
  current: (bookId: string) =>
    apiRequest(`/game/${bookId}/sessions/current`, gameCurrentResponseSchema),
  start: (bookId: string, profile?: GameStartRequest) =>
    apiRequest(`/game/${bookId}/sessions`, gameSessionResponseSchema, {
      method: 'POST',
      ...(profile ? { body: profile } : {}),
    }),
  get: (sessionId: string) => apiRequest(`/game/sessions/${sessionId}`, gameSessionResponseSchema),
  /** `sceneId`: desde dónde se eligió; si la partida ya avanzó, el servidor devuelve la actual sin aplicarla. */
  choose: (sessionId: string, choiceId: string, sceneId: string) =>
    apiRequest(`/game/sessions/${sessionId}/choices`, gameSessionResponseSchema, {
      method: 'POST',
      body: { choiceId, sceneId },
    }),
  /** Ya se leyó la escena: arranca el reloj de su decisión (si lo tiene y sigue siendo la actual). */
  ready: (sessionId: string, sceneId: string) =>
    apiRequest(`/game/sessions/${sessionId}/ready`, gameSessionResponseSchema, {
      method: 'POST',
      body: { sceneId },
    }),
  /** Se acabó el tiempo: el servidor lo comprueba con su reloj y elige al azar entre lo disponible. */
  timeout: (sessionId: string) =>
    apiRequest(`/game/sessions/${sessionId}/timeout`, gameSessionResponseSchema, {
      method: 'POST',
    }),
  /** Reiniciar: cierra la partida en curso (después se empieza otra). */
  abandon: (sessionId: string) =>
    apiRequest(`/game/sessions/${sessionId}/abandon`, gameAbandonResponseSchema, {
      method: 'POST',
    }),
  /** Tras perder: abre una partida nueva desde el último punto de control, que solo conoce el servidor. */
  restoreCheckpoint: (sessionId: string) =>
    apiRequest(`/game/sessions/${sessionId}/checkpoint-restore`, gameSessionResponseSchema, {
      method: 'POST',
    }),
};
