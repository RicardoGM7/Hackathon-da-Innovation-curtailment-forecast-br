import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShapDrivers } from '../../components/ShapDrivers';

describe('ShapDrivers — Clean user-facing explanation vs Ilustrativo', () => {
  it('omits technical SHAP / TreeSHAP labels when isIllustrative is false', () => {
    const html = renderToStaticMarkup(
      <ShapDrivers
        isIllustrative={false}
        drivers={[
          { rotulo: 'Vento previsto a 100 m (9,4 m/s)', impacto: 0.48 },
          { rotulo: 'Domingo / menor carga na rede', impacto: 0.31 },
          { rotulo: 'Sem corte severo no último dia ONS', impacto: -0.19 },
        ]}
      />,
    );

    expect(html).toContain('O que puxou a previsão de corte?');
    expect(html).toContain('Reduz risco');
    expect(html).toContain('Aumenta risco');
    expect(html).not.toContain('SHAP');
    expect(html).not.toContain('TreeSHAP');
    expect(html).not.toContain('Ilustrativo');
    expect(html).toContain('Vento previsto a 100 m (9,4 m/s)');
    expect(html).toContain('+0,48');
    expect(html).toContain('-0,19');
  });

  it('defaults to Ilustrativo badge for backward compatibility', () => {
    const html = renderToStaticMarkup(
      <ShapDrivers drivers={[{ rotulo: 'Padrão de fim de semana', impacto: 1.3 }]} />,
    );

    expect(html).toContain('Ilustrativo');
    expect(html).not.toContain('TreeSHAP');
  });
});
