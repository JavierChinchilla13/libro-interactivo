/**
 * La esfera de energía del jugador, dibujada en un lienzo propio (canvas 2D, sin librerías). De atrás hacia delante:
 * penumbra y halo, plasma y corazón caliente, cáscara de partículas en 3D proyectado, arcos de energía y chispas. Este
 * módulo se descarga aparte, solo cuando hace falta. Topes: resolución, partículas y fotogramas según el tamaño y según
 * sea un teléfono; con `still` pinta una sola imagen. Quien lo monta decide cuándo corre (pestaña y pantalla).
 */
export interface OrbHandle {
  resume(): void;
  pause(): void;
  setHue(hue: number): void;
  /** Se deshace y desaparece (muertes y encierro). No vuelve. */
  dissolve(): void;
  destroy(): void;
}

/** Topes del dibujo. En un teléfono: menos resolución, menos partículas y 30 fotogramas por segundo. */
export const ORB_LIMITS = {
  phone: { backing: 480, particles: 420, sparks: 40, fps: 30, dpr: 1.5 },
  desktop: { backing: 900, particles: 1000, sparks: 100, fps: 60, dpr: 2 },
} as const;

/** Lo que se dibuja con un lado de `side` px (CSS) en un teléfono o en una pantalla grande. */
export function budgetFor(side: number, phone: boolean) {
  const limits = phone ? ORB_LIMITS.phone : ORB_LIMITS.desktop;
  const share = side < 200 ? 0.35 : side < 440 ? 0.7 : 1;
  return {
    particles: Math.round(limits.particles * share),
    sparks: Math.round(limits.sparks * share),
    filaments: side < 260 || phone ? 6 : 10,
    backing: limits.backing,
    dpr: limits.dpr,
    frameMs: 1000 / limits.fps,
  };
}

interface Particle {
  x: number;
  y: number;
  z: number;
  shell: number;
  size: number;
  phase: number;
  tint: 0 | 1;
}
interface Filament {
  ax: number;
  ay: number;
  spin: number;
  wave: number;
  swing: number;
  arc: number;
  reach: number;
  phase: number;
}
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  tint: 0 | 1;
}

const TAU = Math.PI * 2;
const DISSOLVE_S = 1.2;
const SEGMENTS = 28;

/** Sin lienzo (navegador antiguo o bloqueado) devuelve `null`: queda la esfera de respaldo hecha con CSS. */
export function mountOrb(
  canvas: HTMLCanvasElement,
  options: { hue: number; still: boolean; phone: boolean; onGone?: () => void },
): OrbHandle | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let hue = options.hue;
  let side = 0;
  let scale = 1;
  let radius = 0;
  let budget = budgetFor(0, options.phone);
  let particles: Particle[] = [];
  let filaments: Filament[] = [];
  let sparks: Spark[] = [];
  let sprites: HTMLCanvasElement[] = [];
  let aura: HTMLCanvasElement | null = null;
  let core: HTMLCanvasElement | null = null;
  let frame = 0;
  let last = 0;
  // El reloj de la esfera sigue al de la página: al cambiar de escena (otro lienzo) no vuelve a la misma postura.
  let time = options.still ? 3.4 : 3.4 + ((performance.now() / 1000) % 600);
  let nextBurst = time + 0.8;
  let running = false;
  let destroyed = false;
  /** 0 = entera; 1 = ya no queda nada. */
  let gone = 0;
  let going = false;

  // Azar con semilla: la misma esfera en cada carga.
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  function surface(size: number, paint: (g: CanvasRenderingContext2D) => void) {
    const layer = document.createElement('canvas');
    layer.width = layer.height = size;
    const g = layer.getContext('2d');
    if (g) paint(g);
    return layer;
  }
  function glow(g: CanvasRenderingContext2D, size: number, stops: [number, string][]) {
    const c = size / 2;
    const gradient = g.createRadialGradient(c, c, 0, c, c, c);
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
  }

  /** Las capas que no cambian de forma se pintan una vez por color y tamaño. */
  function paintLayers() {
    const dot = (h: number, light: number) =>
      surface(64, (g) =>
        glow(g, 64, [
          [0, `hsl(${h} 100% 97% / 1)`],
          [0.18, `hsl(${h} 100% ${light}% / 0.95)`],
          [0.5, `hsl(${h} 100% ${light - 18}% / 0.28)`],
          [1, `hsl(${h} 100% 40% / 0)`],
        ]),
      );
    sprites = [dot(hue, 70), dot((hue + 330) % 360, 76)];
    const size = Math.max(64, Math.round(side));
    // Halo y borde encendido; el radio de la esfera es 0,27 del lado (0,54 de la capa).
    aura = surface(size, (g) => {
      glow(g, size, [
        [0, `hsl(${hue} 100% 92% / 0.35)`],
        [0.12, `hsl(${hue} 100% 66% / 0.32)`],
        [0.3, `hsl(${hue} 95% 42% / 0.16)`],
        [0.46, `hsl(${hue} 100% 56% / 0.34)`],
        [0.53, `hsl(${hue} 100% 72% / 0.36)`],
        [0.6, `hsl(${hue} 100% 55% / 0.1)`],
        [1, `hsl(${hue} 100% 50% / 0)`],
      ]);
    });
    core = surface(128, (g) =>
      glow(g, 128, [
        [0, 'rgb(255 255 255 / 0.85)'],
        [0.25, `hsl(${hue} 100% 82% / 0.5)`],
        [1, `hsl(${hue} 100% 60% / 0)`],
      ]),
    );
  }

  function spark(angle?: number, force = 1) {
    const a = angle ?? random() * TAU;
    const from = radius * (0.8 + random() * 0.25);
    const out = radius * (0.18 + random() * 0.5) * force;
    const side_ = radius * (random() - 0.5) * 0.7;
    sparks.push({
      x: Math.cos(a) * from,
      y: Math.sin(a) * from,
      vx: Math.cos(a) * out - Math.sin(a) * side_,
      vy: Math.sin(a) * out + Math.cos(a) * side_,
      age: 0,
      life: 0.7 + random() * 1.5,
      tint: random() < 0.35 ? 1 : 0,
    });
  }

  function move(dt: number) {
    while (!going && sparks.length < budget.sparks) {
      spark();
      sparks[sparks.length - 1]!.age = random() * 1.2;
    }
    for (const s of sparks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - 0.55 * dt;
      s.vy *= 1 - 0.55 * dt;
    }
    sparks = sparks.filter((s) => s.age < s.life);
  }

  function build(): boolean {
    const css = canvas.clientWidth;
    if (!css) return false;
    budget = budgetFor(css, options.phone);
    const real = Math.min(
      budget.backing,
      Math.round(css * Math.min(window.devicePixelRatio || 1, budget.dpr)),
    );
    canvas.width = canvas.height = real;
    side = css;
    scale = real / css;
    radius = css * 0.27;
    seed = 7;
    particles = Array.from({ length: budget.particles }, (_, i) => {
      // Reparto de Fibonacci sobre la esfera, con una capa interior.
      const y = 1 - (2 * (i + 0.5)) / budget.particles;
      const ring = Math.sqrt(1 - y * y);
      const a = i * Math.PI * (3 - Math.sqrt(5));
      return {
        x: Math.cos(a) * ring,
        y,
        z: Math.sin(a) * ring,
        shell: i % 5 === 0 ? 0.55 + random() * 0.3 : 0.94 + random() * 0.12,
        size: 0.5 + random() * 1.25,
        phase: random() * TAU,
        tint: random() < 0.16 ? 1 : 0,
      };
    });
    filaments = Array.from({ length: budget.filaments }, () => ({
      ax: random() * TAU,
      ay: random() * TAU,
      spin: (0.12 + random() * 0.35) * (random() < 0.5 ? -1 : 1),
      wave: 3 + Math.floor(random() * 5),
      swing: 0.03 + random() * 0.1,
      arc: 1.6 + random() * 2.6,
      reach: 1 + random() * 0.16,
      phase: random() * TAU,
    }));
    sparks = [];
    paintLayers();
    // Unas chispas ya en vuelo: la imagen quieta no sale vacía.
    for (let i = 0; i < 90; i += 1) move(1 / 30);
    return true;
  }

  const noise = (x: number, y: number, z: number) =>
    Math.sin(3.1 * x + time * 1.3) *
    Math.sin(2.7 * y - time * 0.9) *
    Math.sin(3.7 * z + time * 0.7);

  function rotate(x: number, y: number, z: number, ax: number, ay: number) {
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    const x1 = x * cy + z * sy;
    const z1 = z * cy - x * sy;
    const cx = Math.cos(ax);
    const sx = Math.sin(ax);
    return [x1, y * cx - z1 * sx, y * sx + z1 * cx] as const;
  }

  function stamp(layer: HTMLCanvasElement, x: number, y: number, half: number) {
    ctx!.drawImage(layer, x - half, y - half, half * 2, half * 2);
  }

  function draw() {
    if (!aura || !core) return;
    const c = side / 2;
    const left = 1 - gone;
    const pulse = 1 + Math.sin(time * 1.7) * 0.025 + gone * 0.5;
    ctx!.setTransform(scale, 0, 0, scale, 0, 0);
    ctx!.clearRect(0, 0, side, side);
    if (left <= 0) return;

    // Penumbra: la esfera se lee también sobre un ambiente claro.
    ctx!.globalCompositeOperation = 'source-over';
    const shade = ctx!.createRadialGradient(c, c, radius * 0.2, c, c, radius * 1.55);
    shade.addColorStop(0, `rgb(2 8 22 / ${0.6 * left})`);
    shade.addColorStop(0.6, `rgb(2 8 22 / ${0.32 * left})`);
    shade.addColorStop(1, 'rgb(2 8 22 / 0)');
    ctx!.fillStyle = shade;
    ctx!.fillRect(0, 0, side, side);

    ctx!.globalCompositeOperation = 'lighter';
    ctx!.globalAlpha = left;
    stamp(aura, c, c, c * pulse);
    for (let i = 0; i < 6; i += 1) {
      const a = time * (0.35 + i * 0.07) * (i % 2 ? -1 : 1) + i * 1.9;
      const orbit = radius * (0.2 + 0.36 * Math.abs(Math.sin(time * 0.5 + i))) * pulse;
      ctx!.globalAlpha = 0.2 * left;
      stamp(
        sprites[i % 3 === 0 ? 1 : 0]!,
        c + Math.cos(a) * orbit,
        c + Math.sin(a * 1.2) * orbit,
        radius * (0.5 + 0.18 * Math.sin(time * 1.3 + i * 2.1)),
      );
    }
    ctx!.globalAlpha = left * left;
    stamp(core, c, c, radius * (0.42 + 0.06 * Math.sin(time * 4.3) + 0.03 * Math.sin(time * 7.7)));

    const ay = time * 0.22;
    const ax = 0.42 + Math.sin(time * 0.13) * 0.18;
    const dot = Math.max(1.6, side * 0.0085);
    for (const p of particles) {
      const n = noise(p.x, p.y, p.z);
      const [x, y, z] = rotate(p.x, p.y, p.z, ax, ay);
      const r = radius * p.shell * (1 + n * 0.17 + gone * (0.4 + p.size)) * pulse;
      const front = (z + 1) / 2;
      const depth = 0.84 + front * 0.28;
      const half = dot * p.size * depth * (1 + Math.max(0, n) * 1.8) * (0.4 + 0.6 * left);
      ctx!.globalAlpha =
        (0.14 + front * 0.55 + Math.max(0, n) * 0.5) *
        (0.75 + 0.25 * Math.sin(time * 3 + p.phase)) *
        left;
      stamp(sprites[p.tint]!, c + x * r * depth, c + y * r * depth, half);
    }

    // Arcos de energía que se apagan en las puntas.
    ctx!.lineCap = 'round';
    for (const f of filaments) {
      const bright = 0.5 + 0.5 * Math.sin(time * 2.6 + f.phase * 3);
      const start = f.phase + time * f.spin * 3;
      let before: readonly [number, number] | null = null;
      for (let i = 0; i <= SEGMENTS; i += 1) {
        const k = i / SEGMENTS;
        const a = start + k * f.arc;
        const ripple =
          Math.sin(a * f.wave + time * 2.2 + f.phase) * f.swing +
          Math.sin(a * (f.wave + 5) - time * 4.1) * f.swing * 0.55;
        const r = (f.reach + ripple) * (1 + gone * 0.7);
        const [x, y, z] = rotate(
          Math.cos(a) * r,
          Math.sin(a) * r,
          ripple * 1.6,
          f.ax + time * f.spin,
          f.ay + time * f.spin * 0.6,
        );
        const point = [c + x * radius, c + y * radius] as const;
        if (before) {
          const taper = Math.sin(k * Math.PI) * (0.55 + 0.45 * ((z + 1) / 2));
          ctx!.beginPath();
          ctx!.moveTo(before[0], before[1]);
          ctx!.lineTo(point[0], point[1]);
          ctx!.globalAlpha = Math.max(0, taper * (0.08 + bright * 0.12) * left);
          ctx!.strokeStyle = `hsl(${hue} 100% 60%)`;
          ctx!.lineWidth = Math.max(0.5, side * 0.016 * taper);
          ctx!.stroke();
          ctx!.globalAlpha = Math.max(0, taper * (0.3 + bright * 0.55) * left);
          ctx!.strokeStyle = `hsl(${hue} 100% 80%)`;
          ctx!.lineWidth = Math.max(0.4, side * 0.0032 * taper);
          ctx!.stroke();
        }
        before = point;
      }
    }

    // Chispas con estela.
    for (const s of sparks) {
      const alpha = Math.sin(Math.min(1, s.age / s.life) * Math.PI) * left;
      ctx!.globalAlpha = Math.max(0, alpha * 0.75);
      ctx!.strokeStyle = `hsl(${s.tint ? (hue + 330) % 360 : hue} 100% 76%)`;
      ctx!.lineWidth = Math.max(0.8, side * 0.0026);
      ctx!.beginPath();
      ctx!.moveTo(c + s.x - s.vx * 0.13, c + s.y - s.vy * 0.13);
      ctx!.lineTo(c + s.x, c + s.y);
      ctx!.stroke();
      ctx!.globalAlpha = Math.max(0, alpha);
      stamp(sprites[s.tint]!, c + s.x, c + s.y, dot * 1.5);
    }
    ctx!.globalAlpha = 1;
  }

  function step(now: number) {
    frame = 0;
    if (!running) return;
    // Tope de fotogramas: se salta el dibujo hasta que toca (con medio fotograma de holgura).
    if (last && now - last < budget.frameMs - 4) {
      schedule();
      return;
    }
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    time += dt;
    if (going) {
      gone = Math.min(1, gone + dt / DISSOLVE_S);
    } else if (time > nextBurst) {
      const a = random() * TAU;
      for (let i = 0; i < Math.round(budget.sparks * 0.25); i += 1)
        spark(a + (random() - 0.5) * 0.7, 2.1);
      nextBurst = time + 2.2 + random() * 2.4;
    }
    move(dt);
    draw();
    if (gone >= 1) {
      running = false;
      options.onGone?.();
      return;
    }
    schedule();
  }
  function schedule() {
    if (!frame && running) frame = requestAnimationFrame(step);
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
  }

  let width = 0;
  const rebuild = () => {
    if (destroyed || canvas.clientWidth === width) return;
    width = canvas.clientWidth;
    if (build()) draw();
  };
  rebuild();
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(rebuild);
  resize?.observe(canvas);

  return {
    resume() {
      if (destroyed || options.still || running || gone >= 1) return;
      running = true;
      schedule();
    },
    pause() {
      running = false;
      stop();
    },
    setHue(next) {
      if (next === hue) return;
      hue = next;
      if (side) paintLayers();
      draw();
    },
    dissolve() {
      if (going) return;
      going = true;
      if (options.still) {
        gone = 1;
        draw();
        options.onGone?.();
        return;
      }
      // Una última ráfaga que se lleva la esfera.
      for (let i = 0; i < budget.sparks; i += 1) spark(undefined, 3);
    },
    destroy() {
      destroyed = true;
      running = false;
      stop();
      resize?.disconnect();
    },
  };
}
