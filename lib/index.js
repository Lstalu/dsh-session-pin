/**
 * dsh-session-pin — pin conversations (置顶) and AI re-title stale conversations
 * in the left workspace list.
 *
 * Server half (runs in the host process):
 *  - idempotently re-applies the tiny official workspace-browser patch at boot;
 *  - exposes `POST /dsh-session-pin/retitle` so the browser half can ask the
 *    host to regenerate a session's title from its content (DSH's
 *    `sessionTitle.refresh`, which runs the configured LLM title provider).
 *
 * All client behavior lives in the browser half (dsh.client → lib/client.js).
 */
import { applyOfficialPatch, resolveOfficialBundle } from './patch-official.mjs'

export const name = 'dsh-session-pin'
export const inject = ['sessions', 'sessionTitle', 'webServer']

const RETITLE_PATH = '/dsh-session-pin/retitle'

/** Read and JSON-parse a request body (bounded). */
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let received = 0
    const chunks = []
    req.on('data', (chunk) => {
      received += chunk.length
      if (received > limit) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) { resolve({}); return }
      try { resolve(JSON.parse(raw)) } catch { reject(new Error('invalid JSON')) }
    })
    req.on('error', reject)
  })
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(JSON.stringify(body))
}

export function apply(ctx) {
  const log = ctx.logger ?? console

  // 1. Auto-heal the official bundle patch (never fatal).
  try {
    const target = resolveOfficialBundle()
    applyOfficialPatch(target, { logger: log })
  } catch (error) {
    log.error?.('[dsh-session-pin] auto-patch skipped: ' + String(error?.message ?? error))
  }

  // 2. Client -> host bridge: regenerate a session's title from its content.
  ctx.webServer.register({
    kind: 'exact',
    path: RETITLE_PATH,
    handler: async (req, res) => {
      try {
        const body = await readBody(req)
        const sessionId = body?.sessionId
        if (typeof sessionId !== 'string' || sessionId === '') {
          json(res, 400, { ok: false, error: 'missing sessionId' })
          return
        }
        const session = ctx.sessions.get(sessionId)
        if (!session) {
          json(res, 404, { ok: false, error: 'session not found' })
          return
        }
        const snapshot = await ctx.sessionTitle.refresh(session)
        json(res, 200, { ok: true, title: snapshot?.title ?? null })
      } catch (error) {
        json(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  })
}
