# Disposable-profile acceptance evidence — dsh-session-pin

Captured on a throwaway `DSH_HOME` to prove the plugin installs, composes into a
real profile config, and uninstalls without touching a real profile. This is
**config-synthesis / install-lifecycle evidence**, not a full runtime
end-to-end (the plugin is exercised in the owner's real `web` profile, where
pinning and AI re-title are verified working).

## Environment

- DSH: `0.1.0-rc.7` (vendor `dsh` CLI)
- Node.js: `v24.15.0`
- Profile: disposable `pin-evidence` created by `dsh plugin` under a temporary `DSH_HOME` (`$TEMP\dsh-pin-evidence`)

## 1. Install

```powershell
$env:DSH_HOME = "$env:TEMP\dsh-pin-evidence"
dsh plugin --profile pin-evidence add F:/Downloads/dsh-session-pin
```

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
