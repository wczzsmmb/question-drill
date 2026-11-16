// 用 logo.svg 生成 iOS / Android 主屏图标（PNG）
//   node tools/gen-icons.mjs
// 输出到 client/public/icons/：icon-192 / icon-512 / icon-maskable-512 / apple-touch-icon(180)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const svg = fs.readFileSync(path.join(root, 'logo.svg'), 'utf8');
const outDir = path.join(root, 'client', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

// iOS 会把透明底填成黑色，所以统一铺一层与 theme-color 一致的不透明底
const BG = '#F4F4F6';  // 与页面底色 / theme-color 保持一致

const targets = [
  // file, size, logo 占比（maskable 要留安全区，图形缩到 60%）
  ['apple-touch-icon.png', 180, 0.78],
  ['icon-192.png', 192, 0.78],
  ['icon-512.png', 512, 0.78],
  ['icon-maskable-512.png', 512, 0.56],
];

const browser = await chromium.launch();
for (const [file, size, ratio] of targets) {
  const px = Math.round(size * ratio);
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${BG};display:flex;align-items:center;justify-content:center">
       <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"
            style="width:${px}px;height:${px}px;display:block" />
     </body></html>`,
    { waitUntil: 'load' },
  );
  await page.screenshot({ path: path.join(outDir, file), omitBackground: false });
  await page.close();
  console.log(`${file}  ${size}x${size}`);
}
await browser.close();
