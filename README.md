# dsh-session-pin

Pin conversations (置顶) to the top of each workspace group in the DeepSeek Harness (DSH) web workspace list, and keep every group ordered by recency.

**English** | [中文](#中文)

A **DSH web plugin + a tiny patch to the official workspace browser**. DSH's workspace/session list exposes no plugin extension point for menu buttons or ordering, so this package ships:

1. A real, packaged **plugin** (`dsh.client` → `lib/client.js`) that:
   - renders a **「管理工作区」 (Manage workspace)** button in the workspace header (left of search/view/add);
   - opens a **manage panel** (in the `shell.overlay` slot) listing all sessions with a pin/unpin toggle;
   - exposes a window-scoped pin store `window.__dspSessionPin` (`get / toggle / subscribe / open / close`), persisted to `localStorage` and broadcasting a `dsp:session-pin` window event;
   - its **server half** (`lib/index.js`) auto-reapplies the tiny patch on every `dsh web` start, so it survives DSH upgrades (guarded, never corrupts).
2. A **small patch** to `@deepseek-ai/dsh-client-ui-workspace/lib/client.js` that:
   - renders the 「管理工作区」 button calling `window.__dspSessionPin.open()`;
   - orders the list **pinned-first, then newest-first** (both pinned and unpinned follow recency, so a freshly-created session appears right below the pinned ones).

> ⚠️ This is a **plugin + patch**, not a pure plugin. The one required patch is version-specific (tested against DSH `0.1.0-rc.7`). If the official bundle changed incompatibly, the auto-patch **aborts loudly and writes nothing** rather than silently corrupting.

---

## 中文

把左侧「工作区」会话列表里的对话**置顶**，并让每个分组都按最近更新排序。

- 工作区标题右侧出现一个 **⚙ 管理工作区** 按钮；点开面板即可对任意会话置顶/取消置顶。
- 排序：置顶会话在顶部，**置顶与非置顶都按最近更新（最新在前）**排序；置顶项自身也随时序更新，新建的会话会出现在置顶区下方。
- 置顶状态存 `localStorage`，刷新/重启后保留。
- 插件服务端每次启动会**幂等重放官方补丁**（`lib/patch-official.mjs`），升级 DSH 后自动恢复；版本对不上会**安全中止**，绝不静默打坏。

---

## Structure

```
lib/
  client.js          # browser half (window.__dspSessionPin + manage panel)
  index.js           # server half (mount + auto-apply the patch at boot)
  patch-official.mjs # patch engine (idempotent, seed-guarded) + CLI
cordis.patch.yml     # bundle patch (inserts dsh-session-pin into the roster)
package.json         # dsh.client / dsh.bundle declarations, MIT
```

## Install

```sh
# From this GitHub repo (or a tarball of it)
dsh plugin --profile web add https://github.com/Lstalu/dsh-session-pin

# or from a local tarball
dsh plugin --profile web add ./dsh-session-pin-0.1.0.tgz
```

Then **restart the web app** (the browser client bundle is served at boot; the patch is also applied at boot by the server half).

## Re-applying / verifying the patch

The server half auto-applies the patch on every start. To run it manually:

```sh
node node_modules/dsh-session-pin/lib/patch-official.mjs        # auto-locates the official bundle
node node_modules/dsh-session-pin/lib/patch-official.mjs <path> # or point it explicitly
```

It returns `already patched` when done, `applied` after writing, and **aborts (exit 1, no write)** if the bundle no longer matches the expected rc.7 shape.

## Compatibility & notes

- Tested against DSH **0.1.0-rc.7** (the official workspace browser bundle shape the patch targets).
- If you're on a different DSH version and the auto-patch aborts, the patch needs to be re-based for that bundle — open an issue with your DSH version and the abbreviated `client.js` header.
- Pinning is stored per-session-id in browser localStorage; it is per-account/browser, not synced to the host.

## License

MIT
