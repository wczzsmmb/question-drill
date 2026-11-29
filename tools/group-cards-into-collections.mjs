#!/usr/bin/env node
/**
 * 把知识点卡按「题集」归类（不再单独造“内容”维度）。
 * 题集由 cards.collection_id 直接挂；CardsPage 的题集下拉即可筛。
 *
 * 用法：node tools/group-cards-into-collections.mjs [--dry-run] [--db <库>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DRY = flag('--dry-run');
const DB = path.resolve(value('--db', process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db')));
const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

const db = new Database(DB);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
const cols = db.prepare('PRAGMA table_info(cards)').all().map((r) => r.name);
if (!cols.includes('collection_id')) {
  console.error('cards 缺 collection_id：先启动一次新版 App（migration 14）再跑。');
  process.exit(1);
}

const groups = [
  { prefix: '英语单词', name: '英语单词', sourceKind: '503-eng-vocab', publisher: '503 英语二', desc: '503 英语二.sqlite 的 VOCABULARY 词汇卡：单词 → 音标/词性/释义。' },
  { prefix: '大小作文', name: '大小作文', sourceKind: '204-essay', publisher: '204 英语二', desc: '204——英语二/06——大小作文 的六级通用句、大作文打印、小作文打印（精简版）；中文 → 英文翻卡/短语挖空。' },
  { prefix: '思政必背', name: '思政必背', sourceKind: '101-pol-template', publisher: '101 思想政治理论', desc: '101——思想政治理论/12——新增答题模板/必背清单；第一梯队 29 + 第二梯队 42。' },
];

const findCollection = db.prepare('SELECT id, name FROM collections WHERE name LIKE ? ORDER BY id LIMIT 1');
const insertCollection = db.prepare(
  'INSERT INTO collections (name, publisher, description, is_demo, sort_order, created_at, year) VALUES (?, ?, ?, 0, ?, ?, 2027)',
);
const updateName = db.prepare('UPDATE collections SET name = ?, publisher = ?, description = ? WHERE id = ?');
const countCards = db.prepare('SELECT COUNT(*) AS n FROM cards WHERE source_kind = ?');
const assign = db.prepare('UPDATE cards SET collection_id = ? WHERE source_kind = ?');

const plan = groups.map((g) => ({ ...g, count: Number(countCards.get(g.sourceKind).n) }));
for (const g of plan) console.log(`[cards] ${g.name}：${g.count} 张`);
if (DRY) { console.log('[dry] 未写库。'); db.close(); process.exit(0); }

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backup = DB + `.bak-cardcol-${stamp}`;
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log('备份：' + backup);

const run = db.transaction(() => {
  let created = 0; let updated = 0;
  for (const g of plan) {
    const display = `${g.name}（${g.count}）`;
    let row = findCollection.get(`${g.prefix}%`);
    if (!row) {
      const info = insertCollection.run(display, g.publisher, g.desc, 10, at);
      row = { id: Number(info.lastInsertRowid), name: display };
      created += 1;
    } else {
      updateName.run(display, g.publisher, g.desc, row.id);
    }
    updated += assign.run(row.id, g.sourceKind).changes;
  }
  return { created, updated };
});
const r = run();
console.log(`[cards] 新建题集 ${r.created} 个，归类 ${r.updated} 张。`);
const rows = db.prepare(`SELECT c.id, c.name, COUNT(k.id) AS n FROM collections c LEFT JOIN cards k ON k.collection_id=c.id GROUP BY c.id ORDER BY c.id`).all();
for (const row of rows) console.log(`  ${row.id} ${row.name}：${row.n} 张`);
db.close();
