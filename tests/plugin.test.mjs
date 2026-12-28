import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import assert from 'node:assert/strict'

/**
 * dsh-session-pin 0.3.0 — 双边契约测试（DSH 0.3.0-rc.5）
 *
 * 覆盖两件事，正好对应适配后的两个半边：
 *  1. 浏览器半边（lib/client.js）：注册到 rc5 真实存在的两个 slot，置顶
 *     **只** 读 host 快照 `pinnedSessionIds`、**只** 调 `workspaces.pinSession/
 *     unpinSession`；effect disposer 能清掉两个定时器；rail（wide=false）
 *     首帧不含文字标签。
 *  2. 服务端半边（lib/index.js）：`POST /dsh-session-pin/retitle` 转成
 *     `sessionTitle.refresh`；参数校验、同源防护、错误状态码、以及
 *     `ctx.effect(() => webServer.register(...))` 生命周期托管。
 *
 * 注意：rc5 的 `webServer.register()` 只返回 disposer、不自己挂 ctx.effect，
 * 所以这里的 host stub 会像真实 rc5 一样对重复路由抛错，并且只有通过
 * `ctx.effect` 注册的路由才会在 dispose 时被移除。
 *
 * 运行：node tests/plugin.test.mjs
 */

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

let checks = 0
async function ok(label, fn) {
		try {
				await fn()
		} catch (error) {
				console.error(`  FAIL ${label}`)
				throw error
		}
		checks += 1
		console.log(`  ok  ${label}`)
}

/* --------------------------------------------------------- react stub */

function makeReact() {
		const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children })
		const useState = (init) => {
				const value = typeof init === 'function' ? init() : init
				return [value, () => {}]
		}
		const useEffect = () => {}
		const useMemo = (fn) => fn()
		const useSyncExternalStore = (_sub, getSnapshot) => getSnapshot()
		return { createElement, useState, useEffect, useMemo, useSyncExternalStore }
}

/** 载入 lib/client.js 并返回它的 exports；顺带记录注册用的 ctx。 */
function loadClient() {
		const file = join(root, 'lib', 'client.js')
		let factory = null
		globalThis.window = globalThis
		globalThis.__ModuleLoader__ = { load: (entry) => { factory = entry.factory } }
		globalThis.document = {
				head: { querySelector: () => null, appendChild: () => {} },
				createElement: () => ({ setAttribute() {}, textContent: '', parentNode: null }),
		}
		const store = new Map()
		globalThis.localStorage = {
				getItem: (k) => store.get(k) ?? null,
				setItem: (k, v) => { store.set(k, String(v)) },
		}
		globalThis.CustomEvent = class { constructor(type) { this.type = type } }
		globalThis.fetch = () => Promise.resolve({ json: () => Promise.resolve({ ok: true }) })

		// 官方 loader 的 file 是 `window.__ModuleLoader__.load({...})`，直接求值即可。
		new Function('window', readFileSync(file, 'utf8'))(globalThis)
		assert.ok(factory !== null, 'client half never called __ModuleLoader__.load')
		const react = makeReact()
		return factory((id) => (id === 'react' ? react : {}))
}

/* ---------------------------------------------------- fake host ctx */

function makeCtx() {
		const calls = { pin: [], unpin: [], retitle: [] }
		const effects = []
		const slots = {
				registered: [],
				inject(name, cb) { this.registered.push({ kind: 'inject', name }); return cb() },
				register(options, component) {
						this.registered.push({ kind: 'register', name: options.name, id: options.id, component, options })
						return () => {}
				},
		}
		const workspaceSnapshot = {
				items: [{ workspaceId: 'w1', title: 'proj', sessionIds: ['s1', 's2'] }],
				pinnedSessionIds: ['s2'],
				archivedSessionIds: [],
				state: 'idle',
				phase: 'ready',
				error: null,
		}
		const sessionSnapshot = {
				ids: ['s1', 's2', 's3'],
				byId: {
						s1: { id: 's1', displayTitle: 'first', blank: false, running: false, updatedAt: 1 },
						s2: { id: 's2', displayTitle: 'second', blank: false, running: false, updatedAt: 2 },
						s3: { id: 's3', displayTitle: 'blank-ish', blank: true, running: false, updatedAt: 3 },
				},
				phase: 'ready',
				projectionsBySession: {},
		}
		const source = (snapshot) => ({ getSnapshot: () => snapshot, subscribe: () => () => {} })
		const ctx = {
				logger: { info() {}, error() {} },
				sessions: { list: source(sessionSnapshot) },
				workspaces: {
						list: source(workspaceSnapshot),
						pinSession: (id) => { calls.pin.push(id); return Promise.resolve() },
						unpinSession: (id) => { calls.unpin.push(id); return Promise.resolve() },
				},
				slots,
				effect(fn, label) {
						const dispose = fn()
						assert.equal(typeof dispose, 'function', `ctx.effect(${label}) 必须返回 disposer`)
						effects.push({ label, dispose })
						return () => dispose()
				},
		}
		return { ctx, calls, slots, effects }
}

/* --------------------------------------------------------- timer stub */

function stubTimers() {
		const saved = {
				setInterval: globalThis.setInterval,
				clearInterval: globalThis.clearInterval,
				setTimeout: globalThis.setTimeout,
				clearTimeout: globalThis.clearTimeout,
		}
		const log = { intervals: [], timeouts: [] }
		globalThis.setInterval = (fn, ms) => {
				const timer = { kind: 'interval', fn, ms, cleared: false }
				log.intervals.push(timer)
				return timer
		}
		globalThis.setTimeout = (fn, ms) => {
				const timer = { kind: 'timeout', fn, ms, cleared: false }
				log.timeouts.push(timer)
				return timer
		}
		globalThis.clearInterval = (timer) => { if (timer) timer.cleared = true }
		globalThis.clearTimeout = (timer) => { if (timer) timer.cleared = true }
		return {
				log,
				restore() {
						Object.assign(globalThis, saved)
				},
		}
}

/* ------------------------------------------------------------ client */

console.log('client half (lib/client.js)')
const client = loadClient()

await ok('exports apply 与 inject', () => {
		assert.equal(typeof client.apply, 'function')
		assert.deepEqual(client.inject, ['slots', 'sessions', 'workspaces'])
})

const { ctx, calls, slots, effects } = makeCtx()
const timers = stubTimers()
client.apply(ctx)

await ok('注册到 sidebar.footer.action 与 shell.overlay（经 slots.inject）', () => {
		const injectNames = slots.registered.filter((r) => r.kind === 'inject').map((r) => r.name)
		assert.deepEqual(injectNames, ['sidebar.footer.action', 'shell.overlay'])
		const registers = slots.registered.filter((r) => r.kind === 'register')
		const names = registers.map((r) => r.name).sort()
		assert.deepEqual(names, ['shell.overlay', 'sidebar.footer.action'])
		// rc5 的 register 只认 name/id/order/locale/inject/store/priority —— 不再传 registrant。
		for (const r of registers) {
				assert.ok(r.id, `${r.name} 缺 id`)
				assert.equal('registrant' in r.options, false, `${r.name} 仍在传 registrant（rc5 由 fiber name 自动盖章）`)
		}
		const footer = registers.find((r) => r.name === 'sidebar.footer.action')
		assert.equal(typeof footer.component, 'function', 'footer 组件必须是函数组件')
		assert.ok(footer.options.id.length > 0)
})

await ok('sidebar.footer.action 的 rail 态（wide=false）首帧不渲染文字标签', () => {
		const footer = slots.registered.find((r) => r.kind === 'register' && r.name === 'sidebar.footer.action')
		const defs = footer.component({ wide: false })
		assert.equal(defs.type, 'button')
		const railChildren = defs.children.filter((child) => child !== null && child !== undefined && child !== false)
		assert.equal(railChildren.length, 1, 'rail 态只应有星标，不带文字 span')
		assert.equal(defs.children[0].type, 'span')
		const wide = footer.component({ wide: true })
		const wideChildren = wide.children.filter((child) => child !== null && child !== undefined && child !== false)
		assert.equal(wideChildren.length, 2, 'wide 态应有星标 + 文字 span')
		assert.equal(wideChildren[1].children[0], '管理工作区')
})

await ok('ctx.effect 两个 disposer：样式与自动命名调度器（两个定时器都能清）', () => {
		assert.equal(effects.length, 2, `client.apply 应注册 2 个 effect，实际 ${effects.length}`)
		assert.equal(timers.log.intervals.length, 1, '调度器应注册 1 个 setInterval')
		assert.equal(timers.log.timeouts.length, 1, '调度器应注册 1 个 15s 首跑 setTimeout')
		assert.equal(timers.log.intervals[0].ms, 5 * 60 * 1000)
		assert.equal(timers.log.timeouts[0].ms, 15000)
		assert.equal(timers.log.intervals[0].cleared, false)
		assert.equal(timers.log.timeouts[0].cleared, false)
		for (const effect of effects) effect.dispose()
		assert.equal(timers.log.intervals[0].cleared, true, 'dispose 后 setInterval 未清')
		assert.equal(timers.log.timeouts[0].cleared, true, 'dispose 后首跑 setTimeout 未清（禁用插件 15 秒后仍会发 retitle）')
		// 已 dispose 的调度器 run 不应再触发 fetch
		const before = timers.log.timeouts[0].fn
		before()
})

await ok('不再往 localStorage 写 pin 集', () => {
		const prefs = globalThis.__dspSessionPin
		assert.ok(prefs, 'window.__dspSessionPin 未暴露')
		assert.deepEqual(Object.keys(prefs).sort(), [
				'close', 'getAuto', 'getOptedOut', 'isOpen', 'open',
				'setAuto', 'setOptedOut', 'subscribe',
		])
		assert.equal(localStorage.getItem('dsp-session-pin:ids'), null)
})

await ok('管理面板的置顶状态来自 host 快照', () => {
		const panel = slots.registered.find((r) => r.kind === 'register' && r.name === 'shell.overlay')
		const injected = panel.options.inject()
		assert.equal(injected.ctx, ctx)
		globalThis.__dspSessionPin.open()
		const tree = panel.component({ ctx: injected.ctx })
		// 树顶是容器 div；行在 .dsp-body 的 children 里
		const body = tree.children.find((c) => c && c.props && c.props.className === 'dsp-body')
		const rows = body.children[0]
		assert.equal(rows.length, 2, '应过滤掉 blank 行（s3）')
		// s2 在 host pin 集里 → 排第一，且星标为实心
		const first = rows[0]
		assert.equal(first.props.key, 's2')
		const pinBtn = first.children.find((c) => c && c.props && String(c.props.className).includes('dsp-pin'))
		assert.ok(String(pinBtn.props.className).includes('on'), 's2 的置顶按钮应为选中态')
		assert.deepEqual(pinBtn.children, ['\u2605'])
		globalThis.__dspSessionPin.close()
})

await ok('点击置顶调用 ctx.workspaces.pinSession / unpinSession', () => {
		const panel = slots.registered.find((r) => r.kind === 'register' && r.name === 'shell.overlay')
		globalThis.__dspSessionPin.open()
		const tree = panel.component({ ctx: ctx })
		const body = tree.children.find((c) => c && c.props && c.props.className === 'dsp-body')
		const rows = body.children[0]
		const unpinRow = rows.find((r) => r.props.key === 's2')
		const unpinBtn = unpinRow.children.find((c) => c && c.props && String(c.props.className).includes('dsp-pin'))
		unpinBtn.props.onClick()
		assert.deepEqual(calls.unpin, ['s2'])
		assert.deepEqual(calls.pin, [])
		// s1 未置顶 → 点一下应当 pin（未置顶时 className 只有 dsp-ibtn，故按 title 取）
		const s1Row = rows.find((r) => r.props.key === 's1')
		const pinBtn = s1Row.children.find((c) => c && c.props && c.props.title === '置顶')
		assert.deepEqual(pinBtn.children, ['\u2606'])
		pinBtn.props.onClick()
		assert.deepEqual(calls.pin, ['s1'])
		globalThis.__dspSessionPin.close()
})

/* ------------------------------------------------------------ server */

timers.restore()
console.log('server half (lib/index.js)')
const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)

await ok('exports name / inject', () => {
		assert.equal(host.name, 'dsh-session-pin')
		assert.deepEqual(host.inject, ['sessions', 'sessionTitle', 'webServer'])
})

const ROUTE_KEY = 'exact /dsh-session-pin/retitle'

function makeHost({ session = { id: 'sX' }, refresh = async () => ({ title: 'new title' }) } = {}) {
		const routes = new Map()
		const disposers = []
		const effects = []
		const logs = []
		const ctx = {
				logger: { info() {}, error: (...args) => logs.push(args.map(String).join(' ')) },
				sessions: { get: (id) => (session && session.id === id ? session : undefined) },
				sessionTitle: { refresh: (s) => refresh(s) },
				webServer: {
						register(route) {
								const key = `${route.kind} ${route.path}`
								// rc5 的真实行为：重复 (kind, path) 直接抛错。
								if (routes.has(key)) throw new Error(`webserver: duplicate exact route "${route.path}"`)
								routes.set(key, route)
								return () => { routes.delete(key) }
						},
				},
				effect(fn, label) {
						const dispose = fn()
						assert.equal(typeof dispose, 'function', `ctx.effect(${label}) 必须返回 disposer`)
						effects.push({ label, dispose })
						disposers.push(dispose)
						return () => dispose()
				},
		}
		return {
				ctx, routes, effects, logs,
				route: () => routes.get(ROUTE_KEY),
				disposeAll() { while (disposers.length > 0) disposers.pop()() },
		}
}

function fakeRes() {
		const res = { status: null, body: null, headers: null, ended: false }
		res.writeHead = (status, headers) => { res.status = status; res.headers = headers }
		res.end = (payload) => { res.ended = true; res.body = JSON.parse(payload) }
		return res
}

function fakeReq(body, { method = 'POST', headers = {}, chunks } = {}) {
		const req = { method, headers, destroyed: false }
		const handlers = {}
		req.on = (event, cb) => { (handlers[event] ||= []).push(cb); return req }
		req.destroy = () => { req.destroyed = true }
		queueMicrotask(() => {
				const emit = (event, ...args) => { for (const cb of handlers[event] ?? []) cb(...args) }
				if (chunks !== undefined) {
						for (const chunk of chunks) emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
						emit('end')
				} else if (body !== undefined) {
						emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
						emit('end')
				} else {
						emit('end')
				}
		})
		return req
}

async function call(h, req) {
		const res = fakeRes()
		await h.route().handler(req, res)
		return res
}

await ok('route 绑定到 /dsh-session-pin/retitle（exact）且经 ctx.effect 托管', () => {
		const h = makeHost()
		host.apply(h.ctx)
		const r = h.route()
		assert.equal(r.kind, 'exact')
		assert.equal(r.path, '/dsh-session-pin/retitle')
		assert.equal(h.effects.length, 1, '路由必须在 ctx.effect 里注册')
		assert.match(h.effects[0].label, /route/)
		// dispose 后路由必须真的被移除；再 apply 一次不能 duplicate。
		h.disposeAll()
		assert.equal(h.route(), undefined, 'dispose 后路由仍残留在 webServer 中')
		host.apply(h.ctx)
		assert.ok(h.route(), '二次 apply 拿不到路由（dispose 未清干净会导致 duplicate）')
		h.disposeAll()
		assert.equal(h.route(), undefined)
})

await ok('缺失 sessionId → 400', async () => {
		const h = makeHost()
		host.apply(h.ctx)
		const res = await call(h, fakeReq({}))
		assert.equal(res.status, 400)
		assert.equal(res.body.ok, false)
		assert.equal(res.body.error, 'missing sessionId')
		h.disposeAll()
})

await ok('sessionId 为空白 / 非字符串 → 400', async () => {
		const h = makeHost()
		host.apply(h.ctx)
		for (const bad of [{ sessionId: '   ' }, { sessionId: 42 }, { sessionId: null }, { sessionId: '' }]) {
				const res = await call(h, fakeReq(bad))
				assert.equal(res.status, 400, JSON.stringify(bad))
				assert.equal(res.body.error, 'missing sessionId')
		}
		h.disposeAll()
})

await ok('会话不存在 → 404', async () => {
		const h = makeHost()
		host.apply(h.ctx)
		const res = await call(h, fakeReq({ sessionId: 'nope' }))
		assert.equal(res.status, 404)
		assert.equal(res.body.error, 'session not found')
		h.disposeAll()
})

await ok('正常路径 → refresh 结果回传，且响应不开放 wildcard CORS', async () => {
		let refreshed = null
		const h = makeHost({ refresh: async (s) => { refreshed = s; return { title: 'new title' } } })
		host.apply(h.ctx)
		const res = await call(h, fakeReq({ sessionId: 'sX' }))
		assert.equal(res.status, 200)
		assert.deepEqual(res.body, { ok: true, title: 'new title' })
		assert.equal(refreshed.id, 'sX', 'refresh 收到的不是请求里的会话对象')
		assert.equal(res.headers['access-control-allow-origin'], undefined)
		assert.equal(res.headers['content-type'], 'application/json')
		assert.equal(res.headers['cache-control'], 'no-store')
		h.disposeAll()
})

await ok('refresh 结果无 title → 200 title: null', async () => {
		const h = makeHost({ refresh: async () => undefined })
		host.apply(h.ctx)
		const res = await call(h, fakeReq({ sessionId: 'sX' }))
		assert.equal(res.status, 200)
		assert.deepEqual(res.body, { ok: true, title: null })
		h.disposeAll()
})

await ok('refresh 抛错 → 500 且带错误信息（并记录日志）', async () => {
		const h = makeHost({ refresh: async () => { throw new Error('provider down') } })
		host.apply(h.ctx)
		const res = await call(h, fakeReq({ sessionId: 'sX' }))
		assert.equal(res.status, 500)
		assert.equal(res.body.ok, false)
		assert.equal(res.body.error, 'provider down')
		assert.ok(h.logs.some((line) => line.includes('provider down')), '500 未记日志')
		h.disposeAll()
})

await ok('非 POST → 405', async () => {
		const h = makeHost()
		host.apply(h.ctx)
		const res = await call(h, fakeReq(undefined, { method: 'GET' }))
		assert.equal(res.status, 405)
		assert.equal(res.body.error, 'POST only')
		h.disposeAll()
})

await ok('跨源 Origin（与 Host 不同）→ 403，且不触发 refresh', async () => {
		let called = 0
		const h = makeHost({ refresh: async () => { called += 1; return { title: 'x' } } })
		host.apply(h.ctx)
		const res = await call(h, fakeReq({ sessionId: 'sX' }, { headers: { origin: 'http://evil.example', host: '127.0.0.1:58985' } }))
		assert.equal(res.status, 403)
		assert.equal(res.body.error, 'cross-origin request rejected')
		assert.equal(called, 0)
		h.disposeAll()
})

await ok('同源 Origin 放行；无 Origin（curl/测试）放行', async () => {
		const h = makeHost()
		host.apply(h.ctx)
		const same = await call(h, fakeReq({ sessionId: 'sX' }, { headers: { origin: 'http://127.0.0.1:58985', host: '127.0.0.1:58985' } }))
		assert.equal(same.status, 200)
		const none = await call(h, fakeReq({ sessionId: 'sX' }, { headers: { host: '127.0.0.1:58985' } }))
		assert.equal(none.status, 200)
		h.disposeAll()
})

await ok('非法 JSON → 400', async () => {
		const h = makeHost()
		host.apply(h.ctx)
		const res = await call(h, fakeReq('{not json'))
		assert.equal(res.status, 400)
		assert.equal(res.body.error, 'invalid JSON')
		h.disposeAll()
})

await ok('请求体超 64 KiB → 413（不调用 refresh）', async () => {
		let called = 0
		const h = makeHost({ refresh: async () => { called += 1; return { title: 'x' } } })
		host.apply(h.ctx)
		const big = 'x'.repeat(64 * 1024 + 10)
		const res = await call(h, fakeReq(JSON.stringify({ sessionId: 'sX', pad: big })))
		assert.equal(res.status, 413)
		assert.equal(res.body.error, 'body too large')
		assert.equal(called, 0)
		h.disposeAll()
})

/* ------------------------------------------------------- 遗留包袱 */

console.log('no patch machinery left')
await ok('patch-spec / patch-official / fixtures 已移除', () => {
		for (const p of ['lib/patch-spec.mjs', 'lib/patch-official.mjs', 'fixtures']) {
				assert.equal(existsSync(join(root, p)), false, `${p} 仍在仓库里`)
		}
})

/* ------------------------------------------- 自动命名的重复扣费防护 */

console.log('auto-retitle guard')
const clientSource = readFileSync(join(root, 'lib', 'client.js'), 'utf8')

await ok('自动命名账以 updatedAt 为键（同一内容不会反复喂 LLM）', () => {
		assert.ok(clientSource.includes('dsp-session-pin:auto-done'), '缺少 auto-done 账的 localStorage key')
		assert.ok(
				clientSource.includes('if (autoDone[id] === s.updatedAt) continue;'),
				'调度器缺少 updatedAt 去重判断 —— 超过 1 天的旧会话会每 5 分钟被重新命名一次',
		)
		assert.ok(clientSource.includes('markAutoDone(id, updatedAt)'), '成功后没有记账')
})

await ok('调度器不把循环变量捕获进回调（var 无块作用域）', () => {
		// 内联 retitle(id).then(...) 在 var 循环里会读到最后一次迭代的 id：
		// 合法位置只有 retitleFor 内部（id 是函数参数），且只应出现一次。
		const inline = clientSource.split('retitle(id).then').length - 1
		assert.equal(inline, 1, `retitle(id).then 出现 ${inline} 次；循环体内联会让 A 的完成记到 B 的账上`)
		const fn = clientSource.indexOf('function retitleFor(id, updatedAt)')
		const callSite = clientSource.indexOf('retitle(id).then')
		assert.ok(fn >= 0, 'retitleFor 未定义')
		assert.ok(callSite > fn, 'retitle(id).then 出现在 retitleFor 之外')
		assert.ok(clientSource.includes('retitleFor(id, s.updatedAt)'), '调度器应通过 retitleFor 传参')
})

console.log(`\n${checks} checks passed`)
// 真实环境由宿主管理生命周期；测试到此显式退出（正常路径已 dispose 定时器，防御性兜底）。
process.exit(0)
