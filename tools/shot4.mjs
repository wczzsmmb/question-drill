import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto('http://localhost:8902/records/5', {waitUntil:'networkidle'});
await p.waitForTimeout(1000);
await p.screenshot({path:'e2e/artifacts/40-result-top.png'});
await p.getByText('第二套卷', {exact:false}).count();
const q2 = p.getByText('第 2 题', {exact:false}).first();
if (await q2.count()) { await q2.scrollIntoViewIfNeeded(); await p.waitForTimeout(400); }
await p.screenshot({path:'e2e/artifacts/41-result-q2.png', fullPage:false});
// expand analysis for q2 if a button exists
const guide = p.getByText('辅助讲解', {exact:true}).first();
if (await guide.count()) { await guide.click(); await p.waitForTimeout(400); await p.screenshot({path:'e2e/artifacts/42-result-guide.png'}); }
else { console.log('no guide button visible'); }
await p.goto('http://localhost:8902/papers/3', {waitUntil:'networkidle'}); await p.waitForTimeout(700);
await p.screenshot({path:'e2e/artifacts/43-paper1.png'});
console.log('errors',errs);
await b.close();
