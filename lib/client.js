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
		// Shared pin store exposed on window.__dspSessionPin. The official
		// workspace browser (a tiny patch) reads get()/subscribe() so that
		// pinned sessions sort to the top; the manage panel below drives
		// toggle()/open()/close(). Backed by localStorage (survives reload).
		// ------------------------------------------------------------------
		var PIN_KEY = "dsp-session-pin:ids";
		var listeners = new Set();
		var ids = readIds();
		var open = false;

		function readIds() {
			try {
				var raw = localStorage.getItem(PIN_KEY);
				if (!raw) return [];
				var arr = JSON.parse(raw);
				return Array.isArray(arr) ? arr.filter(function (x) { return typeof x === "string"; }) : [];
			} catch (e) {
				return [];
			}
		}

		function emit() {
			var snapshot = ids.slice();
			listeners.forEach(function (fn) { try { fn(snapshot); } catch (e) { /* ignore */ } });
		}

		// Notify the official workspace browser (which may subscribe before this
		// plugin loads) through a window-level event, so ordering cannot drop it.
		function notifyExternal() {
			try { window.dispatchEvent(new CustomEvent("dsp:session-pin")); } catch (e) { /* ignore */ }
		}

		function write(next) {
			ids = next;
			try { localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch (e) { /* ignore */ }
			emit();
			notifyExternal();
		}

		var api = {
			get: function () { return ids.slice(); },
			toggle: function (id) {
				write(ids.indexOf(id) === -1 ? ids.concat([id]) : ids.filter(function (x) { return x !== id; }));
			},
			open: function () { open = true; emit(); },
			close: function () { open = false; emit(); },
			isOpen: function () { return open; },
			subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; }
		};
		try { window.__dspSessionPin = api; } catch (e) { /* ignore */ }

		// ---- CSS (injected once) -----------------------------------------
		var STYLE_MARK = "data-dsp-session-pin";
		var STYLE = [
			"[data-dsp-session-pin]{position:fixed;top:56px;left:14px;z-index:2147483000;pointer-events:auto;width:300px;max-height:70vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-elevated,#1e1e24);border:1px solid var(--dsw-alias-border,#33333b);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.4);color:var(--dsw-alias-label-primary,#e6e6eb);font:13px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Microsoft YaHei',sans-serif}",
			"[data-dsp-session-pin] .dsp-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border,#33333b);font-weight:600}",
			"[data-dsp-session-pin] .dsp-head .dsp-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			"[data-dsp-session-pin] .dsp-close{background:none;border:none;color:var(--dsw-alias-label-tertiary,#9a9aa3);cursor:pointer;font-size:16px;line-height:1;padding:0;border-radius:6px;width:22px;height:22px}",
			"[data-dsp-session-pin] .dsp-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08))}",
			"[data-dsp-session-pin] .dsp-body{overflow:auto;padding:6px 8px}",
			"[data-dsp-session-pin] .dsp-row{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:8px;cursor:default}",
			"[data-dsp-session-pin] .dsp-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.07))}",
			"[data-dsp-session-pin] .dsp-rowtitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			"[data-dsp-session-pin] .dsp-rowws{font-size:11px;color:var(--dsw-alias-label-tertiary,#9a9aa3);flex:none;max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			"[data-dsp-session-pin] .dsp-pin{background:none;border:none;cursor:pointer;color:var(--dsw-alias-label-tertiary,#9a9aa3);flex:none;padding:0;font-size:13px;line-height:1;width:22px;height:22px;border-radius:6px}",
			"[data-dsp-session-pin] .dsp-pin:hover{color:#e6b450}",
			"[data-dsp-session-pin] .dsp-pin.on{color:#e6b450}",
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
		// Manage panel: lists sessions (from the standard global hooks) with a
		// pin toggle; shown/hidden by the open flag driven by the header button.
		// ------------------------------------------------------------------
		function ManagePanel(props) {
			var useSessions = props.useSessions;
			var useWorkspaces = props.useWorkspaces;
			var sessions = useSessions((s) => s);
			var workspaces = useWorkspaces((s) => s);
			var state = useState(function () { return { pins: api.get().slice(), isOpen: api.isOpen() }; });
			var pins = state[0].pins;
			var isOpen = state[0].isOpen;
			var setState = state[1];

			useEffect(function () {
				return api.subscribe(function () {
					setState({ pins: api.get().slice(), isOpen: api.isOpen() });
				});
			}, []);

			var pinnedSet = useMemo(function () { return new Set(pins); }, [pins]);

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
			for (var r = 0; r < listIds.length; r++) {
				var row = byId[listIds[r]];
				if (row) rows.push(row);
			}
			var ordered = [];
			var rest = [];
			for (var i = 0; i < rows.length; i++) (pinnedSet.has(rows[i].id) ? ordered : rest).push(rows[i]);
			ordered = ordered.concat(rest);

			return h("div", { "data-dsp-session-pin": true },
				h("div", { className: "dsp-head" },
					h("span", { className: "dsp-title" }, "管理工作区 · 置顶会话"),
					h("button", { className: "dsp-close", title: "关闭", onClick: function () { api.close(); } }, "\u00d7")
				),
				h("div", { className: "dsp-body" },
					ordered.length === 0
						? h("div", { className: "dsp-empty" }, "还没有会话")
						: ordered.map(function (s) {
							return h("div", { className: "dsp-row", key: s.id },
								h("span", { className: "dsp-rowtitle" }, s.displayTitle || s.id),
								h("span", { className: "dsp-rowws" }, wsOf(s.id)),
								h("button", {
									className: "dsp-pin" + (pinnedSet.has(s.id) ? " on" : ""),
									title: pinnedSet.has(s.id) ? "取消置顶" : "置顶",
									onClick: function (id) { return function () { api.toggle(id); }; }(s.id)
								}, pinnedSet.has(s.id) ? "\u2605" : "\u2606")
							);
						})
				),
				h("div", { className: "dsp-hint" }, "置顶的会话会排在所属工作区列表顶部")
			);
		}

		// ------------------------------------------------------------------
		// Plugin body.
		// ------------------------------------------------------------------
		var inject = ["slots", "sessions", "workspaces"];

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
			ctx.effect(function () {
				return function () { disposeStyle(); };
			}, "dsh-session-pin: style");
			// Let an already-rendered official browser pick up existing pins.
			notifyExternal();
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
