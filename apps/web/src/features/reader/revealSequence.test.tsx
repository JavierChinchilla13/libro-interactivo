import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RevealSequence } from './RevealSequence';

describe('secuencia previa al resultado', () => {
  it('las líneas van en la letra del texto normal de la página, no en la de los títulos', () => {
    render(<RevealSequence lines={['Primera línea', 'Segunda']} onDone={() => undefined} />);
    const line = screen.getByText('Primera línea');
    expect(line).toHaveClass('reveal-line', 'font-sans');
    expect(line).not.toHaveClass('font-display');
  });
});
