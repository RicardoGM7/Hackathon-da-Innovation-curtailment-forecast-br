import fs from 'node:fs';

export const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
export const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

export const WEBGL_LAUNCH_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--disable-gpu-sandbox',
];

export function resolveBrowserExecutable() {
  const candidates = [
    process.env.E2E_BROWSER_PATH,
    CHROME_PATH,
    ...EDGE_PATHS,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Nenhum navegador Chromium encontrado. Caminhos verificados: ${candidates.join(', ')}. ` +
      'Instale o Google Chrome ou defina E2E_BROWSER_PATH.'
  );
}

export function getChromiumLaunchOptions(extra = {}) {
  return {
    executablePath: resolveBrowserExecutable(),
    headless: true,
    args: [...WEBGL_LAUNCH_ARGS, ...(extra.args || [])],
    ...extra,
  };
}
