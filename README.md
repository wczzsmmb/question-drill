<div align="center">
  <img src="logo.svg" width="112" />
  <h1>刷题 · Question Drill</h1>
  <p><b>一款支持整卷练习、逐题作答、漫游组卷和背诵卡复习的题库工具</b></p>
  <p><a href="#特性">特性</a> · <a href="#快速开始">快速开始</a> · <a href="#漫游">漫游</a> · <a href="#定制开发">定制开发</a></p>
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Fastify" src="https://img.shields.io/badge/Fastify-5-000000?style=flat-square&logo=fastify&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-WAL-003B57?style=flat-square&logo=sqlite&logoColor=white">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-添加到主屏-5A67D8?style=flat-square">
</div>

## 特性

- **试卷练习**：支持计时作答和中断续做，同一套卷可反复练习，每次作答独立存档。
- **作答复盘**：可比较历次正确率，按题查看每次作答记录。
- **漫游组卷**：可组合题集、套卷、题型、收藏、自评、错题次数、未作答等条件，支持均衡抽题和加权，题量不限。
- **解析标注**：支持六类语义标注，默认展示核心高亮。划词可加粗、高亮、批注或制卡。
- **背诵复习**：支持问答、挖空、易混、易错四类卡片。
- **移动端适配**：手机端采用底部抽屉答题卡，支持以 PWA 形式添加到主屏幕。

## 快速开始

```bash
# 安装依赖（workspace，server + client 一起）
npm install

# 环境变量：端口、数据目录，默认数据在 ./data/kaoyan.db
cp .env.example .env

# 本地开发：后端 8787 + 前端 5173
npm run dev

# 生产构建并启动单进程
npm run build && npm start

# 换自己的题库：tools/ 下的导入脚本按「题集 → 试卷 → 题目」写库，可重复执行
node tools/import-real-2016-2026.mjs --dry-run
node tools/import-real-2016-2026.mjs
```

## 界面

<table>
  <tr>
    <td align="center"><sub>试卷</sub></td>
    <td align="center"><sub>答题</sub></td>
  </tr>
  <tr>
    <td><a href="readme/01-papers.jpg"><img src="readme/01-papers.jpg" alt="试卷" width="220" /></a></td>
    <td><a href="readme/02-practice.jpg"><img src="readme/02-practice.jpg" alt="答题" width="220" /></a></td>
  </tr>
  <tr>
    <td align="center"><sub>复盘</sub></td>
    <td align="center"><sub>解析</sub></td>
  </tr>
  <tr>
    <td><a href="readme/03-result.jpg"><img src="readme/03-result.jpg" alt="复盘" width="220" /></a></td>
    <td><a href="readme/04-analysis.jpg"><img src="readme/04-analysis.jpg" alt="解析" width="220" /></a></td>
  </tr>
  <tr>
    <td align="center"><sub>漫游</sub></td>
    <td align="center"><sub>自评</sub></td>
  </tr>
  <tr>
    <td><a href="readme/06-roam.jpg"><img src="readme/06-roam.jpg" alt="漫游" width="220" /></a></td>
    <td><a href="readme/05-feedback.jpg"><img src="readme/05-feedback.jpg" alt="自评" width="220" /></a></td>
  </tr>
</table>

<details>
<summary><b>快捷键</b></summary>

<br/>

| 动作 | 键 |
| --- | --- |
| 选 A / B / C / D | <kbd>A</kbd> <kbd>B</kbd> <kbd>C</kbd> <kbd>D</kbd> |
| 提交 / 下一题 | <kbd>空格</kbd> |
| 上一题 / 下一题 | <kbd>←</kbd> <kbd>→</kbd> |
| 打开答题卡 | <kbd>G</kbd> |
| 翻转答案（背诵卡） | <kbd>F</kbd> |
| 背诵卡 不会 / 模糊 / 掌握 | <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> |

设置页可逐项改键，占用冲突会提示；整份键位能当 JSON 导入导出。只在练习页和背诵页生效，输入框和弹窗里让路。

</details>

## 漫游

条件随便叠，命中的题随机抽成长卷，做题、交卷、复盘跟整卷一样。

| 条件 | 说明 |
| --- | --- |
| 错题次数 / 未练过 / 自评 | 按错的次数、有没有作答过、理/侥/不会筛 |
| 平衡作答 | 作答次数少的先来，此时自动按次数升序 |
| 加权 | 命中规则 ×2 / ×3 / ×5 / ×10，多条命中倍数连乘，只改概率不改范围 |
| 知识点卡 | 每 3 / 5 / 10 题插 1 张，翻面自评「不会 / 模糊 / 掌握」，不判分 |
| 题集 / 套卷 / 题型 / 收藏 | 想只刷第一套、只刷多选、只刷收藏，各加一条就行 |

每组默认 33 题，做完可以「再来 33 题」接着编号，同一份卷子、同一套计时；条件连同计时和题序都存在本地，能存成预设。交卷按**已答**算分，未答不进分母。

## 定制开发

需要 Node `>= 20`。

```bash
npm install          # workspace，server + client 一起装
npm run dev          # 后端 8787 + 前端 5173
npm run build        # 生产构建
npm start            # 单进程起服务
npm test             # Vitest 服务层测试
npm run typecheck    # 前后端类型检查
npm run e2e          # Playwright 主流程
```

```
client/    React 19 + Vite + Tailwind + KaTeX，pages 就是各个页面
server/    Fastify + Zod + better-sqlite3(WAL)，routes 出接口、services 出逻辑
tools/     题库导入、解析、截图、图标、部署脚本
readme/    文档截图
```

## 许可

[Apache-2.0](LICENSE) + **非商用**附加条款：随便用、改、分发，不得用于商业用途。题目与卡片内容不在授权范围内，版权归原出版方。
