import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
for (const [path,file] of [['/admin/source','source-review'],['/admin/source/86','source-question'],['/review','review-queue']]) {
  await p.goto('http://localhost:8790'+path, {waitUntil:'networkidle'});
  await p.waitForTimeout(900);
  await p.screenshot({path:`docs/screenshots/${file}.png`});
  console.log(file);
}
await p.goto('http://localhost:8790/admin/questions/86', {waitUntil:'networkidle'});
await p.getByText('来源与校对状态').scrollIntoViewIfNeeded();
await p.waitForTimeout(500);
await p.screenshot({path:'docs/screenshots/annotation-roles.png'});
console.log('roles');
await b.close();
