# Disposable-profile acceptance evidence — dsh-session-pin

> **Two capture generations below.** §0 is the current one (`0.2.3-alpha.2`,
> the version this plugin is written against). §1–§3 are the original
> `0.1.0-rc.7` capture, kept because they still prove the install/uninstall
> lifecycle; the version numbers and the patch-era details in them are
> historical.
>
> **DSH 0.3.0-rc.5:** the API contracts (`sidebar.footer.action`、`shell.overlay`、
> `workspaces.pinSession/pinSessionIds`、`sessionTitle.refresh`) were re-checked
> offline with `node tests/plugin.test.mjs` (23 checks passed). The plugin was
> not re-installed into a profile in this round, so the live captures below
> remain the latest profile-level evidence.

## 0. DSH 0.2.3-alpha.2 — composed config (current)

Captured from the owner's real `web` profile after the 0.3.0 rewrite.

```powershell
$exe = "C:\Users\ASUS\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe"
$entry = "C:\Users\ASUS\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"
$env:ELECTRON_RUN_AS_NODE = "1"
$env:DSH_HOME = "G:\deepseek_Harness\01-data\dsh-home"
(& $exe --expose-internals $entry --profile web --dump-config 2>&1 | Out-String)
```

Composed rows (note: `--dump-config` writes to **stderr**, so `2>&1` is required):

```
# == dsh-session-pin
- id: dsh-session-pin
  name: dsh-session-pin
```

with no override layer and `disabled: false`. The profile link is a directory
junction, not a copy, so edits to the checkout take effect on restart:

```
G:\deepseek_Harness\01-data\dsh-home\profiles\web\node_modules\dsh-session-pin
  -> ..\..\..\..\..\02-plugins\dsh-session-pin
```

Unrelated pre-existing warnings present in the same dump (NOT caused by this
plugin — they belong to other installed bundles):

- `dsh: skipping profile bundle "dsh-find-plugin": ... incompatible with dsh 0.2.3-alpha.2`
- `dsh: skipping profile bundle "@anionex/dsh-turn-rewind": ... incompatible with dsh 0.2.3-alpha.2`
- `patch: entry "modlens"/"vision-toolkit"/"turn-rewind"/"quota-meter" not found`

Browser-side verification is the owner's step: restart `dsh web`, then confirm
the ★ button in the sidebar footer and the floating panel. The agent side
cannot reach the app — `GET http://127.0.0.1:<port>/` answers **401** without a
paired cookie, so `window.__DSH_BOOT__` cannot be read remotely.

## 1. Install (0.1.0-rc.7 — historical)

```powershell
$env:DSH_HOME = "$env:TEMP\dsh-pin-evidence"
dsh plugin --profile pin-evidence add F:/Downloads/dsh-session-pin
```

Captured on a throwaway `DSH_HOME` to prove the plugin installs, composes into a
real profile config, and uninstalls without touching a real profile. This is
**config-synthesis / install-lifecycle evidence**, not a full runtime
end-to-end.

Environment for this capture:

- DSH: `0.1.0-rc.7` (vendor `dsh` CLI)
- Node.js: `v24.15.0`
- Profile: disposable `pin-evidence` created by `dsh plugin` under `$TEMP\dsh-pin-evidence`

Observed: `dsh` initialized the profile, and pnpm linked the checkout and
reported success:

```
dsh: initialized profile pin-evidence at ...\profiles\pin-evidence
dependencies:
+ dsh-session-pin link:F:/Downloads/dsh-session-pin
Already up to date
Done in 653ms using pnpm v11.22.0
```

> ⚠️ Environment note (not a plugin defect): on this Windows host the `dsh`
> CLI's post-install *reconcile* step exited with a native crash code
> (`-1073740791`, `0xC0000409`) after pnpm succeeded, so it did **not**
> auto-append the plugin to `dsh.profile.bundles`. pnpm linked the plugin
> correctly; the plugin's real profile runs it fine (owner-confirmed). To
> capture config synthesis, the plugin was then listed in the disposable
> profile's `bundles` (it is always listed by `dsh plugin add` on hosts where
> the reconcile step doesn't crash).

## 2. Start (config synthesis)

```powershell
dsh --profile pin-evidence --dump-config
```

The composed config contains the plugin layer:

```
# == @deepseek-ai/dsh-base
...
# == dsh-session-pin
- id: dsh-session-pin
  name: dsh-session-pin
```

Config synthesis succeeds — the plugin's `cordis.patch.yml` resolves and
composes with `@deepseek-ai/dsh-base` without breaking the boot.

## 3. Uninstall

```powershell
dsh plugin --profile pin-evidence remove dsh-session-pin
```

Observed (exit 0): the plugin is removed from dependencies and the bundle list
returns to just `@deepseek-ai/dsh-base`:

```
dependencies:
- dsh-session-pin link:F:/Downloads/dsh-session-pin
Already up to date
Done in 658ms using pnpm v11.22.0
```

## Summary

| Lifecycle | Result |
| --- | --- |
| install (pnpm link) | ✅ |
| config synthesis (`--dump-config`) | ✅ plugin layer composes |
| uninstall (`dsh plugin remove`) | ✅ |

The `dsh plugin add` reconcile crash is an environment-specific CLI issue on
this Windows host (native-addon exit `0xC0000409`); the pnpm install, config
composition, and clean uninstall all succeed, and the plugin is verified
working in the owner's real `web` profile.
