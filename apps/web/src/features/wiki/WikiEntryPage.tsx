import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ApiClientError } from '../../shared/api/client';
import { errorMessage } from '../../shared/api/messages';
import { thumbUrl } from '../../shared/lib/cloudinary';
import { FieldStage } from '../../shared/ui/FieldStage';
import { SafeHtml } from '../../shared/ui/SafeHtml';
import { Alert, Loading } from '../../shared/ui/layout';
import { useSession } from '../auth/session';
import { useSelectedBookId } from '../reader/bookSelection';
import { useWikiBook } from '../reader/useBook';
import { wikiApi, wikiKeys } from './api';
import { entryPath } from './bookContext';
import { FieldPowers } from './FieldPowers';
import { LockedNotice } from './LockedNotice';
import { SECTION_SLUGS, sectionOfEntry } from './sections';
import { LockIcon } from '../../shared/ui/icons';
import { usePageMeta } from '../../shared/seo/usePageMeta';
import { Lightbox } from '../posts/templates/Lightbox';

function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <p className="text-sm">
      <Link to={to} className="underline">
        ← {label}
      </Link>
    </p>
  );
}

/** ¿El aparato tiene puntero fino (ratón)? En el celular la imagen ya se amplía con los dedos; en computadora, con clic. */
function usePointerFine(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
    : false;
}

/** Ficha de una entrada: imagen, nombre, tipo, texto saneado, datos y las entradas relacionadas. */
export function WikiEntryPage() {
  const { entryId = '' } = useParams();
  const [zoomed, setZoomed] = useState(false);
  const pointerFine = usePointerFine();
  const viewer = useSession().data?.id ?? 'visitante';
  // El libro desde el que se mira: el de la dirección (`?libro=`), si no el elegido y, si no, el primero por orden (el
  // mismo criterio que la wiki). La ficha y sus relacionadas se piden con él: una entrada de toda la saga se rige por la
  // pestaña de ese libro. Un enlace viejo, sin libro, sigue funcionando con ese criterio por defecto.
  const slug = useSearchParams()[0].get('libro');
  const books = useWikiBook(slug);
  // Sin libro en la dirección ni elegido antes, se pide sin contexto: el servidor usa el primer libro por orden, que es
  // también el criterio de la web (y así se aprovecha la petición adelantada de `index.html` en un enlace compartido).
  const chosen = useSelectedBookId();
  const explicit = slug !== null || chosen !== null;
  const bookId = explicit ? (books.book?.id ?? '') : '';
  const bookSlug = books.book?.slug ?? slug;
  const query = useQuery({
    queryKey: wikiKeys.entry(viewer, entryId, bookId),
    queryFn: () => wikiApi.entry(entryId, bookId || undefined),
    // Se espera a conocer los libros para pedir ya con el contexto (y no pedir dos veces).
    enabled: !explicit || !books.isPending,
    retry: false,
    // Al conocerse la sesión la clave cambia (de visitante a la persona): se sigue mostrando la ficha mientras se
    // vuelve a pedir, en vez de volver a «Cargando».
    placeholderData: keepPreviousData,
  });

  const loaded = query.data?.entry;
  usePageMeta({
    title: loaded?.name ?? 'Entrada de la wiki',
    description: loaded?.summary,
    image: loaded?.image?.url,
    // Bloqueada, inexistente o sin cargar: nunca se indexa.
    noindex: !loaded,
  });

  if ((explicit && books.isPending) || query.isPending) return <Loading />;
  if (query.isError) {
    const error = query.error;
    if (error instanceof ApiClientError && error.code === 'NOT_UNLOCKED') {
      return (
        <div className="flex flex-col gap-4">
          <BackLink to="/wiki" label="Wiki del universo" />
          <LockedNotice title="Esta entrada está bloqueada" />
        </div>
      );
    }
    const missing = error instanceof ApiClientError && error.code === 'NOT_FOUND';
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/wiki" label="Wiki del universo" />
        <Alert>{missing ? 'No encontramos esa entrada.' : errorMessage(error)}</Alert>
      </div>
    );
  }

  const { entry, related, powers } = query.data;
  const back = `/wiki/${SECTION_SLUGS[sectionOfEntry(entry.kind)]}${bookSlug ? `?libro=${encodeURIComponent(bookSlug)}` : ''}`;

  const picture = entry.image ? (
    <img
      src={thumbUrl(entry.image.url, entry.visualKey ? 640 : 900)}
      alt={entry.image.alt}
      width={entry.image.width}
      height={entry.image.height}
      // Con el escenario animado arriba, la imagen queda debajo y no compite con el título.
      loading={entry.visualKey ? 'lazy' : undefined}
      className="img-frame h-auto max-h-96 w-auto max-w-full self-start rounded-token-md"
    />
  ) : null;
  // Ficha de personaje en computadora: un clic abre la imagen grande para poder leer sus rasgos y precauciones.
  const zoomable = entry.image !== undefined && entry.kind === 'character' && pointerFine;
  const image =
    picture && zoomable && entry.image ? (
      <>
        <button
          type="button"
          onClick={() => setZoomed(true)}
          aria-label={`Ampliar la imagen de ${entry.name}`}
          className="self-start cursor-zoom-in rounded-token-md"
        >
          {picture}
        </button>
        {zoomed ? (
          <Lightbox
            items={[{ image: entry.image }]}
            index={0}
            onChange={() => undefined}
            onClose={() => setZoomed(false)}
          />
        ) : null}
      </>
    ) : (
      picture
    );
  const heading = (
    <div>
      {entry.group ? <p className="text-sm text-muted">{entry.group}</p> : null}
      <h1 className="page-title">{entry.name}</h1>
      {entry.summary ? <p className="mt-1 text-muted">{entry.summary}</p> : null}
    </div>
  );
  const details = (
    <>
      {entry.bodyHtml ? <SafeHtml html={entry.bodyHtml} /> : null}
      {entry.secondImage ? (
        <img
          src={thumbUrl(entry.secondImage.url, 900)}
          alt={entry.secondImage.alt}
          width={entry.secondImage.width}
          height={entry.secondImage.height}
          loading="lazy"
          className="img-frame h-auto max-h-96 w-auto max-w-full self-start rounded-token-md"
        />
      ) : null}
      {entry.fields.length > 0 ? (
        <dl className="divide-y divide-line border-y border-line">
          {entry.fields.map((field, index) => (
            <div
              key={index}
              className="grid gap-1 py-3 sm:grid-cols-[minmax(0,10rem)_1fr] sm:gap-4"
            >
              <dt className="text-sm text-muted">{field.label}</dt>
              <dd className="font-medium">{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {powers && powers.length > 0 ? <FieldPowers powers={powers} bookSlug={bookSlug} /> : null}
      {related.length > 0 ? (
        <section aria-labelledby="relacionado-title">
          <h2 id="relacionado-title" className="mb-2 text-lg font-semibold">
            {entry.kind === 'place' ? 'Personajes que la usan' : 'Relacionado'}
          </h2>
          <ul className="flex flex-col gap-2">
            {related.map((item) =>
              item.locked ? (
                <li key={item.id} className="flex items-center gap-1.5 text-sm text-muted">
                  <LockIcon className="size-4" />
                  Bloqueado
                </li>
              ) : (
                <li key={item.id}>
                  <Link to={entryPath(item.id, bookSlug)} className="underline">
                    {item.name}
                  </Link>
                </li>
              ),
            )}
          </ul>
        </section>
      ) : null}
    </>
  );

  // Un campo de poder con fondo animado: la animación con el título encima y, debajo, un color sólido con la información.
  if (entry.visualKey) {
    return (
      <article className="mx-auto flex max-w-3xl flex-col gap-5">
        <BackLink to={back} label="Volver a la wiki" />
        <div>
          <FieldStage visualKey={entry.visualKey}>{heading}</FieldStage>
          <div className="field-sheet flex flex-col gap-5">
            {image}
            {details}
          </div>
        </div>
      </article>
    );
  }
  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-5">
      <BackLink to={back} label="Volver a la wiki" />
      {image}
      {heading}
      {details}
    </article>
  );
}
