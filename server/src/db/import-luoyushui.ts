#!/usr/bin/env node
/**
 * 罗宇水整理 · 知识点入库（只写 knowledge_points）
 *
 * 数据来源：微信里那份《考研政治史纲时间线+重大会议+一页纸口诀（刷题记忆版）.html》，
 * 由 tools/parse-luoyushui.mjs 解析成 data/source/luoyushui-knowledge.json。
 *
 * 范围（用户 2026-11-16 明确）：
 * - 只产出知识点（knowledge_points），共 131 条：重大会议 31 条（M01–M31）+ 一页纸记忆卡 100 条（K001–K100）。
 * - 不产出卡片（cards）、不产出题目（questions）、不建题集/试卷。
 *
 * 幂等规则：
 * - 以 knowledge_points.name（含 M/K 编号）为唯一键 upsert；
 * - category 或 description 有变化才 UPDATE，未变不动，绝不改动手工编辑过的其他字段；
 * - 编号相同但名字变了（源文件改标题）算冲突，默认跳过并报告，--replace 才改名。
 *
 * 用法：
 *   npx tsx src/db/import-luoyushui.ts --dry-run
 *   npx tsx src/db/import-luoyushui.ts
 *   npx tsx src/db/import-luoyushui.ts --dataset ../../data/source/luoyushui-knowledge.json --replace
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const replace = args.includes('--replace');
const datasetPath = path.resolve(
  args.includes('--dataset')
    ? args[args.indexOf('--dataset') + 1]
    : path.join(ROOT, 'data/source/luoyushui-knowledge.json'),
);
const dbFile = process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db');

interface KnowledgePointData {
  code: string;
  category: string;
  name: string;
  description: string;
  source: string;
}

const SOURCE_NOTE = '罗宇水整理';

function main() {
  if (!fs.existsSync(datasetPath)) {
    throw new Error(`找不到数据集：${datasetPath}，先跑 node tools/parse-luoyushui.mjs`);
  }
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as {
    sourceFile?: string;
    knowledgePoints: KnowledgePointData[];
  };
  const points = dataset.knowledgePoints;
  const db = openDatabase(dbFile);

  const byCat: Record<string, number> = {};
  for (const p of points) byCat[p.category] = (byCat[p.category] ?? 0) + 1;

  console.log(`数据集：${dataset.sourceFile ?? path.basename(datasetPath)}`);
  console.log(
    `知识点 ${points.length} 条：${Object.entries(byCat)
      .map(([c, n]) => `${c} ${n}`)
      .join(' / ')}`,
  );

  const findByName = db.prepare('SELECT id, category, description FROM knowledge_points WHERE name = ?');
  const findByCode = db.prepare("SELECT id, name FROM knowledge_points WHERE name LIKE ? AND category = ?");
  const insert = db.prepare(
    'INSERT INTO knowledge_points (name, category, description, created_at) VALUES (?, ?, ?, ?)',
  );
  const update = db.prepare('UPDATE knowledge_points SET name = ?, category = ?, description = ? WHERE id = ?');

  const now = new Date().toISOString();
  const report = { created: 0, updated: 0, unchanged: 0, renamed: 0, conflicts: [] as string[], skipped: 0 };

  const run = db.transaction(() => {
    for (const p of points) {
      const name = p.name.trim();
      const existing = findByName.get(name) as
        | { id: number; category: string; description: string }
        | undefined;

      if (existing) {
        if (existing.category === p.category && existing.description === p.description) {
          report.unchanged += 1;
          continue;
        }
        report.updated += 1;
        if (!dryRun) update.run(name, p.category, p.description, existing.id);
        continue;
      }

      // 编号同名不同标题：源文件改过标题
      const sameCode = findByCode.get(`${p.code} %`, p.category) as { id: number; name: string } | undefined;
      if (sameCode) {
        if (!replace) {
          report.conflicts.push(`${p.code}：库里是「${sameCode.name}」，数据集是「${name}」（跳过，加 --replace 才改名）`);
          report.skipped += 1;
          continue;
        }
        report.renamed += 1;
        if (!dryRun) update.run(name, p.category, p.description, sameCode.id);
        continue;
      }

      report.created += 1;
      if (!dryRun) insert.run(name, p.category, p.description, now);
    }
  });
  run();

  console.log(
    `${dryRun ? 'dry-run' : '完成'}：新增 ${report.created} / 更新 ${report.updated} / 未变 ${report.unchanged}` +
      ` / 改名 ${report.renamed} / 冲突 ${report.conflicts.length} / 跳过 ${report.skipped}`,
  );
  for (const c of report.conflicts) console.log(`  ! ${c}`);

  const total = (
    db.prepare('SELECT COUNT(*) AS n FROM knowledge_points').get() as { n: number }
  ).n;
  const list = db
    .prepare('SELECT category, COUNT(*) AS n FROM knowledge_points GROUP BY category ORDER BY n DESC')
    .all() as { category: string; n: number }[];
  console.log(`库内知识点合计 ${total} 条：${list.map((r) => `${r.category} ${r.n}`).join(' / ')}`);
  console.log(`说明：本次只写知识点，没有卡片、没有题目（来源：${SOURCE_NOTE}）。`);
}

main();
