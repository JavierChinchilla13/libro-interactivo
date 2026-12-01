/**
 * Carga el juego de un libro en la base de datos. Uso:
 *   npm run seed:game -w apps/api                          historia de muestra sin estado (libro publicado de menor orden)
 *   GAME_SAMPLE=estado npm run seed:game -w apps/api       historia de EJEMPLO con estado (todo [PLACEHOLDER])
 *   GAME_STORY_FILE=ruta.json npm run seed:game -w apps/api    (o `... -- ruta.json`) la historia REAL desde un JSON LOCAL
 *   ... -- ruta.json --solo-verificar                      valida y resume sin tocar la base de datos
 *   BOOK_SLUG=libro-1                                      libro destino (por defecto el publicado de menor orden)
 *
 * El JSON real es inédito y NUNCA se commitea: debe vivir en una carpeta que git ignora (p. ej. `docs/fuente/`).
 * El script imprime un RESUMEN (cantidades, ids y códigos del validador) y NUNCA el texto de la historia. Es idempotente:
 * repetirlo con la misma historia no duplica ni cambia nada.
 */
import { assertValidStory, ejemploEstadoStory, libro1Story, validateStory } from '@libro/game-core';
import { parseEnv } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/db/connect.js';
import { Book } from '../src/models/Book.js';
import { seedGameStory } from '../src/seed/gameStory.js';
import { loadStoryFile, StoryFileError, summarizeStory } from '../src/seed/storyFile.js';

const args = process.argv.slice(2);
const checkOnly = args.includes('--solo-verificar');
const filePath = process.env['GAME_STORY_FILE'] ?? args.find((arg) => !arg.startsWith('--'));

function printSummary(summary: ReturnType<typeof summarizeStory>): void {
  console.log(
    `Escenas: ${summary.scenes} (con temporizador: ${summary.timedScenes}, de detección: ${summary.detectionScenes})`,
  );
  const { death, captured, escape } = summary.endingsByCategory;
  console.log(
    `Finales: ${summary.endings} (muerte: ${death}, encierro: ${captured}, escape: ${escape})`,
  );
  console.log(`Objetos: ${summary.items.length} (de tipo mapa: ${summary.mapItems})`);
  console.log(`Decisiones con requisito: ${summary.lockedChoices}`);
  console.log(
    `Bienvenida: ${summary.welcome ? 'sí' : 'no'}; opciones de modo: ${summary.modeOptions}; perfiles: ${summary.profiles}; finales con resultado: ${summary.endingsWithResult}`,
  );
  console.log(
    `Escenas con decisión por sonido: ${summary.soundScenes}; imágenes de ambiente: ${summary.ambienceImages}`,
  );
  if (summary.issues.length === 0) {
    console.log('Validador: sin advertencias ni errores');
  } else {
    console.log(
      `Validador: ${summary.issues.length} problema(s) (solo código y escena, sin texto):`,
    );
    for (const issue of summary.issues)
      console.log(`  - [${issue.code}]${issue.sceneId ? ` ${issue.sceneId}` : ''}`);
  }
}

try {
  let story = process.env['GAME_SAMPLE'] === 'estado' ? ejemploEstadoStory : libro1Story;
  if (filePath) {
    story = loadStoryFile(filePath);
    const summary = summarizeStory(story);
    printSummary(summary);
    if (summary.issues.length > 0) {
      console.error('La historia no es válida: no se cargó nada.');
      process.exit(1);
    }
  } else {
    assertValidStory(story);
    if (checkOnly) printSummary(summarizeStory(story, validateStory(story)));
  }
  if (checkOnly) {
    console.log('Verificación terminada (no se tocó la base de datos).');
  } else {
    const env = parseEnv();
    await connectDb(env.MONGODB_URI);
    const slug = process.env['BOOK_SLUG'];
    const book = slug
      ? await Book.findOne({ slug })
      : await Book.findOne({ status: 'published' }).sort({ order: 1 });
    if (!book) {
      console.error('No hay un libro donde cargar el juego (crea o publica uno primero).');
      process.exit(1);
    }
    const result = await seedGameStory({ bookId: book.id, story });
    console.log(
      `${result.created ? 'Juego cargado' : 'El juego ya estaba al día'}: versión ${result.version}, libro ${book.id}, historia ${result.id}`,
    );
  }
} catch (error) {
  // Nunca se imprime el contenido del archivo: solo el motivo y las rutas de los campos con problemas.
  if (error instanceof StoryFileError) {
    console.error(error.message);
    for (const detail of error.details) console.error(`  - ${detail}`);
  } else {
    console.error(error instanceof Error ? error.name : 'Error desconocido');
  }
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
