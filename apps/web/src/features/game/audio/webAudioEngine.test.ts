import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebAudioEngine } from './webAudioEngine';

/** Lo mínimo de Web Audio y de `<audio>` para comprobar cuándo se crea el contexto y qué se corta. */
function stubAudio() {
  const log: string[] = [];
  const param = () => ({ setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), value: 0 });
  const node = (extra: Record<string, unknown> = {}) => ({
    connect: vi.fn(),
    disconnect: vi.fn(() => log.push('disconnect')),
    ...extra,
  });
  const source = () => node({ start: vi.fn(() => log.push('start')), stop: vi.fn() });
  class FakeContext {
    state = 'suspended';
    currentTime = 0;
    sampleRate = 8000;
    destination = {};
    constructor() {
      log.push('context');
    }
    resume = vi.fn(async () => {
      log.push('resume');
      this.state = 'running';
    });
    close = vi.fn(async () => {
      log.push('close');
    });
    createGain = () => node({ gain: param() });
    createOscillator = () => ({ ...source(), type: 'sine', frequency: param() });
    createBufferSource = () => ({ ...source(), buffer: null });
    createBiquadFilter = () => node({ type: 'bandpass', frequency: param() });
    createBuffer = (_: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    });
  }
  class FakeAudio {
    loop = false;
    constructor(readonly src: string) {}
    play = vi.fn(async () => {
      log.push(`file ${this.src}${this.loop ? ' loop' : ''}`);
    });
    pause = vi.fn(() => log.push('pause'));
  }
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('Audio', FakeAudio);
  return log;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('motor de audio del navegador', () => {
  it('no crea el contexto ni suena hasta el gesto de la persona', () => {
    const log = stubAudio();
    const engine = createWebAudioEngine();
    expect(engine.start({ kind: 'error' }, undefined, false)).toBeNull();
    expect(engine.start({ kind: 'typing' }, '/sounds/a.mp3', true)).toBeNull();
    expect(log).toEqual([]);
    engine.unlock();
    expect(log).toEqual(['context', 'resume']);
    engine.unlock();
    expect(log.filter((entry) => entry === 'context')).toHaveLength(1);
  });

  it('sintetiza sin archivos y al parar deja de programar sonidos y desconecta la salida', () => {
    vi.useFakeTimers();
    const log = stubAudio();
    const engine = createWebAudioEngine();
    engine.unlock();
    for (const request of [
      { kind: 'typing' },
      { kind: 'timer' },
      { kind: 'choice', tone: 0 },
      { kind: 'choice', tone: 1 },
      { kind: 'choice', tone: 2 },
    ] as const) {
      const playing = engine.start(request, undefined, true)!;
      vi.advanceTimersByTime(2000);
      const started = log.filter((entry) => entry === 'start').length;
      expect(started).toBeGreaterThan(1);
      playing.stop();
      expect(log.at(-1)).toBe('disconnect');
      vi.advanceTimersByTime(2000);
      expect(log.filter((entry) => entry === 'start')).toHaveLength(started);
      log.length = 0;
    }
    for (const kind of ['error', 'escape'] as const) {
      engine.start({ kind }, undefined, false)!.stop();
      expect(log).toContain('start');
    }
  });

  it('con archivo lo reproduce (en bucle si toca) y al parar lo pausa; al cerrar vuelve a exigir un gesto', () => {
    const log = stubAudio();
    const engine = createWebAudioEngine();
    engine.unlock();
    engine.start({ kind: 'timer' }, '/sounds/reloj.mp3', true)!.stop();
    expect(log.slice(-2)).toEqual(['file /sounds/reloj.mp3 loop', 'pause']);
    engine.close();
    expect(log.at(-1)).toBe('close');
    expect(engine.start({ kind: 'error' }, undefined, false)).toBeNull();
  });

  it('en un navegador sin Web Audio no falla', () => {
    vi.stubGlobal('AudioContext', undefined);
    const engine = createWebAudioEngine();
    engine.unlock();
    expect(engine.start({ kind: 'error' }, undefined, false)).toBeNull();
    engine.close();
  });
});
