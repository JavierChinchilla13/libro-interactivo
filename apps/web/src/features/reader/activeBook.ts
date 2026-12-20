import { useSyncExternalStore } from 'react';

let override: string | null = null;
const listeners = new Set<() => void>();

/**
 * Libro al que pertenece la pantalla que se está viendo, cuando no es el elegido en el navegador (p. ej. un quiz de
 * otro libro). Lo escribe esa pantalla al cargar y lo limpia al salir; el fondo del sitio lo usa para tomar el tema
 * (color de botones) del libro correcto. No es un dato de la cuenta ni concede nada.
 */
export function setActiveBookOverride(id: string | null): void {
  if (override === id) return;
  override = id;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useActiveBookOverride(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => override,
    () => null,
  );
}
