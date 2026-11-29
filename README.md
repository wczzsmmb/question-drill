# 考研政治刷题与背诵

个人使用的考研政治练习 Web 应用：整卷重复练习、错题练习、完整作答历史、解析标注编辑、考点背诵和本地备份。界面为白色阅读界面，手机优先；桌面端保持约 760px 的居中单列，两侧留白。

![首页](docs/screenshots/home-desktop.png)

| 手机首页 | 手机答题 |
| --- | --- |
| ![手机首页](docs/screenshots/home-mobile.png) | ![手机答题](docs/screenshots/practice-mobile.png) |

| 复盘 | 解析与来源 |
| --- | --- |
| ![复盘](docs/screenshots/result-desktop.png) | ![解析](docs/screenshots/analysis.png) |

| 答题卡（手机抽屉） | 背诵 |
| --- | --- |
| ![答题卡](docs/screenshots/answer-card-mobile.png) | ![背诵](docs/screenshots/study-front.png) |

## 题库数据状态

当前数据库是 **3 个题目题集**（28 套卷、1779 道题；1214 单选 / 565 多选，其中 **62 道是填空题**）+ **3 个卡片题集**（英语单词 / 大小作文 / 思政必背）：

| 题集 | 套卷 | 题量 | 单选 / 多选 | 来源 |
| --- | ---: | ---: | --- | --- |
| 肖秀荣 2027 八套卷 | 8 | 264 | 128 / 136 | 工作区扫描 PDF，`server/src/db/import-xiao8.ts` 导入，每题满分 50 分 |
| 罗宇水整理 | 1 | 317 | 317 / 0 | 时间线 + 会议 + 口诀 HTML，`tools/parse-luoyushui.mjs` 解析后入库，附 774 张背诵卡 |
| 503错题集 | 19 | 1198 | 706 选择 + 430 运筹判断/选择 + 62 填空 | 503 工作台只读快照，`tools/import-503-mistakes.mjs` 导入；只要内容，不含作答历史 |

背诵卡合计 **3967 张**（原有 1498 + 新增 2469 张），个人标注 785 条。

### 503错题集（2026-11-29）

- 来源：503 工作台的两个库——思政 `思想政治理论——新版题库.sqlite` + 成绩 `检测与复盘.sqlite`，运筹 `工作台.sqlite`；只读抽取，**不写 503**。
- 思政：**706 道错过的选择题**（含 20 道真题、15 道按学科真题；按学科分成 5 份卷：马原 268 / 毛中特 75 / 新思想 106 / 史纲 187 / 思修 70）。
- 运筹：**430 道判断/选择**（判断统一 A 正确 / B 错误）按 13 章分卷；**62 道填空**（40 套模拟卷填空 59 道 + 503 刷题池 16 道 − 13 道同题），单独一份「运筹填空（40套卷）」卷。
- 填空题仍存 `type='single'`，靠 `questions.blank_count > 0` 识别；参考答案在 `blank_answer`（JSON 数组）。答题页把 `______` 原位换成输入框，提交后显示参考答案并自评「我写对了 / 我写错了」；含填空题的试卷强制逐题反馈。
- 运筹题的 LaTeX 保留原文，前端用 KaTeX 渲染；```simplex-format 围栏按 `<pre>` 原样显示。
- 只导内容：**不建练习记录、不建错题流水、不建问答卡**；现有 1498 张背诵卡不动。

```bash
node tools/import-503-mistakes.mjs --dry-run   # 只看 19 份卷/题量，不写库
node tools/import-503-mistakes.mjs             # 入库本地 data/kaoyan.db（幂等）
node tools/import-503-mistakes.mjs --db <库> --dataset <快照>   # 线上/其它库
```

快照在 `data/source/503-mistakes-staging.json`；导入器按 `questions.tags` 里的 `503:<external_id>` 去重。

### 知识点卡导入（2026-11-29）

新增 2,469 张知识点卡（源 2,470 条，1 条重复跳过；只导内容，不建复习记录；卡片默认到期）：

| 来源 | 卡数 | 形态 | 题集 |
|---|---:|---|---|
| `503 英语二.sqlite` 词汇知识点 | 2,214 | qa 翻卡（单词 → 音标/词性/释义） | 英语单词 |
| `101——思想政治理论/12——新增答题模板/必背清单` | 71 | qa 翻卡（原理名 → 原理/方法论/套用句式） | `【第一梯队】`29 / `【第二梯队】`42 |
| `204——英语二/06——大小作文/12——六级作文通用句（按功能）` | 55 | 中文 → 英文翻卡 | `【六级通用句】` |
| `204——英语二/06——大小作文/09——大作文打印` | 57 | 中文 → 英文翻卡 / 短语挖空 | 大小作文 |
| `204——英语二/06——大小作文/10——小作文打印（精简版）` | 72 | 中文 → 英文翻卡 / 短语挖空 | 大小作文 |

- 来源只存在数据里（`source_kind`），界面完全不显示；大小作文正面只给中文，背面只给英文。
- 思政 71 条全部入库，第一梯队 29 条 `study_requirement='memorize'`，第二梯队 42 条 `understand`；不自动检验，自己在知识点页/背诵页点「不会 / 模糊 / 掌握」。
- 卡片题集：**英语单词（2214）**、**大小作文（184）**、**思政必背（71）**；在「知识点」页的「题集」下拉直接选，不再另造内容维度。
- 英文卡（英语单词 / 大小作文）用无衬线粗体（Inter / SF Pro），不再用宋体。
- 也可以搜「第一梯队」「单词」。
- 导入工具：`tools/import-knowledge-cards.mjs`；快照：`data/source/knowledge-cards-staging.json`。

### 历年真题（2016–2026，已移除）

2026-11-29 已按要求删除题集「考研政治历年真题」（11 套卷、363 题）及其作答记录：
- 本地备份：`data/backups/kaoyan-before-delete-real-261129-140237.db`
- 线上备份：`data/backups/kaoyan-server-before-delete-real-261129.db`

真题中 20 道（844）+ 15 道（845 按学科）**曾经做错**的题，仍以「内容」形式保留在 503错题集里，不另建真题题集。
导入工具与数据集（`tools/import-real-2016-2026.mjs`、`data/source/real-2016-2026-dataset.json`）保留，需要时可重新导入。

### 肖秀荣 2027 八套卷

由 `server/src/db/import-xiao8.ts` 按 PDF 页码、校对状态、题目来源入库；逐题校对状态可在题目详情里查看。

```bash
npm -w server run import:xiao4   # 2026 肖四（历史导入器，需 data/source/dataset.json）
```

导入是幂等的：按试卷和原卷题号定位；已有作答、个人解析、个人标注和个人卡片不会被覆盖。详细信息见 `server/src/db/import-xiao4.ts` 和导入报告 `data/source/import-report.json`。

## 技术栈

- 前端：React 19、TypeScript、Vite、Tailwind CSS。
- UI：shadcn/ui 风格组件（Radix UI primitives）、Lucide React 图标、Sonner 通知。
- 后端：Node.js、TypeScript、Fastify 5。
- 数据库：SQLite（better-sqlite3），WAL 模式，版本迁移。
- 测试：Vitest（服务端）、Playwright（浏览器主流程）。

前端按路由懒加载，首页初始 JS 约 78KB gzip；练习、结果、题库等页面按需加载。

## 快速开始（开发）

要求 Node.js 20+（本项目在 Node 24 验证）。

```bash
npm install
npm run dev
```

- 前端：http://localhost:5173
- 后端：http://localhost:8787
- Vite 将 `/api` 代理到后端；空数据库会自动写入演示题库。

如果 8787 端口被占用：

```bash
PORT=8899 npm run dev:api
VITE_API_TARGET=http://localhost:8899 npm run dev:web
```

环境变量参考 `.env.example`。应用不自动加载 `.env`，请通过 shell 或进程管理器注入。

## 生产构建与启动

```bash
npm run build
PORT=8787 NODE_ENV=production npm start
```

生产模式下同一个端口提供页面、API、上传附件和 SPA 路由回退。构建产物为 `client/dist/`、`server/dist/index.js` 和 `server/dist/seed.js`。

### 常用脚本

```bash
npm run typecheck     # 前后端 TypeScript 检查
npm test              # 服务端测试（当前 20 项）
npm run build         # 前端 + 后端生产构建
npm start             # 生产启动（需先 build）
npm run seed          # 空库时写入 66 道演示题
npm run seed:reset    # 仅演示库可重置；检测到正式题库会拒绝，需显式 ALLOW_DESTRUCTIVE_SEED=1
npm run import:xiao4  # 幂等导入 2026 肖四正式题库（需 data/source/dataset.json）
npm run e2e           # Playwright 演示题库主流程检查（需先启动服务）
npm run e2e:xiao4     # 2026 题库校对/练习/复盘专项检查（需先启动服务）
```

## 部署到服务器（阿里云）

线上地址：<https://shuati.wczzs.cn>（http 会 301 到 https）

```bash
npm run deploy                  # 只更新代码（不动数据）
npm run deploy -- --with-data   # 代码 + 用本地库覆盖服务器库（谨慎）
npm run deploy -- --db-only     # 只换数据库，不动代码
npm run pull:db                 # 把线上库一致快照拉回 data/backups/（不动本地库）
npm run pull:db -- --replace-local  # 同上，并用线上库覆盖本地 data/kaoyan.db
```

脚本：`tools/deploy.sh`。默认参数（可用环境变量覆盖：`DEPLOY_HOST` / `DEPLOY_SITE` / `DEPLOY_DIR` / `DEPLOY_PORT` / `DEPLOY_NODE_PREFIX`）：

| 项 | 值 |
| --- | --- |
| ssh | `aliyun`（免密公钥） |
| 目录 | `/www/wwwroot/shuati.wczzs.cn/app` |
| 进程 | pm2 `shuati`，`ecosystem.config.cjs`，Node 22 |
| 端口 | `127.0.0.1:8790`（只监听本机，由 nginx 转发） |
| 数据 | `/www/wwwroot/shuati.wczzs.cn/app/data`（sqlite + 附件 + 备份） |
| 站点 | `/www/server/panel/vhost/nginx/shuati.wczzs.cn.conf` |
| 证书 | `/www/server/panel/vhost/cert/shuati.wczzs.cn/`（Let's Encrypt，ECC） |

发布包分两个，互不混：

- `代码包`：只有 `client/dist` + `server/dist/index.js` + `package.json` + `ecosystem.config.cjs`，约 0.8 MB，**不含 node_modules、不含数据库**。node_modules 在服务器上用 `npm install --omit=dev` 自己装（只有 `better-sqlite3`）。
- `数据库包`：只有 `data/kaoyan.db` + 附件目录，约 1.9 MB，单独一个 tar；只在首次部署 / `--with-data` / `--db-only` 时上传。

说明：

- 首次部署会把本地 `data/kaoyan.db` 当快照传上去；之后重部署默认保留服务器数据，不会覆盖。
- 服务器上的数据与本地互不同步，两头都会写的话以一边为准。
- 宝塔面板里若改过该站点设置，面板可能覆盖 vhost 里的反向代理；再跑一次 `npm run deploy` 会自动补回来（旧文件留 `.bak-时间`）。
- HTTPS 用 acme.sh 签的 Let's Encrypt 证书（不用面板那套，因为站点是 Node 反代）：

  ```bash
  # 首次签发（webroot 校验，不用停服务）
  ssh aliyun '~/.acme.sh/acme.sh --issue -d shuati.wczzs.cn \\
    -w /www/wwwroot/shuati.wczzs.cn/app/client/dist --server letsencrypt --keylength ec-256'
  ssh aliyun 'mkdir -p /www/server/panel/vhost/cert/shuati.wczzs.cn && ~/.acme.sh/acme.sh --install-cert \\
    -d shuati.wczzs.cn --ecc \\
    --key-file /www/server/panel/vhost/cert/shuati.wczzs.cn/privkey.pem \\
    --fullchain-file /www/server/panel/vhost/cert/shuati.wczzs.cn/fullchain.pem \\
    --reloadcmd "nginx -t >/dev/null 2>&1 && nginx -s reload"'
  npm run deploy   # 证书就位后，部署脚本会把 443 与 80 → 443 跳转写进 vhost
  ```

  续期由 acme.sh 自己的 crontab 完成（每 6 小时检查，到期前 30 天自动换，换完自动 reload nginx）。`/www/server/panel/vhost/cert/shuati.wczzs.cn/` 只是存放位置，宝塔面板的 SSL 页面不会接管这张证书。

### 添加到 iOS 主屏（PWA）

站点已按 iOS 要求配好：`manifest.webmanifest`（`display: standalone`、`theme_color`）+ `apple-touch-icon`（180×180 PNG）+ `apple-mobile-web-app-capable` / `status-bar-style` / `apple-mobile-web-app-title=刷题`。

iPhone 上用 Safari 打开 <https://shuati.wczzs.cn> → 「分享」→「添加到主屏幕」，之后从桌面图标进入就是全屏独立窗口（没有地址栏、没有底部件具栏，状态栏颜色跟页面背景一致）。

图标由 `logo.svg` 生成，改了 logo 重跑一下即可（输出在 `client/public/icons/`）：

```bash
npm run icons
```

未做 Service Worker，所以不提供离线缓存；断网时页面会报错，联网后正常。

## 手机通过局域网访问

1. 电脑和手机连接同一个 Wi-Fi。
2. 启动服务（默认绑定 `0.0.0.0`）。
3. 查看电脑局域网 IP：

   ```bash
   # macOS
   ipconfig getifaddr en0
   # Linux
   hostname -I
   ```

4. 手机浏览器打开 `http://电脑IP:8787`（或实际端口）。
5. 若打不开，检查系统防火墙、路由器 AP 隔离和端口占用。

应用按单用户设计，没有账号、登录和权限校验；**请只在可信局域网使用，不要暴露到公网**。

## 数据与迁移

| 内容 | 默认位置 | 配置 |
| --- | --- | --- |
| 数据库 | `data/kaoyan.db` | `DATABASE_PATH` 或 `DATA_DIR` |
| 附件 | `data/attachments/` | 跟随数据目录 |
| 备份 | `data/backups/` | 跟随数据库目录 |
| 导入数据/PDF 中间文件 | `data/source/` | 不参与构建，可单独归档 |

- 建表和升级在 `server/src/db/migrations.ts` 中以版本号追加，启动时自动执行；已应用版本记录在 `schema_migrations`。
- 已发布迁移不修改，只追加。
- 数据库不在 `dist/` 中，构建不会覆盖数据。
- `data/` 在 `.gitignore` 中，运行数据不会提交到源码。

## 备份与恢复

“设置 → 数据与备份”可以：

- 通过 SQLite 在线备份接口创建一致性数据库快照，同时复制 `attachments/` 和 `manifest.json`。
- 恢复前校验备份数据库完整性，并自动创建 `pre-restore-*` 备份。
- 恢复时整体替换数据库和附件，并重新打开连接、执行迁移。

备份目录可以直接复制归档。恢复会覆盖当前数据；恢复前请确认面板提示已阅读。

## 界面与交互

### 滚动与手势

- `html, body` 都设 `overscroll-behavior-y: none`，整页不会像橡皮筋一样回弹，也不会误触下拉刷新；页面级滚动只发生在列表类页面。
- 背诵页固定一屏：外框 `h-dvh + overflow-hidden`，只留卡片内部一个滚动容器（`overscroll-behavior: contain`），滚到底不会把滚动传给页面。
- 正反两面各自维护滚动位置，翻牌不会把内容拉回顶部；`OverlayScroll` 暴露的 `onScroll` 用来记录“刚滚过”，刚滚完 260ms 内的点击不会翻牌（iOS 点一下停住惯性滚动时也会派发 click）。
- 底部固定操作栏统一带 `env(safe-area-inset-bottom)`，全面屏/主屏模式下不会被小竖条遮住。

### 快捷键

设置页「快捷键」一组可以逐项改键：点一下当前键位、按下新键即绑定，Esc 取消；同一个键被别的动作占用时会提示并解绑对方。「导入 / 导出」把整份键位当一个 JSON 贴进去/拿出来，也吃 `export default { flip: 'f' }` 这种 JS 片段；没写的动作自动回默认。

| 动作 | 默认键 |
| --- | --- |
| 选 A / B / C / D | `a` `b` `c` `d` |
| 提交 / 下一题 | `空格` |
| 上一题 / 下一题 | `←` `→` |
| 打开答题卡 | `g` |
| 翻转答案（知识点卡） | `f` |
| 知识点卡 不会 / 模糊 / 掌握 | `1` `2` `3` |

- 只有练习页和背诵页监听，输入框/可编辑区域里打字不会触发；带 ⌘/Ctrl/Alt 的组合键一律放行给浏览器。
- 答题卡抽屉、确认弹窗打开时暂停监听，避免空格误触。
- 键位存在 `kaoyan.shortcuts`（localStorage），设置页改完会广播给正在开的练习页，无需刷新。代码：`client/src/lib/shortcuts.ts` + `client/src/hooks/use-shortcuts.ts`。

### 卡面内容约定

- **词条卡**：正面整块只有一段加粗，例如 `**perch**`，就按「词条」用大字渲染（+14px）；别的卡（中文题干、长句、多段内容）一律走正常正文号。不做长度/语言之类的猜测，避免把中文题干误放大。
- **原始标记一律当纯文本**：导入的卡里带 `<span class="yincang">中文释义</span>` 这类 HTML（1,921 张卡有），渲染前统一清洗成纯文本（保留文字、去掉标签、`<br>` 转换行），不会再把标签直接显示出来。
- 收藏在**卡片头部**（星标，和收藏题目同一个位置/逻辑），卡面底部只放出处；知识点页与漫游里的卡共用同一份卡面组件 `client/src/components/CardFace.tsx`。

### 视觉系统

- 页面外围 `#F8FAFC`，内容区白色 `#FFFFFF`；正文 `#18181B`，次级文字 `#52525B`，边框 `#E4E4E7`。
- 主操作和选中状态使用蓝色 `#2563EB`，选中背景 `#EFF6FF`；红色仅用于错误/危险操作，绿色仅用于正确反馈。
- 统一 8–12px 圆角；以间距和字重组织层级，减少阴影和嵌套边框。
- 手机左右 16–20px；桌面 760px 居中。
- 默认字号 18px，可调 14–24px，作用于题干、选项、解析和背诵卡片；选项和解析约 16–17px，行高约 1.7。

### 答题页

- 顶部完整套卷名称；题目信息压缩为“第 1/33 题 · 单选 · 1 分”；计时和暂停轻量展示。
- 选项整行可点击，长文本自然撑开；选中为浅蓝底和蓝色字母，文字保持深色。
- 提交后仅用边框、图标和“正确/错误”标签表达对错，不把整段文字染色。
- 整卷评分必须点击“提交试卷”，逐题反馈必须点击“提交本题”；选择、切题、倒计时结束都不会自动提交。
- 提交前 API 不返回答案、解析或历史自评。

### 答题卡

- 手机端为底部抽屉，桌面为居中弹窗。
- 提交前区分当前题、已答、未答；提交后显示对错、所选答案、正确答案和自评。
- 点击题号直接进入对应题目。
- 对错用图标和文字表达；自评（理/侥/不）单独显示。

### 复盘、解析与自评

- 默认只显示核心高亮；可在“完整标注”查看全部语义标注，或切换“无标注”。
- 辅助讲解、逐项分析、来源信息默认折叠，按需展开。
- 个人解析与默认解析分开保存；“编辑解析”收在菜单中。
- 选中文字后提供“加粗 / 高亮 / 批注 / 制作卡片”工具栏；手机端支持逐句选择。
- 自评为“理解 / 侥幸 / 不会”，未评价时不默认选中；逐题反馈提交后出现，整卷提交后可在复盘和答题卡补充。

### 漫游

- 导航只有四个入口：漫游 / 试卷 / 知识点 / 记录；原「试题」列表页不再显示（`/mistakes` 路由和「本次错题」链接仍可用）。
- 漫游 = 筛选条件随便叠加，命中的题随机抽成一条长卷，不限题量、不计题数，一路刷下去；随时交卷。
- 一次一组：每组默认抽 33 题（做完弹「本组完成」，可选 提交并看解析 / 再来 33 题，继续的题会接着往后编号，同一份卷子、同一套计时）。
- 解析时机可选：**交卷后看**（整卷评分）或 **答完立即看**（逐题反馈，提交本题就出解析和自评）。
- 条件是一条一条加的：点「增加条件」选类型（错题次数 / 无作答记录 / **平衡作答** / **知识点卡** / **加权** / 自评 / 题型 / 题集 / 套卷 / 已收藏），同类型可以加多条（比如第一套一条、第三套再一条），每条都能单独改值、点 × 删掉；下方居中显示「筛选结果 N 题（+ M 张卡）」。
- 平衡作答：作答次数少的先来（这时关掉随机题序，按作答次数升序排）。
- **加权**：一条「加权」条件里可以加多条规则（错≥1/2/3 次、自评不会/侥幸/掌握、未练过、已收藏、单选/多选/填空、按题集、按套卷），每条选倍数 ×2 / ×3 / ×5 / ×10，命中多条规则时倍数连乘；只改变「被抽中的概率」，不改题库范围和筛选题数，加权时忽略「平衡作答」的顺序。抽样用 Efraimidis–Spirakis 加权不放回（`server/src/lib/weighted-sample.ts`），越权重的题越容易进这一组，继续再来一组也不会重复。
- 知识点卡可以混进漫游：可选「每 3 / 5 / 10 题插 1 张」，卡本身也能筛（卡型：问答/挖空/易混/易错；来源题集），卡和题共用一个「第几道」编号（第 6/190 道可能就是一张挖空卡），卡不判分；翻面后可以自评「不会 / 模糊 / 掌握」，按背诵卡的口径写复习进度（`card_reviews`）。答题卡里卡单独一组、用虚线框区分。
- 条件连同计时、题序、选项、解析时机一起存在 `localStorage`（`kaoyan.roam.config`）；整套条件还能「保存为预设」（`kaoyan.roam.presets`），随时载入/删除。
- 计时可关，档位 20 / 25 / 30 / 40 分钟、1h / 1.5h / 2h；题序默认随机，选项可选「随机 / 原序」，默认原序。选项乱序只对 `allow_option_shuffle=1` 的题生效，真题这类依赖选项顺序的题自动保持原序（判分和复盘按选项 ID，不受影响）。
- 交卷后分数按**已答**算：得分 = 答对题分值，满分 = 已答题分值，未答不扣分也不计分母；复盘页另给「正确率 = 答对 / 已答」。整卷练习仍是原来的口径（跳过算丢分）。
- 每次漫游自动编号「第 1 次、第 2 次……」，中断可继续，记录页与复盘页都能回看。
- 按需加载（不预取）：一次只拉 33 题（≈ 30 KB），只有「要点的那一道不在这批里」时才去拉它那一批——点答题卡跳题、续上次进度落在第二窗、点「开始下一轮」都是；正常翻到最后一道点「下一题」不会顺手把后面的题拉下来。答题卡仍显示整卷题号。
- 一组做完（最后一道点「下一题」）弹窗问「要开始下一轮吗？」：点「是」才会 append 并加载下一轮的 33 题，点「先不用」什么都不加载。
- 接口：`GET /api/roam/preview?minWrong=&unseenOnly=&selfLevels=&collectionIds=&paperIds=&questionType=&favorite=` 只统计命中题数；`POST /api/roam-sessions`（`filter` + 计时 + 题序）创建漫游；`GET /api/practice-sessions/:id?offset=&limit=` 取一窗题，返回 `window{offset,limit,total}`、`total` 和整卷题号索引 `index`。不传 `offset/limit` 时仍是原来的整卷返回。

### 试卷、记录与背诵

- 首页按年份和题集选择，套卷列表显示练习次数和未完成进度；有进行中记录时显示“继续练习”和“重新练习”。
- 记录列表里每条都带「正确率」（答对 / 已答），漫游与整卷一致。
- 记录按“第一次、第二次、第三次……”完整保留，不覆盖旧记录；整卷、错题、专项分别编号。
- 错题页默认只显示客观答错题，可纳入“侥幸”“不会”“未答”；支持题集、试卷、考点、题型、错误次数和自评筛选。
- 背诵入口：知识点页的筛选 + “开始背诵”（本轮快刷）、“只刷到期卡”（只复习）。
- “配置”面板显示当前范围的复习进度：未复习 / 已复习 / 已到期，以及最近评级的不会·模糊·掌握分布；可一键重置进度（清档位 + 让相关未完成轮次失效，卡片内容与作答历史不动）。
- 四种卡片：问答、挖空、易混对比、易错选项；复习流程为显示正面 → 主动显示答案 → 不会 / 模糊 / 掌握。

#### 背诵调度（成熟度档位）

- **两件事分开记**：本轮覆盖（这一轮过没过）与成熟度档位（跨天什么时候再见）。取卡接口 `GET /api/study/next` 只看本轮成员和覆盖状态，不再用会随评级变化的排序 + `OFFSET` 翻页，所以第 41 张不会漏、刷新也不会重洗。
- **轮次可续**：同一筛选范围开一轮（`study_rounds` + 成员快照），改每组张数 / 限时 / 随机、刷新、退出重进都接着没刷完的那一轮；`random=1` 只在本轮创建时洗一次顺序。
- **每 10 次至少 8 次往前走**：首次覆盖按稳定顺序推进；每过 4 张可以穿插 1 张已到期的回看卡，回看名额为组长的 20%（10→2、20→4，“全部”按每 10 次 2 次滚动）；没到期的回看不强凑；一张卡一组只出现一次；首次覆盖耗尽即收尾。
- **评级口径**：掌握 = 每个学习日最多计一次成功，档位 +1，到期按梯子 1 / 3 / 7 / 15 / 30 / 60 / 90 天（第三次起“较稳”）；模糊 = 熟练档退一级、次日再来；不会 = 回到待确认档、当天最多再被回看一次，再次不会留到次日。
- **必须先表态**：背诵页光看不评级时「下一题」是禁用的，会提示「先点一个评级」；接口层的 `seen`（只记本轮已过、不动档位）保留给兼容和单卡场景。
- **一次展示一个 `attemptId`**：改评级按作答前的档位快照用**原作答时刻**重算，等于一开始就点那个评级；重复请求、双击、断网重发只生效一次；迟到的旧作答不会覆盖更新的作答。
- **收藏是优先级**：复习（到期卡）排序为最早到期优先 → 同一到期日内收藏卡靠前 → 上次复习时间早的靠前；漫游里混进来的卡也走同一套排期（到期的先来）。收藏仍是题↔卡联动。
- **单卡 / 漫游共用同一引擎**：`POST /api/cards/:id/review` 写的是同一张 `card_progress`，但不消耗批量快刷的覆盖位置。
- 数据迁移：旧的 `again/hard/good` 按真实时间顺序回放成档位；旧的 `seen` 只当浏览历史，不推进到期日。

## 目录结构

```text
client/
  src/
    api/                 后端 API client 与 hooks
    components/ui/       shadcn/ui 基础组件与统一表单/状态组件
    components/          答题卡、解析、自评、布局、练习设置
    pages/               试卷、答题、复盘、记录、错题、背诵、题库、设置、统计、来源校对
    context/             设置与通知
    lib/                 格式化、草稿队列、卡片工具
server/
  src/
    db/                  连接、迁移、演示数据、2026 肖四导入、seed CLI
    routes/              Fastify API
    services/            判分/练习、错题、解析、标注、卡片、备份、来源
    test/                Vitest 功能测试
e2e/flow.js              Playwright 主流程检查
docs/screenshots/        文档截图
data/                    运行时数据库、附件、备份、导入中间文件（gitignore）
```

## 测试与已验证内容

```bash
npm run typecheck
npm test
```

当前测试包含 20 项，覆盖判分、手动提交、答案不泄露、自评时机、随机选项 ID 判分、刷新保持、计时暂停/断线结算、历史编号、错题归档、解析重锚定、四种卡片、备份恢复、来源校对等。

Playwright 在 1280×900、390×844 和 375×812 下实际走通：

- 整卷评分：选卷 → 设置 → 选择选项 → 答题卡 → 未答确认 → 提交 → 复盘。
- 逐题反馈：提交本题 → 显示解析和自评 → 完成 → 结果。
- 本次错题练习、记录页、背诵揭示/评分、创建备份。
- 375px 和 24px 大字号下无横向溢出，底栏不遮挡最后一个选项。
- 手机答题卡为底部抽屉，桌面为居中弹窗；支持 Escape 关闭。

运行 E2E：

```bash
npx playwright install chromium
npm run build
# 建议用独立数据目录，避免污染个人记录
DATA_DIR=/tmp/kaoyan-e2e PORT=8899 NODE_ENV=production node server/dist/index.js
# 另开终端
E2E_BASE=http://localhost:8899 npm run e2e        # 演示题库主流程
E2E_BASE=http://localhost:8899 npm run e2e:xiao4  # 2026 题库校对/练习/复盘
```

`e2e:xiao4` 实测：校对台 132 题、已校对筛选 11 题、题目页/解析页原图加载（1500×2123）、待核对 11 条、语义角色 6 类、整卷提交前无解析泄露、复盘页角色图例与辅助讲解可见、手机端无横向溢出。

| 题库校对台 | 单题校对 |
| --- | --- |
| ![题库校对台](docs/screenshots/source-review.png) | ![单题校对](docs/screenshots/source-question.png) |

| 待核对清单 | 六类角色标注 |
| --- | --- |
| ![待核对清单](docs/screenshots/review-queue.png) | ![六类角色](docs/screenshots/annotation-roles.png) |

截图输出在 `e2e/artifacts/`。

## 已知限制

- 单用户应用，无账号、权限和云同步；跨设备依赖同一个后端。
- 只自动评选择题；不包含分析题、主观题批改、拍照识别和 PDF/Word 页面上传。
- 2026 肖四的 OCR/逐题来源与答案证据仍在校对中，部分页面有水印遮挡或待核对项；使用前请对照扫描页。
- 选项随机后仍保留原始字母（顺序可能为 C、A、D、B），判分和复盘按选项 ID；这是为了准确还原历史。
- 计时依赖客户端心跳和服务端时间戳；突发断线最多补计约 30 秒。
- 背诵调度是成熟度档位（1/3/7/15/30/60/90 天）而不是 FSRS；间隔可在 `settings.reviewIntervals.good` 里改，学习日按 `settings.studyTimezone`（默认 `Asia/Shanghai`）算。
- 恢复备份会整体替换当前数据库和附件；单进程内短暂关闭数据库连接。
- 有作答历史的题目/试卷不能直接删除，避免破坏历史。
- 解析为纯文本 + 段落/字符范围标注；大改解析后无法匹配的标注会进入待处理。
- 工作区 `data/source/`、`tools/` 和扫描 PDF 属于原始资料/预处理产物，应用只以 SQLite 中的数据为准。

## 主要 API

- `GET /api/home`、`/api/collections`、`/api/papers/:id`
- `POST /api/practice-sessions`、`GET /api/practice-sessions/:id`
- `PATCH /api/practice-sessions/:id/draft`、`POST .../questions/:sqId/submit`
- `POST .../submit-paper`、`.../complete`、`.../pause`、`.../resume`、`.../heartbeat`
- `POST .../self-assessment`、`GET .../result`
- `GET /api/records`、`/api/mistakes`、`/api/mistakes/question/:id/history`
- `PATCH /api/questions/:id`、`POST /api/questions/:id/analysis`
- `POST /api/questions/:id/annotations`、`PATCH /api/annotations/:id`
- `GET /api/cards`、`POST /api/cards/:id/review`
- `GET /api/settings`、`PUT /api/settings`、`GET /api/stats`
- `GET /api/backups`、`POST /api/backups`、`POST /api/backups/:name/restore`
- 来源校对：`/api/source/...`、`/api/issues/...`

错误统一返回 `{ "error": { "code", "message", "details" } }`。
