import type {
  AdminGameStoriesQuery,
  GameChoiceRequest,
  GameReadyRequest,
  GameStartRequest,
} from '@libro/shared';
import type { RequestHandler } from 'express';
import { getAuth } from '../middleware/auth.js';
import { getInput } from '../middleware/validate.js';
import type { GameService } from '../services/game.service.js';

export function createGameController(game: GameService) {
  const start: RequestHandler = async (_req, res) => {
    const { body, params } = getInput<GameStartRequest, unknown, { bookId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.start(getAuth(res), params.bookId, body));
  };

  const current: RequestHandler = async (_req, res) => {
    const { params } = getInput<unknown, unknown, { bookId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.current(getAuth(res), params.bookId));
  };

  const get: RequestHandler = async (_req, res) => {
    const { params } = getInput<unknown, unknown, { sessionId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.get(getAuth(res), params.sessionId));
  };

  const choose: RequestHandler = async (_req, res) => {
    const { body, params } = getInput<GameChoiceRequest, unknown, { sessionId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    const { choiceId, sceneId } = body;
    res.json(await game.choose(getAuth(res), params.sessionId, choiceId, sceneId));
  };

  const ready: RequestHandler = async (_req, res) => {
    const { body, params } = getInput<GameReadyRequest, unknown, { sessionId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.ready(getAuth(res), params.sessionId, body.sceneId));
  };

  const timeout: RequestHandler = async (_req, res) => {
    const { params } = getInput<unknown, unknown, { sessionId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.timeout(getAuth(res), params.sessionId));
  };

  const abandon: RequestHandler = async (_req, res) => {
    const { params } = getInput<unknown, unknown, { sessionId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.abandon(getAuth(res), params.sessionId));
  };

  const restoreCheckpoint: RequestHandler = async (_req, res) => {
    const { params } = getInput<unknown, unknown, { sessionId: string }>(res);
    res.set('Cache-Control', 'private, no-store');
    res.json(await game.restoreCheckpoint(getAuth(res), params.sessionId));
  };

  const listStories: RequestHandler = async (_req, res) => {
    const { query } = getInput<unknown, AdminGameStoriesQuery>(res);
    res.json(await game.listStories(query.bookId));
  };

  return { start, current, get, choose, ready, timeout, abandon, restoreCheckpoint, listStories };
}
