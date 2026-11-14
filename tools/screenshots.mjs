import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.env.E2E_BASE ?? 'http://localhost:8901';
const out = 'e2e/artifacts';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

async function shot(path, file, wait = 900) {
  await page.goto(base + path, { waitUntil: 'networkidle' });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${file}.png`, fullPage: true });
  console.log('shot', path, '->', file);
}

await shot('/admin/source', '20-source-review');
await shot('/admin/source/86', '21-source-question');
await shot('/review', '22-review-queue');
await shot('/admin/questions/86', '23-admin-question');
await shot('/papers/3', '24-paper-1');
await shot('/', '25-home');

const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
mobile.on('pageerror', (err) => errors.push(`mobile pageerror: ${err.message}`));
for (const [path, file] of [
  ['/admin/source', '26-source-review-mobile'],
  ['/admin/source/86', '27-source-question-mobile'],
  ['/review', '28-review-mobile'],
]) {
  await mobile.goto(base + path, { waitUntil: 'networkidle' });
  await mobile.waitForTimeout(700);
  await mobile.screenshot({ path: `${out}/${file}.png`, fullPage: true });
  console.log('shot mobile', path, '->', file);
}

await browser.close();
if (errors.length) {
  console.error('ERRORS:');
  for (const e of errors) console.error(' -', e);
  process.exitCode = 1;
} else {
  console.log('no console/page errors');
}
