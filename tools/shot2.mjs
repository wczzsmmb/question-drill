import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
for (const [path,file] of [['/admin/source','30-src-top'],['/admin/source/86','31-src-q'],['/review','32-review'],['/admin/questions/86','33-admin-q'],['/papers/3','34-paper']]) {
  await p.goto('http://localhost:8901'+path, {waitUntil:'networkidle'});
  await p.waitForTimeout(800);
  await p.screenshot({path:`e2e/artifacts/${file}.png`});
  console.log(file);
}
await b.close();
