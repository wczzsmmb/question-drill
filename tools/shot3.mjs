import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
await p.goto('http://localhost:8901/admin/questions/86', {waitUntil:'networkidle'});
await p.waitForTimeout(1200);
await p.getByText('来源与校对状态').scrollIntoViewIfNeeded();
await p.waitForTimeout(400);
await p.screenshot({path:'e2e/artifacts/35-admin-source-panel.png'});
await p.getByText('辅助讲解', {exact:true}).scrollIntoViewIfNeeded();
await p.waitForTimeout(400);
await p.screenshot({path:'e2e/artifacts/36-admin-guide.png'});
// open annotation edit to see role selector
await p.getByText('高亮与批注').scrollIntoViewIfNeeded();
const edit = p.getByRole('button', {name:'编辑', exact:true}).first();
if (await edit.count()) { await edit.click(); await p.waitForTimeout(500); await p.screenshot({path:'e2e/artifacts/37-annotation-role.png'}); }
await b.close();
