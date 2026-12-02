import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfoModal } from '../../components/InfoModal';
import { MobileTopBar } from '../../components/MobileTopBar';
import { TimelineBar, TimelinePlayButton } from '../../components/TimelineBar';

describe('MobileTopBar — Google Maps Mobile Option 1 with Calendar Replay button', () => {
  it('renders floating search pill with price (R$/MWh) and calendar replay buttons instead of dark mode toggle, plus filter chips', () => {
    const html = renderToStaticMarkup(
      <MobileTopBar
        ativos={[]}
        horizonIndex={0}
        selectedPlantId={null}
        onSelectPlant={vi.fn()}
        datas={['2026-11-16', '2026-12-01']}
        ultimaData="2026-12-01"
        selectedDate="2026-12-01"
        onSelectDate={vi.fn()}
        fonteFilter="TODAS"
        regiaoFilter="TODAS"
        availableRegioes={[{ code: 'NE', label: 'Nordeste' }]}
        onChangeFonte={vi.fn()}
        onChangeRegiao={vi.fn()}
        onResetFilters={vi.fn()}
        priceInputText="180"
        onPriceInputChange={vi.fn()}
        onClearPrice={vi.fn()}
        onOpenInfo={vi.fn()}
      />,
    );

    expect(html).toContain('Fullia');
    expect(html).toContain('Buscar usina...');
    expect(html).toContain('data-testid="mobile-price-button"');
    expect(html).toContain('data-testid="mobile-calendar-button"');
    expect(html).not.toContain('data-testid="theme-toggle-button"');
    expect(html).toContain('Todas');
    expect(html).toContain('Solar');
    expect(html).toContain('Eólica');
    expect(html).toContain('Nordeste');
    expect(html).toContain('02/12 · D+1');
    expect(html).toContain('R$ 180/MWh');

    const modalHtml = renderToStaticMarkup(
      <InfoModal isOpen={true} onClose={vi.fn()} />,
    );
    expect(modalHtml).toContain('Entendi');
    expect(modalHtml).not.toContain('Tema Escuro');
    expect(modalHtml).not.toContain('Tema Claro');
  });

  it('renders compact mobile TimelineBar with all 7 days in a no-scroll 7-column grid and unselects all days in replay mode', () => {
    const barHtml = renderToStaticMarkup(
      <TimelineBar
        horizonIndex={2}
        onSelectHorizon={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
        prefersReducedMotion={false}
        dataEmissao="2026-12-01"
        compactMobile
      />,
    );

    expect(barHtml).toContain('grid-cols-7');
    expect(barHtml).not.toContain('overflow-x-auto');
    expect(barHtml).not.toContain('Reproduzir linha do tempo');
    expect(barHtml).toContain('aria-pressed="true"');
    for (let h = 1; h <= 7; h++) {
      expect(barHtml).toContain(`D+${h}`);
    }
    expect(barHtml).toContain('02/12');
    expect(barHtml).toContain('08/12');

    // In Replay mode (unselectAll=true), none of the 7 timeline days are marked active
    const replayBarHtml = renderToStaticMarkup(
      <TimelineBar
        horizonIndex={2}
        onSelectHorizon={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
        prefersReducedMotion={false}
        dataEmissao="2026-12-01"
        compactMobile
        unselectAll
      />,
    );
    expect(replayBarHtml).not.toContain('aria-pressed="true"');
    expect(replayBarHtml).toContain('D+1');
    expect(replayBarHtml).toContain('D+7');

    const playHtml = renderToStaticMarkup(
      <TimelinePlayButton
        isPlaying={false}
        onTogglePlay={vi.fn()}
        prefersReducedMotion={false}
        testId="mobile-play-fab"
      />,
    );
    expect(playHtml).toContain('data-testid="mobile-play-fab"');
    expect(playHtml).toContain('Reproduzir linha do tempo');

    // 8-day mode: Hoje (0) + D+1..D+7 in grid-cols-8 with zero scroll
    const eightDayHtml = renderToStaticMarkup(
      <TimelineBar
        horizonIndex={0}
        onSelectHorizon={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
        prefersReducedMotion={false}
        dataEmissao="2026-12-01"
        horizontes={[0, 1, 2, 3, 4, 5, 6, 7]}
        compactMobile
      />,
    );
    expect(eightDayHtml).toContain('grid-cols-8');
    expect(eightDayHtml).not.toContain('overflow-x-auto');
    expect(eightDayHtml).toContain('Hoje');
    expect(eightDayHtml).toContain('01/12');
    expect(eightDayHtml).toContain('D+7');
    expect(eightDayHtml).toContain('08/12');
  });
});
