import {
  adminGameStoriesQuerySchema,
  gameChoiceRequestSchema,
  gameReadyRequestSchema,
  gameStartRequestSchema,
  objectIdSchema,
} from '@libro/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { createGameController } from '../controllers/game.controller.js';
import type { Guards } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

type GameController = ReturnType<typeof createGameController>;

const bookParams = z.object({ bookId: objectIdSchema });
const sessionParams = z.object({ sessionId: objectIdSchema });

/**
 * `/game`: partidas del lector. El servicio comprueba en CADA petición sesión, desbloqueo y que la decisión sea de la
 * escena actual; el cliente solo manda el id de la decisión.
 */
export function createGameRouter(controller: GameController, guards: Guards): Router {
  const router = Router();
  router.use(guards.requireAuth);
  // El perfil (género, color y «sin límite de tiempo») es opcional: sin cuerpo se usan los valores por defecto.
  router.post(
    '/:bookId/sessions',
    validate({
      params: bookParams,
      body: z.preprocess((value) => value ?? {}, gameStartRequestSchema),
    }),
    controller.start,
  );
  router.get('/:bookId/sessions/current', validate({ params: bookParams }), controller.current);
  router.get('/sessions/:sessionId', validate({ params: sessionParams }), controller.get);
  router.post(
    '/sessions/:sessionId/choices',
    validate({ params: sessionParams, body: gameChoiceRequestSchema }),
    controller.choose,
  );
  // La persona ya leyó la escena: arranca el reloj de su decisión.
  router.post(
    '/sessions/:sessionId/ready',
    validate({ params: sessionParams, body: gameReadyRequestSchema }),
    controller.ready,
  );
  // El cliente avisa que se acabó el tiempo; el servidor lo comprueba con su reloj y resuelve.
  router.post(
    '/sessions/:sessionId/timeout',
    validate({ params: sessionParams }),
    controller.timeout,
  );
  // Reiniciar: la partida en curso se cierra como abandonada (después la web llama a `POST /:bookId/sessions`).
  router.post(
    '/sessions/:sessionId/abandon',
    validate({ params: sessionParams }),
    controller.abandon,
  );
  // Tras perder: se abre otra partida copiada del último punto de control (la perdida queda tal cual).
  router.post(
    '/sessions/:sessionId/checkpoint-restore',
    validate({ params: sessionParams }),
    controller.restoreCheckpoint,
  );
  return router;
}

/** `/admin/game-stories` (solo ADMIN, solo lectura): la historia no se edita en el panel. */
export function createAdminGameRouter(controller: GameController, guards: Guards): Router {
  const router = Router();
  router.use(guards.requireAuth, guards.requireRole('ADMIN'));
  router.get('/', validate({ query: adminGameStoriesQuerySchema }), controller.listStories);
  return router;
}
