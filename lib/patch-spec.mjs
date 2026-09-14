/**
	* dsh-session-pin — official-bundle patch specification.
	*
	* WHY THIS FILE EXISTS
	* --------------------
	* DSH's workspace/session list exposes no plugin extension point for menu
	* buttons or list ordering, so this plugin edits the official workspace client
	* bundle (`@deepseek-ai/dsh-client-ui-workspace/lib/client.js`) in place.
	*
	* The first release hard-coded one literal per edit and aborted the WHOLE patch
	* on the first miss. The official bundle is not a minified blob — it is shipped
	* un-minified with JSDoc intact — so a single upstream rename (e.g. rc.8 adding
	* a `home` prop to `SessionTree`) silently killed the gear button AND the pin
	* ordering on every machine that was not on the author's exact DSH build.
	*
	* The spec below is therefore:
	*   - GROUPED      — one record per feature; groups apply independently, so an
	*                    upstream change disables one feature instead of all of them;
	*   - MULTI-VARIANT — each step carries several seed variants (literal or
	*                    RegExp); the first variant matching exactly once wins;
	*   - VERIFIABLE   — every applied step is re-asserted against the produced
	*                    text, so "applied" never means "hoped for".
	*
	* SEED RULES (keep them that way when rebasing onto a new DSH version):
	*   1. A literal seed must match EXACTLY ONCE. Zero = miss; >1 = ambiguous =
	*      refuse, never guess.
	*   2. Prefer the smallest stable anchor. Do not anchor a whole function
	*      signature when a trailing fragment will do — signatures grow props.
	*   3. Adding a variant means updating `dshReleases` in package.json + README.
	*
	* Verified against (fixtures + tests/patch-fixtures.test.mjs):
	*   @deepseek-ai/dsh-client-ui-workspace  0.1.0-rc.7   0.1.0-rc.8   0.1.5-rc.1
	*/

import { readFileSync } from 'node:fs'

/* ------------------------------------------------------------------ helpers */

/** Replace a literal seed exactly once — null on 0 or >1 occurrences. */
function subOnce(src, seed, next) {
		const hits = src.split(seed).length - 1
		if (hits !== 1) return null
		return src.split(seed).join(next)
}

/** Replace the first RegExp match — null when the pattern is absent. */
function subFirst(src, re, build) {
		const single = re.global ? new RegExp(re.source, re.flags.replace('g', '')) : re
		const m = single.exec(src)
		if (m === null) return null
		return src.slice(0, m.index) + build(m) + src.slice(m.index + m[0].length)
}

/* Selftest / CLI token. Bumped whenever this spec is rebased, so an installed
	* copy can prove which spec revision is live. */
export const SPEC_REVISION = 'dsh-session-pin/patch-spec@2'

/* ---------------------------------------------------------------- scaffolding */

const HELPER = `/**
		 * dsh-session-pin: reorder a session list so pinned sessions sit on top;
		 * both pinned and the rest stay newest-first.
		 */
		function pinFirstSessions(sessions, pinnedSet) {
			if (pinnedSet.size === 0) return sessions;
			const pinned = [];
			const rest = [];
			for (const s of sessions) (pinnedSet.has(s.id) ? pinned : rest).push(s);
			const byRecency = (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
			pinned.sort(byRecency);
			rest.sort(byRecency);
			return [...pinned, ...rest];
		}
`

const PINNED_SET = `\t\t\tconst pinnedSet = (0, react.useMemo)(() => new Set(pinnedSessionIds), [pinnedSessionIds]);\n`

/**
	* Matches the destructured prop list of `function SessionTree({ ... }) {`,
	* with the `function NAME(` head and `}) {` tail returned as part of the match
	* so the replacement can rebuild the whole signature.
	*/
const SESSION_TREE_SIG = /function SessionTree\(\{([^{}]*)\}\) \{/g
const FLAT_LIST_SIG = /function FlatList\(\{([^{}]*)\}\) \{/g

/**
	* Builder for "insert one destructured prop before the last one". Props added
	* upstream do not break it, because only the tail identifier is captured.
	*/
function addPropBeforeLast(m, name) {
		const props = m[1]
		const cut = props.lastIndexOf(',')
		if (cut === -1) throw new Error('destructuring signature has no comma to anchor to')
		const lastProp = props.slice(cut + 1).trim()
		if (!/^[A-Za-z0-9_$]+$/.test(lastProp)) {
				throw new Error(`cannot anchor: destructuring tail is not a plain identifier (${JSON.stringify(lastProp)})`)
		}
		return `function ${name}{${props.slice(0, cut)}, pinnedSessionIds,${lastProp}}) {`
}

/* -------------------------------------------------------------------- spec */

/** @type {import('./patch-spec.d.ts').Group[]} */
export const GROUPS = [
		{
				id: 'pin-order',
				feature: 'pinned-first ordering (grouped tree)',
				dshReleases: ['0.1.0-rc.7', '0.1.0-rc.8', '0.1.5-rc.1'],
				steps: [
						{
								id: 'helper',
								variants: [
										// Insert the ordering helper immediately above SessionTree's JSDoc.
										// Anchor is the JSDoc head, not the signature — signatures drift.
										{
												seed: `/**\n\t\t* One top-level 34px session row`,
												apply: (src, m) => subOnce(src, m.seed, HELPER + m.seed),
										},
								],
								assertions: [{ name: 'helper defined', test: (s) => s.includes('function pinFirstSessions(sessions, pinnedSet)') }],
						},
						{
								id: 'tree-signature',
								variants: [
										{
												seed: SESSION_TREE_SIG,
												apply: (src, m) => subFirst(src, m.seed, (hit) => addPropBeforeLast(hit, 'SessionTree(')),
										},
								],
								assertions: [
										{
												name: 'SessionTree takes pinnedSessionIds',
												test: (s) => /function SessionTree\(\{[^}]*pinnedSessionIds[^}]*\}\)/.test(s),
										},
								],
						},
						{
								id: 'tree-pinned-set',
								variants: [
										// rc.7 / rc.8: `currentGroup` reads a local `current` const.
										{
												seed: `const currentGroup = current === void 0 ? void 0 : workspaces.find((w) => w.sessionIds.includes(current))?.workspaceId ?? "";`,
												apply: (src, m) => subOnce(src, m.seed, m.seed + '\n' + PINNED_SET.replace(/^\t\t\t/, '')),
										},
										// 0.1.5-rc.1: `currentGroup` now guards on workspaceReady and delegates
										// to `owningGroupKey(...)`.
										{
												seed: /const currentGroup = current === void 0 \|\| !workspaceReady \? void 0 : owningGroupKey\([\s\S]{0,200}?;\n/g,
												apply: (src, m) => subFirst(src, m.seed, (hit) => hit[0] + PINNED_SET),
										},
								],
								assertions: [{ name: 'tree pinnedSet memo', test: (s) => s.includes('new Set(pinnedSessionIds)') }],
						},
						{
								id: 'tree-groups-memo',
								variants: [
										// Reorder each group's rows inside the map callback. Anchoring the
										// callback head (stable across all three releases) avoids the memo's
										// dependency array, so upstream dep-list churn cannot break it.
										{
												seed: `groups.map((group) => {`,
												apply: (src, m) =>
														subOnce(
																src,
																m.seed,
																`groups.map((group) => {\n\t\t\t\t\t\t\tconst sessions = pinFirstSessions(group.sessions, pinnedSet);`,
														),
										},
								],
								assertions: [{ name: 'groups reordered', test: (s) => s.includes('pinFirstSessions(group.sessions, pinnedSet)') }],
						},
				],
		},

		{
				id: 'pin-order-flat',
				feature: 'pinned-first ordering (flat list view)',
				dshReleases: ['0.1.0-rc.7', '0.1.0-rc.8', '0.1.5-rc.1'],
				steps: [
						{
								id: 'flat-signature',
								variants: [
										{
												seed: FLAT_LIST_SIG,
												apply: (src, m) => subFirst(src, m.seed, (hit) => addPropBeforeLast(hit, 'FlatList(')),
										},
								],
								assertions: [
										{
												name: 'FlatList takes pinnedSessionIds',
												test: (s) => /function FlatList\(\{[^}]*pinnedSessionIds[^}]*\}\)/.test(s),
										},
								],
						},
						{
								id: 'flat-pinned-set',
								variants: [
										// rc.7 / rc.8: `const list` is immediately followed by `baseRows`.
										{
												seed: `\t\t\tconst list = useSessions((s) => s);\n\t\t\tconst baseRow`,
												apply: (src, m) => subOnce(src, m.seed, m.seed.replace('\n\t\t\tconst baseRow', '\n' + PINNED_SET + '\t\t\tconst baseRow')),
										},
										// 0.1.5-rc.1: a pending-interaction hook now sits in between; anchor on
										// the hook + `baseRows` pair (unique inside FlatList — the hook alone
										// also appears in SessionTree).
										{
												seed: `\t\t\tconst pendingInteractions = useSessionPendingInteraction((s) => s);\n\t\t\tconst baseRows = `,
												apply: (src, m) => subOnce(src, m.seed, PINNED_SET + m.seed),
										},
								],
								assertions: [{ name: 'flat pinnedSet memo', test: (s) => s.includes('new Set(pinnedSessionIds)') }],
						},
						{
								id: 'flat-rows-memo',
								variants: [
										// Wrap the memo body's return value. This seed text is identical in
										// all three releases, and the dependency array is left untouched.
										{
												seed: `return reconciledSessionOrder(sessionIds, sessionOrderByAccount[FLAT_SESSION_ORDER_KEY]).flatMap((id) => {\n\t\t\t\t\tconst row = byId.get(id);\n\t\t\t\t\treturn row === void 0 ? [] : [row];\n\t\t\t\t})`,
												apply: (src, m) =>
														subOnce(
																src,
																m.seed,
																`return pinFirstSessions(reconciledSessionOrder(sessionIds, sessionOrderByAccount[FLAT_SESSION_ORDER_KEY]).flatMap((id) => {\n\t\t\t\t\tconst row = byId.get(id);\n\t\t\t\t\treturn row === void 0 ? [] : [row];\n\t\t\t\t}), pinnedSet)`,
														),
										},
								],
								assertions: [{ name: 'flat rows reordered', test: (s) => s.includes('}), pinnedSet)') }],
						},
				],
		},

		{
				id: 'pinned-prop-plumbing',
				feature: 'pinned ids wired from WorkspaceBrowser into both lists',
				dshReleases: ['0.1.0-rc.7', '0.1.0-rc.8', '0.1.5-rc.1'],
				steps: [
						{
								id: 'browser-state',
								variants: [
										// Window-bus read; absent the plugin it degrades to an empty list.
										{
												seed: `const sessionUpdatedAtByAccount = useStore((s) => s.sessionUpdatedAtByAccount);`,
												apply: (src, m) =>
														subOnce(
																src,
																m.seed,
																m.seed +
																		`\n\t\t\t// Pinned ids come from the dsh-session-pin plugin (localStorage-backed window\n` +
																		`\t\t\t// bus). Absent the plugin this degrades to an empty list.\n` +
																		`\t\t\tconst [pinnedSessionIds, setPinnedSessionIds] = (0, react.useState)(() => window.__dspSessionPin?.get?.() ?? []);\n` +
																		`\t\t\t(0, react.useEffect)(() => {\n` +
																		`\t\t\t\tconst read = () => setPinnedSessionIds(window.__dspSessionPin?.get?.() ?? []);\n` +
																		`\t\t\t\tconst off = window.__dspSessionPin?.subscribe?.(read);\n` +
																		`\t\t\t\twindow.addEventListener("dsp:session-pin", read);\n` +
																		`\t\t\t\treturn () => { if (off) off(); window.removeEventListener("dsp:session-pin", read); };\n` +
																		`\t\t\t}, []);`,
														),
										},
								],
								assertions: [
										{ name: 'window bus read', test: (s) => s.includes('window.__dspSessionPin?.get?.()') },
										{ name: 'bus subscription', test: (s) => s.includes('dsp:session-pin') },
								],
						},
						{
								id: 'flat-props',
								variants: [
										// rc.7 / rc.8: FlatList's JSX props end with a bare `t`.
										{
												seed: `setSessionOrder: actions.setSessionOrder,\n\t\t\t\t\t\t\tt\n\t\t\t\t\t\t}) :`,
												apply: (src, m) => subOnce(src, m.seed, m.seed.replace('\n\t\t\t\t\t\t\tt\n', '\n\t\t\t\t\t\t\tpinnedSessionIds,\n\t\t\t\t\t\t\tt\n')),
										},
										// 0.1.5-rc.1: two reveal props were added after setSessionOrder.
										{
												seed: `onSessionRevealed: acknowledgeSessionReveal,\n\t\t\t\t\t\t\tt\n\t\t\t\t\t\t}) :`,
												apply: (src, m) => subOnce(src, m.seed, m.seed.replace('\n\t\t\t\t\t\t\tt\n', '\n\t\t\t\t\t\t\tpinnedSessionIds,\n\t\t\t\t\t\t\tt\n')),
										},
								],
								assertions: [
										{
												name: 'FlatList receives pinnedSessionIds',
												test: (s) => /\bsetSessionOrder,[\s\S]{0,120}?\n\s*pinnedSessionIds,\n\s*t\n\s*\}\) :/.test(s),
										},
								],
						},
						{
								id: 'tree-props',
								variants: [
										// SessionTree's JSX props (unlike FlatList's) carry archivedSessionIds.
										{
												seed: `setSessionOrder: actions.setSessionOrder,\n\t\t\t\t\t\t\tarchivedSessionIds,`,
												apply: (src, m) =>
														subOnce(src, m.seed, m.seed.replace('\n\t\t\t\t\t\t\tarchivedSessionIds,', '\n\t\t\t\t\t\t\tpinnedSessionIds,\n\t\t\t\t\t\t\tarchivedSessionIds,')),
										},
								],
								assertions: [
										{
												name: 'SessionTree receives pinnedSessionIds',
												test: (s) => /setSessionOrder: actions\.setSessionOrder,\n\s*pinnedSessionIds,\n\s*archivedSessionIds,/.test(s),
										},
								],
						},
				],
		},

		{
				id: 'manage-button',
				feature: '「管理工作区」 gear button in the workspace header',
				dshReleases: ['0.1.0-rc.7', '0.1.0-rc.8', '0.1.5-rc.1'],
				steps: [
						{
								id: 'header-button',
								variants: [
										// Insert before the search slot; `!searchExpanded` keeps the button
										// from fighting the expanding search field.
										{
												seed: /(?<indent>\t+)wide && \(0, react_jsx_runtime\.jsx\)\("div", \{\n\t+className: clsx\(WorkspaceBrowser_module_css_default\.searchSlot,/g,
												apply: (src, m) =>
														subFirst(src, m.seed, (hit) => {
																const ind = hit.groups.indent
																const out = []
																out.push(`${ind}wide && !searchExpanded && (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {`)
																out.push(`${ind}\tlabel: t("menu.manage"),`)
																out.push(`${ind}\tside: "bottom",`)
																out.push(`${ind}\tdelayMs: 500,`)
																out.push(`${ind}\tchildren: (0, react_jsx_runtime.jsx)("button", {`)
																out.push(`${ind}\t\ttype: "button",`)
																out.push(`${ind}\t\tclassName: WorkspaceBrowser_module_css_default.iconButton,`)
																out.push(`${ind}\t\t"aria-label": t("menu.manage"),`)
																out.push(`${ind}\t\tonClick: () => {`)
																out.push(`${ind}\t\t\twindow.__dspSessionPin?.open?.();`)
																out.push(`${ind}\t\t},`)
																out.push(`${ind}\t\tchildren: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSettingsOutline16, { size: 16 })`)
																out.push(`${ind}\t})`)
																out.push(`${ind}}),`)
																return out.join('\n') + hit[0]
														}),
										},
								],
								assertions: [
										{ name: 'manage button rendered', test: (s) => s.includes('window.__dspSessionPin?.open?.()') },
										{ name: 'settings icon used', test: (s) => s.includes('IconSettingsOutline16') },
								],
						},
						{
								id: 'locale-zh',
								variants: [
										{
												seed: `"menu.addWorkspace": "添加工作区…",`,
												apply: (src, m) => subOnce(src, m.seed, m.seed + `\n\t\t\t"menu.manage": "管理工作区",`),
										},
								],
								assertions: [{ name: 'zh label', test: (s) => s.includes(`"menu.manage": "管理工作区"`) }],
						},
						{
								id: 'locale-en',
								variants: [
										{
												seed: `"menu.addWorkspace": "Add workspace…",`,
												apply: (src, m) => subOnce(src, m.seed, m.seed + `\n\t\t\t"menu.manage": "Manage workspace",`),
										},
								],
								assertions: [{ name: 'en label', test: (s) => s.includes(`"menu.manage": "Manage workspace"`) }],
						},
				],
		},
]

/* ------------------------------------------------------------- engine */

/** Marker proving THIS spec revision already ran (idempotence guard). */
export const PATCH_MARKER = SPEC_REVISION

/**
	* Apply one group to `src`.
	* @returns {{id: string, feature: string, status: 'applied'|'already'|'failed', steps: Array<{id: string, status: string, detail?: string}>, message?: string, source?: string}}
	*/
export function applyGroup(src, group) {
		if (group.steps.every((step) => step.assertions.every((a) => a.test(src)))) {
				return {
						id: group.id,
						feature: group.feature,
						status: 'already',
						steps: group.steps.map((step) => ({ id: step.id, status: 'already' })),
				}
		}
		let next = src
		for (const step of group.steps) {
				let applied = null
				let failure = 'no seed variant matched exactly once'
				for (const variant of step.variants) {
						let out = null
						try {
								out = variant.apply(next, variant)
						} catch (error) {
								failure = `variant error: ${error?.message ?? error}`
								continue
						}
						if (out !== null && out !== next) { applied = out; break }
				}
				if (applied === null) {
						return {
								id: group.id,
								feature: group.feature,
								status: 'failed',
								steps: [{ id: step.id, status: 'failed', detail: failure }],
								message: `${step.id}: ${failure}`,
						}
				}
				next = applied
		}
		// Re-read the produced text: "applied" must be proven, never assumed.
		const unmet = []
		for (const step of group.steps) {
				for (const a of step.assertions) if (!a.test(next)) unmet.push(`${step.id}:${a.name}`)
		}
		if (unmet.length > 0) {
				return {
						id: group.id,
						feature: group.feature,
						status: 'failed',
						steps: group.steps.map((step) => ({ id: step.id, status: 'unverified' })),
						message: 'post-apply assertions failed: ' + unmet.join(', '),
				}
		}
		return {
				id: group.id,
				feature: group.feature,
				status: 'applied',
				steps: group.steps.map((step) => ({ id: step.id, status: 'applied' })),
				source: next,
		}
}

/**
	* Apply every group to `src`, independently.
	* @returns {{source: string, groups: ReturnType<typeof applyGroup>[], applied: string[], failed: string[], unchanged: boolean}}
	*/
export function applyAllGroups(src, groups = GROUPS) {
		const reports = []
		let next = src
		const applied = []
		const failed = []
		for (const group of groups) {
				const report = applyGroup(next, group)
				reports.push(report)
				if (report.status === 'failed') { failed.push(group.id); continue }
				if (report.status === 'already') continue
				next = report.source
				applied.push(group.id)
		}
		return { source: next, groups: reports, applied, failed, unchanged: applied.length === 0 }
}

/** Non-mutating probe: which groups' anchors are present in `src` right now? */
export function auditBundle(src, groups = GROUPS) {
		return {
				marker: src.includes(PATCH_MARKER) || src.includes('function pinFirstSessions(sessions, pinnedSet)'),
				groups: groups.map((group) => {
						const steps = group.steps.map((step) => {
								const satisfied = step.assertions.every((a) => a.test(src))
								let matched = null
								for (const variant of step.variants) {
										if (typeof variant.seed === 'string') {
												const hits = src.split(variant.seed).length - 1
												if (hits === 1) { matched = { kind: 'literal', hits }; break }
												if (hits > 1) { matched = { kind: 'literal', hits, ambiguous: true }; break }
										} else {
												const re = new RegExp(variant.seed.source, variant.seed.flags.replace('g', ''))
												if (re.exec(src) !== null) { matched = { kind: 'regex', hits: 1 }; break }
										}
								}
								return { id: step.id, satisfied, matched }
						})
						const allSatisfied = steps.every((s) => s.satisfied)
						const canApply = steps.every((s) => s.satisfied || s.matched !== null)
						return {
								id: group.id,
								feature: group.feature,
								dshReleases: group.dshReleases,
								state: allSatisfied ? 'present' : canApply ? 'patchable' : 'missing',
								steps,
						}
				}),
		}
}

/**
	* Read a bundle and report per-group state WITHOUT writing. Backs
	* `patch-official.mjs --audit` — the one command a user on a broken machine
	* needs, since it names the feature whose anchors drifted.
	*/
export function auditBundleFile(path) {
		return { path, ...auditBundle(readFileSync(path, 'utf8')) }
}
