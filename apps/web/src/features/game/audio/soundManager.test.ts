import { describe, expect, it } from 'vitest';
import { createSoundManager, type SoundEngine } from './soundManager';

/** Motor falso: anota qué empieza y qué se corta, y cuántos sonidos hay a la vez. */
function fakeEngine() {
  const log: string[] = [];
  let active = 0;
  let most = 0;
  let unlocked = false;
  const engine: SoundEngine = {
    unlock: () => {
      unlocked = true;
    },
    start: (request, src) => {
      if (!unlocked) return null;
      const name = request.kind === 'choice' ? `choice-${request.tone}` : request.kind;
      log.push(`+${name}${src ? ` ${src}` : ''}`);
      active += 1;
      most = Math.max(most, active);
      let stopped = false;
      return {
        stop: () => {
          if (stopped) return;
          stopped = true;
          active -= 1;
          log.push(`-${name}`);
        },
      };
    },
    close: () => {
      unlocked = false;
    },
  };
  return { engine, log, most: () => most, active: () => active };
}

function ready(muted = false) {
  const fake = fakeEngine();
  const manager = createSoundManager(fake.engine, muted);
  manager.unlock();
  return { ...fake, manager };
}

describe('gestor de sonido del juego', () => {
  it('nunca suenan dos a la vez: lo nuevo corta lo anterior', () => {
    const { manager, log, most } = ready();
    manager.play({ kind: 'typing' });
    manager.play({ kind: 'choice', tone: 0 });
    manager.play({ kind: 'choice', tone: 1 });
    manager.play({ kind: 'timer' });
    manager.play({ kind: 'error' });
    expect(most()).toBe(1);
    expect(log).toEqual([
      '+typing',
      '-typing',
      '+choice-0',
      '-choice-0',
      '+choice-1',
      '-choice-1',
      '+timer',
      '-timer',
      '+error',
    ]);
  });

  it('parar un tipo no corta otro que ya lo sustituyó', () => {
    const { manager, active } = ready();
    manager.play({ kind: 'typing' });
    manager.play({ kind: 'timer' });
    manager.stop('typing');
    expect(active()).toBe(1);
    manager.stop('timer');
    expect(active()).toBe(0);
    manager.play({ kind: 'escape' });
    manager.stop();
    expect(active()).toBe(0);
  });

  it('no suena nada antes de un gesto; al llegar, retoma el sonido continuo que tocaba', () => {
    const fake = fakeEngine();
    const manager = createSoundManager(fake.engine, false);
    manager.play({ kind: 'typing' });
    expect(fake.log).toEqual([]);
    manager.unlock();
    expect(fake.log).toEqual(['+typing']);
    manager.unlock();
    expect(fake.log).toEqual(['+typing']);
  });

  it('un sonido de una sola vez que no pudo sonar no se repite tarde', () => {
    const fake = fakeEngine();
    const manager = createSoundManager(fake.engine, false);
    manager.play({ kind: 'error' });
    manager.unlock();
    expect(fake.log).toEqual([]);
  });

  it('en silencio no suena nada; al quitarlo vuelve el continuo y no el de una sola vez', () => {
    const { manager, log, active } = ready();
    manager.play({ kind: 'timer' });
    manager.setMuted(true);
    expect(active()).toBe(0);
    manager.play({ kind: 'typing' });
    expect(active()).toBe(0);
    manager.setMuted(false);
    expect(log.at(-1)).toBe('+typing');
    manager.play({ kind: 'escape' });
    manager.setMuted(true);
    manager.setMuted(false);
    expect(log.at(-1)).toBe('-escape');
  });

  it('con la pestaña oculta se calla y al volver retoma lo continuo', () => {
    const { manager, log, active } = ready();
    manager.play({ kind: 'timer' });
    manager.setHidden(true);
    expect(active()).toBe(0);
    manager.setHidden(false);
    expect(log.at(-1)).toBe('+timer');
  });

  it('usa el archivo de la historia cuando lo hay (el de la opción manda sobre lo demás)', () => {
    const { manager, log } = ready();
    manager.setSources({ typing: '/sounds/teclado.mp3' });
    manager.play({ kind: 'typing' });
    manager.play({ kind: 'choice', tone: 2, src: '/sounds/opcion.mp3' });
    manager.play({ kind: 'error' });
    expect(log.filter((entry) => entry.startsWith('+'))).toEqual([
      '+typing /sounds/teclado.mp3',
      '+choice-2 /sounds/opcion.mp3',
      '+error',
    ]);
  });
});
