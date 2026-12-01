/**
 * Para la ilustradora: qué parte de la imagen 16:9 de una escena se ve en cada pantalla (la columna de lectura tapa la
 * izquierda en horizontal y lo que sobra se recorta) y qué zonas clicables de la historia quedan tapadas. Es un cálculo
 * (modelo de `@libro/game-core/layout`); no necesita base de datos ni servidor.
 *   npm run game:coverage -w apps/api -- ../../docs/fuente/juego.json            tablas en consola
 *   npm run game:coverage -w apps/api -- ../../docs/fuente/juego.json --csv salida.csv
 * Sin archivo usa la historia de ejemplo. La salida lleva SOLO ids y porcentajes (nunca texto) y el CSV de zonas
 * clicables se escribe donde se indique (debe ser una carpeta que git ignore; nada se commitea).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  columnWidth,
  commonZone,
  ejemploEstadoStory,
  hiddenHotspots,
  STAGE_LAYOUTS,
  visibleZone,
} from '@libro/game-core';
import { loadStoryFile, StoryFileError } from '../src/seed/storyFile.js';

const args = process.argv.slice(2);
const csvAt = args.indexOf('--csv');
const csvPath = csvAt >= 0 ? args[csvAt + 1] : undefined;
const file =
  process.env['GAME_STORY_FILE'] ??
  // Sin `--csv` no hay ningún argumento que saltarse (el primero es el archivo).
  args.find((arg, i) => !arg.startsWith('--') && !(csvAt >= 0 && i === csvAt + 1));

/** El CSV lleva los ids de escena (parte de la historia): solo se escribe donde git no pueda versionarlo. */
function ignoredByGit(path: string): boolean {
  try {
    const target = resolve(path);
    execFileSync('git', ['-C', dirname(target), 'check-ignore', '-q', target], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

try {
  const story = file ? loadStoryFile(file) : ejemploEstadoStory;
  const percent = (value: number) => Math.round(value * 10) / 10;
  console.table(
    Object.fromEntries(
      STAGE_LAYOUTS.map((layout) => {
        const zone = visibleZone(layout);
        return [
          layout.id,
          {
            'columna_tapa_%_ancho': percent((columnWidth(layout) / layout.width) * 100),
            'visible_x_%': `${zone.left}–${zone.right}`,
            'visible_y_%': `${zone.top}–${zone.bottom}`,
          },
        ];
      }),
    ),
  );
  const landscape = STAGE_LAYOUTS.filter((layout) => layout.width > layout.height);
  const common = commonZone(landscape);
  console.log(
    `Zona visible en todas las pantallas horizontales: x ${common.left}–${common.right} %, y ${common.top}–${common.bottom} %`,
  );
  const hidden = hiddenHotspots(story);
  const rows = hidden.map((spot) => [spot.sceneId, spot.choiceId, spot.layouts.join(' ')]);
  if (csvPath && file && !ignoredByGit(csvPath)) {
    console.error(
      'No se escribió: el destino debe ser una carpeta que git ignore (p. ej. docs/fuente/).',
    );
    process.exitCode = 1;
  } else if (csvPath) {
    const header = ['escena', 'opcion', 'pantallas_donde_no_se_ve'];
    writeFileSync(csvPath, [header, ...rows].map((row) => row.join(',')).join('\n') + '\n');
    console.log(`CSV escrito: ${csvPath} (${rows.length} zonas clicables tapadas)`);
  } else {
    console.log(`Zonas clicables que alguna pantalla no muestra: ${rows.length}`);
    for (const [scene, choice, layouts] of rows) console.log(`  ${scene} · ${choice}: ${layouts}`);
  }
} catch (error) {
  if (error instanceof StoryFileError) {
    console.error(error.message);
    for (const detail of error.details) console.error(`  - ${detail}`);
  } else {
    console.error(error instanceof Error ? error.name : 'Error desconocido');
  }
  process.exitCode = 1;
}
