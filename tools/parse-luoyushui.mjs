#!/usr/bin/env node
/**
 * 把微信里那份《考研政治史纲时间线+重大会议+一页纸口诀（刷题记忆版）.html》
 * 解析成可入库的数据集：data/source/luoyushui-knowledge.json
 *
 * 只用它产“知识点”，不产卡片、不产题目。
 *
 * 用法：
 *   node tools/parse-luoyushui.mjs [源文件.html] [输出.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const DEFAULT_SRC =
  process.env.LUOYUSHUI_HTML ??
  path.join(
    process.env.HOME ?? '',
    'Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files',
    'wxid_hh7i6sf49len22_8c6c/msg/file/2026-11',
    '考研政治史纲时间线+重大会议+一页纸口诀（刷题记忆版）.html',
  );

const src = path.resolve(process.argv[2] ?? DEFAULT_SRC);
const out = path.resolve(
  process.argv[3] ?? path.join(ROOT, 'data/source/luoyushui-knowledge.json'),
);

if (!fs.existsSync(src)) {
  console.error(`找不到源文件：${src}\n可用参数指定：node tools/parse-luoyushui.mjs <html> [输出]`);
  process.exit(1);
}

const html = fs.readFileSync(src, 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
const dataScript = scripts.find((s) => s.includes('var DATA=[]'));
if (!dataScript) throw new Error('源文件里没找到 DATA 定义');

/* ---------- 1. 用 vm 跑纯 ES5 的卡片定义，拿到 DATA 与 TITLES ---------- */
const sandbox = { DATA: [] };
sandbox.C = (k, q, o, a, e = '') => ({ t: 'c', k, q, o, a, e });
sandbox.J = (k, q, a, e = '') => ({ t: 'j', k, q, a, e });
sandbox.F = (k, q, a, e = '') => ({ t: 'f', k, q, a, e });
sandbox.M = (k, q, a, e = '') => ({ t: 'm', k, q, a, e });
vm.createContext(sandbox);
vm.runInContext(dataScript, sandbox, { timeout: 10_000 });

const cards = sandbox.DATA;
const TITLES = sandbox.TITLES ?? {};

/* ---------- 2. 重大会议：正则抽 IIFE 里的 M 数组 ---------- */
const eraNames = {};
const eraScript = scripts.find((s) => s.includes('var E1='));
if (eraScript) {
  for (const m of eraScript.matchAll(/\b(E\d)="([^"]+)"/g)) eraNames[m[1]] = m[2];
}
const meetingScript = scripts.find((s) => s.includes('{n:"中共一大"'));
const meetings = [];
if (meetingScript) {
  for (const m of meetingScript.matchAll(
    /\{n:"([^"]+)",y:"([^"]+)",mn:"([^"]+)",e:(E\d),kw:"([^"]*)",d:"([^"]+)"\}/g,
  )) {
    meetings.push({
      name: m[1],
      year: m[2],
      mnemonic: m[3],
      era: eraNames[m[4]] ?? m[4],
      keywords: m[5],
      detail: m[6],
      source: '重大会议模块',
    });
  }
}

/* ---------- 3. 时间线节点（只做备份，不进知识点） ---------- */
const timelineScript = scripts.find((s) => s.includes('{year:"1840"'));
const timeline = [];
if (timelineScript) {
  for (const m of timelineScript.matchAll(
    /\{year:"([^"]+)",short:"([^"]+)",title:"([^"]+)",stage:"([^"]+)",\s*desc:"([^"]+)"/g,
  )) {
    timeline.push({ year: m[1], short: m[2], title: m[3], stage: m[4], desc: m[5] });
  }
}

/* ---------- 4. 章节归属：沿用源文件的 /* ===== 马原 001-019 ===== *\/ 分段 ---------- */
const chapterOfK = new Map();
for (const sec of dataScript.split(/\/\* ===== (.+?) ===== \*\//).slice(1)) {
  const m = /^(马原|政经|史纲|会议|其他|补充)/.exec(sec.trim());
  if (m) {
    for (const n of sec.matchAll(/(\d{3})\s*-\s*(\d{3})/g)) {
      for (let k = Number(n[1]); k <= Number(n[2]); k += 1) chapterOfK.set(k, m[1]);
    }
  }
}

const pad = (n, w = 3) => String(n).padStart(w, '0');
const plain = (s) => String(s ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

/* ---------- 5. 一页纸 100 个知识点：标题 + 口诀/要点做描述 ---------- */
const byK = new Map();
for (const c of cards) {
  if (!byK.has(c.k)) byK.set(c.k, []);
  byK.get(c.k).push(c);
}

const kps = [];

for (const k of [...byK.keys()].sort((a, b) => a - b)) {
  const group = byK.get(k);
  const chapter = chapterOfK.get(k) ?? '其他';
  const title = TITLES[k] ?? plain(group[0].q).slice(0, 20);
  const mnemonic = group.filter((c) => c.t === 'm').map((c) => ({ cue: plain(c.q), mean: plain(c.a) }));
  const clip = (s, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);
  const truths = group
    .filter((c) => c.t === 'j' && c.a === true)
    .slice(0, 3)
    .map((c) => clip(plain(c.q)));
  const qa = group
    .filter((c) => c.t === 'c')
    .slice(0, 2)
    .map((c) => `${clip(plain(c.q).replace(/[？?]$/, ''), 40)} → ${plain(c.o[c.a])}`);
  const traps = group
    .filter((c) => (c.t === 'j' && c.a === false && c.e) || c.t === 'c' && c.e)
    .slice(0, 2)
    .map((c) => clip(plain(c.e)));
  const lines = [];
  if (mnemonic.length) {
    lines.push(`口诀：${mnemonic.map((x) => `${x.cue} → ${x.mean}`).join('；')}`);
  }
  if (truths.length) lines.push(`要点：${truths.join('；')}`);
  if (qa.length) lines.push(`问答：${qa.join('；')}`);
  if (traps.length) lines.push(`易错：${traps.join('；')}`);
  kps.push({
    code: `K${pad(k)}`,
    category: chapter,
    name: `K${pad(k)} ${title}`,
    description: lines.join('\n') || `源文件知识点 ${pad(k)}：${title}`,
    source: '一页纸记忆卡',
    sourceK: k,
    cardCount: group.length,
  });
}

/* ---------- 6. 重大会议 31 个知识点 ---------- */
meetings.forEach((m, i) => {
  kps.push({
    code: `M${pad(i + 1, 2)}`,
    category: '重大会议',
    name: `M${pad(i + 1, 2)} ${m.name}（${m.year}）`,
    description: [
      `时代：${m.era}`,
      `口诀：${m.mnemonic}`,
      `内容：${m.detail}`,
    ].join('\n'),
    source: '重大会议模块',
    sourceYear: m.year,
  });
});

/* ---------- 7. 输出 ---------- */
const payload = {
  generatedAt: new Date().toISOString(),
  sourceFile: path.basename(src),
  sourcePath: src,
  scope: '只产出知识点（knowledge_points），不产出卡片与题目',
  counts: {
    knowledgePoints: kps.length,
    meetingPoints: meetings.length,
    cardPoints: kps.length - meetings.length,
    sourceCards: cards.length,
    timelineNodes: timeline.length,
  },
  knowledgePoints: kps,
  raw: { meetings, timeline },
};

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

const byCat = {};
for (const k of kps) byCat[k.category] = (byCat[k.category] ?? 0) + 1;
console.log(`源文件：${src}`);
console.log(`输出：${out}`);
console.log(`知识点 ${kps.length} 条（${Object.entries(byCat).map(([c, n]) => `${c} ${n}`).join(' / ')}）`);
console.log(`会议 ${meetings.length} 个，源卡片 ${cards.length} 张（仅用于提炼描述，不入库），时间线节点 ${timeline.length} 个`);
