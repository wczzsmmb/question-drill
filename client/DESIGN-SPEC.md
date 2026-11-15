# 界面规范（研习 / 考研政治刷题）

所有页面按本文件重做视觉，**不动任何数据逻辑、请求、路由、状态机**，只改 JSX 结构与 className。

## 已有基座（已实现，不要改这些文件）

`src/index.css`、`tailwind.config.js`、`src/components/ui/*`、`src/components/Layout.tsx`、
`src/pages/HomePage.tsx`、`src/components/PracticeSetup.tsx`。

需要基座改动请在最终报告里说明，不要自己动。

## 色板（用语义 token，不要写死 hex）

| 用途 | class |
| --- | --- |
| 页面底色 | `bg-background`（浅灰 #F4F4F6，卡片外） |
| 卡片 | `bg-card` |
| 正文/标题 | `text-foreground` |
| 次要文字 | `text-muted-foreground` |
| 发丝线 | `border-border` |
| 唯一强调色（靛紫） | `text-primary` / `bg-primary` / `border-primary` |
| 主按钮（墨黑） | `<Button>` 默认即墨黑 |

规则：
- 紫色只用于：下划线 tab 的当前项、进度条填充、单选圆点、开关打开、当前卡片描边、`错题/待背诵` 这类链接。
- **禁止**：`bg-primary-soft` 大面积浅紫块、紫色实心按钮、渐变、`rounded-2xl/3xl` 大圆角、大投影、pill 胶囊当 tab。
- 容器圆角 ≤ `rounded-lg`(8px)，弹窗 ≤ `rounded-xl`。

## 排版

- 页面标题：`text-page font-bold tracking-tight`（26/34），副信息 `text-label text-muted-foreground`。
- 区块标题：`text-heading font-semibold`；右侧统计 `text-body tabular-nums text-muted-foreground`。
- 行标题：`text-title font-semibold`；行副标题：`text-label tabular-nums text-muted-foreground`。
- Tab：一排文字 + 底部发丝线，当前项 `font-semibold text-foreground` + `absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary`（参考 HomePage 的卷册 tab）。
- 数字统一 `tabular-nums`。

## 列表行（全站统一，参考 HomePage）

```tsx
<div className="relative flex items-center gap-3.5 border-b border-border py-4">
  <FileText className="size-[22px] text-muted-foreground/70" strokeWidth={1.6} />
  <div className="min-w-0 flex-1">
    <div className="flex items-center gap-2">
      <span className="text-title font-semibold">标题</span>
      <span className="text-label text-muted-foreground">状态</span>
    </div>
    <p className="mt-0.5 text-label tabular-nums text-muted-foreground">33 题 · 50 分</p>
  </div>
  <Button size="sm" className="px-3.5 font-semibold">继续</Button>
  {/* 或次要动作 */}
  <button className="inline-flex items-center gap-1 text-body font-semibold text-foreground">
    练习 <ArrowUpRight className="size-3.5" strokeWidth={2} />
  </button>
</div>
```

- 进行中 / 当前行：左侧 `absolute -left-4 top-0 h-full w-[3px] bg-primary`。
- 列表容器优先"发丝线分隔"（`divide-y divide-border` 或每行 `border-b`），**不要**每行一张白色圆角卡。
- 行内的"继续/提交"用墨黑 `Button size="sm"`；纯跳转用文字 + `ArrowUpRight`/`ChevronRight`。

## 组件选择

- 表单行（label 左、控件右）：`flex min-h-11 items-center justify-between gap-3 py-2`，多行之间 `border-t border-border`。
- 选项（单选/多选）：未选 `border border-border rounded-lg`，选中 `bg-muted border-border`（**浅灰，不要紫底**）+ 紫色 radio 圆点。
- 进度：`h-1 rounded-full bg-border` + 内层 `bg-primary`。
- 弹窗：用现有 `components/ui/responsive-dialog.tsx` 的 `Modal`。
- 空状态/加载：低调灰字居中，不要彩色插画。

## 验收

1. `npx tsc --noEmit` 必须通过（在 `client/` 下跑）。
2. 用 playwright 在 1440×900 和 390×844 各截一张图自查（`npm i` 已装，根目录有 playwright）。
3. 报告里写：改了哪些文件、哪些交互/结构有变化、遗留问题。


## 布局（2026-11 修订：手机栏 + 小卡片拼装）

- 应用外框是一条**手机比例竖栏**：`max-w-phone`（480px），居中，页面底色 `bg-background`（#F4F4F6）。桌面和手机都是这一条栏，**不要**放大白容器、**不要**再撑宽到 700/900。
- 页内由**若干张 `.app-card` 小卡竖排拼成**，卡与卡之间留 `10px` 灰缝（`space-y-2.5` 或 `mb-2.5`）。**禁止**"一张大卡里再套小卡"，也**禁止**整页白底。
- 推荐拆卡方式：①顶部信息（标题/统计）一张卡 ②筛选/操作一张卡 ③列表整段一张卡（行间仍用发丝线） ④底部主按钮吸底单独一条。
- `.app-card` 已经是白底 + 16px 圆角 + 极淡阴影 + 14px 内边距，直接用它，**不要**再写 `bg-card rounded-* shadow-*`。
- 段落标签（如"全部套卷 4 套/132 题"）可以放在卡外，用 `text-meta text-muted-foreground` + 左右 4px 内缩。
- 列表行不再需要整行边框；位于卡片内的行用 `border-t border-border first:border-t-0`。
- 任何页面都不要再出现 `max-w-content` / `max-w-wide` 这类更宽的容器。
