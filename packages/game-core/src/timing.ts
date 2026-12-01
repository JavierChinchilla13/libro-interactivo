/** Velocidad con la que la web muestra el texto de una escena (palabra por palabra, como máquina de escribir). */
export const REVEAL_MS_PER_WORD = 38;

/**
 * Lo que duran, uno detrás de otro, los sonidos de una decisión por sonido (0 si no la es). Las opciones y el reloj
 * arrancan al terminar el último: servidor y web suman lo mismo.
 */
export function soundSequenceMs(choices: readonly { sound?: { durationMs: number } }[]): number {
  return choices.reduce((total, choice) => total + (choice.sound?.durationMs ?? 0), 0);
}
