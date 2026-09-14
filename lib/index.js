/**
	* dsh-session-pin — pin conversations (置顶) and AI re-title stale conversations
	* in the left workspace list.
	*
	* Server half (runs in the host process):
	*  - idempotently re-applies the official workspace-browser patch at boot, and
	*    reports per-feature status so a silent break becomes a visible one;
	*  - exposes `POST /dsh-session-pin/retitle` so the browser half can ask the
	*    host to regenerate a session's title from its content (DSH's
	*    `sessionTitle.refresh`, which runs the configured LLM title provider).
	*
	* All client behavior lives in the browser half (dsh.client → lib/client.js).
	* The patch itself is declared in lib/patch-spec.mjs (grouped, multi-version,
	* fixture-tested) and driven by lib/patch-official.mjs.
	*/
import { applyOfficialPatch, formatReport } from './patch-official.mjs'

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

/**
	* Re-apply the official-bundle patch and say what actually happened.
	*
	* Deliberately loud about the failure mode that used to be silent: when the
	* official workspace bundle is a shape this spec does not know (a DSH upgrade),
	* the gear button AND the pinned-first ordering are both missing from the UI,
	* and the only evidence used to be "the button is gone on someone else's
	* machine". Now the host log states it, per feature, at boot.
	*
	* @returns {ReturnType<typeof applyOfficialPatch>}
	*/
export function ensureOfficialPatch(log) {
		let result
		try {
				result = applyOfficialPatch(undefined, { logger: log })
		} catch (error) {
				log?.error?.('[dsh-session-pin] auto-patch skipped: ' + String(error?.message ?? error))
				return { state: 'failed', groups: [], message: String(error?.message ?? error) }
		}

		for (const line of formatReport(result).split('\n')) {
				if (/patch (failed|partial)|FAIL /.test(line)) log?.error?.(line)
				else log?.info?.(line)
		}

		if (result.state === 'partial') {
				log?.error?.('[dsh-session-pin] some features are NOT active — run `node lib/patch-official.mjs --audit` for per-anchor detail')
		}
		if (result.state === 'failed') {
				log?.error?.(
						'[dsh-session-pin] the plugin loaded, but the official workspace-bundle patch did not apply: ' +
								'the gear button and pinned-first ordering will be missing. Rebase lib/patch-spec.mjs for this DSH release ' +
								'(see README → Compatibility), then restart `dsh web`.',
				)
		}
		return result
}

export function apply(ctx) {
		const log = ctx.logger ?? console

		// 1. Auto-heal the official bundle patch (never fatal).
		ensureOfficialPatch(log)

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
