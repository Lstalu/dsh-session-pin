/**
	* dsh-session-pin — pin conversations (置顶) and AI re-title stale conversations
	* in the left workspace list.
	*
	* 0.2.3 起本插件的职责收缩了一半，因为它的一半能力被官方收编了：
	*  - 置顶（pin / unpin、组内 pin-first 排序、行内置顶按钮）由 workspace
	*    controller 原生提供 —— `IWorkspaces.pinSession/unpinSession`、
	*    `WorkspaceSnapshot.pinnedSessionIds`、官方 bundle 的
	*    `reconcileManualOrder` 已经把 pins 排到每组最前。插件不再往
	*    `@deepseek-ai/dsh-client-ui-workspace/lib/client.js` 里打补丁，也不再
	*    自己维护一份 localStorage pin 集：置顶的唯一真源是 host。
	*  - 插件保留的独有能力：**按内容重新命名**（AI 命名）。
	*
	* 因此服务端半边只剩一件事：把浏览器侧的「AI 命名」请求转成
	* `sessionTitle.refresh()`（跑配置好的 LLM 标题 provider）。
	*
	* 历史包袱已删除：patch-spec.mjs / patch-official.mjs / fixtures / 相关测试。
	* 它们的存在理由（官方 bundle 没给插件扩展点，只能原地改官方 bundle）在
	* 0.2.3 不再成立 —— 官方 bundle 现已 minify 成单行，旧 anchor 全部失效，
	* 而新能力已经以公开 API 的形式给出，改官方文件变成了纯粹的负担。
	*/
export const name = 'dsh-session-pin'
export const inject = ['sessions', 'sessionTitle', 'webServer']

const RETITLE_PATH = '/dsh-session-pin/retitle'

/** Read and JSON-parse a request body (bounded). */
function readBody(req, limit = 64 * 1024) {
		return new Promise((resolve, reject) => {
				let received = 0
				let settled = false
				const chunks = []
				req.on('data', (chunk) => {
						if (settled) return
						received += chunk.length
						if (received > limit) {
								settled = true
								const error = new Error('body too large')
								error.statusCode = 413
								reject(error)
								return
						}
						chunks.push(chunk)
				})
				req.on('end', () => {
						if (settled) return
						settled = true
						const raw = Buffer.concat(chunks).toString('utf8')
						if (!raw) { resolve({}); return }
						try {
								resolve(JSON.parse(raw))
						} catch {
								const error = new Error('invalid JSON')
								error.statusCode = 400
								reject(error)
						}
				})
				req.on('error', (error) => {
						if (settled) return
						settled = true
						reject(error)
				})
		})
}

function json(res, status, body) {
		// 同源 UI 调用即可；不要用 `access-control-allow-origin: *` 给任意站点开口子。
		res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
		res.end(JSON.stringify(body))
}

/**
 * 浏览器跨站 POST 防护。带 Origin 的请求必须与 Host 同源；不带 Origin 的
 * 同机工具/测试（curl、node）放行 —— rc5 的 webserver 认证策略仍是第一道门。
 */
function isSameOrigin(req) {
		const origin = req?.headers?.origin
		if (!origin || origin === 'null') return true
		try {
				return new URL(origin).host === (req.headers.host ?? '')
		} catch {
				return false
		}
}

export function apply(ctx) {
		const log = ctx.logger ?? console

		// rc5 的 webServer.register 只返回 disposer、不自己挂 ctx.effect；不托管会让
		// 插件失效/热重载后路由残留，重载时 duplicate exact route 报错。
		ctx.effect(() => ctx.webServer.register({
				kind: 'exact',
				path: RETITLE_PATH,
				handler: async (req, res) => {
						try {
								if (req.method !== 'POST') { json(res, 405, { ok: false, error: 'POST only' }); return }
								if (!isSameOrigin(req)) { json(res, 403, { ok: false, error: 'cross-origin request rejected' }); return }
								const body = await readBody(req)
								const sessionId = body?.sessionId
								if (typeof sessionId !== 'string' || sessionId.trim() === '') {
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
								const message = String(error?.message ?? error)
								const status = typeof error?.statusCode === 'number' ? error.statusCode : 500
								if (status === 500) log?.error?.('[dsh-session-pin] retitle failed: ' + message)
								try { json(res, status, { ok: false, error: message }) } catch { /* socket gone */ }
						}
				},
		}), 'dsh-session-pin: retitle route')
}
