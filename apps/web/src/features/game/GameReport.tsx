import type { GameReport as Report, GameSessionResponse } from '@libro/shared';
import type { ReactNode, RefObject } from 'react';
import { useSession } from '../auth/session';

function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

interface Row {
  /** Solo para colocar la fila en la tarjeta. */
  field: string;
  term: string;
  value: ReactNode;
}

/** Las filas del informe, en el orden de la autora. Las que no aplican a la partida o a la historia no salen. */
function rowsOf(report: Report, traveler: { label: string; name: string }): Row[] {
  const met = report.met.length > 0 ? report.met.join(' · ') : 'Ningún personaje';
  const row = (field: string, term: string, value: ReactNode): Row => ({ field, term, value });
  const rows: (Row | false)[] = [
    row('traveler', traveler.label, traveler.name),
    // Los nombres cortos del catálogo empiezan en minúscula.
    row(
      'result',
      'Resultado',
      report.result.charAt(0).toLocaleUpperCase('es') + report.result.slice(1),
    ),
    row('duration', 'Duración', duration(report.durationSeconds)),
    row('decisions', 'Decisiones tomadas', report.decisions),
    row('detections', 'Detecciones', report.detections),
    report.cards !== undefined &&
      row(
        'cards',
        'Tarjetas',
        report.cards.length > 0 ? report.cards.join(' · ') : 'No encontradas',
      ),
    report.mapFound !== undefined &&
      row('map', 'Mapa', report.mapFound ? 'Encontrado' : 'No encontrado'),
    row(
      'met',
      'Encuentro con',
      report.wounded ? `${met} · ${report.woundedLabel ?? 'herido'}` : met,
    ),
    report.wentToJail && row('jail', 'Celda', 'Pasaste por ella'),
    row(
      'endings',
      'Finales descubiertos',
      `${report.endingsDiscovered.found} de ${report.endingsDiscovered.total}`,
    ),
    report.profile !== undefined &&
      row(
        'profile',
        'Perfil de evaluación',
        <>
          <strong>{report.profile.name}</strong>
          <span>{report.profile.message}</span>
        </>,
      ),
    report.noTimeLimit && row('rush', 'Sin límite de tiempo', 'Sí'),
  ];
  return rows.filter((item) => item !== false);
}

/**
 * Informe de desempeño de la partida terminada, como una tarjeta de resultados. Los datos y los textos de la historia
 * los calcula el servidor; se leen en el orden acordado (la colocación en la tarjeta no lo cambia).
 */
export function GameReport({
  report,
  gender,
  headingRef,
}: {
  report: Report;
  gender: GameSessionResponse['profile']['gender'];
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const session = useSession();
  const traveler = {
    label: gender === 'viajera' ? 'Viajera' : 'Viajero',
    name: session.data?.name ?? '…',
  };
  return (
    <section aria-labelledby="game-report-title" className="game-report">
      <h3 ref={headingRef} tabIndex={-1} id="game-report-title">
        Informe de desempeño
      </h3>
      <dl className="game-report-list">
        {rowsOf(report, traveler).map(({ field, term, value }) => (
          <div key={field} className="game-report-row" data-field={field}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
