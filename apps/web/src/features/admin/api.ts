import {
  adminCardListResponseSchema,
  adminCardSchema,
  backupStatusResponseSchema,
  cloudinaryUsageSchema,
  type CardInputPayload,
  type CardReorderRequest,
  type CreateBackupRequest,
  adminMessageListResponseSchema,
  adminMessageSchema,
  adminStatsSchema,
  adminUserDetailSchema,
  adminUserListResponseSchema,
  adminUserSchema,
  adminFanArtListResponseSchema,
  adminFanArtSchema,
  adminReviewListResponseSchema,
  adminReviewSchema,
  adminPostListResponseSchema,
  adminPostSchema,
  accessTokenListResponseSchema,
  accessTokenResponseSchema,
  attemptResponseSchema,
  bookListResponseSchema,
  createNotificationResponseSchema,
  notificationJobSchema,
  notificationListResponseSchema,
  notificationPreviewSchema,
  type NotificationPreviewQuery,
  type NotificationTarget,
  bookResponseSchema,
  extraListResponseSchema,
  extraPreviewResponseSchema,
  extraResponseSchema,
  extraUploadUrlResponseSchema,
  imageSignatureResponseSchema,
  publishQuizResponseSchema,
  quizDetailResponseSchema,
  quizListResponseSchema,
  quizAppearanceHistoryResponseSchema,
  quizAppearanceResponseSchema,
  quizValidationResponseSchema,
  quizVersionsResponseSchema,
  siteSettingsResponseSchema,
  wikiEntryResponseSchema,
  wikiListResponseSchema,
  type BookInputPayload,
  type QuizAppearanceInput,
  type CreateStaffUserRequest,
  type UpdateUserRequest,
  type CreateAccessTokenRequest,
  type CreateQuizRequest,
  type ExtraInputPayload,
  type ExtraUploadUrlRequest,
  type FanArtInputPayload,
  type ReviewInputPayload,
  type PostInputPayload,
  type QuizDraftPayload,
  type UpdateSiteSettingsRequest,
  type UPLOAD_PURPOSES,
  type WikiEntryInputPayload,
  type WikiKind,
  adminGameStoryResponseSchema,
} from '@libro/shared';
import { z } from 'zod';
import { apiDownload, apiRequest } from '../../shared/api/client';

/** Cliente tipado del panel: cada llamada valida la respuesta con el esquema compartido. */

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const booksApi = {
  list: () => apiRequest('/admin/books', bookListResponseSchema),
  get: (id: string) => apiRequest(`/admin/books/${id}`, bookResponseSchema),
  create: (body: BookInputPayload) =>
    apiRequest('/admin/books', bookResponseSchema, { method: 'POST', body }),
  replace: (id: string, body: BookInputPayload) =>
    apiRequest(`/admin/books/${id}`, bookResponseSchema, { method: 'PUT', body }),
};

export const postsApi = {
  list: (filter: { status?: string; category?: string; q?: string } = {}) =>
    apiRequest(`/admin/posts${query(filter)}`, adminPostListResponseSchema),
  get: (id: string) => apiRequest(`/admin/posts/${id}`, adminPostSchema),
  create: (body: PostInputPayload) =>
    apiRequest('/admin/posts', adminPostSchema, { method: 'POST', body }),
  replace: (id: string, body: PostInputPayload) =>
    apiRequest(`/admin/posts/${id}`, adminPostSchema, { method: 'PUT', body }),
};

export const fanArtsApi = {
  list: (filter: { status?: string; bookId?: string } = {}) =>
    apiRequest(`/admin/fan-arts${query(filter)}`, adminFanArtListResponseSchema),
  get: (id: string) => apiRequest(`/admin/fan-arts/${id}`, adminFanArtSchema),
  create: (body: FanArtInputPayload) =>
    apiRequest('/admin/fan-arts', adminFanArtSchema, { method: 'POST', body }),
  replace: (id: string, body: FanArtInputPayload) =>
    apiRequest(`/admin/fan-arts/${id}`, adminFanArtSchema, { method: 'PUT', body }),
};

export const reviewsApi = {
  list: (filter: { status?: string; bookId?: string } = {}) =>
    apiRequest(`/admin/reviews${query(filter)}`, adminReviewListResponseSchema),
  get: (id: string) => apiRequest(`/admin/reviews/${id}`, adminReviewSchema),
  create: (body: ReviewInputPayload) =>
    apiRequest('/admin/reviews', adminReviewSchema, { method: 'POST', body }),
  replace: (id: string, body: ReviewInputPayload) =>
    apiRequest(`/admin/reviews/${id}`, adminReviewSchema, { method: 'PUT', body }),
};

export const quizzesApi = {
  list: (bookId: string, status?: string) =>
    apiRequest(`/admin/quizzes${query({ bookId, status })}`, quizListResponseSchema),
  get: (id: string) => apiRequest(`/admin/quizzes/${id}`, quizDetailResponseSchema),
  create: (body: CreateQuizRequest) =>
    apiRequest('/admin/quizzes', quizDetailResponseSchema, { method: 'POST', body }),
  saveDraft: (id: string, body: QuizDraftPayload) =>
    apiRequest(`/admin/quizzes/${id}/draft`, quizDetailResponseSchema, { method: 'PUT', body }),
  updateMeta: (id: string, body: { slug?: string; order?: number }) =>
    apiRequest(`/admin/quizzes/${id}`, quizDetailResponseSchema, { method: 'PATCH', body }),
  archive: (id: string) =>
    apiRequest(`/admin/quizzes/${id}/archive`, quizDetailResponseSchema, { method: 'POST' }),
  validate: (id: string) =>
    apiRequest(`/admin/quizzes/${id}/validate`, quizValidationResponseSchema, { method: 'POST' }),
  publish: (id: string) =>
    apiRequest(`/admin/quizzes/${id}/publish`, publishQuizResponseSchema, { method: 'POST' }),
  preview: (id: string) =>
    apiRequest(`/admin/quizzes/${id}/preview`, attemptResponseSchema, { method: 'POST' }),
  versions: (id: string) => apiRequest(`/admin/quizzes/${id}/versions`, quizVersionsResponseSchema),
};

/** Apariencia del quiz (fondo, velo, acento, portada e introducción): se edita en vivo, sin publicar una versión. */
export const appearanceApi = {
  get: (id: string) => apiRequest(`/admin/quizzes/${id}/appearance`, quizAppearanceResponseSchema),
  history: (id: string) =>
    apiRequest(`/admin/quizzes/${id}/appearance/history`, quizAppearanceHistoryResponseSchema),
  update: (id: string, appearance: QuizAppearanceInput, expectedRev: number) =>
    apiRequest(`/admin/quizzes/${id}/appearance`, quizAppearanceResponseSchema, {
      method: 'PUT',
      body: { appearance, expectedRev },
    }),
  revert: (id: string, rev: number, expectedRev: number) =>
    apiRequest(`/admin/quizzes/${id}/appearance/revert`, quizAppearanceResponseSchema, {
      method: 'POST',
      body: { rev, expectedRev },
    }),
};

export interface WikiFilter {
  kind?: WikiKind | undefined;
  bookId?: string | undefined;
  includeSaga?: 'true' | undefined;
  status?: string | undefined;
  q?: string | undefined;
  letter?: string | undefined;
  parentId?: string | undefined;
}

export const wikiApi = {
  list: (filter: WikiFilter) =>
    apiRequest(`/admin/wiki${query({ ...filter })}`, wikiListResponseSchema),
  get: (id: string) => apiRequest(`/admin/wiki/${id}`, wikiEntryResponseSchema),
  create: (body: WikiEntryInputPayload) =>
    apiRequest('/admin/wiki', wikiEntryResponseSchema, { method: 'POST', body }),
  replace: (id: string, body: WikiEntryInputPayload) =>
    apiRequest(`/admin/wiki/${id}`, wikiEntryResponseSchema, { method: 'PUT', body }),
  reorder: (body: { kind: WikiKind; bookId?: string | undefined; ids: string[] }) =>
    apiRequest('/admin/wiki/reorder', wikiListResponseSchema, { method: 'PATCH', body }),
};

export const siteApi = {
  get: () => apiRequest('/admin/site-settings', siteSettingsResponseSchema),
  update: (body: UpdateSiteSettingsRequest) =>
    apiRequest('/admin/site-settings', siteSettingsResponseSchema, { method: 'PATCH', body }),
};

export const uploadsApi = {
  sign: (purpose: (typeof UPLOAD_PURPOSES)[number], resource: 'image' | 'video') =>
    apiRequest('/admin/uploads/image-signature', imageSignatureResponseSchema, {
      method: 'POST',
      body: { purpose, resource },
    }),
};

/** Historias del juego por libro (solo lectura; el panel solo las usa para crear el QR del juego). */
export const gameStoriesApi = {
  list: (bookId: string) =>
    apiRequest(`/admin/game-stories${query({ bookId })}`, adminGameStoryResponseSchema),
};

export const accessApi = {
  list: (bookId?: string) =>
    apiRequest(`/admin/access-tokens${query({ bookId })}`, accessTokenListResponseSchema),
  create: (body: CreateAccessTokenRequest) =>
    apiRequest('/admin/access-tokens', accessTokenResponseSchema, { method: 'POST', body }),
  revoke: (id: string, reason?: string) =>
    apiRequest(`/admin/access-tokens/${id}/revoke`, accessTokenResponseSchema, {
      method: 'POST',
      body: reason ? { reason } : {},
    }),
  rotate: (id: string) =>
    apiRequest(`/admin/access-tokens/${id}/rotate`, accessTokenResponseSchema, { method: 'POST' }),
  /** Enlaces de descarga (el navegador envía la cookie de sesión; el archivo contiene el token y no se guarda en caché). */
  svgUrl: (id: string) => `/api/admin/access-tokens/${id}/qr.svg`,
  pdfUrl: (id: string) => `/api/admin/access-tokens/${id}/qr.pdf`,
};

export const extrasApi = {
  list: (bookId: string) =>
    apiRequest(`/admin/extras${query({ bookId })}`, extraListResponseSchema),
  get: (id: string) => apiRequest(`/admin/extras/${id}`, extraResponseSchema),
  create: (body: ExtraInputPayload) =>
    apiRequest('/admin/extras', extraResponseSchema, { method: 'POST', body }),
  replace: (id: string, body: ExtraInputPayload) =>
    apiRequest(`/admin/extras/${id}`, extraResponseSchema, { method: 'PUT', body }),
  uploadUrl: (body: ExtraUploadUrlRequest) =>
    apiRequest('/admin/extras/upload-url', extraUploadUrlResponseSchema, { method: 'POST', body }),
  preview: (id: string) => apiRequest(`/admin/extras/${id}/preview`, extraPreviewResponseSchema),
};

export const usersApi = {
  list: (filter: { q?: string; role?: string; status?: string; page?: string } = {}) =>
    apiRequest(`/admin/users${query(filter)}`, adminUserListResponseSchema),
  get: (id: string) => apiRequest(`/admin/users/${id}`, adminUserDetailSchema),
  create: (body: CreateStaffUserRequest) =>
    apiRequest('/admin/users', adminUserSchema, { method: 'POST', body }),
  update: (id: string, body: UpdateUserRequest) =>
    apiRequest(`/admin/users/${id}`, adminUserSchema, { method: 'PATCH', body }),
  remove: (id: string) => apiRequest(`/admin/users/${id}`, z.null(), { method: 'DELETE' }),
};

export const messagesApi = {
  list: (filter: { status?: string; page?: string } = {}) =>
    apiRequest(`/admin/contact-messages${query(filter)}`, adminMessageListResponseSchema),
  setHandled: (id: string, handled: boolean) =>
    apiRequest(`/admin/contact-messages/${id}`, adminMessageSchema, {
      method: 'PATCH',
      body: { handled },
    }),
  remove: (id: string) =>
    apiRequest(`/admin/contact-messages/${id}`, z.null(), { method: 'DELETE' }),
};

export const backupsApi = {
  status: () => apiRequest('/admin/backups', backupStatusResponseSchema),
  download: (body: CreateBackupRequest) =>
    apiDownload('/admin/backups', body, 'universo-memorias-respaldo.tar.cifrado'),
};

/** Uso de la cuenta de Cloudinary (solo administradores). */
export const cloudinaryUsageApi = {
  get: () => apiRequest('/admin/cloudinary-usage', cloudinaryUsageSchema),
};

export const notificationsApi = {
  list: () => apiRequest('/admin/notifications', notificationListResponseSchema),
  preview: (target: NotificationPreviewQuery) =>
    apiRequest(
      `/admin/notifications/preview${query({ kind: target.kind, refId: target.refId, bookId: target.bookId })}`,
      notificationPreviewSchema,
    ),
  create: (body: NotificationTarget) =>
    apiRequest('/admin/notifications', createNotificationResponseSchema, { method: 'POST', body }),
  cancel: (id: string) =>
    apiRequest(`/admin/notifications/${id}/cancel`, notificationJobSchema, { method: 'POST' }),
};

export const cardsApi = {
  list: (bookId: string) =>
    apiRequest(`/admin/cards${query({ bookId })}`, adminCardListResponseSchema),
  get: (id: string) => apiRequest(`/admin/cards/${id}`, adminCardSchema),
  create: (body: CardInputPayload) =>
    apiRequest('/admin/cards', adminCardSchema, { method: 'POST', body }),
  replace: (id: string, body: CardInputPayload) =>
    apiRequest(`/admin/cards/${id}`, adminCardSchema, { method: 'PUT', body }),
  reorder: (body: CardReorderRequest) =>
    apiRequest('/admin/cards/reorder', adminCardListResponseSchema, { method: 'PATCH', body }),
  /** Una firma por imagen: el servidor elige el nombre (público e impredecible) de cada una. */
  sign: (bookId: string) =>
    apiRequest('/admin/cards/upload-signature', imageSignatureResponseSchema, {
      method: 'POST',
      body: { bookId },
    }),
};

export const statsApi = {
  get: () => apiRequest('/admin/stats', adminStatsSchema),
};

/** Claves de TanStack Query del panel (para invalidar tras guardar). */
export const keys = {
  books: ['admin', 'books'] as const,
  book: (id: string) => ['admin', 'books', id] as const,
  quizzes: (bookId: string) => ['admin', 'quizzes', 'list', bookId] as const,
  quiz: (id: string) => ['admin', 'quizzes', id] as const,
  versions: (id: string) => ['admin', 'quizzes', id, 'versions'] as const,
  appearance: (id: string) => ['admin', 'quizzes', id, 'appearance'] as const,
  access: (bookId: string) => ['admin', 'access', bookId] as const,
  gameStories: (bookId: string) => ['admin', 'game-stories', bookId] as const,
  extras: (bookId: string) => ['admin', 'extras', bookId] as const,
  extra: (id: string) => ['admin', 'extras', 'one', id] as const,
  fanArts: ['admin', 'fan-arts'] as const,
  fanArt: (id: string) => ['admin', 'fan-arts', 'one', id] as const,
  reviews: ['admin', 'reviews'] as const,
  review: (id: string) => ['admin', 'reviews', 'one', id] as const,
  posts: ['admin', 'posts'] as const,
  post: (id: string) => ['admin', 'posts', 'one', id] as const,
  site: ['admin', 'site-settings'] as const,
  users: ['admin', 'users'] as const,
  user: (id: string) => ['admin', 'users', 'one', id] as const,
  messages: ['admin', 'messages'] as const,
  stats: ['admin', 'stats'] as const,
  backups: ['admin', 'backups'] as const,
  cloudinaryUsage: ['admin', 'cloudinary-usage'] as const,
  cards: (bookId: string) => ['admin', 'cards', 'list', bookId] as const,
  card: (id: string) => ['admin', 'cards', 'one', id] as const,
  notifications: ['admin', 'notifications'] as const,
  notificationPreview: (kind: string, refId?: string, bookId?: string) =>
    ['admin', 'notifications', 'preview', kind, refId ?? 'nuevo', bookId ?? ''] as const,
  wiki: ['admin', 'wiki'] as const,
  wikiEntry: (id: string) => ['admin', 'wiki', 'entry', id] as const,
};
