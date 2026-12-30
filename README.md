# dsh-session-pin

给 DeepSeek Harness（DSH）web 端的工作区列表加一个**管理工作区**面板：按会话内容 **AI 重命名**、按会话停用自动重命名，并且复用 DSH 原生的置顶。

**中文** | [English](#english)

## 这个插件现在做什么

0.2.3 起，DSH 官方把「置顶」收编进了 workspace controller，本插件随之收缩，只保留官方没有的部分。

| 能力 | 现在由谁提供 |
| --- | --- |
| 置顶 / 取消置顶 | **DSH 原生**：`workspaces.pinSession` / `unpinSession`，列表里每行自带置顶按钮 |
| 组内 pin-first 排序 | **DSH 原生**：官方 `reconcileManualOrder` 读 `pinnedSessionIds` 排到每组最前 |
| 管理工作区面板 | 本插件（`shell.overlay`） |
| 手动 AI 命名 | 本插件（「AI」按钮） |
| 超过 1 天无对话自动命名 | 本插件（默认关，可全局开、可按会话停用） |

插件**不再修改官方 bundle**。旧版本那套 patch-spec / patch-official / fixture 已经删除：它存在的理由是「官方没有给插件扩展点，只能原地改官方文件」，而 0.2.3 把置顶做成了公开 API，改官方文件从必需变成了纯粹的风险。

## 装完之后看到什么

1. 左侧栏底部多一个 **★ 管理工作区** 按钮（`sidebar.footer.action`）。
2. 点开是一个浮层面板（`shell.overlay`），列出所有非空、非 subagent 会话：
   - **AI** — 立刻按会话内容重新取名（调 `sessionTitle.refresh`，跑你配置的 LLM）；
   - **☆ / ★** — 置顶 / 取消置顶。状态来自 host 的 `pinnedSessionIds`，写入走 `workspaces.pinSession/unpinSession`，和官方列表完全同一份账，不会有「插件说置顶了、官方列表没动」的情况；
   - **◉ / ⏸** — 停用 / 恢复该会话的自动命名。
3. 面板顶部一个开关：**自动给超过 1 天无对话的会话按内容命名**（默认关）。

「超过 1 天」按会话的 `updatedAt`（最后一条消息时间）算。自动命名只对**内容变过的会话**做一次：插件在 `localStorage` 里按 `会话 id → updatedAt` 记账（`dsp-session-pin:auto-done`），同一个 `updatedAt` 不会第二次喂给 LLM —— 否则那批常年不动、都超过 1 天的旧会话会每 5 分钟被重新取一次名，白烧 token。

## 安装

```powershell
dsh plugin --profile web add <本目录或包名>
```

然后重启 `dsh web`。浏览器侧的 `lib/client.js` 是启动时下发的，改完必须重启才能生效。

## 兼容性

| DSH | 状态 |
| --- | --- |
| `0.4.0-rc.2` | ✅ 当前适配目标（host 路由 / 客户端 slot / workspaces 快照契约已核对） |
| `0.3.0-rc.5` | ✅ API 契约相同 |
| `0.2.3-alpha.2` | ✅ API 契约相同 |
| `0.1.x` | ❌ 不再支持（那一代没有 `workspaces.pinSession`，靠打补丁实现置顶） |

适配新版本时要看的三处契约：

- `@deepseek-ai/dsh-api-workspace-controller` 的 `IWorkspaces.pinSession / unpinSession` 与 `WorkspaceSnapshot.pinnedSessionIds`；
- `@deepseek-ai/dsh-client-ui-sidebar` 的 `sidebar.footer.action`（owner props 只有 `{ wide }`）；
- `@deepseek-ai/dsh-client-ui-layout` 的 `shell.overlay`。

三者任一变动，`node tests/plugin.test.mjs` 会先红。

## 结构

```
lib/index.js          # 服务端半边：POST /dsh-session-pin/retitle → sessionTitle.refresh
lib/client.js         # 浏览器半边：页脚按钮 + 管理面板 + 自动命名调度
lib/types/index.d.ts  # 类型声明
tests/plugin.test.mjs # 双边契约测试（不需要装 DSH，不联网）
cordis.patch.yml      # bundle patch，把插件行插进 profile 的 roster
```

跑测试：

```powershell
node tests/plugin.test.mjs
```

23 项检查，覆盖两个半边：slot 注册名与字段、置顶只读 host 快照且只调官方 API、不再写第二份 localStorage pin 账、路由的 400/404/405/500 与成功路径（异步断言被 await，`ctx.effect` 托管 disposer）、「补丁机器确实已经不在了」，以及自动命名的重复扣费防护（按 `updatedAt` 去重、回调不捕获 `var` 循环变量、超时清理）。

## 为什么不再打补丁

旧架构（≤0.2.0）在 `dsh web` 启动时读改写 `@deepseek-ai/dsh-client-ui-workspace/lib/client.js`，按 anchor 分组打四处补丁，配一套离线 fixture 保证「补丁文本写进去了且渲染确实读到了排序结果」。它当时是唯一可行的路径。

0.2.3 让这条路同时失去了必要性和可行性：

- **不必要** —— 置顶是公开 API 了，插件只需要调。
- **不可行** —— 官方 bundle 已经 minify 成单行（249926 字节，0.1.6 是 129088），历史 anchor 全部失效；继续维护就等于每个 DSH 版本重写一次正则。

所以 0.3.0 把补丁层整个拿掉，用公开 API 换掉它。代价是插件不再给旧版 DSH 提供置顶（旧版用户留在 0.2.0），收益是不再随上游 minify 而碎。

---

<a id="english"></a>
# English

A DSH web plugin that adds a **Manage workspace** panel: content-based **AI rename** per session, per-session auto-rename opt-out — and it reuses DSH's own pinning instead of reimplementing it.

## What it does (and does not do)

Since DSH 0.2.3 the workspace controller owns pinning, so this plugin gave that half up:

| Capability | Owner |
| --- | --- |
| Pin / unpin | **DSH native** — `workspaces.pinSession` / `unpinSession`, row-level button |
| Pinned-first ordering | **DSH native** — `reconcileManualOrder` reads `pinnedSessionIds` |
| Manage panel | this plugin (`shell.overlay`) |
| Manual AI rename | this plugin (the **AI** button) |
| Auto-rename after 1 day idle | this plugin (off by default; global switch + per-session opt-out) |

The plugin **no longer patches the official bundle**. The old patch-spec / patch-official / fixture machinery is gone: it existed because DSH offered no extension point for ordering or menu buttons, and 0.2.3 turned pinning into a public API — so editing official files went from necessary to purely risky.

## After installing

1. A **★ Manage workspace** button appears in the sidebar footer (`sidebar.footer.action`).
2. It opens a floating panel (`shell.overlay`) listing every non-blank, non-subagent session:
   - **AI** — re-title now from session content (`sessionTitle.refresh`, your configured LLM);
   - **☆ / ★** — pin / unpin. State comes from the host's `pinnedSessionIds`; writes go through `workspaces.pinSession/unpinSession`. One ledger with the official list, so the plugin can never claim a pin the real list does not show;
   - **◉ / ⏸** — opt this session out of auto-rename (or back in).
3. A header switch: **auto-name sessions idle for more than 1 day** (default off).

"More than 1 day" is measured from `updatedAt` (last message time). Auto-rename runs **once per content revision**: the plugin keeps a `session id → updatedAt` ledger in `localStorage` (`dsp-session-pin:auto-done`), so the same `updatedAt` is never handed to the LLM twice — otherwise that pile of permanently-stale sessions, all past the 1-day threshold, would be re-titled every 5 minutes and burn tokens for nothing.

## Install

```powershell
dsh plugin --profile web add <this directory or package name>
```

Then restart `dsh web` — the browser half (`lib/client.js`) is served at boot.

## Compatibility

| DSH | Status |
| --- | --- |
| `0.4.0-rc.2` | ✅ current target (host route / client slots / workspaces snapshot contracts checked) |
| `0.3.0-rc.5` | ✅ same API contracts |
| `0.2.3-alpha.2` | ✅ same API contracts |
| `0.1.x` | ❌ unsupported (no `workspaces.pinSession`; pinning needed a bundle patch) |

When rebasing for a new release, check three contracts:

- `@deepseek-ai/dsh-api-workspace-controller` — `IWorkspaces.pinSession / unpinSession`, `WorkspaceSnapshot.pinnedSessionIds`;
- `@deepseek-ai/dsh-client-ui-sidebar` — `sidebar.footer.action` (owner props are `{ wide }` only);
- `@deepseek-ai/dsh-client-ui-layout` — `shell.overlay`.

If any of them moves, `node tests/plugin.test.mjs` goes red first.

## Tests

```powershell
node tests/plugin.test.mjs
```

13 checks across both halves: slot names and register fields, pin state read from the host snapshot with writes routed to the official API, no second localStorage pin ledger, the retitle route's 400/404/405/500 plus success path, that the patch machinery is really gone, and the auto-rename duplicate-cost guard (`updatedAt` dedupe, no `var` capture in the loop callback). No network, no DSH install.

## License

MIT
