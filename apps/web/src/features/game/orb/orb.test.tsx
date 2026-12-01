import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameAvatar } from '../GameAvatar';
import { budgetFor, mountOrb, ORB_LIMITS } from './engine';

/** Lienzo falso: cuenta las imágenes estampadas y los borrados, que es lo que dice si algo se dibujó. */
const drawn = { images: 0, clears: 0 };
let frames: FrameRequestCallback[] = [];
let intersect: (visible: boolean) => void = () => undefined;
let queries: string[] = [];
const original = HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  drawn.images = 0;
  drawn.clears = 0;
  frames = [];
  queries = [];
  const gradient = { addColorStop: () => undefined };
  HTMLCanvasElement.prototype.getContext = (() =>
    new Proxy(
      {},
      {
        get: (_target, name) => {
          if (name === 'createRadialGradient') return () => gradient;
          if (name === 'drawImage') return () => (drawn.images += 1);
          if (name === 'clearRect') return () => (drawn.clears += 1);
          return () => undefined;
        },
        set: () => true,
      },
    )) as unknown as HTMLCanvasElement['getContext'];
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 300,
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: queries.some((wanted) => query.includes(wanted)),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = original;
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'clientWidth');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Corre `count` fotogramas seguidos, separados 40 ms. */
function run(count: number, from = performance.now()) {
  for (let i = 1; i <= count && frames.length > 0; i += 1) {
    const next = frames.shift()!;
    next(from + i * 40);
  }
}

describe('esfera: topes', () => {
  it('un teléfono dibuja menos, con menos resolución y a 30 fotogramas', () => {
    const phone = budgetFor(600, true);
    const desktop = budgetFor(600, false);
    expect(phone.particles).toBe(ORB_LIMITS.phone.particles);
    expect(phone.particles).toBeLessThan(desktop.particles);
    expect(phone.sparks).toBeLessThan(desktop.sparks);
    expect(phone.backing).toBeLessThanOrEqual(480);
    expect(desktop.backing).toBeLessThanOrEqual(900);
    expect(phone.frameMs).toBeCloseTo(1000 / 30);
    expect(budgetFor(150, true).particles).toBeLessThan(phone.particles);
  });
});

describe('esfera: lienzo', () => {
  const mount = (still: boolean, onGone?: () => void) => {
    const canvas = document.createElement('canvas');
    return {
      canvas,
      orb: mountOrb(canvas, { hue: 210, still, phone: true, ...(onGone ? { onGone } : {}) })!,
    };
  };

  it('pinta al montarse y solo se anima mientras se le pide', () => {
    const { canvas, orb } = mount(false);
    expect(drawn.images).toBeGreaterThan(100);
    expect(canvas.width).toBeLessThanOrEqual(480);
    expect(frames).toHaveLength(0);
    orb.resume();
    expect(frames).toHaveLength(1);
    const before = drawn.clears;
    run(5);
    expect(drawn.clears).toBeGreaterThan(before);
    orb.pause();
    expect(frames).toHaveLength(0);
  });

  it('quieta (menos movimiento o ahorro de datos) pinta una imagen y no pide fotogramas', () => {
    const { orb } = mount(true);
    expect(drawn.images).toBeGreaterThan(100);
    orb.resume();
    expect(frames).toHaveLength(0);
  });

  it('al deshacerse termina vacía, avisa y no vuelve', () => {
    const gone = vi.fn();
    const { orb } = mount(false, gone);
    orb.resume();
    orb.dissolve();
    run(80);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
    orb.resume();
    expect(frames).toHaveLength(0);
  });

  it('quieta, deshacerse la borra de una vez', () => {
    const gone = vi.fn();
    const { orb } = mount(true, gone);
    const images = drawn.images;
    orb.dissolve();
    expect(gone).toHaveBeenCalledTimes(1);
    expect(drawn.images).toBe(images);
  });

  it('sin lienzo no hay esfera animada', () => {
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as unknown as HTMLCanvasElement['getContext'];
    expect(mountOrb(document.createElement('canvas'), { hue: 1, still: false, phone: true })).toBe(
      null,
    );
  });
});

describe('esfera: en la pantalla', () => {
  it('carga aparte, corre visible y se para fuera de pantalla o con la pestaña oculta', async () => {
    const { container } = render(<GameAvatar colorId="verde" />);
    await waitFor(() => expect(container.querySelector('[data-live]')).not.toBeNull());
    expect(container.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
    expect(frames).toHaveLength(1);
    intersect(false);
    expect(frames).toHaveLength(0);
    intersect(true);
    expect(frames).toHaveLength(1);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames).toHaveLength(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames).toHaveLength(1);
  });

  it('con «reducir movimiento» queda quieta', async () => {
    queries = ['prefers-reduced-motion'];
    const { container } = render(<GameAvatar colorId="azul" />);
    await waitFor(() => expect(container.querySelector('[data-live]')).not.toBeNull());
    expect(drawn.images).toBeGreaterThan(0);
    expect(frames).toHaveLength(0);
  });

  it('sin soporte para observar la pantalla queda la esfera de CSS', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { container } = render(<GameAvatar colorId="azul" gone />);
    expect(container.querySelector('[data-live]')).toBeNull();
    expect(container.querySelector('.game-orb-avatar')).toHaveClass('game-orb-gone');
  });
});
