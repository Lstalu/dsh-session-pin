/**
	* Offline proof that the grouped patch spec still fits the official bundle.
	*
	* This is the alarm the 0.2.1 release was missing: the patch is version-shaped,
	* and without a fixture test a DSH upgrade only shows up as "the gear button
	* disappeared on someone else's machine". Run it before every release, and
	* after any DSH upgrade:
	*
	*     node tests/patch-fixtures.test.mjs
	*
	* No network, no DSH install required — fixtures/ holds the pristine upstream
	* bundles (see fixtures/README.md for provenance).
	*/
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GROUPS, SPEC_REVISION } from '../lib/patch-spec.mjs'
import { applyOfficialPatch, applyOfficialPatchTo, auditBundle, bundleVersionOf, resolveOfficialBundleCandidates } from '../lib/patch-official.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')

const FIXTURES = [
		{ version: '0.1.0-rc.7', file: 'fixtures/client-0.1.0-rc.7.js', sha256: '2df5e06d97b8279fac1ee02c7d743440' },
		{ version: '0.1.0-rc.8', file: 'fixtures/client-0.1.0-rc.8.js', sha256: '6c5e9b83b62460ab3f4685ee74dc5c9e' },
		{ version: '0.1.5-rc.1', file: 'fixtures/client-0.1.5-rc.1.js', sha256: '383b9ef779366c13d818500b64888963' },
]

const checks = []
const check = (label, passed, value) => {
		checks.push([label, !!passed, value])
		console.log(`${passed ? 'PASS' : 'FAIL'} ${label}${value !== undefined ? ' => ' + value : ''}`)
}

const sandbox = mkdtempSync(join(tmpdir(), 'dsp-fixtures-'))
const stage = (name, source) => {
		const p = join(sandbox, `${name}.js`)
		writeFileSync(p, source, 'utf8')
		return p
}
const syntaxOk = (path) => {
		try {
				execFileSync(process.execPath, ['--check', path], { stdio: 'pipe' })
				return true
		} catch {
				return false
		}
}

try {
		console.log(`-- spec ${SPEC_REVISION}, ${GROUPS.length} feature group(s): ${GROUPS.map((g) => g.id).join(', ')}\n`)

		/* 1. fixtures are the pristine upstream bytes --------------------------------- */
		for (const f of FIXTURES) {
				const buf = readFileSync(join(repo, f.file))
				const sha = createHash('sha256').update(buf).digest('hex').slice(0, 32)
				check(`fixture ${f.version} matches published sha256`, sha === f.sha256, sha)
				check(`fixture ${f.version} starts unpatched`, !buf.includes('pinFirstSessions'), 'no marker')
		}

		/* 2. every group applies to every fixture, and the result still parses ------- */
		for (const f of FIXTURES) {
				const pristine = readFileSync(join(repo, f.file), 'utf8')
				const target = stage(`target-${f.version}`, pristine)
				const result = applyOfficialPatchTo(target)

				check(`${f.version}: all ${GROUPS.length} groups applied`, result.groups.every((g) => g.status === 'applied'),
						result.groups.map((g) => `${g.id}=${g.status}`).join(' '))
				check(`${f.version}: reported state is "applied"`, result.state === 'applied', result.state)
				check(`${f.version}: patched output passes node --check`, syntaxOk(target), 'node --check ok')

				const out = readFileSync(target, 'utf8')
				check(`${f.version}: gear button present`, out.includes('window.__dspSessionPin?.open?.()') && out.includes('IconSettingsOutline16'))
				check(`${f.version}: zh/en manage labels present`, out.includes('"menu.manage": "管理工作区"') && out.includes('"menu.manage": "Manage workspace"'))
				check(`${f.version}: pinned-first ordering wired`, out.includes('pinFirstSessions(group.sessions, pinnedSet)') && out.includes('}), pinnedSet)'))
				check(`${f.version}: window bus wired into WorkspaceBrowser`, out.includes('window.__dspSessionPin?.get?.()') && out.includes('dsp:session-pin'))

				/* 3. idempotence: a second pass is a no-op -------------------------------- */
				const again = applyOfficialPatchTo(target)
				check(`${f.version}: second pass is a no-op`, again.state === 'already', again.state)
				check(`${f.version}: second pass leaves bytes untouched`, readFileSync(target, 'utf8') === out, 'byte-identical')

				/* 4. audit agrees with what is on disk ----------------------------------- */
				const audit = auditBundle(out)
				check(`${f.version}: audit reports every group present`, audit.groups.every((g) => g.state === 'present'),
						audit.groups.map((g) => `${g.id}=${g.state}`).join(' '))
		}

		/* 5. per-group isolation: upstream drift kills ONE feature, not all ---------- */
		{
				const pristine = readFileSync(join(repo, 'fixtures/client-0.1.0-rc.8.js'), 'utf8')
				// Simulate the next upstream rename: SessionTree's prop list gains `home2`.
				const drifted = pristine.replace(
						', setSessionOrder, home, t }) {',
						', setSessionOrder, home, home2, t }) {',
				)
				check('isolation: drift fixture actually changed', drifted !== pristine)
				const before = auditBundle(drifted)
				check('isolation: audit flags pin-order as still patchable after drift',
						before.groups.find((g) => g.id === 'pin-order')?.state === 'patchable',
						before.groups.map((g) => `${g.id}=${g.state}`).join(' '))

				const target = stage('target-drifted', drifted)
				const result = applyOfficialPatchTo(target)
				const status = Object.fromEntries(result.groups.map((g) => [g.id, g.status]))
				check('isolation: drifted group still applies (signature seeds are prop-agnostic)', status['pin-order'] === 'applied', status['pin-order'])
				check('isolation: unrelated groups unaffected', status['manage-button'] === 'applied' && status['pin-order-flat'] === 'applied')
				check('isolation: patched drifted bundle parses', syntaxOk(target), 'node --check ok')

				// Now drift the gear button's anchor: only manage-button may fail.
				const drifted2 = pristine.replace(
						'className: clsx(WorkspaceBrowser_module_css_default.searchSlot,',
						'className: clsx(WorkspaceBrowser_module_css_default.searchSlotRENAMED,',
				)
				check('isolation: button-drift fixture actually changed', drifted2 !== pristine)
				const target2 = stage('target-drifted-button', drifted2)
				const result2 = applyOfficialPatchTo(target2)
				const status2 = Object.fromEntries(result2.groups.map((g) => [g.id, g.status]))
				check('isolation: button group fails on renamed anchor', status2['manage-button'] === 'failed', status2['manage-button'])
				check('isolation: ordering groups still applied despite button failure',
						status2['pin-order'] === 'applied' && status2['pin-order-flat'] === 'applied' && status2['pinned-prop-plumbing'] === 'applied')
				check('isolation: partial state reported', result2.state === 'partial', result2.state)
				check('isolation: partially patched bundle parses', syntaxOk(target2), 'node --check ok')
		}

		/* 6. resolution: the candidate walk finds a bundle under a fresh DSH_HOME ---- */
		{
				const { mkdirSync, copyFileSync } = await import('node:fs')
				const fakeHome = mkdtempSync(join(tmpdir(), 'dsp-home-'))
				// Layout mirrors the portable desktop build: <DSH_HOME>/resources/vendor/dsh
				const dshHome = join(fakeHome, 'dsh-home')
				const bundleDir = join(dshHome, 'resources', 'vendor', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-client-ui-workspace', 'lib')
				mkdirSync(bundleDir, { recursive: true })
				const bundlePath = join(bundleDir, 'client.js')
				copyFileSync(join(repo, 'fixtures/client-0.1.0-rc.7.js'), bundlePath)
				writeFileSync(join(dirname(dirname(bundlePath)), 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-workspace', version: '0.1.0-rc.7' }), 'utf8')

				const env = { ...process.env, DSH_HOME: dshHome }
				const candidates = resolveOfficialBundleCandidates(env)
				check('resolution: vendored desktop layout is a candidate', candidates.some((p) => p === bundlePath), bundlePath)
				const result = applyOfficialPatch(null, { env, logger: { error() {}, info() {} } })
				check('resolution: patch walks to that candidate', result.target === bundlePath, result.target)
				check('resolution: bundle version detected', bundleVersionOf(bundlePath) === '0.1.0-rc.7', bundleVersionOf(bundlePath))
				check('resolution: patched install parses', syntaxOk(bundlePath), 'node --check ok')
				rmSync(fakeHome, { recursive: true, force: true })
		}
} finally {
		rmSync(sandbox, { recursive: true, force: true })
}

const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
console.log(failed.length === 0
		? 'RESULT: patch spec fits every fixture ✔'
		: `RESULT: ${failed.length} failing check(s) ✘ — rebase lib/patch-spec.mjs for these bundles`)
process.exit(failed.length === 0 ? 0 : 1)
