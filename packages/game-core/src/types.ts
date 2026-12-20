/**
 * Tipos del juego (aventura ilustrada con estado). La historia es un grafo de escenas; el servidor entrega una a la vez y
 * es la única autoridad sobre las transiciones. Este paquete es TypeScript puro: no depende de nada.
 *
 * «Juego v2» (25-nov-2026, ampliación pedida por la autora): estado de partida, temporizador por escena, detecciones y
 * celda, objetos que desbloquean decisiones, variantes de género y finales por categoría. Todo lo nuevo es OPCIONAL: una
 * historia del Nivel A (sin estado) sigue siendo válida y se juega igual.
 */

/** Referencia a una imagen ya subida (Cloudinary). Las ilustraciones reales llegan con el arte de la autora. */
export interface GameImage {
  url: string;
  alt: string;
  width: number;
  height: number;
}

/** Fondo de una escena: solo color o imagen (nunca video). */
export type SceneBackground =
  { type: 'color'; color: string } | { type: 'image'; image: GameImage };

/** Animaciones permitidas para una capa: solo `transform` y `opacity` (se apagan con «reducir movimiento»). */
export const LAYER_ANIMATIONS = ['float', 'drift', 'pulse', 'rise', 'sway'] as const;
export type LayerAnimation = (typeof LAYER_ANIMATIONS)[number];

/** Capa ilustrada sobre el fondo. Posición y tamaño en % del escenario (el centro de la capa está en x,y). */
export type SceneLayer = {
  id: string;
  x: number;
  y: number;
  /** Ancho en % del escenario (alto proporcional a la imagen). */
  width: number;
  zIndex?: number;
  animation?: { type: LayerAnimation; durationMs?: number; delayMs?: number };
} & (
  | { kind: 'image'; image: GameImage }
  /** Silueta de color para escenas sin arte todavía: ilustración original de prueba, sin derechos de terceros. */
  | { kind: 'shape'; shape: 'circle' | 'rect' | 'triangle'; color: string; aspect?: number }
);

/** Zona clicable (en % del escenario). Siempre hay además un botón de respaldo con la misma etiqueta. */
export interface Hotspot {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Género con el que se resuelven las variantes de texto (`{masculino|femenino|neutro}`). */
export const GENDERS = ['viajero', 'viajera', 'neutro'] as const;
export type Gender = (typeof GENDERS)[number];

/**
 * Requisito para poder elegir una decisión. Todos los campos presentes deben cumplirse. Es un objeto abierto a propósito:
 * un requisito nuevo se agrega aquí y en `REQUIREMENT_CHECKS` (engine.ts) sin tocar nada más.
 */
export interface ChoiceRequirement {
  /** Objetos que la persona debe tener. */
  items?: string[];
  /** Solo disponible con esta cantidad de detecciones o menos (0 = «solo sin detecciones»). */
  maxDetections?: number;
}

/**
 * Condición por datos (cerrada, sin funciones) de una variante, un prefijo o un requisito de contexto. Todos los campos
 * presentes deben cumplirse; una condición sin campos no se cumple nunca. Se evalúa con la escena ya entrada (ver
 * `matchesCondition` en conditions.ts).
 */
export interface Condition {
  /** La escena de la que se viene (la anterior en `visited`; la propia no cuenta) es una de estas. */
  fromScene?: string[];
  /** La última decisión tomada (también la elegida por tiempo agotado y el «Continuar» automático) es una de estas. */
  viaChoice?: { sceneId: string; choiceId: string }[];
  /** Detecciones acumuladas, contando ya la entrada a esta escena. */
  detections?: { eq?: number; min?: number; max?: number };
  /** Ya salió (o no) de la celda. */
  jailUsed?: boolean;
  /** Tiene todos estos objetos. */
  hasItem?: string[];
}

/** Reemplaza el texto de la escena: el texto propio, o el texto base sin su primera oración (`dropFirstSentence`). */
export type SceneVariant = { when: Condition } & (
  { text: string; dropFirstSentence?: never } | { dropFirstSentence: true; text?: never }
);

/** Texto que se ANTEPONE al de la escena (un párrafo aparte) cuando se cumple la condición. */
export interface ScenePrefix {
  when: Condition;
  text: string;
}

/** Recuadro que se muestra CADA VEZ que se entra a la escena, antes de su texto (p. ej. una advertencia). */
export interface SceneNotice {
  text: string;
  buttonLabel: string;
}

export interface SceneChoice {
  id: string;
  label: string;
  hotspot?: Hotspot;
  /** A dónde lleva. Nunca sale del servidor: el cliente no debe poder deducir cuál decisión es mortal. */
  nextSceneId: string;
  /** Sin esto cumplido la decisión se muestra bloqueada (en gris) y no se puede elegir. Nunca sale del servidor. */
  requires?: ChoiceRequirement;
  /** Aviso breve de la decisión bloqueada. Si falta se usa `Story.lockedHintTemplate` («Necesitas: {objeto}»). */
  lockedHint?: string;
  /**
   * «Continuar» automático de una escena de solo narración: es su única decisión, no cuenta como decisión tomada, no se
   * mezcla y no lleva temporizador.
   */
  auto?: true;
  /** Decisión por sonido: el sonido que representa esta opción. Si una opción de la escena lo tiene, todas. */
  sound?: ChoiceSound;
}

/** El sonido de una opción: se reproduce en orden y se describe con un subtítulo (accesibilidad). */
export interface ChoiceSound {
  /** Describe el sonido sin revelar la respuesta. */
  subtitle: string;
  durationMs: number;
  /** Dirección del archivo. Sin ella el cliente usa un sonido provisional sintetizado. */
  src?: string;
}

/** Lo que pasa al ENTRAR a una escena. Nunca sale del servidor. */
export interface SceneEffects {
  /** Objetos que se obtienen (el mapa, las tarjetas…). */
  grantItem?: string[];
  /** Entrar suma 1 detección (ver `Story.detection`). */
  detection?: boolean;
  /** Personajes que se conocen aquí (para el informe de desempeño). */
  meet?: string[];
  /** El personaje queda herido (para siempre en la partida). */
  wound?: boolean;
}

export interface Scene {
  id: string;
  title?: string;
  background: SceneBackground;
  layers: SceneLayer[];
  text: string;
  /** Vacío solo en escenas finales (`endingKey`). */
  choices: SceneChoice[];
  /** Si la escena es un final, la clave del final. */
  endingKey?: string;
  /** Segundos para decidir (5 o 10), contados desde que el texto termina de aparecer. Sin esto no hay límite. */
  timerSeconds?: number;
  /**
   * Decisión que se toma si el tiempo se agota. Sin esto elige el azar entre las disponibles (también si la indicada
   * está bloqueada). Es un dato de la historia; nunca llega al jugador.
   */
  onTimeout?: string;
  /**
   * Punto de control: al ENTRAR a esta escena el servidor guarda el estado de la partida (solo el último), para volver
   * a él después de un final fallido. Es un dato de la historia; nunca llega al jugador. No va en escenas finales.
   */
  checkpoint?: true;
  effects?: SceneEffects;
  /**
   * Variantes del texto: la PRIMERA cuya condición se cumpla reemplaza el texto base. Sin ninguna, el texto base.
   */
  variants?: SceneVariant[];
  /** Prefijos: el PRIMERO cuya condición se cumpla se antepone (después de elegir la variante). */
  prefix?: ScenePrefix[];
  /** Recuadro de advertencia que se muestra cada vez que se entra. */
  notice?: SceneNotice;
}

/** `completed` = escape; `failed` = muerte o encierro. Es lo que usa el progreso del libro. */
export type EndingKind = 'completed' | 'failed';
/** Categoría para mostrar: muerte, encierro definitivo o una de las salidas. */
export const ENDING_CATEGORIES = ['death', 'captured', 'escape'] as const;
export type EndingCategory = (typeof ENDING_CATEGORIES)[number];

export interface Ending {
  key: string;
  kind: EndingKind;
  /** Si falta se deduce de `kind` (`completed` → `escape`, `failed` → `death`). */
  category?: EndingCategory;
  title: string;
  text: string;
  /** «Resultado» del informe de desempeño: una frase o el nombre corto del final. */
  result?: string;
}

/**
 * Los perfiles del informe, en el orden en que se aplican (el primero que se cumpla; ver `profileOf`). Los ids describen
 * la condición; el nombre y el mensaje de cada uno los trae la historia cargada.
 */
export const PROFILE_IDS = [
  'escaped-after-jail',
  'escaped-unseen',
  'escaped-with-items',
  'escaped-without-items',
  'not-escaped',
] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

export interface StoryProfile {
  id: ProfileId;
  /** Nombre que se muestra; puede traer variantes de género. */
  name: string;
  message: string;
}

/** La pregunta con la que se elige el modo (género) antes de la primera escena. */
export interface ModeQuestion {
  prompt: string;
  options: { gender: Gender; label: string }[];
}

/** Imágenes de ambiente. Opcionales: sin ellas se usa el color de cada escena (y un tinte en la web). */
export interface StoryAmbience {
  general?: GameImage;
  /** Muertes y encierro. */
  gloomy?: GameImage;
  /** Escapes. */
  bright?: GameImage;
}

/** Dónde se anota un objeto en el informe: entre las tarjetas o en la fila del mapa. */
export const ITEM_KINDS = ['card', 'map'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** Sonidos generales propios de la historia (direcciones). Sin ellos la web sintetiza unos provisionales. */
export const STORY_SOUNDS = ['typing', 'timer', 'error', 'escape', 'music'] as const;
export type StorySounds = Partial<Record<(typeof STORY_SOUNDS)[number], string>>;

/** Un objeto del juego: su nombre sirve para el aviso por defecto de una decisión bloqueada y para el informe. */
export interface StoryItem {
  id: string;
  name: string;
  /** Sin valor cuenta como tarjeta. */
  kind?: ItemKind;
}

/**
 * Reglas de detección (UN solo lugar: `effectiveChoices` en engine.ts las aplica). Al entrar a una escena con
 * `effects.detection` se suma 1 y el total NUNCA se reinicia. Si se llega al umbral, la ÚNICA salida de esa escena es la
 * celda; después de haber salido de la celda, la siguiente detección lleva al encierro definitivo.
 */
export interface DetectionRules {
  /** Detecciones que mandan a la celda (2). */
  threshold: number;
  /** Escena de la celda (una escena normal de la historia con sus propias decisiones). */
  jailSceneId: string;
  /** Decisiones de la celda que son la salida (a la historia normal): al tomarlas queda marcado «ya estuvo». */
  jailExitChoiceIds: string[];
  /** Escena del encierro definitivo (un final `captured`). */
  lockedSceneId: string;
  /** Etiqueta de la única salida cuando se activa la regla («Continuar» por defecto). */
  caughtLabel?: string;
}

export interface Story {
  title: string;
  /** Versión del esquema de la historia: 1 = Nivel A (sin estado), 2 = con estado. */
  schemaVersion?: number;
  startSceneId: string;
  scenes: Scene[];
  endings: Ending[];
  items?: StoryItem[];
  detection?: DetectionRules;
  /** Aviso de una decisión bloqueada sin `lockedHint`; `{objeto}` se reemplaza por el nombre del objeto que falta. */
  lockedHintTemplate?: string;
  /** Bienvenida (párrafos separados por salto de línea). Se muestra antes de elegir modo: no lleva variantes. */
  welcome?: string;
  modeQuestion?: ModeQuestion;
  profiles?: StoryProfile[];
  ambience?: StoryAmbience;
  sounds?: StorySounds;
  /** Cómo se anota en el informe que quedó herido; puede traer variantes de género. */
  woundedLabel?: string;
}

/** Perfil que elige la persona antes de jugar. */
export interface PlayerProfile {
  gender: Gender;
  /** Color de la esfera (id de una lista configurable fuera de este paquete). */
  orbColor: string;
}

/** Un paso de la partida, para el informe. */
export interface HistoryDecision {
  sceneId: string;
  choiceId: string;
  /** Se acabó el tiempo y el servidor eligió al azar. */
  timedOut: boolean;
  /** «Continuar» automático: no es una decisión tomada. */
  auto?: true;
}

/** Estado de una partida: serializable y sin funciones. El motor nunca lo modifica: devuelve uno nuevo. */
export interface GameState {
  sceneId: string;
  detections: number;
  items: string[];
  jailUsed: boolean;
  /** El personaje quedó herido. */
  wounded: boolean;
  gender: Gender;
  orbColor: string;
  /** Personajes conocidos. */
  met: string[];
  /** Escenas visitadas, en orden (con repeticiones). */
  visited: string[];
  decisions: HistoryDecision[];
}

/** Lo que ve el cliente de una escena: sin destinos de las decisiones. */
export interface PublicChoice {
  id: string;
  label: string;
  hotspot?: Hotspot;
  /** Bloqueada: se ve en gris y no se puede elegir. Solo estos dos campos revelan algo: nunca el requisito exacto. */
  locked?: true;
  lockedHint?: string;
  /** «Continuar» de una escena de solo narración. */
  auto?: true;
  /** Decisión por sonido: lo que suena para esta opción, con el subtítulo ya resuelto. */
  sound?: ChoiceSound;
}

export interface PublicScene {
  id: string;
  title?: string;
  background: SceneBackground;
  layers: SceneLayer[];
  text: string;
  choices: PublicChoice[];
  /** Segundos para decidir (el vencimiento real lo calcula y guarda el servidor). */
  timerSeconds?: number;
  /** Recuadro de advertencia (texto ya resuelto): se muestra cada vez que se entra, antes del texto. */
  notice?: SceneNotice;
  /** Presente solo en una escena final. */
  ending?: { key: string; kind: EndingKind; category: EndingCategory; title: string; text: string };
}
