window.__ModuleLoader__.load({
	id: "dsh-session-pin",
	factory: (require) => {
		"use strict";
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");
		var h = React.createElement;
		var useState = React.useState;
		var useEffect = React.useEffect;
		var useMemo = React.useMemo;
		var useSyncExternalStore = React.useSyncExternalStore;

		// ------------------------------------------------------------------
		// 0.2.3 适配说明
		// ------------------------------------------------------------------
		// DSH 0.2.3 的 workspace controller 自己就有了置顶：
		//   - IWorkspaces.pinSession / unpinSession（host 侧写 registry 全局 pin 集）
		//   - WorkspaceSnapshot.pinnedSessionIds（"most recently pinned first"）
		//   - 官方 bundle 的 reconcileManualOrder 已经把 pins 排到每组最前
		// 所以本插件**不再改写官方 bundle**，也不再自己维护一份 pinned ids：
		// 置顶的唯一真源是 host，UI 只读快照、只调 API。
		//
		// 插件自己保留的本地偏好（localStorage，纯客户端）：
		//   - auto：是否自动给超过 1 天无对话的会话按内容重新命名
		//   - optedOut：按会话停用自动重命名
		var AUTO_KEY = "dsp-session-pin:auto";
		var OPTOUT_KEY = "dsp-session-pin:opted-out";
		// 已按某一版内容自动命名过的会话：id -> 当时看到的 updatedAt。
		// 没有这张账，调度器每 5 分钟就会把同一批"超过 1 天"的旧会话反复丢给
		// LLM 重新取名 —— 内容没变、钱照花。updatedAt 变了才允许再取一次名。
		var DONE_KEY = "dsp-session-pin:auto-done";
		var listeners = new Set();
		var autoOn = readBool(AUTO_KEY, false);
		var optedOut = readIds(OPTOUT_KEY);
		var autoDone = readMap(DONE_KEY);
		var open = false;

		function readMap(key) {
			try {
				var raw = localStorage.getItem(key);
				if (!raw) return {};
				var obj = JSON.parse(raw);
				if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
				var out = {};
				for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && typeof obj[k] === "number") out[k] = obj[k];
				return out;
			} catch (e) {
				return {};
			}
		}
		function writeMap(key, map) { try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) {} }

		function readIds(key) {
			try {
				var raw = localStorage.getItem(key);
				if (!raw) return [];
				var arr = JSON.parse(raw);
				return Array.isArray(arr) ? arr.filter(function (x) { return typeof x === "string"; }) : [];
			} catch (e) {
				return [];
			}
		}
		function readBool(key, dflt) {
			try { var raw = localStorage.getItem(key); return raw === null ? !!dflt : raw === "1"; } catch (e) { return !!dflt; }
		}

		function emit() {
			listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
			try { window.dispatchEvent(new CustomEvent("dsp:session-pin")); } catch (e) { /* ignore */ }
		}
		function writeAuto(v) { autoOn = !!v; try { localStorage.setItem(AUTO_KEY, autoOn ? "1" : "0"); } catch (e) {} emit(); }
		function writeOptedOut(next) { optedOut = next; try { localStorage.setItem(OPTOUT_KEY, JSON.stringify(next)); } catch (e) {} emit(); }

		/** 记下"这个 updatedAt 已经命名过"，避免同一内容被反复喂给 LLM。 */
		function markAutoDone(id, updatedAt) { autoDone[id] = updatedAt; writeMap(DONE_KEY, autoDone); }

		var prefs = {
			getAuto: function () { return autoOn; },
			setAuto: function (v) { writeAuto(v); },
			getOptedOut: function () { return optedOut.slice(); },
			setOptedOut: function (id, on) { writeOptedOut(on ? (optedOut.indexOf(id) === -1 ? optedOut.concat([id]) : optedOut) : optedOut.filter(function (x) { return x !== id; })); },
			open: function () { open = true; emit(); },
			close: function () { open = false; emit(); },
			isOpen: function () { return open; },
			subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; }
		};
		try { window.__dspSessionPin = prefs; } catch (e) { /* ignore */ }

		/** 订阅一个 identity-stable 的 store；缺 useSyncExternalStore 时退回 subscribe+setState。 */
		function useStore(store) {
			var subscribe = useMemo(function () {
				return function (cb) { return store.subscribe(cb); };
			}, [store]);
			var getSnapshot = useMemo(function () {
				return function () { return store.getSnapshot(); };
			}, [store]);
			if (typeof useSyncExternalStore === "function") {
				return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
			}
			var pair = useState(function () { return store.getSnapshot(); });
			useEffect(function () {
				pair[1](store.getSnapshot());
				return subscribe(function () { pair[1](store.getSnapshot()); });
			}, [subscribe]);
			return pair[0];
		}

		// Ask the host to regenerate a session's title from its content.
		function retitle(sessionId) {
			return fetch("/dsh-session-pin/retitle", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ sessionId: String(sessionId) })
			}).then(function (r) { return r.json().catch(function () { return { ok: false }; }); }).catch(function () {
				return { ok: false, error: "network" };
			});
		}

		// ---- CSS (injected once) -----------------------------------------
		var STYLE_MARK = "data-dsp-session-pin";
		var STYLE = [
			"[data-dsp-session-pin]{position:fixed;top:56px;left:14px;z-index:2147483000;pointer-events:auto;width:320px;max-height:72vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-elevated,#1e1e24);border:1px solid var(--dsw-alias-border,#33333b);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.4);color:var(--dsw-alias-label-primary,#e6e6eb);font:13px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Microsoft YaHei',sans-serif}",
			"[data-dsp-session-pin] .dsp-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border,#33333b);font-weight:600}",
			"[data-dsp-session-pin] .dsp-head .dsp-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			"[data-dsp-session-pin] .dsp-close{background:none;border:none;color:var(--dsw-alias-label-tertiary,#9a9aa3);cursor:pointer;font-size:16px;line-height:1;padding:0;border-radius:6px;width:22px;height:22px}",
			"[data-dsp-session-pin] .dsp-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08))}",
			"[data-dsp-session-pin] .dsp-auto{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border,#33333b);font-size:12px;color:var(--dsw-alias-label-secondary,#b9b9c2)}",
			"[data-dsp-session-pin] .dsp-auto-label{flex:1;min-width:0}",
			"[data-dsp-session-pin] .dsp-switch{appearance:none;background:none;border:1px solid var(--dsw-alias-border,#33333b);border-radius:10px;width:34px;height:18px;cursor:pointer;position:relative;flex:none;padding:0}",
			"[data-dsp-session-pin] .dsp-switch::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#9a9aa3);transition:left .15s}",
			"[data-dsp-session-pin] .dsp-switch.on{background:rgba(76,154,255,.25);border-color:#4c9aff}",
			"[data-dsp-session-pin] .dsp-switch.on::after{left:18px;background:#4c9aff}",
			"[data-dsp-session-pin] .dsp-body{overflow:auto;padding:6px 8px}",
			"[data-dsp-session-pin] .dsp-row{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:8px;cursor:default}",
			"[data-dsp-session-pin] .dsp-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.07))}",
			"[data-dsp-session-pin] .dsp-rowtitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			"[data-dsp-session-pin] .dsp-rowws{font-size:10px;color:var(--dsw-alias-label-tertiary,#9a9aa3);flex:none;max-width:64px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			"[data-dsp-session-pin] .dsp-ibtn{background:none;border:none;cursor:pointer;color:var(--dsw-alias-label-tertiary,#9a9aa3);flex:none;padding:0;font-size:12px;line-height:1;width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center}",
			"[data-dsp-session-pin] .dsp-ibtn:hover{color:#e6e6eb;background:rgba(255,255,255,.06)}",
			"[data-dsp-session-pin] .dsp-ai{color:#a8c8ff}",
			"[data-dsp-session-pin] .dsp-pin.on{color:#e6b450}",
			"[data-dsp-session-pin] .dsp-opt.on{color:#7ec87e}",
			"[data-dsp-session-pin] .dsp-opt.off{color:var(--dsw-alias-label-tertiary,#9a9aa3)}",
			"[data-dsp-session-pin] .dsp-empty{padding:12px;color:var(--dsw-alias-label-tertiary,#9a9aa3);font-size:12px}",
			"[data-dsp-session-pin] .dsp-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#9a9aa3);padding:0 12px 8px}",
			"[data-dsp-session-pin] .dsp-err{color:#ff8a8a}"
		].join("\n");
		function ensureStyle() {
			if (document.head.querySelector("[" + STYLE_MARK + "]")) return;
			var el = document.createElement("style");
			el.setAttribute(STYLE_MARK, "");
			el.textContent = STYLE;
			document.head.appendChild(el);
		}
		function disposeStyle() {
			var el = document.head.querySelector("[" + STYLE_MARK + "]");
			if (el && el.parentNode) el.parentNode.removeChild(el);
		}

		// ------------------------------------------------------------------
		// Sidebar 页脚按钮：点开管理工作区面板（0.2.3 的 sidebar.footer.action）
		// ------------------------------------------------------------------
		function FooterButton(props) {
			var open = useState(function () { return prefs.isOpen(); });
			useEffect(function () {
				return prefs.subscribe(function () { open[1](prefs.isOpen()); });
			}, []);
			var wide = !!(props && props.wide);
			return h("button", {
				type: "button",
				"aria-label": "管理工作区",
				title: "管理工作区：置顶、AI 命名",
				onClick: function () { if (prefs.isOpen()) prefs.close(); else prefs.open(); },
				style: {
					display: "inline-flex", alignItems: "center", justifyContent: wide ? "flex-start" : "center",
					gap: "8px", width: wide ? "100%" : "32px", height: "32px", padding: wide ? "0 10px" : "0",
					background: open[0] ? "var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,.08))" : "none",
					border: "none", borderRadius: "8px", cursor: "pointer",
					color: "var(--dsw-alias-label-secondary, #b9b9c2)",
					font: "inherit", fontSize: "13px", minWidth: "0"
				}
			},
				h("span", { "aria-hidden": true, style: { flex: "none", lineHeight: "1" } }, "\u2605"),
				wide ? h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, "管理工作区") : null
			);
		}

		// ------------------------------------------------------------------
		// Manage panel: 全局自动重命名开关 + 每会话 AI 命名 / 停用 / 置顶
		// 置顶状态与写入都走 host（ctx.workspaces），本地不再记账。
		// ------------------------------------------------------------------
		function ManagePanel(props) {
			var ctx = props.ctx;
			var workspaces = useStore(ctx.workspaces.list);
			var sessions = useStore(ctx.sessions.list);
			var state = useState(function () { return { auto: prefs.getAuto(), optedOut: prefs.getOptedOut().slice(), isOpen: prefs.isOpen() }; });
			var auto = state[0].auto;
			var optedOut = state[0].optedOut;
			var isOpen = state[0].isOpen;
			var setState = state[1];
			var actionError = useState("");

			useEffect(function () {
				return prefs.subscribe(function () {
					setState({ auto: prefs.getAuto(), optedOut: prefs.getOptedOut().slice(), isOpen: prefs.isOpen() });
				});
			}, []);

			var pinnedSet = useMemo(function () {
				return new Set((workspaces && workspaces.pinnedSessionIds) || []);
			}, [workspaces]);
			var optedSet = useMemo(function () { return new Set(optedOut); }, [optedOut]);

			if (!isOpen) return null;

			var byId = (sessions && sessions.byId) || {};
			var listIds = (sessions && sessions.ids) || [];
			var items = (workspaces && workspaces.items) || [];
			function wsOf(id) {
				for (var i = 0; i < items.length; i++) {
					if ((items[i].sessionIds || []).indexOf(id) !== -1) return items[i].title;
				}
				return "未分组";
			}
			var rows = [];
			for (var r = 0; r < listIds.length; r++) {
				var row = byId[listIds[r]];
				if (!row || row.blank) continue;
				if (row.origin === "subagent") continue;
				rows.push(row);
			}
			var ordered = [];
			var rest = [];
			for (var i = 0; i < rows.length; i++) (pinnedSet.has(rows[i].id) ? ordered : rest).push(rows[i]);
			ordered = ordered.concat(rest);

			function setPin(id, on) {
				var call = on ? ctx.workspaces.pinSession(id) : ctx.workspaces.unpinSession(id);
				Promise.resolve(call).catch(function (e) { actionError[1]("置顶失败：" + String((e && e.message) || e)); });
			}

			return h("div", { "data-dsp-session-pin": true },
				h("div", { className: "dsp-head" },
					h("span", { className: "dsp-title" }, "管理工作区"),
					h("button", { className: "dsp-close", title: "关闭", onClick: function () { prefs.close(); } }, "\u00d7")
				),
				h("div", { className: "dsp-auto" },
					h("span", { className: "dsp-auto-label" }, "自动给超过 1 天无对话的会话按内容命名"),
					h("button", {
						className: "dsp-switch" + (auto ? " on" : ""),
						role: "switch",
						"aria-checked": !!auto,
						title: auto ? "自动重命名已开启" : "自动重命名已关闭",
						onClick: function () { prefs.setAuto(!prefs.getAuto()); }
					})
				),
				actionError[0] ? h("div", { className: "dsp-hint dsp-err" }, actionError[0]) : null,
				h("div", { className: "dsp-body" },
					ordered.length === 0
						? h("div", { className: "dsp-empty" }, "还没有会话")
						: ordered.map(function (s) {
							var opted = optedSet.has(s.id);
							var pinned = pinnedSet.has(s.id);
							return h("div", { className: "dsp-row", key: s.id },
								h("span", { className: "dsp-rowtitle" }, s.displayTitle || s.title || s.id),
								h("span", { className: "dsp-rowws" }, wsOf(s.id)),
								h("button", {
									className: "dsp-ibtn dsp-ai",
									title: "AI 命名",
									onClick: function (id) { return function () { retitle(id); }; }(s.id)
								}, "AI"),
								h("button", {
									className: "dsp-ibtn" + (pinned ? " dsp-pin on" : ""),
									title: pinned ? "取消置顶" : "置顶",
									"aria-pressed": !!pinned,
									onClick: function (id, on) { return function () { setPin(id, on); }; }(s.id, !pinned)
								}, pinned ? "\u2605" : "\u2606"),
								h("button", {
									className: "dsp-ibtn dsp-opt " + (opted ? "on" : "off"),
									title: opted ? "已停用该会话的自动重命名（点击恢复）" : "停用该会话的自动重命名",
									onClick: function (id, cur) { return function () { prefs.setOptedOut(id, !cur); }; }(s.id, opted)
								}, opted ? "\u23f8" : "\u25c9")
							);
						})
				),
				h("div", { className: "dsp-hint" }, "AI 命名 = 按会话内容重新取名；置顶写入 host，与官方列表同步")
			);
		}

		// ------------------------------------------------------------------
		// Plugin body.
		// ------------------------------------------------------------------
		var inject = ["slots", "sessions", "workspaces"];
		var DAY_MS = 24 * 60 * 60 * 1000;
		var retitleFailures = 0;

		/** 命名一个会话，成功后按"命名时的 updatedAt"记账（避免 var 循环捕获）。 */
		function retitleFor(id, updatedAt) {
			retitle(id).then(function (r) {
				if (r && r.ok) { markAutoDone(id, updatedAt); }
				else { retitleFailures += 1; }
			}).catch(function () { /* ignore */ });
		}

		function startScheduler(ctx) {
			var timer = null;
			var firstTimer = null;
			var disposed = false;
			var run = function () {
				if (disposed) return;
				if (!prefs.getAuto()) return;
				var snap = null;
				try { snap = ctx.sessions.list.getSnapshot(); } catch (e) { return; }
				if (!snap) return;
				var now = Date.now();
				var opted = new Set(prefs.getOptedOut());
				var listIds = snap.ids || [];
				var byId = snap.byId || {};
				for (var i = 0; i < listIds.length; i++) {
					var id = listIds[i];
					var s = byId[id];
					if (!s || s.blank) continue;
					if (s.origin === "subagent") continue;
					if (opted.has(id)) continue;
					if (now - (s.updatedAt || 0) <= DAY_MS) continue;
					// 内容没变过就不再重复命名：updatedAt 与上次命名时相同 → 跳过。
					if (autoDone[id] === s.updatedAt) continue;
					// var 没有块作用域：不把 id / updatedAt 捕获进来，回调里读到的
					// 会是最后一次循环的值（给 A 命名完却记账成 B）。
					retitleFor(id, s.updatedAt);
				}
			};
			timer = setInterval(run, 5 * 60 * 1000);
			firstTimer = setTimeout(run, 15000);
			// rc5 在插件卸载/热重载时会调用 effect 的 disposer：两个定时器都要清，
			// 否则禁用插件 15 秒后仍会拿旧 ctx 发 retitle 请求。
			return function () {
				disposed = true;
				if (timer) { clearInterval(timer); timer = null; }
				if (firstTimer) { clearTimeout(firstTimer); firstTimer = null; }
			};
		}

		function apply(ctx) {
			ensureStyle();

			ctx.slots.inject("sidebar.footer.action", function () {
				return ctx.slots.register({
					name: "sidebar.footer.action",
					id: "dsh-session-pin-manage"
				}, FooterButton);
			});

			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register({
					name: "shell.overlay",
					id: "dsh-session-pin-panel",
					inject: function () { return { ctx: ctx }; }
				}, ManagePanel);
			});

			ctx.effect(function () { return function () { disposeStyle(); }; }, "dsh-session-pin: style");
			ctx.effect(function () { return startScheduler(ctx); }, "dsh-session-pin: auto-retitle scheduler");
		}

		exports.apply = apply;
		exports.inject = inject;
		(typeof module.exports !== "undefined" ? module.exports : exports).apply = apply;
		(typeof module.exports !== "undefined" ? module.exports : exports).inject = inject;
		return module.exports;
	}
});
