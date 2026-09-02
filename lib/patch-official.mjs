#!/usr/bin/env node
// lib/patch-official.mjs
// Re-applies the dsh-session-pin "tiny patch" to the official workspace browser
// bundle (@deepseek-ai/dsh-client-ui-workspace/lib/client.js).
//
// - Idempotent: returns {status:'already'} if already patched (marker present).
// - Safe: if a seed string is missing (bundle version changed), it throws and
//   writes NOTHING, so an incompatible upgrade is never silently half-patched.
//
// Usable two ways:
//   1. import { resolveOfficialBundle, applyOfficialPatch } from ...  (from a cordis apply)
//   2. `node lib/patch-official.mjs [path-to-official-client.js]`  (CLI)
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Resolve the official workspace client bundle path. Portable: searches DSH_HOME
 * / ~/.dsh / profile node_modules and falls back to Node resolution, so it does
 * not depend on a machine-specific install path.
 */
export function resolveOfficialBundle() {
  const candidates = []
  const add = (p) => { if (p) candidates.push(p) }

  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.trim().length > 0 ? process.env.DSH_HOME.trim() : null
  const home = homedir()
  // Search roots: the DSH vendor install and profile node_modules, under DSH_HOME and ~/.dsh.
  const roots = [
    dshHome ? join(dshHome, '..', 'resources', 'vendor', 'dsh') : null,
    dshHome ? join(dshHome, 'resources', 'vendor', 'dsh') : null,
    dshHome ? dshHome : null,
    join(home, '.dsh'),
    join(home, '.dsh', 'profiles'),
    dirname(home),
  ]
  for (const root of roots) {
    if (!root) continue
    add(join(root, 'node_modules', '@deepseek-ai', 'dsh-client-ui-workspace', 'lib', 'client.js'))
    add(join(root, 'profiles', 'node_modules', '@deepseek-ai', 'dsh-client-ui-workspace', 'lib', 'client.js'))
  }
  for (const p of candidates) if (existsSync(p)) return p

  // Node resolution from here, then from several resolver bases.
  const resolvers = [createRequire(import.meta.url), createRequire(join(dshHome ?? home, 'package.json'))]
  for (const req of resolvers) {
    try {
      const entry = req.resolve('@deepseek-ai/dsh-client-ui-workspace/package.json')
      return fileURLToPath(entry).replace(/package\.json$/, 'lib/client.js')
    } catch (e) { /* try next */ }
  }
  try {
    const pkgUrl = import.meta.resolve('@deepseek-ai/dsh-client-ui-workspace/package.json')
    return fileURLToPath(pkgUrl).replace(/package\.json$/, 'lib/client.js')
  } catch (e) { /* fall through */ }

  throw new Error('could not locate @deepseek-ai/dsh-client-ui-workspace/lib/client.js — pass the path, or set DSH_HOME / install in a searchable location')
}

const pairs = [
  // 1. pinFirstSessions helper (insert before the SessionNodeItem JSDoc).
  [
    `/**\n\t\t* One top-level 34px session row: status dot (pending user interaction outranks`,
    `/** Reorder a session list so pinned sessions sit at the top; both pinned and the rest are newest-first. */\n\t\tfunction pinFirstSessions(sessions, pinnedSet) {\n\t\t\tif (pinnedSet.size === 0) return sessions;\n\t\t\tconst pinned = [];\n\t\t\tconst rest = [];\n\t\t\tfor (const s of sessions) (pinnedSet.has(s.id) ? pinned : rest).push(s);\n\t\t\tconst byRecency = (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);\n\t\t\tpinned.sort(byRecency);\n\t\t\trest.sort(byRecency);\n\t\t\treturn [...pinned, ...rest];\n\t\t}\n\t\t/**\n\t\t* One top-level 34px session row: status dot (pending user interaction outranks`,
  ],
  // 2. SessionTree signature (add pinnedSessionIds).
  [
    `function SessionTree({ useSessions, startSession, open, forkSession, workspaces, archivedSessionIds, onRenameRequest, onDeleteRequest, onSessionRename, onSessionArchive, insertWorkspaceBefore, insertSessionBefore, orderBy, groupExpansion, setGroupExpanded, sessionOrderByAccount, sessionUpdatedAtByAccount, syncSessionOrderAccount, setSessionOrder, t }) {`,
    `function SessionTree({ useSessions, startSession, open, forkSession, workspaces, archivedSessionIds, onRenameRequest, onDeleteRequest, onSessionRename, onSessionArchive, insertWorkspaceBefore, insertSessionBefore, orderBy, groupExpansion, setGroupExpanded, sessionOrderByAccount, sessionUpdatedAtByAccount, syncSessionOrderAccount, setSessionOrder, pinnedSessionIds = [], t }) {`,
  ],
  // 3. SessionTree pinnedSet (after currentGroup line).
  [
    `const currentGroup = current === void 0 ? void 0 : workspaces.find((w) => w.sessionIds.includes(current))?.workspaceId ?? "";`,
    `const currentGroup = current === void 0 ? void 0 : workspaces.find((w) => w.sessionIds.includes(current))?.workspaceId ?? "";\n\t\t\tconst pinnedSet = (0, react.useMemo)(() => new Set(pinnedSessionIds), [pinnedSessionIds]);`,
  ],
  // 4. SessionTree groups memo: pin-first + pinnedSet dependency.
  [
    `}), [\n\t\t\t\tlist,\n\t\t\t\torderedWorkspaces,\n\t\t\t\tarchivedSessionIds,\n\t\t\t\texpandedGroups,\n\t\t\t\tsessionOrderByAccount\n\t\t\t]);\n\t\t\tconst now = Date.now();`,
    `}).map((group) => ({ ...group, sessions: pinFirstSessions(group.sessions, pinnedSet) })), [\n\t\t\t\tlist,\n\t\t\t\torderedWorkspaces,\n\t\t\t\tarchivedSessionIds,\n\t\t\t\texpandedGroups,\n\t\t\t\tsessionOrderByAccount,\n\t\t\t\tpinnedSet\n\t\t\t]);\n\t\t\tconst now = Date.now();`,
  ],
  // 5. FlatList signature (add pinnedSessionIds).
  [
    `function FlatList({ useSessions, open, forkSession, onSessionRename, onSessionArchive, archivedSessionIds, orderBy, sessionOrderByAccount, sessionUpdatedAtByAccount, syncSessionOrderAccount, setSessionOrder, t }) {`,
    `function FlatList({ useSessions, open, forkSession, onSessionRename, onSessionArchive, archivedSessionIds, orderBy, sessionOrderByAccount, sessionUpdatedAtByAccount, syncSessionOrderAccount, setSessionOrder, pinnedSessionIds = [], t }) {`,
  ],
  // 5b. FlatList pinnedSet (after `const list`, before `const baseRows`).
  [
    `const list = useSessions((s) => s);\n\t\t\tconst baseRows = `,
    `const list = useSessions((s) => s);\n\t\t\tconst pinnedSet = (0, react.useMemo)(() => new Set(pinnedSessionIds), [pinnedSessionIds]);\n\t\t\tconst baseRows = `,
  ],
  // 6. FlatList rows memo: pin-first + pinnedSet dependency.
  [
    `return reconciledSessionOrder(sessionIds, sessionOrderByAccount[FLAT_SESSION_ORDER_KEY]).flatMap((id) => {\n\t\t\t\t\tconst row = byId.get(id);\n\t\t\t\t\treturn row === void 0 ? [] : [row];\n\t\t\t\t});\n\t\t\t}, [\n\t\t\t\tbaseRows,\n\t\t\t\tsessionOrderByAccount,\n\t\t\t\tsessionIds\n\t\t\t]);`,
    `return pinFirstSessions(reconciledSessionOrder(sessionIds, sessionOrderByAccount[FLAT_SESSION_ORDER_KEY]).flatMap((id) => {\n\t\t\t\t\tconst row = byId.get(id);\n\t\t\t\t\treturn row === void 0 ? [] : [row];\n\t\t\t\t}), pinnedSet);\n\t\t\t}, [\n\t\t\t\tbaseRows,\n\t\t\t\tsessionOrderByAccount,\n\t\t\t\tsessionIds,\n\t\t\t\tpinnedSet\n\t\t\t]);`,
  ],
  // 7. WorkspaceBrowser: reactive pinned read (after sessionUpdatedAtByAccount).
  [
    `const sessionUpdatedAtByAccount = useStore((s) => s.sessionUpdatedAtByAccount);`,
    `const sessionUpdatedAtByAccount = useStore((s) => s.sessionUpdatedAtByAccount);\n\t\t\t// Pinned session ids come from the dsh-session-pin plugin (localStorage-backed\n\t\t\t// window bus). Absent the plugin, degrade to an empty list.\n\t\t\tconst [pinnedSessionIds, setPinnedSessionIds] = (0, react.useState)(() => window.__dspSessionPin?.get?.() ?? []);\n\t\t\t(0, react.useEffect)(() => {\n\t\t\t\tconst read = () => setPinnedSessionIds(window.__dspSessionPin?.get?.() ?? []);\n\t\t\t\tconst off = window.__dspSessionPin?.subscribe?.(read);\n\t\t\t\twindow.addEventListener("dsp:session-pin", read);\n\t\t\t\treturn () => { if (off) off(); window.removeEventListener("dsp:session-pin", read); };\n\t\t\t}, []);`,
  ],
  // 8a. FlatList prop: pass pinnedSessionIds.
  [
    `syncSessionOrderAccount: actions.syncSessionOrderAccount,\n\t\t\t\t\t\t\tsetSessionOrder: actions.setSessionOrder,\n\t\t\t\t\t\t\tt\n\t\t\t\t\t\t}) : (0, react_jsx_runtime.jsx)(SessionTree, {`,
    `syncSessionOrderAccount: actions.syncSessionOrderAccount,\n\t\t\t\t\t\t\tsetSessionOrder: actions.setSessionOrder,\n\t\t\t\t\t\t\tpinnedSessionIds,\n\t\t\t\t\t\t\tt\n\t\t\t\t\t\t}) : (0, react_jsx_runtime.jsx)(SessionTree, {`,
  ],
  // 8b. SessionTree prop: pass pinnedSessionIds.
  [
    `syncSessionOrderAccount: actions.syncSessionOrderAccount,\n\t\t\t\t\t\t\tsetSessionOrder: actions.setSessionOrder,\n\t\t\t\t\t\t\tarchivedSessionIds,`,
    `syncSessionOrderAccount: actions.syncSessionOrderAccount,\n\t\t\t\t\t\t\tsetSessionOrder: actions.setSessionOrder,\n\t\t\t\t\t\t\tpinnedSessionIds,\n\t\t\t\t\t\t\tarchivedSessionIds,`,
  ],
  // 9. Manage-workspace button: insert right after the "工作区" title, before the search slot.
  [
    `wide && (0, react_jsx_runtime.jsx)("div", {\n\t\t\t\t\t\t\t\tclassName: clsx(WorkspaceBrowser_module_css_default.searchSlot, searchExpanded && WorkspaceBrowser_module_css_default.searchSlotExpanded),`,
    `wide && !searchExpanded && (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {\n\t\t\t\t\t\t\t\tlabel: t("menu.manage"),\n\t\t\t\t\t\t\t\tside: "bottom",\n\t\t\t\t\t\t\t\tdelayMs: 500,\n\t\t\t\t\t\t\t\tchildren: (0, react_jsx_runtime.jsx)("button", {\n\t\t\t\t\t\t\t\t\ttype: "button",\n\t\t\t\t\t\t\t\t\tclassName: WorkspaceBrowser_module_css_default.iconButton,\n\t\t\t\t\t\t\t\t\t"aria-label": t("menu.manage"),\n\t\t\t\t\t\t\t\t\tonClick: () => {\n\t\t\t\t\t\t\t\t\t\twindow.__dspSessionPin?.open?.();\n\t\t\t\t\t\t\t\t\t},\n\t\t\t\t\t\t\t\t\tchildren: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSettingsOutline16, { size: 16 })\n\t\t\t\t\t\t\t\t})\n\t\t\t\t\t\t\t}),\n\t\t\t\t\t\t\twide && (0, react_jsx_runtime.jsx)("div", {\n\t\t\t\t\t\t\t\tclassName: clsx(WorkspaceBrowser_module_css_default.searchSlot, searchExpanded && WorkspaceBrowser_module_css_default.searchSlotExpanded),`,
  ],
  // 10. Locale zh menu.manage.
  [
    `"menu.addWorkspace": "添加工作区…",`,
    `"menu.addWorkspace": "添加工作区…",\n\t\t\t"menu.manage": "管理工作区",`,
  ],
  // 11. Locale en menu.manage.
  [
    `"menu.addWorkspace": "Add workspace…",`,
    `"menu.addWorkspace": "Add workspace…",\n\t\t\t"menu.manage": "Manage workspace",`,
  ],
]

/**
 * Apply the patch to `target` (the official workspace client.js path).
 * @param {string} [target] - bundle path; defaults to resolveOfficialBundle().
 * @param {{logger?: {info?:Function, warn?:Function, error?:Function}}} [opts]
 * @returns {{status:'applied'|'already'|'failed', target:string, message:string}}
 */
export function applyOfficialPatch(target, opts = {}) {
  const log = opts.logger ?? console
  const path_ = target ?? resolveOfficialBundle()
  if (!existsSync(path_)) {
    const msg = `target not found: ${path_}`
    log.error?.('[dsh-session-pin] ' + msg)
    return { status: 'failed', target: path_, message: msg }
  }
  let src
  try { src = readFileSync(path_, 'utf8') }
  catch (e) { const msg = `read failed: ${e?.message ?? e}`; log.error?.('[dsh-session-pin] ' + msg); return { status: 'failed', target: path_, message: msg } }
  if (src.includes('function pinFirstSessions')) {
    return { status: 'already', target: path_, message: 'already patched' }
  }
  let next = src
  for (const [oldS, newS] of pairs) {
    if (next.indexOf(oldS) === -1) {
      const msg = `seed not found (bundle may have changed): ${oldS.slice(0, 90)}...`
      log.error?.('[dsh-session-pin] PATCH ABORTED — ' + msg)
      return { status: 'failed', target: path_, message: msg }
    }
    next = next.split(oldS).join(newS)
  }
  const backup = path_ + '.bak-session-pin'
  if (!existsSync(backup)) { try { copyFileSync(path_, backup) } catch (e) { /* best effort */ } }
  try { writeFileSync(path_, next, 'utf8') } catch (e) { const msg = `write failed: ${e?.message ?? e}`; log.error?.('[dsh-session-pin] ' + msg); return { status: 'failed', target: path_, message: msg } }
  try { execFileSync('node', ['--check', path_], { stdio: 'ignore' }) }
  catch { try { copyFileSync(backup, path_) } catch (e) { /* ignore */ } const msg = 'patched output failed syntax check — restored backup'; log.error?.('[dsh-session-pin] ' + msg); return { status: 'failed', target: path_, message: msg } }
  log.info?.('[dsh-session-pin] applied official-bundle patch to ' + path_)
  return { status: 'applied', target: path_, message: 'applied' }
}

// CLI entry (`node lib/patch-official.mjs [path]`).
const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  const target = process.argv[2]
  const result = applyOfficialPatch(target)
  if (result.status === 'already') console.log('already patched — nothing to do.')
  else if (result.status === 'applied') console.log('patch applied to ' + result.target)
  else { console.error('patch failed: ' + result.message); process.exit(1) }
}
