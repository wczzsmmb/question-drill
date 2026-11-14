import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
await p.goto('http://localhost:8902/records/5', {waitUntil:'networkidle'});
await p.waitForTimeout(1200);
const guides = p.getByText('辅助讲解', {exact:false});
console.log('guide count', await guides.count());
if (await guides.count()) {
  await guides.nth(1).scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await p.screenshot({path:'e2e/artifacts/44-q2-role-legend.png'});
  await guides.nth(1).click();
  await p.waitForTimeout(400);
  await p.screenshot({path:'e2e/artifacts/45-q2-guide-open.png'});
}
await b.close();
