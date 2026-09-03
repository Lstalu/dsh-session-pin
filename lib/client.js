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

		// ------------------------------------------------------------------
		// Shared store exposed on window.__dspSessionPin.
		//   - pins: session ids pinned to the top (read by the official browser).
		//   - auto: global toggle for auto re-titling stale (>1 day) sessions.
		//   - optedOut: per-session opt-out of auto re-titling.
		// Backed by localStorage; emits a window event so the official browser
		// and the panel stay in sync regardless of load order.
		// ------------------------------------------------------------------
		var PIN_KEY = "dsp-session-pin:ids";
		var AUTO_KEY = "dsp-session-pin:auto";
		var OPTOUT_KEY = "dsp-session-pin:opted-out";
		var listeners = new Set();
		var ids = readIds();
		var autoOn = readBool(AUTO_KEY, false);
		var optedOut = readIds(OPTOUT_KEY);
		var open = false;

		function readIds(key) {
			key = key || PIN_KEY;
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
			var payload = { pins: ids.slice(), auto: autoOn, optedOut: optedOut.slice(), open: open };
			listeners.forEach(function (fn) { try { fn(payload); } catch (e) { /* ignore */ } });
			try { window.dispatchEvent(new CustomEvent("dsp:session-pin")); } catch (e) { /* ignore */ }
		}
		function writeIds(next) { ids = next; try { localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch (e) {} emit(); }
		function writeAuto(v) { autoOn = !!v; try { localStorage.setItem(AUTO_KEY, autoOn ? "1" : "0"); } catch (e) {} emit(); }
		function writeOptedOut(next) { optedOut = next; try { localStorage.setItem(OPTOUT_KEY, JSON.stringify(next)); } catch (e) {} emit(); }

		var api = {
			get: function () { return ids.slice(); },
			toggle: function (id) { writeIds(ids.indexOf(id) === -1 ? ids.concat([id]) : ids.filter(function (x) { return x !== id; })); },
			getAuto: function () { return autoOn; },
			setAuto: function (v) { writeAuto(v); },
			getOptedOut: function () { return optedOut.slice(); },
			setOptedOut: function (id, on) { writeOptedOut(on ? (optedOut.indexOf(id) === -1 ? optedOut.concat([id]) : optedOut) : optedOut.filter(function (x) { return x !== id; })); },
			open: function () { open = true; emit(); },
			close: function () { open = false; emit(); },
			isOpen: function () { return open; },
			subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; }
		};
		try { window.__dspSessionPin = api; } catch (e) { /* ignore */ }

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
			"[data-dsp-session-pin] .dsp-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#9a9aa3);padding:0 12px 8px}"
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
		// Manage panel: global auto-rename switch + per-session AI-rename /
		// opt-out / pin controls.
		// ------------------------------------------------------------------
		function ManagePanel(props) {
			var useSessions = props.useSessions;
			var useWorkspaces = props.useWorkspaces;
			var sessions = useSessions((s) => s);
			var workspaces = useWorkspaces((s) => s);
			var state = useState(function () { return { pins: api.get().slice(), auto: api.getAuto(), optedOut: api.getOptedOut().slice(), isOpen: api.isOpen() }; });
			var pins = state[0].pins;
			var auto = state[0].auto;
			var optedOut = state[0].optedOut;
			var isOpen = state[0].isOpen;
			var setState = state[1];

			useEffect(function () {
				return api.subscribe(function () {
					setState({ pins: api.get().slice(), auto: api.getAuto(), optedOut: api.getOptedOut().slice(), isOpen: api.isOpen() });
				});
			}, []);

			var pinnedSet = useMemo(function () { return new Set(pins); }, [pins]);
			var optedSet = useMemo(function () { return new Set(optedOut); }, [optedOut]);

			if (!isOpen) return null;

			var byId = sessions.byId || {};
			var listIds = sessions.ids || [];
			var items = workspaces.items || [];
			function wsOf(id) {
				for (var i = 0; i < items.length; i++) {
					if ((items[i].sessionIds || []).indexOf(id) !== -1) return items[i].title;
				}
				return "未分组";
			}
			var rows = [];
			for (var r = 0; r < listIds.length; r++) { var row = byId[listIds[r]]; if (row && !row.blank) rows.push(row); }
			var ordered = [];
			var rest = [];
			for (var i = 0; i < rows.length; i++) (pinnedSet.has(rows[i].id) ? ordered : rest).push(rows[i]);
			ordered = ordered.concat(rest);

			return h("div", { "data-dsp-session-pin": true },
				h("div", { className: "dsp-head" },
					h("span", { className: "dsp-title" }, "管理工作区"),
					h("button", { className: "dsp-close", title: "关闭", onClick: function () { api.close(); } }, "\u00d7")
				),
				h("div", { className: "dsp-auto" },
					h("span", { className: "dsp-auto-label" }, "自动给超过 1 天无对话的会话按内容命名"),
					h("button", {
						className: "dsp-switch" + (auto ? " on" : ""),
						role: "switch",
						"aria-checked": !!auto,
						title: auto ? "自动重命名已开启" : "自动重命名已关闭",
						onClick: function () { api.setAuto(!api.getAuto()); }
					})
				),
				h("div", { className: "dsp-body" },
					ordered.length === 0
						? h("div", { className: "dsp-empty" }, "还没有会话")
						: ordered.map(function (s) {
							var opted = optedSet.has(s.id);
							return h("div", { className: "dsp-row", key: s.id },
								h("span", { className: "dsp-rowtitle" }, s.displayTitle || s.id),
								h("span", { className: "dsp-rowws" }, wsOf(s.id)),
								h("button", {
									className: "dsp-ibtn dsp-ai",
									title: "AI 命名",
									onClick: function (id) { return function () { retitle(id); }; }(s.id)
								}, "AI"),
								h("button", {
									className: "dsp-ibtn" + (pinnedSet.has(s.id) ? " dsp-pin on" : ""),
									title: pinnedSet.has(s.id) ? "取消置顶" : "置顶",
									onClick: function (id) { return function () { api.toggle(id); }; }(s.id)
								}, pinnedSet.has(s.id) ? "\u2605" : "\u2606"),
								h("button", {
									className: "dsp-ibtn dsp-opt " + (opted ? "on" : "off"),
									title: opted ? "已停用该会话的自动重命名（点击恢复）" : "停用该会话的自动重命名",
									onClick: function (id, cur) { return function () { api.setOptedOut(id, !cur); }; }(s.id, opted)
								}, opted ? "\u23f8" : "\u25c9")
							);
						})
				),
				h("div", { className: "dsp-hint" }, "AI 命名 = 按会话内容重新取名；置顶、停用均按会话记录")
			);
		}

		// ------------------------------------------------------------------
		// Plugin body.
		// ------------------------------------------------------------------
		var inject = ["slots", "sessions", "workspaces"];
		var DAY_MS = 24 * 60 * 60 * 1000;

		function startScheduler(ctx) {
			var timer = null;
			var run = function () {
				if (!api.getAuto()) return;
				var snap = null;
				try { snap = ctx.sessions.list.getSnapshot(); } catch (e) { return; }
				if (!snap) return;
				var now = Date.now();
				var opted = new Set(api.getOptedOut());
				var listIds = snap.ids || [];
				var byId = snap.byId || {};
				for (var i = 0; i < listIds.length; i++) {
					var id = listIds[i];
					var s = byId[id];
					if (!s || s.blank) continue;
					if (opted.has(id)) continue;
					if (now - (s.updatedAt || 0) <= DAY_MS) continue;
					// Stale session, auto-rename on, not opted out -> retitle.
					retitle(id).catch(function () { /* ignore */ });
				}
			};
			timer = setInterval(run, 5 * 60 * 1000);
			setTimeout(run, 15000);
			return function () { if (timer) clearInterval(timer); };
		}

		function apply(ctx) {
			ensureStyle();
			ctx.effect(function () {
				return ctx.slots.inject("shell.overlay", function () {
					return ctx.slots.register({
						name: "shell.overlay",
						id: "dsh-session-pin-manage",
						order: 1000,
						registrant: "dsh-session-pin"
					}, ManagePanel);
				});
			}, "dsh-session-pin: register manage panel");
			ctx.effect(function () { return function () { disposeStyle(); }; }, "dsh-session-pin: style");
			ctx.effect(function () { return startScheduler(ctx); }, "dsh-session-pin: auto-retitle scheduler");
			emit();
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
