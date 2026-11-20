#!/usr/bin/env node
/**
 * 给真题库里「解析断行」的题补解析（只改数据集，不改库）。
 *
 * 背景：`q_bank_id=844` 的 2026 年 15/16/32/33 四道时政题，真题库只存了「选项A」
 * 「选项B、选项C、选项D」这类指向，正文缺失。直接入库等于给用户看四个字的解析。
 *
 * 补法分两种，都写清来源，不冒充原卷文字：
 *   1. 讲真题库（`101——思想政治理论/04——题库/讲真题`）里带 `【2026-NN】` 目录编号的
 *      解析，直接原文取用 —— 2026-32 就是这一类。
 *   2. 讲真题没有覆盖的（2026-15/16/33），按原卷选项与已核对的答案补写，正文只讲
 *      「为什么选这项、其余三项错在哪」，并在末尾标注「补充解析」。
 *
 * 用法：
 *   node tools/fill-real-analyses.mjs                     # 补进 data/source/real-2016-2026-dataset.json
 *   node tools/fill-real-analyses.mjs --force             # 连已有解析一起覆盖（默认只补断行的）
 *   node tools/fill-real-analyses.mjs --dataset <json>
 * 之后跑 `node tools/import-real-2016-2026.mjs --dataset ... --refresh` 才会写进库。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const DEFAULT_DATASET = path.join(ROOT, 'data/source/real-2016-2026-dataset.json');
const JIANGZHENTI_DIR =
  '/Users/chuanzhaowang/工程文件/vibe/obsidian/kaoyan/学习/101——思想政治理论/04——题库/讲真题';

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const datasetPath = path.resolve(
  args.includes('--dataset') && args[args.indexOf('--dataset') + 1]
    ? args[args.indexOf('--dataset') + 1]
    : DEFAULT_DATASET,
);

/** 手写补充解析：讲真题没覆盖的三道时政题。key = `年份-卷内题号`。 */
const SUPPLEMENTS = {
  '2026-15': {
    source: '补充解析（非原卷文字，答案与原卷选项标记一致）',
    text: [
      '1945年10月25日，中国战区台湾省受降仪式在台北举行，被日本侵占50年的台湾及其附属岛屿正式回归中国，这一天即后来所称的「台湾光复」。2025年10月24日，十四届全国人大常委会第十八次会议据此以法律形式将10月25日设立为台湾光复纪念日。',
      '**B 项**：《开罗宣言》（1943年12月）和《波茨坦公告》（1945年7月）是台湾应归还中国的国际法依据，不是1945年10月25日当天发生的事件，时间不符。',
      '**C 项**：日本在密苏里号战列舰上签署投降书是1945年9月2日。',
      '**D 项**：日本天皇发布《终战诏书》是1945年8月15日。',
      '故本题选 A。',
    ].join('\n'),
  },
  '2026-16': {
    source: '补充解析（非原卷文字，答案与原卷选项标记一致）',
    text: [
      '联大设立「反对单边强制措施国际日」，目的在于敦促各国不采取、不颁布、不实行任何单边经济、金融或贸易措施，避免把单边强制措施当作施压工具，主张在《联合国宪章》框架下靠对话协商解决分歧。',
      '**B 项**：把决议目的窄化成针对某一国的「关税战」，与决议的一般性表述不符。',
      '**C 项**：「彻底消除……现象」过于绝对，单边强制措施是长期存在的国际政治现象，「纪念日」本身不承担消除机制。',
      '**D 项**：指导国家间关系的规范与原则已在《联合国宪章》中确立，不存在「重新确立」的问题，也不是该决议的内容。',
      '故本题选 A。',
    ].join('\n'),
  },
  '2026-33': {
    source: '补充解析（非原卷文字，答案与原卷选项标记一致）',
    text: [
      '2025年4月24日，习近平主席同来华进行国事访问的肯尼亚总统鲁托会谈时指出：无论国际风云如何变幻，中非关系有「三个不会变」——中国真实亲诚对非政策理念不会变，中非患难与共、守望相助的初心不会变，中非合作共赢、共同发展的根本宗旨不会变。B、C、D 三项与原文表述一致。',
      '**A 项**：「中非盟友关系」提法错误。中国奉行不结盟政策，中非之间是真诚友好、平等相待的合作伙伴关系，不结盟、不对抗、不针对第三方。',
      '故本题选 BCD。',
    ].join('\n'),
  },
};

/** 从讲真题 MD 里按 `【2026-NN】` 编号取解析原文。 */
function loadJiangZhenti() {
  const map = new Map();
  if (!fs.existsSync(JIANGZHENTI_DIR)) return map;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.md')) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const block of text.split('\n## ').slice(1)) {
        const match = block.match(/\*\*解析：\*\*\s*([\s\S]*?)(?:\n\*\*|\n---|\s*$)/);
        if (!match) continue;
        const codes = block.match(/2026-(\d{1,2})(?!\d)/g) ?? [];
        const body = match[1].trim();
        for (const code of codes) {
          const key = `2026-${Number(code.split('-')[1])}`;
          if (!body || body.length < 30) continue;
          if (!map.has(key)) map.set(key, { source: `讲真题（${code}）`, text: body.replace(/^【[^】]*】\s*/, '') });
        }
      }
    }
  };
  walk(JIANGZHENTI_DIR);
  return map;
}

const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
const jiangZhenti = loadJiangZhenti();
const filled = [];
const skipped = [];

for (const paper of dataset.papers) {
  for (const question of paper.questions) {
    const key = `${paper.year}-${question.number}`;
    const supplement = SUPPLEMENTS[key] ?? jiangZhenti.get(key);
    if (!supplement) {
      if (question.analysisStub) skipped.push(key);
      continue;
    }
    if (!question.analysisStub && !FORCE) continue;
    // 讲真题正文可能带「【2026-32】」这类目录前缀，去掉后才是解析正文
    question.analysis = String(supplement.text).replace(/^【[^】]*】\s*/, '').trim();
    question.analysisStub = false;
    question.analysisSource = supplement.source;
    filled.push({ key, source: supplement.source, length: question.analysis.length });
  }
}

fs.writeFileSync(datasetPath, `${JSON.stringify(dataset, null, 2)}\n`);

console.log(`数据集：${datasetPath}`);
console.log(`讲真题可用解析：${jiangZhenti.size} 条（2026 年）`);
for (const item of filled) console.log(`  · ${item.key} 补入 ${item.length} 字  ← ${item.source}`);
if (skipped.length) console.log(`仍缺解析：${skipped.join('、')}`);
console.log(`合计补入 ${filled.length} 题；下一步：node tools/import-real-2016-2026.mjs --dataset ${datasetPath} --refresh`);