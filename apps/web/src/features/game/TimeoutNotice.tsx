/** El resultado de un tiempo agotado: qué decisión se tomó al azar. */
export function TimeoutNotice({ choiceLabel }: { choiceLabel: string }) {
  return (
    <p role="status" className="game-resolution">
      Se acabó el tiempo. Se eligió: «{choiceLabel}».
    </p>
  );
}
