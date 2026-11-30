<div align="center">
  <img src="logo.svg" width="112" />
  <h1>刷题 · Question Drill</h1>
  <p><b>一款支持整卷练习、逐题作答、漫游组卷和背诵卡复习的题库工具</b></p>
  <p><a href="#特性">特性</a> · <a href="#快速开始">快速开始</a> · <a href="#界面">界面</a> · <a href="#许可">许可</a></p>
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
- **多账号隔离**：一个服务可以几个人一起用，题库共享，练习记录 / 错题 / 收藏 / 标注 / 背诵进度各算各的；账号只能手动添加，没有注册入口。

## 快速开始

```bash
# 安装依赖（workspace，server + client 一起）
npm install

# 环境变量：端口、数据目录
cp .env.example .env

# 本地开发：后端 8787 + 前端 5173
npm run dev

# 生产构建并启动单进程
npm run build && npm start
```

## 账号

服务默认就要登录，**没有注册**，账号只能在服务器上手动加：

```bash
npm -w server run user -- add sun --name 孙同学     # 交互输密码（不回显）
npm -w server run user -- add lisi --random          # 随机密码，只打印这一次
npm -w server run user -- list                       # 谁在用
npm -w server run user -- passwd sun                 # 重置密码（会话全部失效）
npm -w server run user -- disable sun                # 禁用（会话立刻失效）
```

- 第一次启动会生成内置管理员 `admin`：设了 `ADMIN_PASSWORD` 就用它，没设就随机生成并打印在控制台一次。
- 密码用 `node:crypto` 的 scrypt 加盐哈希，库里只有哈希；会话 Cookie 是 `HttpOnly` + `SameSite=Lax`，30 天，只存 token 的 sha256。
- 同 IP + 用户名连续错 5 次锁 15 分钟。
- 数据隔离范围：练习记录、作答流水、错题本与笔记、收藏、自评、标注、个人解析、背诵进度与复习排期、界面设置。题库（试卷 / 题目 / 卡片 / 考点）共享，一个人导入的新卷大家都能看到。
- 备份包含所有人的数据，只有 `admin` 能创建 / 恢复 / 删除。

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

## 许可

本项目源码公开，允许个人学习、非商业部署、修改和分发。禁止将原版或修改版用于商业用途，包括付费题库、会员服务和商业培训。详见 [LICENSE](./LICENSE)。
