# OpenCode: verified claims, pinned to 65d023de (package version 2.4.5, branch dev)

Marks: [kode: path:line@65d023de] read in the pinned commit; [docs: path] MDX page at the pinned commit (a lead; code wins); [lokal] run locally; [unverified].
Inputs: `fetch.sh` (into `.sources/opencode`), `code-files.txt`, `pages.txt`, `build_profile.py` -> `opencode-profile.json` (every claim there carries a mark with file:line). `reference.md` is an older unpinned survey, a lead only.

## Corrections to reference.md and the plan

- C1. The pin is NOT the `v2.4.5` tag. Tag v2.4.5 = 891bb1ba; 65d023de is dev with package version 2.4.5, 143 commits ahead and 1 behind [lokal: gh api compare].
- C2. Hooks in code are 22, not 21: session has 15 (reference.md missed `experimental.idle`), plus permission 1, push 1, shell 1, tool 2, aisdk 2 [kode: packages/plugin/src/effect/session.ts SessionHooks]. Code-only (not in docs): `session.experimental.idle`, `aisdk.sdk`, `aisdk.language`. `title` and `generate` are documented.
- C3. Only `tool.execute.before` has a typed failure channel [kode: packages/core/src/plugin/hooks.ts "Only tool execute.before may fail"]. `permission.evaluate` blocks by setting effect=deny, but only after configured and managed denies, which are final [kode: packages/core/src/permission.ts:251-258]. All other hooks: a throw in the Promise variant is a defect (wrapped in Effect.promise) [kode: packages/plugin/src/promise/adapter.ts]; runtime effect on the turn [unverified].
- C4. `baseURL` is not a named provider setting; it is a free provider option passed to the provider package [kode: packages/schema/src/provider.ts "every other key is a provider option"]; docs show it under `settings` [docs: providers.mdx].
- C5. OPENCODE_CONFIG_PROJECT_DISABLE exists as well as OPENCODE_DISABLE_PROJECT_CONFIG [kode: packages/cli/src/server-process.ts:125].
- C6. Plugin control list `"*"`, `"-id"`, `"id.*"` is in the docs; code read here shows only `-target` removal [kode: packages/core/src/config/plugin/source.ts]. Wildcards [unverified].
- C7. Package names in pinned code: `@opencode/plugin`, `@opencode/sdk`, `@opencode/client` [kode: packages/*/package.json]. `@opencode/plugin` root export is the Promise API, `./effect` the Effect API.

## Schema, live vs pinned

- Schema is generated from `Config.Info` (Effect) merged with frozen V1 `config-v1.json` [kode: packages/schema/script/config-schema.ts]. 31 V2 keys (incl. `$schema`) + 19 V1-only keys = 50 [kode: packages/schema/src/config.ts, config-v1.json].
- [lokal] I ran the pinned `config-schema.ts` (bun, effect@4.1.0, in a scratch copy) and compared with https://opencode.ai/config.json on 2026-12-07: JSON-identical (50 properties, same `$defs`). No difference found. `build_profile.py` prints a live key-set diff to stderr; it is not an input to the JSON.
- No `hooks`, `sandbox` or `env` key in either key set [kode: derived in build_profile.py].
- V1 keys ignored with warning: `logLevel, server, subagent_depth, layout` [kode: packages/core/src/config/normalize.ts:45]; the rest migrate in memory.

## Permissions order

Last match wins: `rules.findLast(...)` [kode: packages/core/src/permission/policy.ts:100]; later layer is matched before its base [policy.ts:115]; no match = ask [policy.ts:125]; deny > ask > allow over resources [policy.ts:136-138]; saved `always` approvals only settle `ask` [policy.ts:118]. `*` = `.*` (matches `/`), `?` = `.`, trailing ` *` optional [kode: packages/core/src/util/wildcard.ts:9-12]. Global rules appended to each agent, then agent rules [kode: packages/core/src/config/plugin/agent.ts].

## Not verified

- Whether `opencode run --format json` is NDJSON event lines [unverified; flag values default|json are in code].
- Agent `request` headers/body being sent [unverified].
- Runtime effect of a thrown error in a non-tool hook [unverified].
- Plugin npm install behaviour beyond the `follows` doc comment [kode: packages/util/src/npm.ts]; install itself not run.
- Vendor analytics: none found in core/cli/util/server grep, not every package searched [unverified].
- Plugin control-list wildcards (C6); TUI/GUI plugin APIs (not fetched); OpenCode Console internals.
