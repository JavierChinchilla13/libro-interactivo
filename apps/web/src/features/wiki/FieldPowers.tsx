import type { PublicWikiLeaf } from '@libro/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { LockIcon } from '../../shared/ui/icons';
import { TabPanel, Tabs } from '../../shared/ui/layout';
import { entryPath } from './bookContext';
import { DEFAULT_LOCK_TEXT } from './sections';

/**
 * Poderes de un campo, como pestañas: cada una muestra el nombre y el resumen del poder con un enlace a su ficha. Un
 * poder bloqueado llega del servidor sin ningún dato: su pestaña solo dice «Bloqueado» y el mensaje de siempre.
 */
export function FieldPowers({
  powers,
  bookSlug,
}: {
  powers: readonly PublicWikiLeaf[];
  bookSlug: string | null | undefined;
}) {
  const first = powers[0];
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  if (!first) return null;
  const active = powers.some((power) => power.id === chosen) ? (chosen as string) : first.id;
  return (
    <section aria-labelledby="poderes-title">
      <h2 id="poderes-title" className="mb-3 text-lg font-semibold">
        Poderes de este campo
      </h2>
      <Tabs
        label="Poderes de este campo"
        active={active}
        onChange={setChosen}
        tabs={powers.map((power) => ({
          id: power.id,
          label: power.locked ? (
            <span className="flex items-center gap-1.5">
              <LockIcon className="size-4" />
              Bloqueado
            </span>
          ) : (
            power.name
          ),
        }))}
      />
      {powers.map((power) => (
        <TabPanel key={power.id} id={power.id} active={active}>
          {power.locked ? (
            <p className="text-muted">{DEFAULT_LOCK_TEXT}</p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-muted">{power.summary ?? 'Todavía sin resumen.'}</p>
              <Link to={entryPath(power.id, bookSlug)} className="self-start underline">
                Ver el poder «{power.name}»
              </Link>
            </div>
          )}
        </TabPanel>
      ))}
    </section>
  );
}
