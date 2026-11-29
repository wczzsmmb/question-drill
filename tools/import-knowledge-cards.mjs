#!/usr/bin/env node
/**
 * 把知识点卡快照导入 App 的 cards 表（只导内容，不建复习记录）。
 * 数据源：data/source/knowledge-cards-staging.json
 *   - 503 英语二词汇（2,214）
 *   - 204 大小作文 3 个文件（190：129 翻卡 + 61 挖空）
 *   - 101 思政必背清单 71（第一梯队 29 / 第二梯队 42）
 *
 * 幂等：按 source_kind + type + front + back + cloze_text 去重，重复跑不会重复建卡。
 *
 * 用法：
 *   node tools/import-knowledge-cards.mjs --dry-run
 *   node tools/import-knowledge-cards.mjs
 *   node tools/import-knowledge-cards.mjs --db <库> --dataset <快照>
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
const DATASET = path.resolve(value('--dataset', path.join(ROOT, 'data/source/knowledge-cards-staging.json')));
const DB = path.resolve(value('--db', process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db')));
const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

if (!fs.existsSync(DATASET)) { console.error('缺少快照：' + DATASET); process.exit(1); }
const data = JSON.parse(fs.readFileSync(DATASET, 'utf8'));
const items = Array.isArray(data.items) ? data.items : [];
if (!items.length) { console.error('快照没有 items'); process.exit(1); }

const db = new Database(DB);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

const find = db.prepare(`
  SELECT id FROM cards
  WHERE source_kind = ? AND type = ?
    AND IFNULL(front,'') = ? AND IFNULL(back,'') = ? AND IFNULL(cloze_text,'') = ?
  LIMIT 1`);

const bySource = {};
for (const it of items) bySource[it.sourceKind] = (bySource[it.sourceKind] || 0) + 1;
console.log(`[cards] 快照 ${items.length} 张：` + Object.entries(bySource).map(([k, v]) => `${k}=${v}`).join(' / '));
console.log(`[cards] 目标库 ${DB}`);

const existing = items.reduce((n, it) => n + (find.get(it.sourceKind, it.type, it.front ?? '', it.back ?? '', it.clozeText ?? '') ? 1 : 0), 0);
console.log(`[cards] 已存在 ${existing} 张，将新增 ${items.length - existing} 张`);

if (DRY) { console.log('[dry] 未写库。'); db.close(); process.exit(0); }

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backup = DB + `.bak-cards-${stamp}`;
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log('备份：' + backup);

const insert = db.prepare(`
  INSERT INTO cards
    (type, title, front, back, cloze_text, compare, trap,
     source_question_id, source_annotation_id, source_analysis_version,
     source_kind, edited, study_requirement, content_type, created_at, updated_at,
     review_status, source_guide_id, layer, favorite)
  VALUES (?, ?, ?, ?, ?, '[]', NULL, NULL, NULL, NULL, ?, 0, ?, 'knowledge', ?, ?, 'reviewed', NULL, 'default', 0)
`);

const run = db.transaction(() => {
  let added = 0; let skipped = 0;
  for (const it of items) {
    const front = it.front ?? '';
    const back = it.back ?? '';
    const cloze = it.clozeText ?? '';
    if (find.get(it.sourceKind, it.type, front, back, cloze)) { skipped += 1; continue; }
    insert.run(
      it.type, it.title, front, back, cloze,
      it.sourceKind, it.studyRequirement ?? null, at, at,
    );
    added += 1;
  }
  return { added, skipped };
});
const r = run();
console.log(`[cards] 新增 ${r.added} 张，跳过已存在 ${r.skipped} 张。`);
console.log('[cards] 不建复习记录；卡片默认到期，进背诵/漫游。');
db.close();
