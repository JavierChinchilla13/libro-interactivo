import { dropFirstSentence, firstMatch, PARAGRAPH_BREAK } from './conditions.js';
import { resolveGenderText } from './gender.js';
import type {
  ChoiceRequirement,
  Ending,
  EndingCategory,
  GameState,
  PlayerProfile,
  ProfileId,
  PublicScene,
  Scene,
  SceneChoice,
  Story,
} from './types.js';

/** Índice de escenas por id (se calcula una vez por historia). */
export function indexScenes(story: Story): Map<string, Scene> {
  return new Map(story.scenes.map((scene) => [scene.id, scene]));
}

/** Perfil por defecto (para historias y partidas sin configuración). */
export const DEFAULT_PROFILE: PlayerProfile = { gender: 'neutro', orbColor: '' };

/** Id de la decisión que el motor agrega cuando se activa una regla de detección. */
export const CAUGHT_CHOICE_ID = 'caught';
const DEFAULT_CAUGHT_LABEL = '[PLACEHOLDER] Continuar';
const DEFAULT_LOCKED_HINT = 'Necesitas: {objeto}';
const DEFAULT_LOCKED_OTHER = 'No disponible por ahora';

/**
 * El perfil del informe: se aplica el PRIMERO que se cumpla. Escapó tras la celda; escapó sin detecciones; escapó con
 * algún objeto; escapó sin objetos; no escapó.
 */
export function profileOf(state: GameState, ending: Pick<Ending, 'kind'>): ProfileId {
  if (ending.kind !== 'completed') return 'not-escaped';
  if (state.jailUsed) return 'escaped-after-jail';
  if (state.detections === 0) return 'escaped-unseen';
  return state.items.length > 0 ? 'escaped-with-items' : 'escaped-without-items';
}

/** La categoría de un final (la deduce de `kind` si la historia no la trae). */
export function endingCategory(ending: Ending): EndingCategory {
  return ending.category ?? (ending.kind === 'completed' ? 'escape' : 'death');
}

function endingOf(story: Story, scene: Scene): Ending | undefined {
  return scene.endingKey === undefined
    ? undefined
    : story.endings.find((candidate) => candidate.key === scene.endingKey);
}

// --- Requisitos ---------------------------------------------------------------------------------------------------

/**
 * Cómo se comprueba cada campo de `ChoiceRequirement`. Para un requisito nuevo: un campo en el tipo y una función aquí.
 */
const REQUIREMENT_CHECKS: {
  [K in keyof ChoiceRequirement]-?: (
    value: NonNullable<ChoiceRequirement[K]>,
    state: GameState,
  ) => boolean;
} = {
  items: (items, state) => items.every((id) => state.items.includes(id)),
  maxDetections: (max, state) => state.detections <= max,
};

/** ¿Se cumple el requisito de una decisión con este estado? Sin requisito, siempre. */
export function meetsRequirement(
  requires: ChoiceRequirement | undefined,
  state: GameState,
): boolean {
  if (!requires) return true;
  return (Object.keys(REQUIREMENT_CHECKS) as (keyof ChoiceRequirement)[]).every((key) => {
    const value = requires[key];
    if (value === undefined) return true;
    // El tipo de `value` depende de `key`: las dos funciones comparten la tabla de arriba.
    return (REQUIREMENT_CHECKS[key] as (v: unknown, s: GameState) => boolean)(value, state);
  });
}

/** El aviso de una decisión bloqueada (sin resolver variantes de género). */
export function lockedHintOf(story: Story, choice: SceneChoice, state: GameState): string {
  if (choice.lockedHint !== undefined) return choice.lockedHint;
  const missing = (choice.requires?.items ?? []).filter((id) => !state.items.includes(id));
  if (missing.length === 0) return DEFAULT_LOCKED_OTHER;
  const names = missing.map((id) => story.items?.find((item) => item.id === id)?.name ?? id);
  return (story.lockedHintTemplate ?? DEFAULT_LOCKED_HINT).replace('{objeto}', names.join(', '));
}

// --- Detección (UNA sola regla, aquí) -----------------------------------------------------------------------------

/**
 * Las decisiones que de verdad tiene la persona ahora. Es el ÚNICO lugar donde viven las reglas de detección: en una
 * escena de detección que alcanza el umbral, la única salida es la celda; después de haber salido de la celda, la
 * siguiente detección (cualquier escena de detección) lleva al encierro definitivo. El total de detecciones nunca se
 * reinicia. (Supuesto: la escena de detección se muestra completa —su texto es la alerta— y solo cambia a dónde se
 * puede ir.) Si la narración real pide otra cosa, se cambia solo esta función.
 */
export function effectiveChoices(story: Story, state: GameState, scene: Scene): SceneChoice[] {
  const rules = story.detection;
  if (!rules || !scene.effects?.detection) return scene.choices;
  if (!state.jailUsed && state.detections < rules.threshold) return scene.choices;
  return [
    {
      id: CAUGHT_CHOICE_ID,
      label: rules.caughtLabel ?? DEFAULT_CAUGHT_LABEL,
      nextSceneId: state.jailUsed ? rules.lockedSceneId : rules.jailSceneId,
      auto: true,
    },
  ];
}

/** Decisiones elegibles (con su requisito cumplido) de una escena en este estado. */
export function availableChoices(story: Story, state: GameState, scene: Scene): SceneChoice[] {
  return effectiveChoices(story, state, scene).filter((choice) =>
    meetsRequirement(choice.requires, state),
  );
}

/**
 * ¿La decisión de esta escena corre contra reloj en este estado? No en un final, y tampoco cuando lo único que queda es
 * un «Continuar» (narración o captura): no hay nada que decidir.
 */
export function isTimedScene(story: Story, scene: Scene, state: GameState): boolean {
  if (scene.timerSeconds === undefined || scene.endingKey !== undefined) return false;
  return !effectiveChoices(story, state, scene).some((choice) => choice.auto);
}

// --- Estado -------------------------------------------------------------------------------------------------------

const union = (current: readonly string[], added: readonly string[] | undefined): string[] =>
  added && added.length > 0 ? [...new Set([...current, ...added])] : [...current];

/** Entra a una escena: la registra y aplica sus efectos (objetos, detección, personajes). */
function enter(state: GameState, scene: Scene): GameState {
  const effects = scene.effects;
  return {
    ...state,
    sceneId: scene.id,
    visited: [...state.visited, scene.id],
    items: union(state.items, effects?.grantItem),
    met: union(state.met, effects?.meet),
    detections: state.detections + (effects?.detection ? 1 : 0),
    wounded: state.wounded || effects?.wound === true,
  };
}

/** Estado de una partida nueva: en la escena inicial, con sus efectos ya aplicados. */
export function initialState(story: Story, profile: PlayerProfile = DEFAULT_PROFILE): GameState {
  const start = startScene(story);
  return enter(
    {
      sceneId: start.id,
      detections: 0,
      items: [],
      jailUsed: false,
      wounded: false,
      gender: profile.gender,
      orbColor: profile.orbColor,
      met: [],
      visited: [],
      decisions: [],
    },
    start,
  );
}

/** Estado mínimo en una escena (para historias sin estado y pruebas que solo conocen el id de la escena). */
export function stateAt(sceneId: string, profile: PlayerProfile = DEFAULT_PROFILE): GameState {
  return {
    sceneId,
    detections: 0,
    items: [],
    jailUsed: false,
    wounded: false,
    gender: profile.gender,
    orbColor: profile.orbColor,
    met: [],
    visited: [sceneId],
    decisions: [],
  };
}

// --- Vista pública ------------------------------------------------------------------------------------------------

/** Pone las decisiones en el orden que dio el servidor; las que no estén en él van al final, en su orden. */
function inOrder<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[] | undefined,
): T[] {
  if (!order) return [...items];
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort(
    (a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length),
  );
}

/**
 * El texto con el que se muestra la escena en este estado: la primera variante que se cumpla (o el texto base) y, antes,
 * el primer prefijo que se cumpla. Cada pieza se resuelve con el género antes de unirlas (así «sin la primera oración»
 * corta el texto que de verdad se lee).
 */
export function sceneText(scene: Scene, state: GameState): string {
  const resolve = (value: string) => resolveGenderText(value, state.gender);
  const variant = scene.variants?.[firstMatch(scene.variants, state)];
  const base = !variant
    ? resolve(scene.text)
    : variant.dropFirstSentence
      ? dropFirstSentence(resolve(scene.text))
      : resolve(variant.text as string);
  const prefix = scene.prefix?.[firstMatch(scene.prefix, state)];
  return prefix ? `${resolve(prefix.text)}${PARAGRAPH_BREAK}${base}` : base;
}

export interface PublicSceneOptions {
  /** Orden (ids) en que se muestran las decisiones: lo decide y guarda el servidor. */
  choiceOrder?: readonly string[] | undefined;
}

/**
 * Vista pública de una escena: nunca incluye a dónde lleva cada decisión, sus requisitos exactos ni los efectos (el
 * cliente no debe poder deducir cuál decisión es mortal). De una decisión bloqueada solo salen `locked` y su aviso. El
 * texto sale con las variantes de género ya resueltas.
 */
export function toPublicScene(
  story: Story,
  scene: Scene,
  state?: GameState,
  options: PublicSceneOptions = {},
): PublicScene {
  const current = state ?? stateAt(scene.id);
  const gender = current.gender;
  const text = (value: string) => resolveGenderText(value, gender);
  const ending = endingOf(story, scene);
  return {
    id: scene.id,
    ...(scene.title !== undefined ? { title: text(scene.title) } : {}),
    background: scene.background,
    layers: scene.layers,
    text: sceneText(scene, current),
    ...(scene.notice
      ? { notice: { text: text(scene.notice.text), buttonLabel: text(scene.notice.buttonLabel) } }
      : {}),
    choices: inOrder(effectiveChoices(story, current, scene), options.choiceOrder).map((choice) => {
      const available = meetsRequirement(choice.requires, current);
      return {
        id: choice.id,
        label: text(choice.label),
        ...(choice.hotspot ? { hotspot: choice.hotspot } : {}),
        ...(choice.auto ? { auto: true as const } : {}),
        ...(choice.sound
          ? { sound: { ...choice.sound, subtitle: text(choice.sound.subtitle) } }
          : {}),
        ...(available
          ? {}
          : { locked: true as const, lockedHint: text(lockedHintOf(story, choice, current)) }),
      };
    }),
    ...(scene.timerSeconds !== undefined && isTimedScene(story, scene, current)
      ? { timerSeconds: scene.timerSeconds }
      : {}),
    ...(ending
      ? {
          ending: {
            key: ending.key,
            kind: ending.kind,
            category: endingCategory(ending),
            title: text(ending.title),
            text: text(ending.text),
          },
        }
      : {}),
  };
}

// --- Transiciones -------------------------------------------------------------------------------------------------

export type Transition =
  | {
      ok: true;
      scene: Scene;
      ending?: Ending;
      /** El estado nuevo, ya en la escena de destino. */
      state: GameState;
      /** La decisión que se tomó (en un tiempo agotado, la que eligió el azar). */
      choiceId: string;
      timedOut: boolean;
    }
  | {
      ok: false;
      reason:
        'UNKNOWN_SCENE' | 'UNKNOWN_CHOICE' | 'ALREADY_ENDED' | 'LOCKED' | 'NO_AVAILABLE_CHOICE';
    };

function step(
  story: Story,
  state: GameState,
  choice: SceneChoice,
  current: Scene,
  timedOut: boolean,
): Transition {
  const next = indexScenes(story).get(choice.nextSceneId);
  if (!next) return { ok: false, reason: 'UNKNOWN_SCENE' };
  const rules = story.detection;
  // Salir de la celda por la vía concreta: queda marcado «ya estuvo» (las detecciones no se reinician).
  const leavesJail =
    rules !== undefined &&
    current.id === rules.jailSceneId &&
    rules.jailExitChoiceIds.includes(choice.id);
  const base: GameState = {
    ...state,
    decisions: [
      ...state.decisions,
      {
        sceneId: current.id,
        choiceId: choice.id,
        timedOut,
        ...(choice.auto ? { auto: true as const } : {}),
      },
    ],
    ...(leavesJail ? { jailUsed: true } : {}),
  };
  const ending = endingOf(story, next);
  return {
    ok: true,
    scene: next,
    ...(ending ? { ending } : {}),
    state: enter(base, next),
    choiceId: choice.id,
    timedOut,
  };
}

/**
 * Aplica una decisión desde la escena actual y devuelve también el estado nuevo. Acepta el estado de la partida o, en
 * historias sin estado, solo el id de la escena. `UNKNOWN_CHOICE` si la decisión no pertenece a esa escena;
 * `LOCKED` si su requisito no se cumple.
 */
export function applyChoice(story: Story, from: string | GameState, choiceId: string): Transition {
  const state = typeof from === 'string' ? stateAt(from) : from;
  const current = indexScenes(story).get(state.sceneId);
  if (!current) return { ok: false, reason: 'UNKNOWN_SCENE' };
  if (current.endingKey !== undefined) return { ok: false, reason: 'ALREADY_ENDED' };
  const choice = effectiveChoices(story, state, current).find((c) => c.id === choiceId);
  if (!choice) return { ok: false, reason: 'UNKNOWN_CHOICE' };
  if (!meetsRequirement(choice.requires, state)) return { ok: false, reason: 'LOCKED' };
  return step(story, state, choice, current, false);
}

/**
 * Se acabó el tiempo: toma la decisión que la escena indica (`onTimeout`) o, si no indica ninguna o está bloqueada, UNA
 * al azar entre las disponibles, y la registra como «tiempo agotado». `rng` es inyectable (devuelve un número en [0, 1)) para poder probarlo con un azar fijo.
 */
export function applyTimeout(story: Story, from: GameState, rng: () => number): Transition {
  const current = indexScenes(story).get(from.sceneId);
  if (!current) return { ok: false, reason: 'UNKNOWN_SCENE' };
  if (current.endingKey !== undefined) return { ok: false, reason: 'ALREADY_ENDED' };
  const options = availableChoices(story, from, current);
  const picked =
    options.find((choice) => choice.id === current.onTimeout) ??
    options[Math.min(options.length - 1, Math.floor(rng() * options.length))];
  if (!picked) return { ok: false, reason: 'NO_AVAILABLE_CHOICE' };
  return step(story, from, picked, current, true);
}

/** Escena inicial. */
export function startScene(story: Story): Scene {
  const scene = indexScenes(story).get(story.startSceneId);
  if (!scene) throw new Error(`La escena inicial no existe: ${story.startSceneId}`);
  return scene;
}

/**
 * Todos los caminos (listas de decisiones) desde el inicio hasta un final, SIN estado (ignora requisitos y detecciones).
 * Sirve para probar historias pequeñas; una historia con estado se explora con `exploreStates` (validate.ts), que no
 * enumera caminos.
 */
export function allPaths(story: Story): { choices: string[]; endingKey: string }[] {
  const scenes = indexScenes(story);
  const out: { choices: string[]; endingKey: string }[] = [];
  const walk = (sceneId: string, taken: string[], seen: ReadonlySet<string>) => {
    const scene = scenes.get(sceneId);
    if (!scene || seen.has(sceneId)) return;
    if (scene.endingKey !== undefined) {
      out.push({ choices: taken, endingKey: scene.endingKey });
      return;
    }
    const nextSeen = new Set(seen).add(sceneId);
    for (const choice of scene.choices) walk(choice.nextSceneId, [...taken, choice.id], nextSeen);
  };
  walk(story.startSceneId, [], new Set());
  return out;
}
