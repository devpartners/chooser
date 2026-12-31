// Draws web/preview.png, the picture in link previews. Run it with
// `npm run preview-image` after changing the colours or type.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const font = (await readFile(path('../web/fonts/anybody-latin-standard-normal.woff2'))).toString('base64');
const lane = (word, progress, stretch, deep, bright) => `
  <div style="background: ${bright} linear-gradient(90deg, ${bright} ${progress}%, #fffc ${progress}% calc(${progress}% + 6px), ${deep} calc(${progress}% + 6px))">
    <span style="font-stretch: ${stretch}%">${word}</span>
  </div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<!doctype html><style>
  @font-face { font-family: Anybody; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; font-stretch: 50% 150%; }
  body { margin: 0; height: 630px; box-sizing: border-box; padding: 18px; background: #101418; display: grid; grid-template-rows: repeat(3, 1fr); gap: 10px; }
  div { display: flex; align-items: center; padding-left: 44px; color: #101418; font: 900 164px/1 Anybody; }
  span { translate: 0 0.06em; }
</style>${lane('Who', 58, 95, '#338ced', '#5aa9ff')}${lane('gets', 74, 120, '#e76624', '#ff8a3d')}${lane('it?', 91, 150, '#00a886', '#20d8b9')}`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path('../web/preview.png') });
await browser.close();
