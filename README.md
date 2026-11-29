<div align="center">
  <img src="logo.svg" width="112" />
  <h1>刷题 · Question Drill</h1>
  <p><b>整卷重练、错题、填空、解析标注、漫游组卷和考前背诵卡——一个 Node 进程加一个 SQLite 文件就跑完的小应用</b></p>
  <p><a href="#特性">特性</a> · <a href="#快速开始">快速开始</a> · <a href="#漫游">漫游</a> · <a href="#定制开发">定制开发</a> · <a href="#接口">接口</a></p>
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Fastify" src="https://img.shields.io/badge/Fastify-5-000000?style=flat-square&logo=fastify&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-WAL-003B57?style=flat-square&logo=sqlite&logoColor=white">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-添加到主屏-5A67D8?style=flat-square">
</div>

> 仓库只放代码：题目、解析、背诵卡和 `data/` 里的作答记录都不入库，题库请用自己的数据导入。单用户、自部署，没有账号、云同步和社交。

## 特性

- **一张卷子反复练**：整卷练习、中断续做、倒计时跟着走；每次作答独立留档（第一次、第二次……不覆盖旧记录），复盘能看正确率和逐题历史。
- **交卷前不泄露答案**：整卷必须点「提交试卷」、逐题必须点「提交本题」，切题和倒计时归零都不会替你交；提交前接口不返回答案、解析和历史自评。
- **漫游组卷**：错题次数、没作答过、平衡作答、自评、题型、题集、套卷、已收藏一条条叠上去，再按 ×2/×3/×5/×10 加权，抽成一条不限题数的长卷，随时交卷。
- **解析能改，也能对证**：语义标注分六类角色，默认只显示核心高亮；个人解析与默认解析分开保存；划词就能加粗、高亮、批注或直接做成背诵卡，来源可对着扫描原图核对。
- **背诵按档位推进**：问答 / 挖空 / 易混 / 易错四种卡，露正面 → 主动翻面 → 不会 / 模糊 / 掌握，到期走 1 / 3 / 7 / 15 / 30 / 60 / 90 天，每 10 次至少 8 次是新内容。
- **手机优先**：桌面 760px 居中单列，手机用底部抽屉答题卡，整页不回弹不误触下拉刷新，可以添加到主屏当 PWA 用。

## 快速开始

- **只想跑起来**：`npm install` → `cp .env.example .env` → `npm run dev`，打开 <http://localhost:5173>，空库自带一份演示题库。
- **换成自己的题**：看 [导入自己的题库](#导入自己的题库)，`tools/` 下的导入脚本都按「题集 → 试卷 → 题目」写库，可重复执行。
- **部署**：`npm run build` 后 `npm start` 起单进程；`tools/deploy.sh` 是一份阿里云 + nginx + pm2 的参考脚本，变量都在脚本头部。
- **遇到问题**：先看 [已知限制](#已知限制)，再跑 `npm run typecheck` 和 `npm test`；`npm run e2e` 用 Playwright 走一遍主流程。

## 界面

<table>
  <tr>
    <td align="center"><sub>试卷 · 练习设置</sub></td>
    <td align="center"><sub>答题</sub></td>
  </tr>
  <tr>
    <td><a href="readme/01-papers.jpg"><img src="readme/01-papers.jpg" alt="试卷与练习设置" width="340" /></a></td>
    <td><a href="readme/02-practice.jpg"><img src="readme/02-practice.jpg" alt="答题" width="340" /></a></td>
  </tr>
  <tr>
    <td align="center"><sub>复盘</sub></td>
    <td align="center"><sub>解析与标注</sub></td>
  </tr>
  <tr>
    <td><a href="readme/03-result.jpg"><img src="readme/03-result.jpg" alt="复盘" width="340" /></a></td>
    <td><a href="readme/04-analysis.jpg"><img src="readme/04-analysis.jpg" alt="解析与标注" width="340" /></a></td>
  </tr>
  <tr>
    <td align="center"><sub>漫游组卷</sub></td>
    <td align="center"><sub>逐题反馈与自评</sub></td>
  </tr>
  <tr>
    <td><a href="readme/06-roam.jpg"><img src="readme/06-roam.jpg" alt="漫游组卷" width="340" /></a></td>
    <td><a href="readme/05-feedback.jpg"><img src="readme/05-feedback.jpg" alt="逐题反馈与自评" width="340" /></a></td>
  </tr>
</table>

点图可看原图；截图都在 [`readme/`](readme/README.md)，新图按那里列的文件名往里放就行。

<details>
<summary><b>快捷键说明</b></summary>

<br/>

| 动作 | Mac | Windows / Linux |
| --- | --- | --- |
| 选 A / B / C / D | <kbd>A</kbd> <kbd>B</kbd> <kbd>C</kbd> <kbd>D</kbd> | <kbd>A</kbd> <kbd>B</kbd> <kbd>C</kbd> <kbd>D</kbd> |
| 提交 / 下一题 | <kbd>空格</kbd> | <kbd>空格</kbd> |
| 上一题 / 下一题 | <kbd>←</kbd> <kbd>→</kbd> | <kbd>←</kbd> <kbd>→</kbd> |
| 打开答题卡 | <kbd>G</kbd> | <kbd>G</kbd> |
| 翻转答案（背诵卡） | <kbd>F</kbd> | <kbd>F</kbd> |
| 背诵卡 不会 / 模糊 / 掌握 | <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> | <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> |

设置页可以逐项改键：点一下当前键位、按下新键即绑定，<kbd>Esc</kbd> 取消；键被别的动作占用会提示并解绑对方。整份键位能当 JSON 导入导出，也吃 `export default { flip: 'f' }` 这种 JS 片段。

- 只在练习页和背诵页生效，输入框里打字不会触发；带 <kbd>⌘</kbd>/<kbd>Ctrl</kbd>/<kbd>Alt</kbd> 的组合键一律放行给浏览器。
- 答题卡抽屉和确认弹窗打开时暂停监听，避免空格误触。
- 键位存在 `localStorage` 的 `kaoyan.shortcuts`，改完会广播给已打开的练习页，不用刷新。

</details>

## 漫游

导航只有四个入口：**漫游 / 试卷 / 知识点 / 记录**。漫游是「自己出卷」：条件随便叠，命中的题随机抽成一条长卷，不限题量，可以在任意时刻交卷。

| 玩法 | 说明 |
| --- | --- |
| 叠加条件 | 点「增加条件」一条一条加：错题次数（≥1/2/3）、没作答过、平衡作答、知识点卡、加权、自评、题型、题集、套卷、已收藏。同类型可以加多条（第一套一条、第三套一条），每条单独改值、可 × 删掉 |
| 平衡作答 | 作答次数少的先来，此时自动关掉随机题序，按作答次数升序 |
| 加权 | 一条「加权」里能挂多条规则，每条选 ×2 / ×3 / ×5 / ×10，多条规则同时命中时**倍数连乘**；只改被抽中的概率，不改范围、不改每组题数。抽样用 Efraimidis–Spirakis 加权不放回，再来一组不会重复 |
| 混入背诵卡 | 可选「每 3 / 5 / 10 题插 1 张」，卡本身也能筛（问答 / 挖空 / 易混 / 易错 + 来源题集）。卡不判分，翻面后自评「不会 / 模糊 / 掌握」，按背诵卡口径记进度；答题卡里卡单独一组、虚线框区分 |
| 分组推进 | 每组默认 33 题，做完弹「本组完成」：交卷看解析，或再来 33 题（接着往后编号，同一份卷子、同一套计时） |
| 计时与题序 | 计时可关，档位 20/25/30/40 分钟、1/1.5/2 小时；题序默认随机；选项可「随机 / 原序」，只对允许乱序的题生效 |
| 预设 | 条件连同计时、题序、选项、解析时机一起记在本地（`kaoyan.roam.config`）；整套还能保存为预设（`kaoyan.roam.presets`），随时载入或删除 |
| 按需加载 | 一次只拉 33 题（约 30 KB），点答题卡跳题或续上次进度时才去拉那一窗；正常翻页不会预取整卷，答题卡仍显示整卷题号 |
| 计分 | 交卷后按**已答**算分：得分 = 答对题分值，满分 = 已答题分值，未答不进分母；复盘另给「正确率 = 答对 / 已答」。整卷练习仍是「跳过算丢分」 |

每次漫游自动编号「第 1 次、第 2 次……」，中断可以继续，记录页和复盘页都能回看。

## 背诵

- 四种卡型：**问答 / 挖空 / 易混对比 / 易错选项**；正面只给问题，主动翻面才算过，光看不评级时「下一题」是禁用的。
- 两个入口：知识点页筛好范围后「开始背诵」（本轮快刷）或「只刷到期卡」（按间隔复习）。
- 调度是成熟度档位而不是纯 SM-2：掌握 = 每个学习日最多计一次成功，档位 +1，按 1 / 3 / 7 / 15 / 30 / 60 / 90 天到期；模糊 = 退一级、次日再来；不会 = 回待确认档，当天最多再被回看一次。
- 轮次可续：改每组张数 / 限时 / 随机、刷新、退出重进都接着没刷完的那一轮；每 10 次至少 8 次往前走，回看名额是组长的 20%，没到期不硬凑。
- 收藏是优先级：到期卡里收藏卡靠前；题和卡双向联动，收藏位置和收藏题目同一个逻辑。
- 「配置」面板显示当前范围进度（未复习 / 已复习 / 已到期 + 评级分布），可一键重置进度——只清档位，卡片内容和作答历史不动。

## 导入自己的题库

数据模型就四层：**题集 `collections` → 试卷 `papers` → 题目 `questions`**，加上独立的背诵卡 `cards`。导入脚本都在 `tools/`，都支持先 dry-run、再幂等入库：

```bash
node tools/import-real-2016-2026.mjs --dry-run   # 只看解析出多少套卷、多少题
node tools/import-real-2016-2026.mjs             # 写本地 data/kaoyan.db
node tools/import-real-2016-2026.mjs --db <库>    # 或指定线上库
```

- 填空题仍存 `type='single'`，靠 `blank_count > 0` 识别；参考答案在 `blank_answer`（JSON 数组），答题页把 `______` 原位换成输入框。
- 选项乱序按题开关（`allow_option_shuffle`），判分和复盘都按选项 ID，不按字母。
- 数学公式用 KaTeX：`$$...$$` 走行间、`$...$` 走行内；`simplex-format` 之类的代码围栏按 `<pre>` 原样显示。
- 导入只写内容，不建练习记录、不建错题流水、不动背诵进度。

## 定制开发

需要 Node `>= 20`（`better-sqlite3` 走预编译包，Apple Silicon 和 Linux 都直接可用）。

```bash
npm install          # 根目录 workspace，server + client 一起装
npm run dev          # 后端 8787 + 前端 5173
npm run build        # 前后端生产构建
npm start            # 起生产服务（单进程）
npm test             # Vitest 服务层测试
npm run typecheck    # 前后端类型检查
npm run e2e          # Playwright 主流程
```

前端：React 19 + Vite + Tailwind + shadcn 风格组件（Radix）+ KaTeX + lucide 图标。
后端：Fastify + Zod 校验 + better-sqlite3（WAL），迁移写在 `server/src/db/migrations.ts`，新增字段记得同时补迁移和 `seed`。

```
client/
  src/pages/       试卷、答题、复盘、记录、错题、漫游、知识点、背诵、设置
  src/components/  答题卡、卡面、解析标注、数学公式、自评按钮
  src/lib/         快捷键、草稿队列、卡片与答案工具
server/
  src/db/          连接、迁移、seed、演示数据
  src/routes/      content / practice / study / source / system
  src/services/    判分、错题、解析标注、卡片、调度、备份、统计
  test/            Vitest
e2e/               Playwright 脚本
tools/             题库导入、解析、截图、图标生成、部署脚本
readme/            文档截图
data/              运行时数据库、附件、备份（gitignore）
```

## 数据与迁移

**这个仓库只放代码，不含任何题目数据。** `data/` 下的 SQLite 是运行时数据，个人作答历史也在里面：要换机器，把整个 `data/` 带走，或在应用内做一次备份再下载。恢复备份会整体替换当前数据库和附件。

## 已知限制

- 单用户应用，无账号、权限、云同步；跨设备依赖同一个后端。
- 只自动评选择题，填空题靠自评「我写对了 / 我写错了」；不含分析题批改、拍照识别、PDF/Word 上传。
- 背诵调度是档位制（1/3/7/15/30/60/90 天）而不是 FSRS。
- 有作答历史的题目和试卷不能直接删除，避免破坏历史。
- 解析大改后无法匹配的标注会进入待处理，需要人工重新对齐。
- 计时依赖客户端心跳和服务端时间戳，突发断线最多补计约 30 秒。

## 接口

```
GET  /api/home · /api/collections · /api/papers/:id
POST /api/practice-sessions            整卷开始
POST /api/roam-sessions                漫游开始；GET /api/roam/preview 只统计命中题数
POST /api/practice-sessions/:id/(draft|submit-paper|complete|pause|resume|heartbeat)
POST /api/practice-sessions/:id/questions/:sqId/submit
GET  /api/practice-sessions/:id?offset=&limit=   按窗取题（漫游按需加载）
GET  /api/records · /api/mistakes · /api/mistakes/question/:id/history
PATCH /api/questions/:id · POST /api/questions/:id/(analysis|annotations)
GET  /api/cards · POST /api/cards/:id/review · GET /api/study/next
GET/PUT /api/settings · /api/stats · /api/backups
```

错误统一返回 `{ "error": { "code", "message", "details" } }`。

## 许可

个人自用项目，未附开源协议。题目、解析、教材与卡片内容的版权归原出版方，**仓库里不含这些内容**，请自行准备合法来源的数据；本仓库只提供练习与复习的工具。
