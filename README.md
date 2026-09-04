# dsh-session-pin

Pin conversations (置顶) to the top of each workspace group in the DeepSeek Harness (DSH) web workspace list, and keep every group ordered by recency.

**English** | [中文](#中文)

A **DSH web plugin + a tiny patch to the official workspace browser**. DSH's workspace/session list exposes no plugin extension point for menu buttons or ordering, so this package ships:

1. A real, packaged **plugin** (`dsh.client` → `lib/client.js`) that:
   - renders a **「管理工作区」 (Manage workspace)** button in the workspace header (left of search/view/add);
   - opens a **manage panel** (in the `shell.overlay` slot) listing all sessions with pin/unpin, **AI rename**, and per-session auto-rename opt-out;
   - exposes a window-scoped store `window.__dspSessionPin` (`pin toggle`, `auto-rename toggle`, per-session opt-out, persist + broadcast);
   - its **server half** (`lib/index.js`) auto-reapplies the tiny patch on every `dsh web` start, and exposes `POST /dsh-session-pin/retitle` so the panel can ask the host to **regenerate a session's title from its content** (DSH `sessionTitle.refresh` → configured LLM).
2. A **small patch** to `@deepseek-ai/dsh-client-ui-workspace/lib/client.js` that:
   - renders the 「管理工作区」 button calling `window.__dspSessionPin.open()`;
   - orders the list **pinned-first, then newest-first** (both pinned and unpinned follow recency, so a freshly-created session appears right below the pinned ones).

### AI re-title (auto + manual)
- The manage panel has a **global switch** (default **off**): when on, sessions with **no new message for over 1 day** are auto re-titled from their content (runs DSH's LLM title provider via `sessionTitle.refresh`).
- Each session row has an **「AI」 button** to re-title it immediately (regardless of age).
- Each session row has an **opt-out toggle**: turn it on to stop that one session from being auto re-titled (even if it passes 1 day).
- "Over 1 day" is measured from the session's **last message time** (`updatedAt`).

> The auto/manual re-title calls the host bridge (`/dsh-session-pin/retitle`) which runs DSH's built-in **content-based** title generation — the name is model-generated from the conversation, matching DSH's own automatic titles. Requires a registered LLM title provider (the shipped `dsh-session-title-*-llm` plugins) and a model to be configured.

> ⚠️ This is a **plugin + patch**, not a pure plugin. The one required patch is version-specific (tested against DSH `0.1.0-rc.7`). If the official bundle changed incompatibly, the auto-patch **aborts loudly and writes nothing** rather than silently corrupting.

---

## 中文

把左侧「工作区」会话列表里的对话**置顶**，并让每个分组都按最近更新排序；还能**按内容给会话重新命名（AI）**。

- 工作区标题右侧出现一个 **⚙ 管理工作区** 按钮；点开面板即可对任意会话置顶/取消置顶、**AI 重命名**、单独停用某会话的自动重命名。
- 排序：置顶会话在顶部，**置顶与非置顶都按最近更新（最新在前）**排序；置顶项自身也随时序更新，新建的会话会出现在置顶区下方。
- **AI 重命名**：面板顶部有一个**全局开关（默认关）**。开启后，**超过 1 天没有新消息**的会话会自动按内容重新命名（复用 DSH 的 LLM 标题生成 `sessionTitle.refresh`）；每个会话行有 **「AI」按钮**随时手动重命名，以及一个**停用开关**（打开后该会话即使超 1 天也不会被自动重命名）。
- “超过 1 天”按**最后一条消息时间**（`updatedAt`）算。
- 置顶/开关/停用状态存 `localStorage`，刷新/重启后保留。
- 插件服务端每次启动会**幂等重放官方补丁**；并提供 `POST /dsh-session-pin/retitle` 桥接，让面板能把“按内容重新命名”的请求交给主机（由你配置的模型生成新标题）。

---

## Permissions & security (权限与风险披露)

This plugin is **high-permission** by design, and DSH STORE classifies it as a `user-reviewed` (per-install confirm) plugin rather than auto-approved:

- **Patches the official DSH bundle** at boot: `lib/patch-official.mjs` reads/writes
  `@deepseek-ai/dsh-client-ui-workspace/lib/client.js` (node `fs`), backs it up
  (`*.bak-session-pin`), and runs `node --check` on the result (node `child_process`).
  It is **seed-guarded** (aborts loudly on version mismatch — never silently corrupts) and
  **idempotent** (skips when already patched). This is the only way to add an ordering/menu
  hook to a workspace list that exposes no plugin extension point.
- **Binds a local HTTP route** `POST /dsh-session-pin/retitle` on the DSH web server (loopback).
  It resolves a session id and calls DSH's `sessionTitle.refresh(session)` — the configured LLM
  title provider — to re-title a conversation from its content. No credentials, no external host,
  no reads outside the DSH install.
- **Browser state** is per-browser `localStorage` only (pins, auto-rename toggle, opt-outs);
  nothing is sent anywhere. The manage panel lives in `shell.overlay`.
- **Failure bounds**: the patch writes nothing on version mismatch; the retitle route returns
  400/404/500 without side effects on bad input; the server half never breaks DSH boot.

> 中文：该插件**包含对官方 bundle 的补丁**（写文件 + 运行 `node --check`），且提供本地 `retitle` 路由调用 LLM 重命名——因此属于**高权限 / 用户逐次确认**类别。补丁带种子校验、版本不符会**安全中止**；浏览器状态仅存于本机 `localStorage`；不访问凭据、不外联。

**Acceptance evidence** (install / config-synthesis / uninstall on a disposable profile) is recorded in [`docs/acceptance.md`](docs/acceptance.md).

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

---

## Contributing / 发版注意事项

Two release-time gotchas that bit this repo before — follow these when tagging a new version:

1. **Never rewrite `package.json` with PowerShell `Set-Content -Encoding utf8`.** On Windows PowerShell that writes a **UTF-8 BOM** (which makes DSH's `JSON.parse` fail at boot and crashes the server) and also **mojibakes** any Chinese text (e.g. `置顶` → `缃嫥《`). Use your editor, or write no-BOM UTF-8 explicitly:

    ```powershell
    [System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding $false))
    ```

    After any write, verify: `node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'))"` and check the content has no BOM (first 3 bytes are not `EF BB BF`).

2. **Pushing over a China-network proxy / `ghfast` mirror.** A `ghfast.top`-style `url.*.insteadOf` rewrite is read-only and *cannot* push; direct `https://github.com` HTTPS git is often connection-reset. Push through the local VPN's HTTP proxy, temporarily disabling the rewrite, then restore it:

    ```powershell
    git config --global --unset url.https://ghfast.top/https://github.com/.insteadof
    git -C . -c http.proxy=http://127.0.0.1:2081 push
    git config --global url."https://ghfast.top/https://github.com/".insteadOf "https://github.com/"
    ```

    (The proxy host/port (`127.0.0.1:2081`) is whatever your VPN client exposes; check it with `Test-NetConnection 127.0.0.1 -Port 2081`.)

Also note: this plugin legitimately patches the official DSH bundle (`node:fs` write + `node:child_process` run `node --check`), so DSH STORE classifies it **high-permission / `user-reviewed`** (per-install confirm), not auto-approved `source-verified`.

---

## License

MIT
