/**
 * dsh-session-pin — pin conversations (置顶) to the top of each workspace
 * group in the left workspace list.
 *
 * Web-only client plugin, with one tiny server-side job: at boot it
 * idempotently re-applies the small "official workspace browser" patch so the
 * manage-panel button + pinned-first sort stay live, even after a DSH upgrade
 * re-installs a clean official bundle.
 *
 * The patch (lib/patch-official.mjs) is seed-guarded: if the official bundle
 * changed incompatibly, it ABORTS and logs loudly instead of silently
 * half-patching. All client behavior lives in the browser half (dsh.client →
 * lib/client.js): it exposes a window-scoped pin store
 * (`window.__dspSessionPin`) that the official browser reads, and renders the
 * "管理工作区" manage panel (in `shell.overlay`).
 */
import { applyOfficialPatch, resolveOfficialBundle } from './patch-official.mjs'

export const name = 'dsh-session-pin';
export const inject = [];

export function apply(ctx) {
  // Auto-heal the official-bundle patch on every boot (never fatal).
  try {
    const target = resolveOfficialBundle();
    const result = applyOfficialPatch(target, { logger: ctx.logger ?? console });
    if (result.status === 'failed' && ctx.logger) {
      // Already logged by the patch module.
    }
  } catch (error) {
    (ctx.logger ?? console).error?.('[dsh-session-pin] auto-patch skipped: ' + String(error?.message ?? error));
  }
}
