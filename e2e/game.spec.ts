import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { E2E_ADMIN } from './global-setup';
import { fillConsent } from './consent';

/** Mismo valor por defecto de desarrollo que usa el API (solo existe fuera de producción). */
const DEV_ACCESS_SECRET = 'solo-para-desarrollo-token-de-qr-no-usar-en-produccion-9876';
const tokenFor = (id: string) =>
  `${id}.${createHmac('sha256', DEV_ACCESS_SECRET).update(id).digest('base64url')}`;
const PASSWORD = 'Nube-Azul-Cuatro-87';

/**
 * Como quien juega: si la decisión tiene reloj, lee hasta el final (página a página) y abre las opciones. Sin reloj, las
 * opciones ya están.
 */
async function openOptions(page: Page) {
  const open = page.getByRole('button', { name: 'Ver las opciones' });
  const options = page.locator('.game-choices button').first();
  const next = page.getByRole('button', { name: /^(Seguir leyendo|Mostrar todo)$/ });
  await expect(async () => {
    if (await open.isVisible()) await open.click();
    else if (!(await options.isVisible()) && (await next.isVisible())) await next.click();
    await expect(options).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 30_000 });
  // Recién abiertas hay un instante en que no responden (protege del doble clic).
  await expect(page.locator('.game-choices[data-guarded]')).toHaveCount(0);
}

/**
 * Doble pulsación sobre «Ver las opciones»: la segunda llega al mismo sitio cuando las opciones ya salieron debajo.
 * No debe elegir ninguna.
 */
async function openWithDoubleTap(page: Page, touch: boolean) {
  const open = page.getByRole('button', { name: 'Ver las opciones' });
  const next = page.getByRole('button', { name: /^(Seguir leyendo|Mostrar todo)$/ });
  await expect(async () => {
    if (!(await open.isVisible()) && (await next.isVisible())) await next.click();
    await expect(open).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 30_000 });
  const sent: string[] = [];
  const watch = (request: { url(): string }) => {
    if (request.url().endsWith('/choices')) sent.push(request.url());
  };
  page.on('request', watch);
  const box = (await open.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const tap = () => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  await tap();
  await expect(page.locator('.game-choices button').first()).toBeVisible();
  await tap();
  await expect(page.locator('.game-choices[data-guarded]')).toHaveCount(0);
  expect(sent).toHaveLength(0);
  page.off('request', watch);
}

/** Abre las opciones, elige y espera a que la escena cambie (la opción pulsada desaparece). */
async function decide(page: Page, name: string | RegExp) {
  await openOptions(page);
  const option = page.getByRole('button', { name });
  const pressed = await option.elementHandle();
  await option.click();
  await pressed?.waitForElementState('hidden');
}

/** Del final narrado al desenlace: pasa las páginas hasta que sale «Ver informe». */
async function readEnding(page: Page) {
  const report = page.getByRole('button', { name: 'Ver informe' });
  const next = page.getByRole('button', { name: /^(Seguir leyendo|Mostrar todo)$/ });
  await expect(async () => {
    if (!(await report.isVisible()) && (await next.isVisible())) await next.click();
    await expect(report).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 30_000 });
}

test.describe('juego (celular y escritorio)', () => {
  test('QR → configuración → tiempo agotado → bloqueo → celda → encierro → jugar de nuevo → escape, con el avance guardado', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    // Recorrido largo: cada escena escribe su texto y las que tienen reloj se leen antes de abrir las opciones.
    test.setTimeout(90_000);
    const stamp = `${Date.now()}-${test.info().project.name}`;
    const admin = await playwright.request.newContext({ baseURL });
    expect(
      (
        await admin.post('/api/auth/login', {
          data: { email: E2E_ADMIN.email, password: E2E_ADMIN.password },
        })
      ).status(),
    ).toBe(200);

    // Un libro publicado sin quizzes y su juego (historia de ejemplo cargada con el script oficial de seed).
    const slug = `libro-juego-${stamp}`;
    const bookResponse = await admin.post('/api/admin/books', {
      data: {
        slug,
        title: `Libro del juego ${stamp}`,
        synopsis: '',
        order: 1,
        status: 'published',
        cover: {
          provider: 'cloudinary',
          publicId: 'libro/e2e',
          url: 'https://res.cloudinary.com/demo/image/upload/libro/e2e',
          width: 100,
          height: 100,
          alt: 'Portada',
        },
      },
    });
    expect(bookResponse.status(), await bookResponse.text()).toBe(201);
    const book = (await bookResponse.json()) as { id: string };
    const seeded = spawnSync('npm', ['run', 'seed:game', '-w', 'apps/api'], {
      shell: true,
      encoding: 'utf8',
      env: {
        ...process.env,
        MONGODB_URI: 'mongodb://127.0.0.1:27017/libro-e2e',
        BOOK_SLUG: slug,
        GAME_SAMPLE: 'estado',
      },
    });
    expect(seeded.status, `${seeded.stdout}\n${seeded.stderr}`).toBe(0);

    const stories = await (await admin.get(`/api/admin/game-stories?bookId=${book.id}`)).json();
    const storyId = stories.stories[0].id as string;
    const code = await admin.post('/api/admin/access-tokens', {
      data: { kind: 'game', refId: storyId },
    });
    expect(code.status(), await code.text()).toBe(201);
    const token = tokenFor((await code.json()).id as string);

    const context = await browser.newContext(
      playwright.devices[test.info().project.name === 'movil' ? 'Pixel 7' : 'Desktop Chrome'],
    );
    await context.addInitScript((id) => localStorage.setItem('libro_selected_book', id), book.id);
    const page = await context.newPage();

    // 1) Canjea el QR del juego creando su cuenta.
    await page.goto(`/u/${token}`);
    await page.getByRole('main').getByRole('link', { name: 'Crear cuenta' }).click();
    await page.getByLabel(/^Nombre/).fill('Jugador E2E');
    await page.getByLabel(/^Correo/).fill(`jugadora-${stamp}@ejemplo.com`);
    await page.getByLabel(/^Contraseña/).fill(PASSWORD);
    await fillConsent(page);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByText('¡Desbloqueado!')).toBeVisible();
    // La bienvenida es un ajuste global de la base de pruebas: se espera la respuesta del servidor que dice si toca
    // mostrarla y, solo entonces, se cierra (sin pausas ni errores tragados).
    const welcome = page.waitForResponse(
      (response) =>
        response.url().includes('/api/me/welcome') && response.request().method() === 'GET',
    );
    await page.getByRole('link', { name: 'Ir a mi panel' }).click();
    const { show } = (await (await welcome).json()) as { show: boolean };
    await expect(page.getByRole('heading', { name: /^Hola, / })).toBeVisible();
    if (show) await page.getByRole('button', { name: '¡A la aventura!' }).click();
    await page.getByRole('link', { name: /^Seguir con/ }).click();

    // En el teléfono en vertical (y en pantallas chicas) el juego avisa, sin bloquear.
    const notice = page.getByRole('button', { name: 'Continuar de todos modos' });
    const welcomeText = page.getByText('[PLACEHOLDER] Bienvenida de ejemplo.');
    await expect(notice.or(welcomeText)).toBeVisible();
    if (await notice.isVisible()) await notice.click();

    // 2) Bienvenida de la historia y configuración: modo, color de la esfera y (opcional) sin límite de tiempo.
    await expect(welcomeText).toBeVisible();
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Antes de empezar' })).toBeVisible();
    await page.getByRole('radio', { name: '[PLACEHOLDER] Trato B' }).check();
    await page.getByRole('radio', { name: /Verde/ }).check();
    await page.getByRole('button', { name: 'Empezar' }).click();
    // La variante de género del texto se resuelve en el servidor.
    await expect(page.getByText(/Eres una viajera que no recuerda/).first()).toBeAttached();
    // A pantalla completa, sin la cabecera del sitio y con salida a la vista.
    await expect(page.locator('.site-header')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Salir' })).toBeVisible();
    // El reloj no corre mientras se lee: arranca al abrir las opciones.
    await expect(page.getByTestId('game-timer-pending')).toBeVisible();
    await expect(page.getByTestId('game-timer')).toHaveCount(0);
    await openWithDoubleTap(page, test.info().project.name === 'movil');
    await expect(page.getByTestId('game-timer')).toBeVisible();

    // 3) Tiempo agotado: en el pasillo (5 s) no se elige nada y el servidor decide al azar entre las decisiones libres.
    await decide(page, '[PLACEHOLDER] Ir al pasillo');
    await openOptions(page);
    await expect(page.getByText(/Se acabó el tiempo\. Se eligió: «/)).toBeVisible({
      timeout: 30_000,
    });
    await openOptions(page);

    // 4) Decisión bloqueada: en gris, explicada y sin respuesta al clic (según adónde llevó el azar, es una u otra).
    const locked = page.getByRole('button', {
      name: /Salir por la puerta lateral|Abrir la puerta del lector/,
    });
    await expect(locked).toHaveAttribute('aria-disabled', 'true');
    await expect(locked).toHaveAccessibleDescription(/Necesitas/);
    await locked.click({ force: true });
    await expect(locked).toBeVisible();

    // 5) Segunda detección → celda → única oportunidad → sótano → una detección más: encierro definitivo.
    await decide(page, /Regresar al pasillo|Ir al pasillo/);
    await decide(page, /Te han visto: continuar/);
    await expect(page.getByText(/Estás encerrad/).first()).toBeAttached();
    await decide(page, '[PLACEHOLDER] Esperar al guardia');
    await decide(page, '[PLACEHOLDER] Subir la escalera');
    await decide(page, /Te han visto: continuar/);
    await readEnding(page);
    await expect(
      page.getByRole('heading', { name: '[PLACEHOLDER] Encierro definitivo' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Ver informe' }).click();
    await expect(page.getByRole('heading', { name: 'Informe de desempeño' })).toBeVisible();
    await expect(page.getByText('Finales descubiertos')).toBeVisible();

    // 6) Reiniciar desde el encierro conserva el perfil (sigue «viajera») y esta vez se escapa con la tarjeta.
    await page.getByRole('button', { name: 'Reiniciar el juego' }).click();
    await expect(page.getByText(/Eres una viajera que no recuerda/).first()).toBeAttached();
    await decide(page, '[PLACEHOLDER] Entrar a la sala');
    await decide(page, '[PLACEHOLDER] Abrir la puerta del lector');
    await readEnding(page);
    await expect(page.getByRole('heading', { name: /Saliste/ })).toBeVisible();
    await page.getByRole('button', { name: 'Ver informe' }).click();
    await expect(page.getByRole('heading', { name: 'Informe de desempeño' })).toBeFocused();
    await expect(page.getByText('2 de 3')).toBeVisible();

    // 4) El panel refleja el juego completado.
    await page.getByRole('link', { name: 'Volver al panel' }).click();
    await page.getByRole('link', { name: /ir al libro/ }).click();
    await expect(page.getByText('Completado')).toBeVisible();
    await expect(page.getByText('Progreso: 1 de 1')).toBeVisible();
  });
});
