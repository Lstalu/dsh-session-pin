#!/usr/bin/env node
// lib/patch-official.mjs
// Applies the dsh-session-pin patch to the official workspace browser bundle
// (@deepseek-ai/dsh-client-ui-workspace/lib/client.js).
//
// Design notes (see lib/patch-spec.mjs for the seed rules):
//   - GROUPED     — one feature per group; groups apply independently, so an
//                   upstream change disables one feature, never all of them.
//   - VERIFIED    — after writing, every applied group's assertions are
//                   re-checked against the file on disk.
//   - REVERSIBLE  — the pristine file is kept as `<path>.bak-session-pin`, and
//                   the written output must pass `node --check` or it is rolled
//                   back.
//   - DIAGNOSABLE — `--audit` reports, per feature, whether the anchors are
//                   present / patchable / missing, without writing anything.
//
// Usable three ways:
//   1. import { resolveOfficialBundle, applyOfficialPatch } from ...  (cordis apply)
//   2. `node lib/patch-official.mjs [path-to-official-client.js]`     (apply)
//   3. `node lib/patch-official.mjs --audit [path]`                   (report only)
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { GROUPS, SPEC_REVISION, applyAllGroups, auditBundle } from './patch-spec.mjs'

// Re-exported so callers (host plugin, tests, CLI) need only this module.
export { GROUPS, SPEC_REVISION, auditBundle }

const PKG = '@deepseek-ai/dsh-client-ui-workspace'
const REL = join('lib', 'client.js')

/**
	* Candidate bundle paths, most-likely first. Every candidate is an install root
	* this plugin has seen in the wild: the DSH desktop app's vendored tree, the
	* portable `dsh-home`, the active profile, and plain `~/.dsh`.
	*/
export function resolveOfficialBundleCandidates(env = process.env) {
		const out = []
		const seen = new Set()
		const add = (p) => {
				if (!p) return
				const key = p.toLowerCase()
				if (seen.has(key)) return
				seen.add(key)
				out.push(p)
		}
		const dshHome = env.DSH_HOME && env.DSH_HOME.trim().length > 0 ? env.DSH_HOME.trim() : null
		const home = homedir()
		const roots = [
				dshHome ? join(dshHome, '..', 'resources', 'vendor', 'dsh') : null,
				dshHome ? join(dshHome, 'resources', 'vendor', 'dsh') : null,
				dshHome ? join(dshHome, 'profiles') : null,
				dshHome ? dshHome : null,
				join(home, '.dsh', 'profiles'),
				join(home, '.dsh'),
				dirname(join(home, '.dsh')),
		]
		for (const root of roots) {
				if (!root) continue
				add(join(root, 'node_modules', PKG, REL))
				add(join(root, 'profiles', 'node_modules', PKG, REL))
		}
		// Node resolution is the same mechanism the host uses to resolve the bundle it
		// actually serves (dsh-client-modules → createRequire(...).resolve), so it is
		// preferred over guessing whenever it answers.
		const resolvers = [createRequire(import.meta.url)]
		if (dshHome) resolvers.push(createRequire(join(dshHome, 'package.json')))
		resolvers.push(createRequire(join(home, 'package.json')))
		for (const req of resolvers) {
				try {
						add(fileURLToPath(req.resolve(`${PKG}/package.json`)).replace(/package\.json$/, REL))
				} catch { /* try next */ }
		}
		try {
				add(fileURLToPath(import.meta.resolve(`${PKG}/package.json`)).replace(/package\.json$/, REL))
		} catch { /* fall through */ }
		return out
}

/**
	* Resolve the official workspace client bundle path (first existing candidate).
	* Kept for API compatibility with callers written against the 0.2.x patcher.
	*/
export function resolveOfficialBundle(env = process.env) {
		for (const p of resolveOfficialBundleCandidates(env)) if (existsSync(p)) return p
		throw new Error(`could not locate ${PKG}/${REL} — pass the path, or set DSH_HOME / install in a searchable location`)
}

/** Installed version of the workspace bundle package, or null. */
export function bundleVersionOf(path) {
		try {
				const pkg = JSON.parse(readFileSync(join(dirname(dirname(path)), 'package.json'), 'utf8'))
				return typeof pkg?.version === 'string' ? pkg.version : null
		} catch {
				return null
		}
}

/** Human-readable one-block summary of a patch result. */
export function formatReport(result) {
		const lines = [`[dsh-session-pin] patch ${result.state} (spec ${result.specRevision})`]
		lines.push(`  target: ${result.target ?? '(none)'}${result.bundleVersion ? ` (v${result.bundleVersion})` : ' (version unknown)'}`)
		for (const group of result.groups) {
				const label = group.status === 'applied' ? 'ok   ' : group.status === 'already' ? 'had  ' : 'FAIL '
				lines.push(`  ${label}${group.id.padEnd(22)} ${group.feature}`)
				if (group.status === 'failed') lines.push(`        ↳ ${group.message}`)
		}
		if (result.attempts && result.attempts.length > 1) {
				for (const a of result.attempts.slice(0, -1)) lines.push(`  tried: ${a.target} — ${a.message}`)
		}
		if (result.state === 'failed' || result.state === 'partial') {
				lines.push('  → run `node lib/patch-official.mjs --audit` for per-anchor detail')
		}
		return lines.join('\n')
}

/* ---------------------------------------------------------------- applying */

function writeWithGuards(path, source) {
		const backup = `${path}.bak-session-pin`
		if (!existsSync(backup)) {
				try { copyFileSync(path, backup) } catch { /* best effort */ }
		}
		try {
				writeFileSync(path, source, 'utf8')
		} catch (error) {
				return { ok: false, message: `write failed: ${error?.message ?? error}` }
		}
		try {
				execFileSync(process.execPath, ['--check', path], { stdio: 'ignore' })
		} catch (error) {
				try { if (existsSync(backup)) copyFileSync(backup, path) } catch { /* ignore */ }
				return { ok: false, message: `patched output failed syntax check and was rolled back: ${error?.message ?? error}` }
		}
		return { ok: true }
}

/**
	* Try to patch ONE bundle file.
	* @param {string} path
	* @returns {{target: string, bundleVersion: string|null, specRevision: string, state: 'applied'|'already'|'partial'|'failed', groups: any[], message?: string}}
	*/
export function applyOfficialPatchTo(path) {
		const base = { target: path, bundleVersion: bundleVersionOf(path), specRevision: SPEC_REVISION }
		if (!existsSync(path)) return { ...base, state: 'failed', groups: [], message: `target not found: ${path}` }

		let src
		try {
				src = readFileSync(path, 'utf8')
		} catch (error) {
				return { ...base, state: 'failed', groups: [], message: `read failed: ${error?.message ?? error}` }
		}

		const run = applyAllGroups(src, GROUPS)
		if (run.failed.length === GROUPS.length) {
				return {
						...base,
						state: 'failed',
						groups: run.groups,
						message: `no group matched — this bundle is not a shape spec ${SPEC_REVISION} knows (v${base.bundleVersion ?? '?'})`,
				}
		}
		if (run.unchanged) return { ...base, state: 'already', groups: run.groups }

		const written = writeWithGuards(path, run.source)
		if (!written.ok) return { ...base, state: 'failed', groups: run.groups, message: written.message }

		// Re-read from disk and re-verify: "applied" must be proven, never assumed.
		const after = readFileSync(path, 'utf8')
		const verified = auditBundle(after, GROUPS)
		const groups = run.groups.map((g) => {
				if (g.status !== 'applied') return g
				const audited = verified.groups.find((x) => x.id === g.id)
				return audited && audited.state === 'present' ? g : { ...g, status: 'failed', message: 'post-write verification failed' }
		})
		const failed = groups.filter((g) => g.status === 'failed')
		return {
				...base,
				state: failed.length === 0 ? 'applied' : failed.length === groups.length ? 'failed' : 'partial',
				groups,
				message: failed.length > 0 ? `${failed.length} group(s) could not be applied: ${failed.map((f) => f.id).join(', ')}` : undefined,
		}
}

/**
	* Resolve and patch the official bundle, walking candidate install roots. A
	* candidate is accepted once at least one group applies; otherwise the next
	* candidate is tried, so a stale duplicate node_modules copy cannot mask a
	* compatible bundle elsewhere on the machine.
	*/
export function applyOfficialPatch(target, opts = {}) {
		const log = opts.logger ?? console
		const candidates = target ? [target] : resolveOfficialBundleCandidates(opts.env ?? process.env)
		if (candidates.length === 0) {
				const message = `could not locate ${PKG}/${REL}`
				log.error?.(`[dsh-session-pin] ${message}`)
				return { state: 'failed', target: null, bundleVersion: null, specRevision: SPEC_REVISION, groups: [], message, attempts: [] }
		}
		const attempts = []
		for (const candidate of candidates) {
				if (!existsSync(candidate)) {
						attempts.push({ target: candidate, message: 'not present' })
						continue
				}
				const result = applyOfficialPatchTo(candidate)
				attempts.push({ target: candidate, state: result.state, message: result.message ?? result.state })
				if (result.state === 'applied' || result.state === 'already' || result.state === 'partial') {
						return { ...result, attempts }
				}
		}
		const last = attempts[attempts.length - 1] ?? { target: null, message: 'no candidate' }
		return {
				state: 'failed',
				target: last.target,
				bundleVersion: last.target ? bundleVersionOf(last.target) : null,
				specRevision: SPEC_REVISION,
				groups: [],
				message: `no compatible ${PKG} bundle found (${attempts.length} candidate(s) tried)`,
				attempts,
		}
}

/** Audit every existing candidate bundle without writing anything. */
export function auditOfficialBundles(env = process.env) {
		return resolveOfficialBundleCandidates(env)
				.filter((p) => existsSync(p))
				.map((p) => ({ path: p, version: bundleVersionOf(p), ...auditBundle(readFileSync(p, 'utf8'), GROUPS) }))
}

/* --------------------------------------------------------------------- CLI */

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
		const argv = process.argv.slice(2)
		const explicit = argv.find((a) => !a.startsWith('--'))
		if (argv.includes('--audit')) {
				const rows = explicit
						? [{ path: explicit, version: bundleVersionOf(explicit), ...auditBundle(readFileSync(explicit, 'utf8'), GROUPS) }]
						: auditOfficialBundles()
				if (rows.length === 0) {
						console.error('no bundle found — pass an explicit path: node lib/patch-official.mjs --audit <path-to-client.js>')
						process.exit(1)
				}
				console.log(`dsh-session-pin patch spec ${SPEC_REVISION} — features: ${GROUPS.map((g) => g.id).join(', ')}`)
				for (const row of rows) {
						console.log(`\n${row.path}${row.version ? `  (v${row.version})` : ''}`)
						console.log(`  patched marker: ${row.marker ? 'present' : 'absent'}`)
						for (const group of row.groups) {
								const tag = group.state === 'present' ? 'ok  ' : group.state === 'patchable' ? 'todo' : 'MISS'
								console.log(`  ${tag} ${group.id.padEnd(22)} ${group.feature}`)
								for (const step of group.steps) {
										if (step.satisfied) continue
										const why = step.matched ? step.matched.kind : 'no seed matched'
										console.log(`        ↳ ${step.id}: ${why}${step.matched?.ambiguous ? ` (ambiguous: ${step.matched.hits} hits)` : ''}`)
								}
						}
				}
				process.exit(0)
		}
		const result = applyOfficialPatch(explicit)
		const text = formatReport(result)
		if (result.state === 'failed') {
				console.error(text)
				process.exit(1)
		}
		console.log(text)
}
