import { ejemploEstadoStory } from '@libro/game-core';
import { describe, expect, it } from 'vitest';
import { GameStory } from '../models/GameStory.js';
import { useTestDb } from '../test-utils/db.js';
import { createBook } from '../test-utils/quizFixtures.js';
import { seedGameStory } from './gameStory.js';

useTestDb();

describe('guardar la historia ampliada', () => {
  it('conserva bienvenida, pregunta de modo, perfiles, resultados y ambientes', async () => {
    const book = await createBook();
    const story = structuredClone(ejemploEstadoStory);
    story.ambience = {
      bright: { url: 'https://example.test/b.png', alt: 'claro', width: 16, height: 9 },
    };
    await seedGameStory({ bookId: book.id, story });
    const stored = await GameStory.findOne({ bookId: book.id }).lean();
    expect(stored?.welcome).toBe(story.welcome);
    expect(stored?.modeQuestion).toEqual(story.modeQuestion);
    expect(stored?.profiles).toEqual(story.profiles);
    expect(stored?.ambience).toEqual(story.ambience);
    expect((stored?.endings as { result?: string }[])[0]?.result).toBeDefined();
  });
});
