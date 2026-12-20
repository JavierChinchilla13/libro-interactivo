import { CONDITION_KEYS, dropFirstSentence, firstMatch } from './conditions.js';
import {
  availableChoices,
  applyChoice,
  CAUGHT_CHOICE_ID,
  endingCategory,
  indexScenes,
  initialState,
} from './engine.js';
import { genderVariantErrors, resolveGenderText } from './gender.js';
import {
  GENDERS,
  LAYER_ANIMATIONS,
  PROFILE_IDS,
  type Condition,
  type GameState,
  type Scene,
  type Story,
} from './types.js';

export interface ValidationIssue {
  code:
    | 'EMPTY_STORY'
    | 'DUPLICATE_SCENE'
    | 'MISSING_START'
    | 'MISSING_TARGET'
    | 'DUPLICATE_CHOICE'
    | 'DEAD_END'
    | 'ENDING_WITH_CHOICES'
    | 'UNKNOWN_ENDING'
    | 'DUPLICATE_ENDING'
    | 'UNREACHABLE'
    | 'NO_COMPLETED_ENDING'
    | 'UNWINNABLE'
    | 'BAD_GEOMETRY'
    | 'BAD_ANIMATION'
    | 'BAD_GENDER_VARIANT'
    | 'BAD_TIMER'
    | 'BAD_ENDING_CATEGORY'
    | 'UNKNOWN_ITEM'
    | 'MISSING_ITEM_SOURCE'
    | 'REQUIREMENT_NEVER_MET'
    | 'MISSING_JAIL'
    | 'BAD_JAIL'
    | 'TRAPPED'
    | 'ENDING_NEVER_REACHED'
    | 'BAD_AUTO'
    | 'BAD_MODE'
    | 'BAD_PROFILES'
    | 'BAD_SOUND'
    | 'BAD_VARIANT'
    | 'VARIANT_NEVER_USED'
    | 'BAD_NOTICE'
    | 'BAD_CHECKPOINT'
    | 'BAD_TIMEOUT';
  message: string;
  sceneId?: string;
}

const inPercent = (value: number) => Number.isFinite(value) && value >= 0 && value <= 100;

/**
 * Tope del contador de detecciones al agrupar estados: como nunca se reinicia, por encima del umbral de la celda y del
 * mayor `maxDetections` de la historia todos los valores se comportan igual (sin esto una historia sin celda podría
 * crecer sin fin).
 */
function detectionCap(story: Story): number {
  const limits = story.scenes.flatMap((scene) =>
    scene.choices.map((choice) => choice.requires?.maxDetections ?? 0),
  );
  return Math.max(story.detection?.threshold ?? 0, ...limits) + 1;
}

/** Clave del estado ABSTRACTO: escena + detecciones + objetos + «ya estuvo en la celda». Lo demás no cambia el futuro. */
const stateKey = (state: GameState, cap: number): string =>
  `${state.sceneId}|${Math.min(state.detections, cap)}|${[...state.items].sort().join(',')}|${state.jailUsed ? 1 : 0}`;

export interface Exploration {
  /** Escenas alcanzables en algún estado. */
  scenes: Set<string>;
  /** Estados abstractos visitados. */
  states: number;
  /** Escenas (con decisiones) donde existe un estado alcanzable en el que ninguna decisión está disponible. */
  trapped: Set<string>;
  /** Escenas desde las que, en algún estado alcanzable, no se puede llegar a ningún final. */
  cannotFinish: Set<string>;
  /** Decisiones reales (`escena/decisión`) que están disponibles en algún estado alcanzable. */
  usableChoices: Set<string>;
  /** Finales (por clave) que alcanza alguna partida. */
  endings: Set<string>;
  /**
   * Variantes y prefijos que alguna partida llega a mostrar (los elige de verdad, no solo cumplen su condición), con la
   * clave `escena#v<i>` / `escena#p<i>`. Se evalúan en CADA transición, con su escena de origen y su última decisión.
   */
  usedVariants: Set<string>;
}

/**
 * Explora los ESTADOS ABSTRACTOS alcanzables (escena + detecciones + objetos + celda usada) con visitados: no enumera
 * caminos, así que el costo crece con los estados y no con las combinaciones de decisiones.
 */
export function exploreStates(story: Story): Exploration {
  const out: Exploration = {
    scenes: new Set(),
    states: 0,
    trapped: new Set(),
    cannotFinish: new Set(),
    usableChoices: new Set(),
    endings: new Set(),
    usedVariants: new Set(),
  };
  const scenes = indexScenes(story);
  // Anota qué variante y qué prefijo elegiría la escena `scene` al entrar con este estado (con su origen y su decisión).
  const markVariants = (scene: Scene, entered: GameState) => {
    const v = firstMatch(scene.variants ?? [], entered);
    if (v >= 0) out.usedVariants.add(`${scene.id}#v${v}`);
    const p = firstMatch(scene.prefix ?? [], entered);
    if (p >= 0) out.usedVariants.add(`${scene.id}#p${p}`);
  };
  if (!scenes.has(story.startSceneId)) return out;
  const trim = (state: GameState): GameState => ({ ...state, visited: [], decisions: [] });
  const cap = detectionCap(story);
  const start = initialState(story);
  markVariants(scenes.get(start.sceneId) as Scene, start);
  const first = trim(start);
  const seen = new Map<string, GameState>([[stateKey(first, cap), first]]);
  const edges = new Map<string, string[]>();
  const queue = [first];
  while (queue.length > 0) {
    const state = queue.pop() as GameState;
    const key = stateKey(state, cap);
    const scene = scenes.get(state.sceneId) as Scene;
    out.scenes.add(scene.id);
    const next: string[] = [];
    edges.set(key, next);
    if (scene.endingKey !== undefined) {
      out.endings.add(scene.endingKey);
      continue;
    }
    const options = availableChoices(story, state, scene);
    if (options.length === 0 && scene.choices.length > 0) out.trapped.add(scene.id);
    for (const choice of options) {
      out.usableChoices.add(`${scene.id}/${choice.id}`);
      const move = applyChoice(story, state, choice.id);
      if (!move.ok) continue;
      markVariants(move.scene, { ...move.state, visited: [scene.id, move.scene.id] });
      const moved = trim(move.state);
      const movedKey = stateKey(moved, cap);
      next.push(movedKey);
      if (!seen.has(movedKey)) {
        seen.set(movedKey, moved);
        queue.push(moved);
      }
    }
  }
  out.states = seen.size;

  // Desde qué estados se llega a un final (propagación hacia atrás).
  const finishing = new Set<string>();
  for (const [key, state] of seen) {
    if (scenes.get(state.sceneId)?.endingKey !== undefined) finishing.add(key);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key, targets] of edges) {
      if (!finishing.has(key) && targets.some((target) => finishing.has(target))) {
        finishing.add(key);
        changed = true;
      }
    }
  }
  for (const [key, state] of seen) {
    if (!finishing.has(key)) out.cannotFinish.add(state.sceneId);
  }
  return out;
}

/**
 * Valida una historia. Devuelve la lista de problemas (vacía = válida): inicio y destinos existentes, finales
 * coherentes, geometría, variantes de género de tres alternativas, temporizadores, la regla de detección (celda,
 * salidas, encierro), objetos exigidos que se pueden obtener, decisiones con requisito que alguna vez se cumplen, y —con
 * estados abstractos, no caminos— escenas inalcanzables, callejones (nadie puede elegir nada), partidas que no pueden
 * terminar, finales que nunca se alcanzan y al menos un final `completed` alcanzable.
 */
export function validateStory(story: Story): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (issue: ValidationIssue) => issues.push(issue);

  if (story.scenes.length === 0) {
    return [{ code: 'EMPTY_STORY', message: 'La historia no tiene escenas' }];
  }
  const byId = new Map<string, Scene>();
  for (const scene of story.scenes) {
    if (byId.has(scene.id)) {
      add({ code: 'DUPLICATE_SCENE', message: `Escena repetida: ${scene.id}`, sceneId: scene.id });
    }
    byId.set(scene.id, scene);
  }
  const endings = new Map<string, (typeof story.endings)[number]>();
  for (const ending of story.endings) {
    if (endings.has(ending.key)) {
      add({ code: 'DUPLICATE_ENDING', message: `Final repetido: ${ending.key}` });
    }
    endings.set(ending.key, ending);
    const category = endingCategory(ending);
    if ((ending.kind === 'completed') !== (category === 'escape')) {
      add({
        code: 'BAD_ENDING_CATEGORY',
        message: `El final ${ending.key} mezcla «${ending.kind}» con la categoría «${category}»`,
      });
    }
  }
  if (!byId.has(story.startSceneId)) {
    add({ code: 'MISSING_START', message: `La escena inicial no existe: ${story.startSceneId}` });
  }

  // Variantes de género mal formadas (en todo texto que ve la persona).
  const checkText = (text: string | undefined, where: string, sceneId?: string) => {
    for (const bad of genderVariantErrors(text ?? '')) {
      add({
        code: 'BAD_GENDER_VARIANT',
        message: `Variante de género sin tres alternativas en ${where} (${bad.length} caracteres)`,
        ...(sceneId ? { sceneId } : {}),
      });
    }
  };
  // `{objeto}` es el hueco del nombre del objeto en la plantilla, no una variante de género.
  checkText(story.lockedHintTemplate?.replace('{objeto}', ''), 'el aviso de decisión bloqueada');
  for (const ending of story.endings) {
    checkText(ending.title, `el título del final ${ending.key}`);
    checkText(ending.text, `el texto del final ${ending.key}`);
  }

  checkText(story.detection?.caughtLabel, 'la etiqueta de la captura');
  checkText(story.woundedLabel, 'la palabra de «herido»');
  // La bienvenida y la pregunta de modo se muestran antes de elegir género: ahí no cabe ninguna variante.
  const beforeMode: [string | undefined, string][] = [
    [story.welcome, 'la bienvenida'],
    [story.modeQuestion?.prompt, 'la pregunta de modo'],
    ...(story.modeQuestion?.options ?? []).map((option): [string, string] => [
      option.label,
      'una opción de modo',
    ]),
  ];
  for (const [text, where] of beforeMode) {
    if (text?.includes('{') || text?.includes('}')) {
      add({
        code: 'BAD_GENDER_VARIANT',
        message: `No puede haber variantes de género en ${where}: se muestra antes de elegirlo`,
      });
    }
  }
  for (const profile of story.profiles ?? []) {
    checkText(profile.name, `el nombre del perfil ${profile.id}`);
    checkText(profile.message, `el mensaje del perfil ${profile.id}`);
  }
  for (const ending of story.endings) {
    checkText(ending.result, `el resultado del final ${ending.key}`);
  }
  if (story.modeQuestion) {
    const offered = story.modeQuestion.options.map((option) => option.gender);
    if (offered.length !== GENDERS.length || new Set(offered).size !== GENDERS.length) {
      add({ code: 'BAD_MODE', message: 'La pregunta de modo debe ofrecer cada género una vez' });
    }
  }
  if (story.profiles) {
    const ids = story.profiles.map((profile) => profile.id);
    if (ids.length !== PROFILE_IDS.length || PROFILE_IDS.some((id) => !ids.includes(id))) {
      add({
        code: 'BAD_PROFILES',
        message: 'La historia debe traer los cinco perfiles, sin repetir',
      });
    }
  }
  for (const item of story.items ?? []) checkText(item.name, `el nombre del objeto ${item.id}`);

  const itemIds = new Set((story.items ?? []).map((item) => item.id));
  const granted = new Set(story.scenes.flatMap((scene) => scene.effects?.grantItem ?? []));
  const required = new Set<string>();

  // Variantes, prefijos y aviso: forma, referencias y condiciones que de verdad pueden darse.
  const checkCondition = (condition: unknown, where: string, scene: Scene) => {
    const bad = (message: string) =>
      add({
        code: 'BAD_VARIANT',
        message: `${where} de ${scene.id}: ${message}`,
        sceneId: scene.id,
      });
    if (typeof condition !== 'object' || condition === null) return bad('falta la condición');
    const record = condition as Record<string, unknown>;
    const given = Object.keys(record).filter((key) => record[key] !== undefined);
    if (given.length === 0) return bad('la condición no tiene ningún campo');
    for (const key of given) {
      if (!(CONDITION_KEYS as string[]).includes(key))
        bad(`campo de condición desconocido (${key})`);
    }
    const c = condition as Condition;
    for (const id of c.fromScene ?? []) {
      if (!byId.has(id)) bad(`la escena de origen ${id} no existe`);
    }
    for (const via of c.viaChoice ?? []) {
      const from = byId.get(via.sceneId);
      const exists =
        from?.choices.some((choice) => choice.id === via.choiceId) === true ||
        (via.choiceId === CAUGHT_CHOICE_ID &&
          from?.effects?.detection === true &&
          story.detection !== undefined);
      if (!exists) bad(`la decisión ${via.choiceId} de ${via.sceneId} no existe`);
    }
    const range = c.detections;
    if (range) {
      const values = [range.eq, range.min, range.max].filter((v) => v !== undefined) as number[];
      if (values.length === 0 || values.some((v) => !Number.isInteger(v) || v < 0)) {
        bad('las detecciones deben ser enteros de 0 o más');
      } else if (range.min !== undefined && range.max !== undefined && range.min > range.max) {
        bad('el mínimo de detecciones supera al máximo');
      }
    }
    for (const id of c.hasItem ?? []) {
      if (story.items && !itemIds.has(id)) bad(`el objeto ${id} no está declarado`);
      if (!granted.has(id)) bad(`el objeto ${id} no lo otorga ninguna escena`);
    }
  };
  const checkVariants = (scene: Scene) => {
    scene.variants?.forEach((variant, index) => {
      const where = `la variante ${index + 1}`;
      checkCondition(variant.when, where, scene);
      const hasText = typeof variant.text === 'string' && variant.text.trim() !== '';
      if (hasText === (variant.dropFirstSentence === true)) {
        add({
          code: 'BAD_VARIANT',
          message: `${where} de ${scene.id} debe traer su texto o «dropFirstSentence», no ambos ni ninguno`,
          sceneId: scene.id,
        });
      }
      checkText(variant.text, `${where} de ${scene.id}`, scene.id);
      if (variant.dropFirstSentence === true) {
        for (const gender of GENDERS) {
          if (dropFirstSentence(resolveGenderText(scene.text, gender)).trim() === '') {
            add({
              code: 'BAD_VARIANT',
              message: `${where} de ${scene.id} dejaría la escena sin texto («${gender}»): el texto base solo tiene una oración`,
              sceneId: scene.id,
            });
          }
        }
      }
    });
    scene.prefix?.forEach((prefix, index) => {
      const where = `el prefijo ${index + 1}`;
      checkCondition(prefix.when, where, scene);
      if (typeof prefix.text !== 'string' || prefix.text.trim() === '') {
        add({
          code: 'BAD_VARIANT',
          message: `${where} de ${scene.id} no tiene texto`,
          sceneId: scene.id,
        });
      }
      checkText(prefix.text, `${where} de ${scene.id}`, scene.id);
    });
    if (scene.notice) {
      for (const [value, label] of [
        [scene.notice.text, 'el texto'],
        [scene.notice.buttonLabel, 'el botón'],
      ] as const) {
        if (typeof value !== 'string' || value.trim() === '') {
          add({
            code: 'BAD_NOTICE',
            message: `El aviso de ${scene.id} no tiene ${label}`,
            sceneId: scene.id,
          });
        }
        checkText(value, `${label} del aviso de ${scene.id}`, scene.id);
      }
    }
  };

  for (const scene of story.scenes) {
    checkText(scene.title, `el título de ${scene.id}`, scene.id);
    checkText(scene.text, `el texto de ${scene.id}`, scene.id);
    if (
      scene.checkpoint !== undefined &&
      (scene.checkpoint !== true || scene.endingKey !== undefined)
    ) {
      add({
        code: 'BAD_CHECKPOINT',
        message: `El punto de control de ${scene.id} debe ser «true» y no puede estar en una escena final`,
        sceneId: scene.id,
      });
    }
    if (
      scene.onTimeout !== undefined &&
      (scene.timerSeconds === undefined ||
        !scene.choices.some((choice) => choice.id === scene.onTimeout))
    ) {
      add({
        code: 'BAD_TIMEOUT',
        message: `La decisión por tiempo agotado de ${scene.id} necesita temporizador y ser una de sus decisiones`,
        sceneId: scene.id,
      });
    }
    if (scene.timerSeconds !== undefined) {
      if (
        !Number.isInteger(scene.timerSeconds) ||
        scene.timerSeconds < 1 ||
        scene.timerSeconds > 60
      ) {
        add({
          code: 'BAD_TIMER',
          message: `El temporizador de ${scene.id} debe ser un número entero de segundos (1 a 60)`,
          sceneId: scene.id,
        });
      }
      if (scene.endingKey !== undefined) {
        add({
          code: 'BAD_TIMER',
          message: `La escena final ${scene.id} no puede tener temporizador`,
          sceneId: scene.id,
        });
      }
    }
    for (const id of [...(scene.effects?.grantItem ?? [])]) {
      if (story.items && !itemIds.has(id)) {
        add({
          code: 'UNKNOWN_ITEM',
          message: `La escena ${scene.id} otorga el objeto ${id}, que no está declarado`,
          sceneId: scene.id,
        });
      }
    }
    checkVariants(scene);
    const sounds = scene.choices.filter((choice) => choice.sound);
    if (
      sounds.length > 0 &&
      (sounds.length !== scene.choices.length ||
        sounds.some((choice) => !(choice.sound!.durationMs > 0)))
    ) {
      add({
        code: 'BAD_SOUND',
        message: `La decisión por sonido de ${scene.id} necesita sonido y duración en todas sus opciones`,
        sceneId: scene.id,
      });
    }
    for (const choice of sounds) {
      checkText(choice.sound?.subtitle, `el subtítulo de ${choice.id} en ${scene.id}`, scene.id);
    }
    const automatic = scene.choices.filter((choice) => choice.auto);
    if (
      automatic.length > 0 &&
      (scene.choices.length > 1 ||
        scene.timerSeconds !== undefined ||
        automatic.some((choice) => choice.requires))
    ) {
      add({
        code: 'BAD_AUTO',
        message: `El «Continuar» de ${scene.id} debe ser su única decisión, sin requisito ni temporizador`,
        sceneId: scene.id,
      });
    }
    const choiceIds = new Set<string>();
    for (const choice of scene.choices) {
      checkText(choice.label, `la decisión ${choice.id} de ${scene.id}`, scene.id);
      checkText(choice.lockedHint, `el aviso de ${choice.id} en ${scene.id}`, scene.id);
      for (const id of choice.requires?.items ?? []) {
        required.add(id);
        if (story.items && !itemIds.has(id)) {
          add({
            code: 'UNKNOWN_ITEM',
            message: `La decisión ${choice.id} de ${scene.id} exige el objeto ${id}, que no está declarado`,
            sceneId: scene.id,
          });
        }
      }
      if (choiceIds.has(choice.id)) {
        add({
          code: 'DUPLICATE_CHOICE',
          message: `Decisión repetida ${choice.id} en ${scene.id}`,
          sceneId: scene.id,
        });
      }
      choiceIds.add(choice.id);
      if (!byId.has(choice.nextSceneId)) {
        add({
          code: 'MISSING_TARGET',
          message: `La decisión ${choice.id} de ${scene.id} apunta a una escena inexistente`,
          sceneId: scene.id,
        });
      }
      const spot = choice.hotspot;
      if (
        spot &&
        !(
          inPercent(spot.x) &&
          inPercent(spot.y) &&
          spot.w > 0 &&
          spot.h > 0 &&
          spot.x + spot.w <= 100.0001 &&
          spot.y + spot.h <= 100.0001
        )
      ) {
        add({
          code: 'BAD_GEOMETRY',
          message: `Zona clicable fuera del escenario en ${scene.id}/${choice.id}`,
          sceneId: scene.id,
        });
      }
    }
    for (const layer of scene.layers) {
      if (!inPercent(layer.x) || !inPercent(layer.y) || !(layer.width > 0 && layer.width <= 200)) {
        add({
          code: 'BAD_GEOMETRY',
          message: `Capa ${layer.id} con posición o tamaño inválidos en ${scene.id}`,
          sceneId: scene.id,
        });
      }
      if (layer.animation && !LAYER_ANIMATIONS.includes(layer.animation.type)) {
        add({
          code: 'BAD_ANIMATION',
          message: `Animación desconocida en la capa ${layer.id} de ${scene.id}`,
          sceneId: scene.id,
        });
      }
    }
    if (scene.endingKey !== undefined) {
      if (!endings.has(scene.endingKey)) {
        add({
          code: 'UNKNOWN_ENDING',
          message: `El final ${scene.endingKey} de ${scene.id} no está declarado`,
          sceneId: scene.id,
        });
      }
      if (scene.choices.length > 0) {
        add({
          code: 'ENDING_WITH_CHOICES',
          message: `La escena final ${scene.id} no puede tener decisiones`,
          sceneId: scene.id,
        });
      }
    } else if (scene.choices.length === 0) {
      add({
        code: 'DEAD_END',
        message: `La escena ${scene.id} no tiene decisiones ni es un final`,
        sceneId: scene.id,
      });
    }
  }

  // Objetos exigidos que ninguna escena otorga.
  for (const id of required) {
    if (!granted.has(id)) {
      add({
        code: 'MISSING_ITEM_SOURCE',
        message: `El objeto ${id} se exige en alguna decisión, pero ninguna escena lo otorga`,
      });
    }
  }

  // Regla de detección: la celda, sus salidas y el encierro definitivo.
  const rules = story.detection;
  const usesDetection = story.scenes.some((scene) => scene.effects?.detection);
  if (usesDetection && !rules) {
    add({
      code: 'MISSING_JAIL',
      message: 'Hay escenas de detección pero la historia no define la celda (`detection`)',
    });
  }
  if (rules) {
    const jail = byId.get(rules.jailSceneId);
    if (!jail) {
      add({
        code: 'MISSING_JAIL',
        message: `La escena de la celda no existe: ${rules.jailSceneId}`,
      });
    } else {
      if (jail.endingKey !== undefined) {
        add({
          code: 'BAD_JAIL',
          message: 'La celda no puede ser una escena final',
          sceneId: jail.id,
        });
      }
      if (rules.jailExitChoiceIds.length === 0) {
        add({
          code: 'BAD_JAIL',
          message: 'La celda no tiene ninguna decisión de salida',
          sceneId: jail.id,
        });
      }
      for (const id of rules.jailExitChoiceIds) {
        if (!jail.choices.some((choice) => choice.id === id)) {
          add({
            code: 'BAD_JAIL',
            message: `La celda no tiene la decisión de salida ${id}`,
            sceneId: jail.id,
          });
        }
      }
    }
    const locked = byId.get(rules.lockedSceneId);
    const lockedEnding =
      locked?.endingKey === undefined ? undefined : endings.get(locked.endingKey);
    if (!locked || !lockedEnding || endingCategory(lockedEnding) !== 'captured') {
      add({
        code: 'BAD_JAIL',
        message: 'La escena del encierro definitivo debe existir y ser un final «captured»',
      });
    }
    if (!(Number.isInteger(rules.threshold) && rules.threshold >= 1)) {
      add({ code: 'BAD_JAIL', message: 'El umbral de detección debe ser un entero de 1 o más' });
    }
  }

  // Exploración de estados abstractos.
  const explored = exploreStates(story);
  for (const scene of story.scenes) {
    if (!explored.scenes.has(scene.id)) {
      add({
        code: 'UNREACHABLE',
        message: `La escena ${scene.id} no se puede alcanzar desde el inicio`,
        sceneId: scene.id,
      });
    }
  }
  for (const sceneId of explored.trapped) {
    add({
      code: 'TRAPPED',
      message: `En ${sceneId} hay un estado alcanzable en el que ninguna decisión está disponible (callejón)`,
      sceneId,
    });
  }
  for (const scene of story.scenes) {
    if (!explored.scenes.has(scene.id)) continue;
    for (const choice of scene.choices) {
      if (choice.requires && !explored.usableChoices.has(`${scene.id}/${choice.id}`)) {
        add({
          code: 'REQUIREMENT_NEVER_MET',
          message: `La decisión ${choice.id} de ${scene.id} nunca se puede elegir: su requisito no se cumple en ningún camino`,
          sceneId: scene.id,
        });
      }
    }
  }
  for (const scene of story.scenes) {
    if (!explored.scenes.has(scene.id)) continue;
    const unused = (kind: 'v' | 'p', total: number, label: string) => {
      for (let index = 0; index < total; index += 1) {
        if (!explored.usedVariants.has(`${scene.id}#${kind}${index}`)) {
          add({
            code: 'VARIANT_NEVER_USED',
            message: `${label} ${index + 1} de ${scene.id} nunca se muestra: su condición no se da en ningún camino (o otra anterior siempre gana)`,
            sceneId: scene.id,
          });
        }
      }
    };
    unused('v', scene.variants?.length ?? 0, 'La variante');
    unused('p', scene.prefix?.length ?? 0, 'El prefijo');
  }
  for (const ending of story.endings) {
    if (!explored.endings.has(ending.key) && story.scenes.some((s) => s.endingKey === ending.key)) {
      add({ code: 'ENDING_NEVER_REACHED', message: `El final ${ending.key} nunca se alcanza` });
    }
  }
  const completedReached = [...explored.endings].some(
    (key) => endings.get(key)?.kind === 'completed',
  );
  if (!completedReached) {
    add({ code: 'NO_COMPLETED_ENDING', message: 'Ningún final «completed» es alcanzable' });
  }
  for (const sceneId of explored.cannotFinish) {
    if (explored.trapped.has(sceneId)) continue;
    add({
      code: 'UNWINNABLE',
      message: `Desde ${sceneId} no se puede llegar a ningún final`,
      sceneId,
    });
  }
  return issues;
}

/** Lanza si la historia no es válida (para el seed y las pruebas). */
export function assertValidStory(story: Story): void {
  const issues = validateStory(story);
  if (issues.length > 0) {
    throw new Error(
      `Historia inválida:\n${issues.map((issue) => `- [${issue.code}] ${issue.message}`).join('\n')}`,
    );
  }
}
