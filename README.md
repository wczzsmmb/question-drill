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

当前数据库是 3 个题集、20 套卷、944 道选择题：

| 题集 | 套卷 | 题量 | 单选 / 多选 | 来源 |
| --- | ---: | ---: | --- | --- |
| 肖秀荣 2027 八套卷 | 8 | 264 | 128 / 136 | 工作区扫描 PDF，`server/src/db/import-xiao8.ts` 导入，每题满分 50 分 |
| 罗宇水整理 | 1 | 317 | 317 / 0 | 时间线 + 会议 + 口诀 HTML，`tools/parse-luoyushui.mjs` 解析后入库，附 774 张背诵卡 |
| 考研政治历年真题 | 11 | 363 | 176 / 187 | 2016–2026 考研政治真题选择题（每年 16+17，满分 50），`tools/import-real-2016-2026.mjs` 导入 |

背诵卡合计 1498 张，个人标注 785 条。

### 历年真题（2016–2026）

- 来源：Obsidian `学习/995——Sqlite数据库/思想政治理论/思想政治理论——新版题库.sqlite`，`q_bank_id=844`（【27版】考研政治真题·按年份）。只搬选择题，2013–2015 的 99 题与全部分析题不入库。
- 只搬运不改写：题干、选项、答案、解析原样入库；不生成解析、不批量补“辅助讲解”。
- 校验：答案双路核对（`答案速查` 展示字母 vs `解析内声明字母`），363 题全部一致；每年结构必须是 16 单选 + 17 多选，否则导出的校验报告会报错。
- 状态：363 题全部 `cross_checked`（结构 + 答案双路核对通过，题干未逐字对照原卷）。
- 解析补齐：真题库对 2026 年 15/16/32/33 四道时政题只存了「选项A」这类断行。2026-32 用「讲真题」题库的原文解析；15/16/33 讲真题没有覆盖，按原卷选项与已核对的答案补写，并在 `question_source.editorial_note` 里写明「解析来源」。补写不冒充原卷文字。
- 选项不洗牌（`allow_option_shuffle=0`）：真题常有「以上都对」「A、B 都正确」这类依赖选项顺序的表述。

```bash
node tools/import-real-2016-2026.mjs --dry-run   # 只导出 data/source/real-2016-2026-dataset.json 并校验
node tools/import-real-2016-2026.mjs             # 入库本地 data/kaoyan.db
node tools/import-real-2016-2026.mjs --dataset data/source/real-2016-2026-dataset.json --db <库>  # 服务器上无真题库时用数据集
node tools/fill-real-analyses.mjs    # 给断行题补解析（只改数据集），再带 --refresh 入库
```

题库里 2013–2015 的 99 题按既定范围不收，全部分析题也不收。

导入幂等：按（题集, 试卷年份）+（试卷, 卷内题号）定位，重复跑不会重复建题；已存在的题保留个人解析、标注和作答历史，原文要刷新才加 `--refresh`。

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
- 可叠加的筛选项：错误次数（≥1/≥2/≥3）、只看没练过的、自评（掌握/侥幸/不会，可多选）、题型（单选/多选）、题集（多选）、套卷（多选，跟着题集收窄）、只看收藏；面板下方实时显示「符合条件 N 道题」。
- 计时默认 40 分钟（也可不限时），题序默认每次重新打乱，选项保持原顺序（真题有「以上都对」这类依赖顺序的表述）。
- 交卷后分数按**已答**算：得分 = 答对题分值，满分 = 已答题分值，未答不扣分也不计分母；复盘页另给「正确率 = 答对 / 已答」。整卷练习仍是原来的口径（跳过算丢分）。
- 每次漫游自动编号「第 1 次、第 2 次……」，中断可继续，记录页与复盘页都能回看。
- 渐进式加载：一次只拉 33 题（≈ 30 KB），翻到这一批最后 5 道时才预取下一批，不会在中间预加载；答题卡仍显示整卷题号，点没加载的题号会按题号取那一批。
- 接口：`GET /api/roam/preview?minWrong=&unseenOnly=&selfLevels=&collectionIds=&paperIds=&questionType=&favorite=` 只统计命中题数；`POST /api/roam-sessions`（`filter` + 计时 + 题序）创建漫游；`GET /api/practice-sessions/:id?offset=&limit=` 取一窗题，返回 `window{offset,limit,total}`、`total` 和整卷题号索引 `index`。不传 `offset/limit` 时仍是原来的整卷返回。

### 试卷、记录与背诵

- 首页按年份和题集选择，套卷列表显示练习次数和未完成进度；有进行中记录时显示“继续练习”和“重新练习”。
- 记录列表里每条都带「正确率」（答对 / 已答），漫游与整卷一致。
- 记录按“第一次、第二次、第三次……”完整保留，不覆盖旧记录；整卷、错题、专项分别编号。
- 错题页默认只显示客观答错题，可纳入“侥幸”“不会”“未答”；支持题集、试卷、考点、题型、错误次数和自评筛选。
- 背诵页保留“全部 / 待复习 / 错题 / 反复错 / 侥幸 / 不会”入口，以及按题集、试卷、知识点筛选；另有“未复习 / 已复习”可筛。
- “配置”面板显示当前范围的复习进度：未复习 / 已复习 / 已到期，以及最近评级的不会·模糊·掌握分布；可一键重置复习进度（只删复习记录，卡片内容不动）。
- 背诵取卡按“最久没复习 → 没复习过”轮转（同一批卡每刷一次即沉到队尾），所以每次“开始背诵/再来一组”都是新的一批，不会反复停在最前面那几张。
- 取卡是渐进式加载：一次只拉 40 张（只刷一组时刚好拉这一组，10 张≈ 10 KB），剩 8 张时后台预取下一页；“全部/随机”也不再一次性拉全量，而是先给 40 张（≈ 38 KB），刷到边缘再补。
- 四种卡片：问答、挖空、易混对比、易错选项；复习流程为显示正面 → 主动显示答案 → 不会 / 模糊 / 记住了。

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
- 背诵间隔为可调固定规则，不是 FSRS。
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
