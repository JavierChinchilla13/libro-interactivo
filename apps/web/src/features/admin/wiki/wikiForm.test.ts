import type { WikiEntryResponse } from '@libro/shared';
import { describe, expect, it } from 'vitest';
import { emptyWikiForm, formFromEntry, payloadFromForm } from './wikiForm';

const image = (name: string) => ({
  provider: 'cloudinary' as const,
  publicId: `libro/${name}`,
  deliveryType: 'upload' as const,
  url: `https://res.cloudinary.com/demo/image/upload/libro/${name}.png`,
  width: 400,
  height: 400,
  alt: `Imagen ${name}`,
});

describe('formulario de la wiki: segunda imagen', () => {
  it('sin segunda imagen no viaja nada; con ella viaja y al abrir la entrada se recupera', () => {
    const form = emptyWikiForm('place');
    expect(payloadFromForm({ ...form, name: 'Sala', slug: 'sala' })).not.toHaveProperty(
      'secondImage',
    );
    const withSecond = payloadFromForm({
      ...form,
      name: 'Sala',
      slug: 'sala',
      secondImage: image('dos'),
    });
    expect(withSecond.secondImage?.publicId).toBe('libro/dos');
    const entry = {
      id: '1'.padStart(24, '0'),
      kind: 'place',
      slug: 'sala',
      name: 'Sala',
      letter: 'S',
      fields: [],
      links: [],
      lockedDisplay: 'show',
      order: 1,
      status: 'draft',
      createdAt: '',
      updatedAt: '',
      secondImage: image('dos'),
    } satisfies WikiEntryResponse;
    expect(formFromEntry(entry).secondImage?.publicId).toBe('libro/dos');
  });
});
