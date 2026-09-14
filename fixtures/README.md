# Patch fixtures — pristine upstream bundles

These files are **byte-for-byte copies of the published npm package**, kept in the
repo so the patch spec can be tested offline. They are the tripwire that turns a
DSH upgrade from "the gear button vanished on someone else's machine" into a
failing test on this machine:

```sh
node tests/patch-fixtures.test.mjs     # 50 checks, no network, no DSH install
```

| file | package version | sha256 |
| --- | --- | --- |
| `client-0.1.0-rc.7.js` | `@deepseek-ai/dsh-client-ui-workspace@0.1.0-rc.7` | `2df5e06d97b8279fac1ee02c7d743440519c8dda7a7bebe9b988a224371449bf` |
| `client-0.1.0-rc.8.js` | `@deepseek-ai/dsh-client-ui-workspace@0.1.0-rc.8` | `6c5e9b83b62460ab3f4685ee74dc5c9eb0cba1595a5b6a8a258f6480b30204c6` |
| `client-0.1.5-rc.1.js` | `@deepseek-ai/dsh-client-ui-workspace@0.1.5-rc.1` | `383b9ef779366c13d818500b6488896328b189f156addbaa480c835e902edd5f` |

Each file is the package's `lib/client.js` exactly as published:

```
https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-workspace/-/dsh-client-ui-workspace-<version>.tgz
```

## Why the whole file, and not a trimmed excerpt

The patch anchors on text spread across a 4,400-line bundle (helper insertion
point, two component signatures, a memo body, JSX call sites, two locale
tables). Trimming it would test a bundle that does not exist and would hide
exactly the breakage it is meant to catch. These are un-minified, JSDoc-carrying
build artifacts, 110–130 KB each; they are test data, never shipped
(`package.json` → `files` lists only `lib`, docs and metadata).

## Adding a fixture for a new DSH release

```sh
curl -L -o uws.tgz https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-workspace/-/dsh-client-ui-workspace-<version>.tgz
tar -xzf uws.tgz package/lib/client.js
cp package/lib/client.js fixtures/client-<version>.js
node -e "console.log(require('crypto').createHash('sha256').update(require('fs').readFileSync('fixtures/client-<version>.js')).digest('hex'))"
```

Then add the version (file, hash) to `FIXTURES` in
`tests/patch-fixtures.test.mjs`, extend `lib/patch-spec.mjs` until the new
fixture passes, and update the compatibility table in `README.md`.

> `.gitattributes` pins `fixtures/client-*.js` as `-text -diff`, so a Windows
> checkout with `core.autocrlf=true` cannot rewrite their line endings and break
> the asserted hashes.
