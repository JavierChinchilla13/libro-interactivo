import {
  POST_CATEGORY_LABELS,
  type PostCard,
  type PublicReview,
  type PublicBookDetail,
  type PublicBookSummary,
  type PublicSiteResponse,
  type PurchaseLink,
} from '@libro/shared';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { thumbUrl } from '../../shared/lib/cloudinary';
import { useScrollable } from '../../shared/lib/useScrollable';
import { releaseTarget } from '../../shared/lib/countdown';
import { formatDate, formatShortDate } from '../../shared/lib/dates';
import { SafeHtml } from '../../shared/ui/SafeHtml';
import { Badge } from '../../shared/ui/layout';
import { Plate, PortraitPlate } from '../../shared/ui/Plate';
import { Section } from '../../shared/ui/Section';
import { LockIcon, StarRating } from '../../shared/ui/icons';
import { Statement } from '../../shared/ui/Statement';
import { BookFacts, BookGenres } from '../book/BookFacts';
import { SECTION_SLUGS } from '../wiki/sections';
import { hasPurchaseLinks, PurchaseList } from '../book/PurchaseList';
import { Countdown } from './Countdown';
import { ReviewsPanel } from './ReviewsPanel';
import { hasGrid, TiltedGrid } from './TiltedGrid';

const buttonLink = 'btn';
const primaryLink = `${buttonLink} btn-primary`;
const secondaryLink = `${buttonLink} btn-secondary`;

/** El titular del héroe con su última palabra en más peso (el texto lo escribe la autora; el cian es solo de acción). */
function LastWordEmphasis({ text }: { text: string }) {
  const trimmed = text.trimEnd();
  const space = trimmed.lastIndexOf(' ');
  if (space === -1) return <>{text}</>;
  return (
    <>
      {trimmed.slice(0, space + 1)}
      <span className="emph">{trimmed.slice(space + 1)}</span>
    </>
  );
}

export type HeroStatus = 'loading' | 'error' | 'ready';

/** Barra de relleno mientras llega un texto (no ocupa lectura para lectores de pantalla). */
function Bar({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-full bg-surface-alt/70 motion-safe:animate-pulse ${className}`}
    />
  );
}

/** Tamaño del titular según su largo: una frase larga baja de escala para no pasar de dos líneas. */
function titleSize(text: string): 'short' | 'medium' | 'long' {
  const length = text.trim().length;
  return length <= 24 ? 'short' : length <= 48 ? 'medium' : 'long';
}

/**
 * Frase principal y presentación del universo (editables por la autora en «Portada y autora») a la izquierda, con la
 * rejilla inclinada de imágenes pegada debajo, a sangre: frase y rejilla llenan juntas la primera pantalla. Titular,
 * presentación y dos acciones; las acciones no dependen de ningún dato ni de la sesión (se ven de inmediato como a un
 * visitante y, si ya hay sesión, pasan a «Continuar mi lectura»). El titular y la presentación (lo que mide el LCP) no
 * se animan; solo las acciones entran con un fundido corto (CSS).
 */
export function Hero({
  site,
  signedIn,
  status,
  canBuy = false,
}: {
  site: PublicSiteResponse | undefined;
  signedIn: boolean;
  status: HeroStatus;
  /** Hay franja de compra en la página: se ofrece la salida «Aún no lo tengo». */
  canBuy?: boolean;
}) {
  const headline =
    status === 'error'
      ? 'Universo Memorias'
      : site?.universe.headline?.trim() || 'Universo Memorias';
  const cta = `${buttonLink} btn-lg w-full sm:w-auto`;
  const images = site?.universe.headerImages;
  const stage = hasGrid(images);
  return (
    <section
      aria-labelledby="hero-title"
      aria-busy={status === 'loading' || undefined}
      className={`hero ${stage ? 'hero--stage' : 'hero--solo'}`}
    >
      <div className="hero-copy">
        {status === 'loading' ? (
          <>
            <h1 id="hero-title" className="sr-only">
              Universo Memorias
            </h1>
            {/* Dos renglones con la altura real del titular (display): al llegar el texto, la página no se mueve. */}
            <div className="flex w-full flex-col gap-[calc(var(--token-text-display)*0.15)]">
              <Bar className="h-[calc(var(--token-text-display)*0.95)] w-11/12" />
              <Bar className="h-[calc(var(--token-text-display)*0.95)] w-2/3" />
            </div>
            <div className="flex w-full max-w-prose flex-col gap-2.5">
              <Bar className="h-4 w-full" />
              <Bar className="h-4 w-10/12" />
            </div>
          </>
        ) : (
          <>
            <h1
              id="hero-title"
              className="display-title hero-title break-words"
              data-size={titleSize(headline)}
            >
              <LastWordEmphasis text={headline} />
            </h1>
            {site?.universe.introHtml ? (
              <div className="hero-intro">
                <SafeHtml html={site.universe.introHtml} />
              </div>
            ) : import.meta.env.DEV && status === 'ready' ? (
              <div className="hero-intro">
                <p>[PLACEHOLDER] ¿Qué es el universo Memorias?</p>
              </div>
            ) : null}
          </>
        )}
        <div className="hero-enter hero-actions">
          {signedIn ? (
            <Link to="/panel" className={`${primaryLink} ${cta}`}>
              Continuar mi lectura
            </Link>
          ) : (
            <>
              <Link to="/registro" className={`${primaryLink} ${cta}`}>
                Tengo el libro: crear mi cuenta
              </Link>
              <Link to="/ingresar" className={`${secondaryLink} ${cta}`}>
                Ya tengo cuenta
              </Link>
              {canBuy ? (
                <a href="#comprar" className="link-slide inline-flex min-h-11 items-center">
                  Aún no lo tengo: dónde conseguirlo
                </a>
              ) : null}
            </>
          )}
        </div>
      </div>
      {stage ? <TiltedGrid images={images} /> : null}
    </section>
  );
}

/**
 * Cierre de la página: la acción principal se repite, para que la última impresión sea la invitación a empezar y
 * no el formulario de contacto.
 */
export function ClosingBand({
  signedIn,
  sessionReady,
}: {
  signedIn: boolean;
  sessionReady: boolean;
}) {
  return (
    <section aria-labelledby="cierre-title" className="flex flex-col justify-center py-section-gap">
      <div className="flex flex-col items-center gap-4 text-center">
        <h2 id="cierre-title" className="section-title">
          Empieza con tu <span className="emph">libro</span>
        </h2>
        <p className="max-w-prose text-muted">
          {signedIn
            ? 'Tu avance te espera en el panel.'
            : 'Tu ejemplar trae un código QR: escanéalo y empieza por el primer quiz.'}
        </p>
        {sessionReady ? (
          signedIn ? (
            <Link to="/panel" className={`${primaryLink} btn-lg`}>
              Ir a mi panel
            </Link>
          ) : (
            <Link to="/registro" className={`${primaryLink} btn-lg`}>
              Tengo el libro: crear mi cuenta
            </Link>
          )
        ) : null}
      </div>
    </section>
  );
}

/** Relleno de altura fija mientras llegan las secciones: la página no salta cuando aparecen. */
export function SectionsSkeleton() {
  return (
    <div
      role="status"
      aria-label="Cargando el contenido"
      className="flex min-h-[50dvh] flex-col gap-6 pt-section-gap"
    >
      {[0, 1, 2].map((index) => (
        <div
          key={index}
          aria-hidden="true"
          className="surface h-44 rounded-token-lg motion-safe:animate-pulse"
        />
      ))}
    </div>
  );
}

/** La frase principal del sitio (la misma que repite el pie). */
export const STATEMENT = 'Una historia que lees, descifras y experimentas.';

/**
 * Qué es Universo Memorias: la frase a gran escala y, al lado, cada verbo enlazado con su sección: el libro, los
 * capítulos extra y los quizzes con el juego. Las dos últimas piden cuenta: a quien no ha ingresado, el guard lo lleva a
 * «Ingresar» (desde ahí se crea la cuenta) y lo devuelve a donde iba; sin avance, la página muestra lo bloqueado, que
 * es lo que decide el servidor.
 */
export function Manifesto({
  bookHref,
}: {
  /** La sección de la portada o la página del libro; sin ningún libro a la vista, el renglón no enlaza. */
  bookHref: string | undefined;
}) {
  const items = [
    { verb: 'Lees', what: 'el libro', to: bookHref },
    { verb: 'Descifras', what: 'documentos extra', to: '/panel/extras' },
    { verb: 'Experimentas', what: 'quizzes y juegos', to: '/panel' },
  ];
  return (
    <section id="que-es" aria-labelledby="que-es-title" className="manifesto pt-section-gap">
      <h2 id="que-es-title" className="sr-only">
        Qué es Universo Memorias
      </h2>
      <div className="manifesto-grid">
        <Statement text={STATEMENT} />
        <ul className="manifesto-list">
          {items.map((item) => {
            const content = (
              <>
                <span className="manifesto-verb">{item.verb}</span>
                <span className="manifesto-what">{item.what}</span>
              </>
            );
            return (
              <li key={item.verb}>
                {item.to === undefined ? (
                  <div className="manifesto-item">{content}</div>
                ) : item.to.startsWith('#') ? (
                  <a href={item.to} className="manifesto-item">
                    {content}
                  </a>
                ) : (
                  <Link to={item.to} className="manifesto-item">
                    {content}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/**
 * El libro destacado: una tarjeta con la portada a la izquierda y, a su derecha, los géneros, el título, el lema, un
 * adelanto de la sinopsis, la cuenta atrás, la advertencia de contenido y las dos acciones («Ver el libro», que lleva
 * a su página, y «Dónde conseguirlo»). Recibe un libro cualquiera: con más libros, cada uno usa la misma tarjeta.
 */
export function FeaturedBookCard({ book }: { book: PublicBookDetail }) {
  // «Dónde conseguirlo» baja a la franja de compra, que en producción solo existe si hay opciones.
  const canBuy = hasPurchaseLinks(book.purchaseLinks) || import.meta.env.DEV;
  const releaseAt = releaseTarget(book.releaseDate);
  return (
    <section id="libro" aria-labelledby="libro-title" className="scroll-mt-24 pt-section-gap">
      <article className="book-card reveal">
        <div className="book-card-cover">
          <Plate
            cover={book.cover}
            title={book.title}
            className="mx-auto w-3/5 max-w-60 lg:w-full lg:max-w-none"
            landscapeClassName="mx-auto w-full max-w-md lg:max-w-none"
            sizes="(min-width: 1024px) 380px, 60vw"
          />
        </div>
        <div className="book-card-body">
          <BookGenres genres={book.genres} />
          <h2 id="libro-title" className="section-title">
            {book.title}
          </h2>
          {book.tagline ? <p className="font-read text-xl text-muted">{book.tagline}</p> : null}
          {book.synopsis ? (
            <div className="book-card-synopsis">
              <SafeHtml html={book.synopsis} />
            </div>
          ) : null}
          {releaseAt && book.releaseDate ? (
            <Countdown target={releaseAt} dateLabel={formatDate(book.releaseDate)} />
          ) : null}
          <BookFacts book={book} />
          <div className="flex flex-wrap gap-3 pt-1">
            <Link to={`/libros/${book.slug}`} className={`${primaryLink} btn-lg`}>
              Ver el libro
            </Link>
            {canBuy ? (
              <a href="#comprar" className={`${secondaryLink} btn-lg`}>
                Dónde conseguirlo
              </a>
            ) : null}
          </div>
        </div>
      </article>
    </section>
  );
}

/**
 * Vista previa de la wiki, como un índice tipográfico: cada pestaña es un renglón de letra grande con su estado a la
 * derecha. Una pestaña con regla se ve «bloqueada» con el mensaje de la autora y **nada más**: el contenido real lo
 * entrega el servidor solo a quien ya avanzó.
 */
export function WikiPreview({
  tabs,
  lockMessage,
}: {
  tabs: PublicBookDetail['wikiTabs'];
  lockMessage: string;
}) {
  if (tabs.length === 0) return null;
  // El texto general de bloqueo se dice una sola vez; cada pestaña solo repite el suyo si la autora le puso uno propio.
  const needsGeneral = tabs.some((tab) => tab.locked && !tab.lockedMessage);
  return (
    <Section id="wiki" title="Wiki del universo" space="regular">
      <ul className="wiki-index reveal-children">
        {tabs.map((tab) => (
          <li key={tab.kind}>
            <Link to={`/wiki/${SECTION_SLUGS[tab.kind]}`} className="wiki-index-row">
              <span className="wiki-index-name">{tab.title}</span>
              {tab.locked ? (
                <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted">
                  <LockIcon className="size-4" />
                  Bloqueado
                </span>
              ) : (
                <span className="flex shrink-0 items-center gap-1.5 text-sm text-primary">
                  <LockIcon open className="size-4" />
                  Abierto para todos
                </span>
              )}
            </Link>
            {tab.locked && tab.lockedMessage ? (
              <p className="pb-4 text-muted">{tab.lockedMessage}</p>
            ) : null}
          </li>
        ))}
      </ul>
      {needsGeneral ? <p className="mt-5 text-muted">{lockMessage}</p> : null}
      <div className="mt-8">
        <Link to="/wiki" className={primaryLink}>
          Entrar a la wiki
        </Link>
      </div>
    </Section>
  );
}

/**
 * Las experiencias del libro como un mosaico asimétrico: la primera (la que se abre con el QR) ocupa más espacio y
 * las demás se apilan a su lado (N experiencias, N celdas). A un visitante se le dice qué falta para abrir cada una:
 * la primera se abre con el QR del libro y las demás al completar la anterior; el texto de bloqueo de la autora se
 * dice una sola vez. En el celular es una tira que se desliza.
 */
export function Experiences({
  experiences,
  lockMessage,
  signedIn,
}: {
  experiences: PublicBookDetail['experiences'];
  lockMessage: string;
  signedIn: boolean;
}) {
  const [listRef, scrollable] = useScrollable<HTMLUListElement>();
  if (experiences.length === 0) return null;
  const first = Math.min(...experiences.map((experience) => experience.order));
  return (
    <Section
      id="experiencias"
      title="Vive una experiencia inmersiva"
      emphasis="inmersiva"
      space="loose"
    >
      <ul
        ref={listRef}
        className="exp-grid reveal-children"
        aria-label="Experiencias del libro"
        tabIndex={scrollable ? 0 : undefined}
        style={{
          // La primera ocupa hasta 2 filas; el resto (si pasan de 3) se reparte en hasta 3 por fila debajo.
          ['--first-rows' as string]: Math.min(2, Math.max(1, experiences.length - 1)),
          ['--rest' as string]: Math.max(1, Math.min(3, experiences.length - 3)),
        }}
        data-count={experiences.length}
      >
        {experiences.map((experience, index) => {
          const opensFirst = !signedIn && experience.order === first;
          return (
            <li
              key={`${experience.kind}-${experience.order}`}
              className="exp-card"
              data-state={signedIn ? 'neutral' : opensFirst ? 'lit' : 'locked'}
            >
              <p className="label tabular-nums">Experiencia {index + 1}</p>
              <p className="exp-title">
                {experience.kind === 'game' ? 'Juego' : `Quiz ${experience.order}`}
              </p>
              {signedIn ? null : (
                <p
                  className={`mt-auto flex items-center gap-2 pt-4 text-sm ${opensFirst ? 'text-primary' : 'text-muted'}`}
                >
                  <LockIcon open={opensFirst} className="size-4" />
                  {opensFirst
                    ? 'Se abre con el QR de tu libro'
                    : `Antes, completa el Quiz ${experience.order - 1}`}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-6 text-sm text-muted">
        {signedIn ? 'Cada experiencia se abre a medida que avanzas en tu lectura.' : lockMessage}
      </p>
      {signedIn ? (
        <Link to="/panel" className={`${primaryLink} mt-4`}>
          Ver mi avance
        </Link>
      ) : null}
    </Section>
  );
}

/** Etiqueta pequeña con el tipo y la fecha de una publicación. */
function PostMeta({ post }: { post: PostCard }) {
  return (
    <span className="label tabular-nums">
      {POST_CATEGORY_LABELS[post.category]} · {formatShortDate(post.publishedAt)}
    </span>
  );
}

/**
 * Las últimas publicaciones destacadas por la autora: la más reciente con su imagen y su titular grande; las demás
 * como filas de texto con filete (si no hay, la sección no aparece).
 */
export function FeaturedPosts({ posts }: { posts: readonly PostCard[] }) {
  if (posts.length === 0) return null;
  const [lead, ...rest] = posts;
  return (
    <Section id="actualizaciones" title="Actualizaciones">
      <div
        className={`grid gap-10 ${rest.length > 0 ? 'lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16' : ''}`}
      >
        {lead ? (
          <Link to={`/actualizaciones/${lead.slug}`} className="group flex flex-col gap-4">
            {lead.thumbnail ? (
              <img
                src={thumbUrl(lead.thumbnail.url, 960)}
                alt={lead.thumbnail.alt}
                width={lead.thumbnail.width}
                height={lead.thumbnail.height}
                loading="lazy"
                className="img-frame aspect-video w-full rounded-token-xs object-cover"
              />
            ) : null}
            <PostMeta post={lead} />
            <span className="font-display text-title-3xl group-hover:underline sm:text-title-4xl">
              {lead.title}
            </span>
            {lead.excerpt ? (
              <span className="max-w-[var(--token-measure)] font-read text-xl text-muted">
                {lead.excerpt}
              </span>
            ) : null}
          </Link>
        ) : null}
        {rest.length > 0 ? (
          <ul className="reveal-children divide-y divide-line self-start border-y border-line">
            {rest.map((post) => (
              <li key={post.id}>
                <Link
                  to={`/actualizaciones/${post.slug}`}
                  className="group flex flex-col gap-1.5 py-5"
                >
                  <PostMeta post={post} />
                  <span className="text-xl font-semibold leading-snug group-hover:underline">
                    {post.title}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="mt-8">
        <Link to="/actualizaciones" className={secondaryLink}>
          Ver todas las actualizaciones
        </Link>
      </div>
    </Section>
  );
}

/**
 * Reseñas que la autora eligió mostrar (hasta tres: una destacada y dos a su lado; en el celular, una tira que se
 * desliza). Son texto plano: React lo escapa, nunca se interpreta como HTML.
 */
export function ReviewsSection({ reviews }: { reviews: readonly PublicReview[] }) {
  const [listRef, scrollable] = useScrollable<HTMLUListElement>();
  const [panelOpen, setPanelOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const shown = reviews.slice(0, 3);
  if (shown.length === 0) return null;
  const [lead, ...rest] = shown;
  const attribution = (review: PublicReview) => (
    <>
      <p className="text-sm font-medium">
        {review.authorName}
        {review.source ? <span className="font-normal text-muted"> · {review.source}</span> : null}
      </p>
      {review.rating ? <StarRating rating={review.rating} /> : null}
    </>
  );
  return (
    <Section id="resenas" title="Reseñas de lectores" space="regular">
      <ul
        ref={listRef}
        className="reviews-grid"
        aria-label="Reseñas"
        tabIndex={scrollable ? 0 : undefined}
        style={{ ['--rest' as string]: Math.max(1, rest.length) }}
      >
        {lead ? (
          <li className="review-frame review-frame-lead reviews-lead">
            <figure className="review-card">
              <blockquote className="line-clamp-8 font-read text-2xl leading-snug [overflow-wrap:anywhere] sm:text-3xl lg:line-clamp-6 lg:text-lg lg:leading-relaxed">
                “{lead.text}”
              </blockquote>
              <figcaption className="mt-auto flex flex-col gap-1">{attribution(lead)}</figcaption>
            </figure>
          </li>
        ) : null}
        {rest.map((review) => (
          <li key={review.id} className="review-frame">
            <figure className="review-card">
              <blockquote className="line-clamp-6 font-read text-lg leading-relaxed [overflow-wrap:anywhere] lg:line-clamp-6 lg:text-lg">
                “{review.text}”
              </blockquote>
              <figcaption className="mt-auto flex flex-col gap-1">{attribution(review)}</figcaption>
            </figure>
          </li>
        ))}
      </ul>
      {reviews.length > 3 ? (
        <div className="mt-6">
          <button
            ref={opener}
            type="button"
            className={`${secondaryLink} btn-lg`}
            aria-haspopup="dialog"
            onClick={() => setPanelOpen(true)}
          >
            Ver todas las reseñas
          </button>
          <ReviewsPanel
            open={panelOpen}
            onClose={() => {
              setPanelOpen(false);
              opener.current?.focus();
            }}
          />
        </div>
      ) : null}
    </Section>
  );
}

/**
 * «Conoce a la autora»: el retrato (su foto o, sin ella, una placa con su inicial) a la izquierda y, a su derecha, el
 * nombre en la letra de titulares, la biografía, sus enlaces y la invitación a escribirle (el formulario vive en `/contacto`). Sin
 * ningún dato de la autora, en producción la sección no se pinta (en desarrollo, con marcadores).
 */
export function AuthorSection({ site }: { site: PublicSiteResponse | undefined }) {
  const author = site?.author;
  const hasAuthor = Boolean(author?.name || author?.bioHtml || author?.photo);
  if (!hasAuthor && !import.meta.env.DEV) return null;
  const name = author?.name ?? '[PLACEHOLDER] Nombre de la autora';
  return (
    <Section
      id="autora"
      title="Conoce a la autora"
      aside={
        <PortraitPlate
          photo={author?.photo}
          name={name}
          className="mx-auto w-3/5 max-w-60 lg:w-full lg:max-w-72"
        />
      }
    >
      <div className="flex flex-col gap-5">
        <h3 className="font-display text-title-3xl sm:text-title-4xl">{name}</h3>
        {author?.bioHtml ? (
          <SafeHtml html={author.bioHtml} />
        ) : import.meta.env.DEV ? (
          <p className="max-w-[var(--token-measure)] font-read text-[1.1875rem] text-muted">
            [PLACEHOLDER] Biografía de la autora.
          </p>
        ) : null}
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          {author?.publicEmail ? (
            <li>
              <a
                className="link-slide inline-flex min-h-11 items-center"
                href={`mailto:${author.publicEmail}`}
              >
                {author.publicEmail}
              </a>
            </li>
          ) : null}
          {site?.social.map((link) => (
            <li key={link.url}>
              <a
                className="link-slide inline-flex min-h-11 items-center"
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>
        <Link to="/contacto" className={`${secondaryLink} self-start`}>
          Escríbele a la autora
        </Link>
      </div>
    </Section>
  );
}

/** Secuencia de publicación: las portadas de la saga, cada una enlazada a su libro; los que vienen se marcan «Próximamente». */
export function SagaSection({ books }: { books: PublicBookSummary[] }) {
  const [listRef, scrollable] = useScrollable<HTMLUListElement>();
  // Un solo libro no es una secuencia: ya tiene su propia sección.
  if (books.length < 2) return null;
  return (
    <Section id="saga" title="Secuencia de publicación">
      <ul
        ref={listRef}
        aria-label="Libros de la saga"
        className="-mx-4 flex scroll-px-4 snap-x gap-5 overflow-x-auto px-4 pb-4"
        tabIndex={scrollable ? 0 : undefined}
      >
        {books.map((book) => (
          <li key={book.id} className="w-44 shrink-0 snap-start sm:w-52">
            <Link to={`/libros/${book.slug}`} className="group block">
              {book.cover ? (
                <img
                  src={thumbUrl(book.cover.url, 480)}
                  alt={book.cover.alt}
                  width={book.cover.width}
                  height={book.cover.height}
                  loading="lazy"
                  className="img-frame aspect-[2/3] h-auto w-full rounded-token object-cover"
                />
              ) : null}
              <p className="mt-3 font-semibold group-hover:underline">{book.title}</p>
            </Link>
            {book.status === 'upcoming' ? (
              <>
                <Badge tone="warning">Próximamente</Badge>
                {book.releaseDate ? (
                  <p className="mt-1 text-sm text-muted">{formatDate(book.releaseDate)}</p>
                ) : null}
              </>
            ) : (
              <Badge tone="success">Publicado</Badge>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * Cómo comprar: una franja con las opciones del libro (Costa Rica e internacional) como botones. Va justo después del
 * libro. Sin opciones, en producción no se pinta (en desarrollo, un marcador).
 */
export function BuySection({ links }: { links: PurchaseLink[] }) {
  const has = hasPurchaseLinks(links);
  if (!has && !import.meta.env.DEV) return null;
  return (
    <Section id="comprar" title="Cómo comprar el libro" space="regular">
      {has ? (
        <PurchaseList links={links} />
      ) : (
        <p className="text-muted">[PLACEHOLDER] Pronto publicaremos dónde conseguir el libro.</p>
      )}
    </Section>
  );
}
