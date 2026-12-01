import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BottomSheet } from '../../components/BottomSheet';

describe('M4 — BottomSheet & Responsive Accessibility', () => {
  it('renders peek state with accessible region, aria-expanded=false, and >=44px handle', () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        state="peek"
        onStateChange={vi.fn()}
        title="Top Riscos (7d)"
      >
        <div>Conteúdo de teste</div>
      </BottomSheet>,
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Top Riscos (7d)"');
    expect(html).toContain('data-sheet-state="peek"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Expandir painel Top Riscos (7d)');
    expect(html).toContain('min-h-[44px]');
    expect(html).toContain('Conteúdo de teste');
  });

  it('renders expanded state with aria-expanded=true and Recolher label', () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        state="expanded"
        onStateChange={vi.fn()}
        title="Detalhes de Arinos 2"
      >
        <div>Detalhes da usina</div>
      </BottomSheet>,
    );

    expect(html).toContain('data-sheet-state="expanded"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Recolher painel Detalhes de Arinos 2');
    expect(html).toContain('Recolher');
    expect(html).toContain('Detalhes da usina');
  });

  it('omits transition classes when prefersReducedMotion is enabled', () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        state="peek"
        onStateChange={vi.fn()}
        title="Top Riscos (7d)"
        prefersReducedMotion
      >
        <div>Conteúdo</div>
      </BottomSheet>,
    );

    expect(html).not.toContain('transition-[height,transform]');
  });

  it('includes smooth height/transform transition when reduced motion is off', () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        state="peek"
        onStateChange={vi.fn()}
        title="Top Riscos (7d)"
        prefersReducedMotion={false}
      >
        <div>Conteúdo</div>
      </BottomSheet>,
    );

    expect(html).toContain('transition-[height,transform]');
  });
});
