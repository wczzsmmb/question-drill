#!/usr/bin/env node
/**
 * 把《考研政治史纲时间线+重大会议+一页纸口诀（刷题记忆版）.html》
 * 解析成「题目 + 卡片」数据集：data/source/luoyushui-dataset.json
 *
 * - 题目：源文件的选择题 → 单选（原选项/原答案）；判断题 → 单选（正确/错误）；31 个会议 → 单选（内容→会议）
 * - 卡片：选择题/判断题/口诀 → 问答卡，填空题 → 挖空卡
 * - 每张卡挂到「它自己那一组」的题目上，所以背诵页的出处会随卡片变化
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
  process.argv[3] ?? path.join(ROOT, 'data/source/luoyushui-dataset.json'),
);

if (!fs.existsSync(src)) {
  console.error(`找不到源文件：${src}`);
  process.exit(1);
}

const html = fs.readFileSync(src, 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
const dataScript = scripts.find((s) => s.includes('var DATA=[]'));
if (!dataScript) throw new Error('源文件里没找到 DATA 定义');

/* ---------- 1. 源卡片定义 ---------- */
const sandbox = { DATA: [] };
sandbox.C = (k, q, o, a, e = '') => ({ t: 'c', k, q, o, a, e });
sandbox.J = (k, q, a, e = '') => ({ t: 'j', k, q, a, e });
sandbox.F = (k, q, a, e = '') => ({ t: 'f', k, q, a, e });
sandbox.M = (k, q, a, e = '') => ({ t: 'm', k, q, a, e });
vm.createContext(sandbox);
vm.runInContext(dataScript, sandbox, { timeout: 10_000 });

const entries = sandbox.DATA;
const TITLES = sandbox.TITLES ?? {};

/* ---------- 2. 重大会议 ---------- */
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
      detail: m[6],
    });
  }
}

/* ---------- 3. 章节归属（沿用源文件分段注释） ---------- */
const chapterOfK = new Map();
for (const sec of dataScript.split(/\/\* ===== (.+?) ===== \*\//).slice(1)) {
  const m = /^(马原|政经|史纲|会议|其他|补充)/.exec(sec.trim());
  if (m) {
    for (const n of sec.matchAll(/(\d{3})\s*-\s*(\d{3})/g)) {
      for (let k = Number(n[1]); k <= Number(n[2]); k += 1) chapterOfK.set(k, m[1] === '补充' ? '其他' : m[1]);
    }
  }
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const pad3 = (n) => String(n).padStart(3, '0');
const clip = (s, n) => (clean(s).length <= n ? clean(s) : `${clean(s).slice(0, n)}…`);

// 用户要求：罗宇水的所有题只放一个试卷，题目数量不限
const SINGLE_PAPER = { name: '全部', fullName: '罗宇水整理·全部', chapter: '全部' };
const papers = new Map();
function paperOf() {
  if (!papers.has(SINGLE_PAPER.name)) {
    papers.set(SINGLE_PAPER.name, { ...SINGLE_PAPER, questions: [] });
  }
  return papers.get(SINGLE_PAPER.name);
}

function addQuestion(chapter, question) {
  const paper = paperOf();
  const number = paper.questions.length + 1;
  const item = { number, ...question };
  paper.questions.push(item);
  return item.key;
}

const cards = [];
const questionOfK = new Map();
/** 最近一次生成的题：有些知识点只有口诀/填空题，卡片就挂到最近的这道题上 */
let lastQuestionKey = null;

/* ---------- 4. 一页纸：每一条源记录 → 1 道题（选择/判断），卡片挂该题的 key ---------- */
entries.forEach((entry, index) => {
  const k = entry.k;
  const chapter = chapterOfK.get(k) ?? '其他';
  const tag = TITLES[k] ? `${clean(TITLES[k])} · K${pad3(k)}` : `K${pad3(k)}`;
  const key = `K${pad3(k)}#${index}`;

  if (entry.t === 'c') {
    addQuestion(chapter, {
      key,
      type: 'single',
      stem: clean(entry.q),
      options: entry.o.map((content, i) => ({ content: clean(content), isCorrect: i === entry.a })),
      analysis: clean(entry.e),
    });
    if (!questionOfK.has(k)) questionOfK.set(k, key);
    lastQuestionKey = key;
    cards.push({
      questionKey: key,
      chapter,
      type: 'qa',
      title: tag,
      front: clean(entry.q),
      back: [`**${clean(entry.o[entry.a])}**`, clean(entry.e)].filter(Boolean).join('\n\n'),
    });
    return;
  }

  if (entry.t === 'j') {
    const holder = questionOfK.get(k);
    if (!holder) {
      addQuestion(chapter, {
        key,
        type: 'single',
        stem: clean(entry.q),
        options: [
          { content: '正确', isCorrect: entry.a === true },
          { content: '错误', isCorrect: entry.a !== true },
        ],
        analysis: clean(entry.e) || (entry.a ? '这句话是正确的。' : '这句话是错误的。'),
      });
      questionOfK.set(k, key);
      lastQuestionKey = key;
    }
    cards.push({
      questionKey: holder ?? key,
      chapter,
      type: 'qa',
      title: tag,
      front: clean(entry.q),
      back: [entry.a ? '**正确**' : '**错误**', clean(entry.e)].filter(Boolean).join('\n\n'),
    });
    return;
  }

  if (entry.t === 'm') {
    cards.push({
      questionKey: questionOfK.get(k) ?? lastQuestionKey ?? key,
      chapter,
      type: 'qa',
      title: tag,
      front: `口诀：${clean(entry.q)}`,
      back: [clean(entry.a), clean(entry.e)].filter(Boolean).join('\n\n'),
    });
    return;
  }

  if (entry.t === 'f') {
    const answers = (entry.a ?? []).map((a) => clean([].concat(a)[0]));
    let i = 0;
    const text = clean(entry.q).replace(/＿+/g, () => `{{${answers[i++] ?? '？'}}}`);
    if (!/\{\{[^}]+\}\}/.test(text)) return;
    cards.push({
      questionKey: questionOfK.get(k) ?? lastQuestionKey ?? key,
      chapter,
      type: 'cloze',
      title: tag,
      front: '',
      back: clean(entry.e),
      clozeText: text,
    });
  }
});

/* ---------- 5. 重大会议：每个会议 1 道单选（内容 → 会议名） ---------- */
meetings.forEach((meeting, index) => {
  const key = `M${String(index + 1).padStart(2, '0')}`;
  const distractors = [1, 2, 3].map((step) => meetings[(index + step) % meetings.length]);
  const options = [
    { content: meeting.name, isCorrect: true },
    ...distractors.map((d) => ({ content: d.name, isCorrect: false })),
  ];
  // 打散选项位置，避免正确项永远在 A
  const shift = index % 4;
  const rotated = [...options.slice(shift), ...options.slice(0, shift)];

  addQuestion('重大会议', {
    key,
    type: 'single',
    stem: `以下内容说的是哪一次会议：${clip(meeting.detail.split('。')[0], 60)}`,
    options: rotated,
    analysis: `${meeting.name}（${meeting.year}）｜${meeting.era}\n\n${clean(meeting.detail)}\n\n口诀：${clean(meeting.mnemonic)}`,
  });
  cards.push({
    questionKey: key,
    chapter: '重大会议',
    type: 'qa',
    title: `${meeting.era} · 重大会议`,
    front: `${meeting.name}（${meeting.year}）的核心内容是什么？`,
    back: [`${clean(meeting.detail)}`, `口诀：${clean(meeting.mnemonic)}（${meeting.era}）`].join('\n\n'),
  });
});

/* ---------- 6. 没有题可挂的卡：给该章节补一道「综合」题 ---------- */
const knownKeys = new Set(
  [...papers.values()].flatMap((paper) => paper.questions.map((question) => question.key)),
);
const orphans = cards.filter((card) => !knownKeys.has(card.questionKey));
const onlyPaper = paperOf();
if (orphans.length && onlyPaper.questions.length) {
  const firstKey = onlyPaper.questions[0].key;
  for (const card of orphans) card.questionKey = firstKey;
} else if (orphans.length) {
  addQuestion('其他', {
    key: 'FALLBACK#all',
    type: 'single',
    stem: '以下说法正确的是？',
    options: [
      { content: '这道题只用来挂背诵卡', isCorrect: true },
      { content: '这道题需要作答才算复习', isCorrect: false },
    ],
    analysis: '综合挂靠题。',
  });
  for (const card of orphans) card.questionKey = 'FALLBACK#all';
}

/* ---------- 7. 输出 ---------- */
const paperList = [...papers.values()].map((paper) => ({
  name: paper.name,
  fullName: paper.fullName,
  questions: paper.questions.map((question) => ({
    number: question.number,
    key: question.key,
    type: question.type,
    stem: question.stem,
    options: question.options,
    analysis: question.analysis,
  })),
}));

const payload = {
  generatedAt: new Date().toISOString(),
  sourceFile: path.basename(src),
  sourcePath: src,
  collection: {
    name: '罗宇水整理',
    publisher: '罗宇水',
    year: 2027,
    description: '史纲时间线、重大会议、一页纸口诀（刷题记忆版）：题目来自源文件的选择/判断，另附同名背诵卡。',
  },
  counts: {
    papers: paperList.length,
    questions: paperList.reduce((sum, paper) => sum + paper.questions.length, 0),
    cards: cards.length,
    meetings: meetings.length,
    orphans: orphans.length,
    qa: cards.filter((card) => card.type === 'qa').length,
    cloze: cards.filter((card) => card.type === 'cloze').length,
  },
  papers: paperList,
  cards,
};

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

console.log(`输出：${out}`);
console.log(
  `题 ${payload.counts.questions} 道 / ${payload.counts.papers} 套` +
    `（${paperList.map((p) => `${p.name} ${p.questions.length}`).join(' / ')}），` +
    `卡片 ${payload.counts.cards} 张（问答 ${payload.counts.qa} / 挖空 ${payload.counts.cloze}），` +
    `会议 ${meetings.length} 个，无题可挂 ${orphans.length} 张`,
);
