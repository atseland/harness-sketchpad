#!/usr/bin/env python3
# Builds opencode-profile.json from the sources pinned by fetch.sh (.sources/opencode, commit 65d023de, v2.4.5).
# Run: python3 -I docs/sources/opencode/build_profile.py   (reads only .sources/opencode, writes opencode-profile.json)
# Every claim carries a source mark: [kode: path:line@sha12] [docs: path@sha12] [lokal: ...] [uverifisert].
# Line numbers are looked up in the pinned files by needle (so a changed pin fails the build, not silently drifts).
# The live schema (live-config.schema.json) is NOT an input to the JSON; it is only diffed against the pinned code
# on stderr, so the committed JSON stays reproducible even when opencode.ai/config.json moves.
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
S = os.path.join(HERE, "../../../.sources/opencode")
SHA = open(os.path.join(S, "REVISION")).read().strip()
assert SHA == "65d023de3aa8f407743901e12e521d0ea9bcccab", SHA
R = SHA[:8]
CODE = os.path.join(S, "code")
DOCS = os.path.join(S, "docs")
DOCROOT = "services/site/src/docs/content/"


def read(path):
    return open(os.path.join(CODE, path), encoding="utf8").read()


def doc(page):
    return open(os.path.join(DOCS, page + ".mdx"), encoding="utf8").read()


def cite(path, needle, nth=1):
    """[kode: path:line@sha] for the nth line containing needle; fails the build if it is absent."""
    hits = [i + 1 for i, line in enumerate(read(path).split("\n")) if needle in line]
    assert len(hits) >= nth, f"{path} lacks (x{nth}): {needle}"
    return f"[kode: {path}:{hits[nth - 1]}@{R}]"


def d(page, needle=None):
    if needle is not None:
        assert needle in doc(page), f"docs {page} lacks: {needle}"
    return f"[docs: {DOCROOT}{page}.mdx@{R}]"


# ------------------------------------------------------------------ config keys
cfg_src = read("packages/schema/src/config.ts")
info_block = re.search(r"export class Info extends Schema\.Class<Info>\(\"Config\.Info\"\)\(\{\n(.*?)\n\}\) \{\}", cfg_src, re.S).group(1)
v2_keys = []
for m in re.finditer(r"^  (\$?[a-z_]+): (.*?)(?=^  \$?[a-z_]+: |\Z)", info_block, re.S | re.M):
    desc = re.search(r'description:\s*\n?\s*"((?:[^"\\]|\\.)*)"', m.group(2))
    v2_keys.append({"key": m.group(1), "description": desc.group(1) if desc else ""})
assert len(v2_keys) == 31, len(v2_keys)  # $schema + 30
v2_names = [k["key"] for k in v2_keys]

v1 = json.loads(read("packages/schema/script/config-v1.json"))["$defs"]["Config"]["properties"]
v1_names = list(v1)
v1_only = [k for k in v1_names if k not in v2_names]
shared = [k for k in v1_names if k in v2_names]
assert len(v1_only) == 19, v1_only

norm = read("packages/core/src/config/normalize.ts")
IGNORED_TOP = re.search(r"const unsupportedTopLevel = \[(.*?)\]", norm).group(1)
ignored_top = re.findall(r'"(\w+)"', IGNORED_TOP)
# V1 key -> V2 behaviour. Each needle must occur in normalize.ts, so a wrong row fails the build.
V1_MAP = {
    "snapshot": ("snapshots", 'own(input, "snapshot")'),
    "autoupdate": ("update", 'own(input, "autoupdate")'),
    "autoshare": ("share", 'own(input, "autoshare")'),
    "attachment": ("media", 'own(input, "attachment")'),
    "reference": ("references", "input.reference"),
    "command": ("commands", "input.command"),
    "small_model": ("agents.title.model", 'own(input, "small_model")'),
    "mode": ("agents (mode: primary)", "input.mode"),
    "agent": ("agents", "input.agent"),
    "tools": ("permissions (tool:false -> deny rule)", "input.tools"),
    "permission": ("permissions", "input.permission"),
    "provider": ("providers", "input.provider"),
    "plugin": ("plugins", "input.plugin"),
    "enabled_providers": ("policies provider.use", '"enabled_providers"'),
    "disabled_providers": ("policies provider.use", '"disabled_providers"'),
}
v1_aliases = []
for k in v1_only:
    if k in ignored_top:
        v1_aliases.append({"key": k, "status": "ignored-with-warning", "v2": None})
    elif k == "subagent_depth":
        v1_aliases.append({"key": k, "status": "ignored-with-warning", "v2": "experimental.subagent_depth"})
    else:
        v2, needle = V1_MAP[k]
        assert needle in norm, (k, needle)
        v1_aliases.append({"key": k, "status": "migrated-in-memory", "v2": v2})
assert "subagent_depth" in ignored_top and set(V1_MAP) | set(ignored_top) == set(v1_only), (set(v1_only) ^ (set(V1_MAP) | set(ignored_top)))
for a in v1_aliases:
    a["source"] = [cite("packages/core/src/config/normalize.ts", "const unsupportedTopLevel") if a["status"] != "migrated-in-memory" else cite("packages/core/src/config/normalize.ts", V1_MAP[a["key"]][1]),
                   cite("packages/schema/script/config-schema.ts", "Fields only V1 understands are marked deprecated")]

exp_src = read("packages/schema/src/config/experimental.ts")
flag_src = read("packages/schema/src/config/flag.ts")
reg = re.search(r"export const registry = \{(.*?)\n\} as const", flag_src, re.S).group(1)
flag_keys = re.findall(r"^  ([a-z_]+):", reg, re.M)
exp_explicit = re.findall(r"^  ([a-z_]+): ", exp_src.split("export class Info")[1], re.M)
exp_keys = sorted(set(exp_explicit + flag_keys))
v1_experimental = sorted(json.loads(read("packages/schema/script/config-v1.json"))["$defs"]["Config"]["properties"]["experimental"].get("properties", {}))
exp_ignored = re.findall(r'"(\w+)"', re.search(r"const unsupportedExperimental = \[(.*?)\]", norm, re.S).group(1))

# live schema vs pinned code (stderr only)
live_path = os.path.join(S, "live-config.schema.json")
if os.path.exists(live_path):
    live = json.load(open(live_path))
    live_keys = list(live["properties"])
    mine = set(v2_names) | set(v1_only)
    if set(live_keys) != mine:
        print("LIVE SCHEMA DIFFERS from pinned code: only live", sorted(set(live_keys) - mine), "only pinned", sorted(mine - set(live_keys)), file=sys.stderr)
    else:
        print(f"live schema top-level keys == pinned code ({len(live_keys)})", file=sys.stderr)

# ------------------------------------------------------------------ locations and precedence
disc = "packages/core/src/config/discovery.ts"
corecfg = "packages/core/src/config.ts"
srv = "packages/cli/src/server-process.ts"
glob = "packages/util/src/global-roots.ts"
locations = {
    "fileNames": ["opencode.json", "opencode.jsonc"],
    "globalDir": {"path": "$XDG_CONFIG_HOME/opencode (default ~/.config/opencode); OPENCODE_CONFIG_DIR replaces it",
                  "source": [cite(glob, "const config = process.env.XDG_CONFIG_HOME"), cite("packages/util/src/global.ts", "process.env.OPENCODE_CONFIG_DIR ?? Path.config")]},
    "globalDirAlsoHolds": ["agents/", "commands/", "skills/ (and skill/)", "plugins/", "AGENTS.md"],
    "project": {"direct": "opencode.json(c) in cwd and every parent up to the filesystem root",
                "dotOpencode": ".opencode/ in cwd and every parent (opencode.json(c) plus agents/ commands/ skills/ plugins/)",
                "source": [cite(disc, 'const candidates = [".claude", ".agents", ".opencode", ...names.toReversed()]'), cite(disc, "direct: visible.filter")]},
    "systemDir": {"darwin": "/Library/Application Support/opencode", "linux": "/etc/opencode", "win32": "%ProgramData%\\opencode",
                  "source": [cite(disc, "export function systemDirectory")]},
    "macosMdm": {"domain": "ai.opencode.managed",
                 "paths": ["/Library/Managed Preferences/<user>/ai.opencode.managed.plist", "/Library/Managed Preferences/ai.opencode.managed.plist"],
                 "note": "first existing path wins; converted with plutil; only read on darwin with the platform system dir",
                 "source": [cite(disc, "export function preferencePaths"), cite(corecfg, '"plutil"')]},
    "compatDirs": {"claude": [".claude/ (global ~/.claude and project) skills; CLAUDE.md fallback for instructions"], "agents": [".agents/ (global ~/.agents and project) skills"],
                   "source": [cite(disc, "const globalClaudeDirectory"), cite(disc, "const globalAgentsDirectory")]},
    "overlay": {"path": "<globalDir>/project/<projectID>", "gate": "experimental flag project_overlay", "source": [cite(disc, "export const overlay"), cite(corecfg, "project_overlay")]},
}
precedence_low_to_high = [
    {"layer": "managed policies only (the `policies` of the system dir and MDM plist, loaded first because policies evaluate earliest-loaded first)", "source": [cite(corecfg, "const managedPolicies = managed")]},
    {"layer": "integration documents (connected OpenCode Console workspace)", "source": [cite(corecfg, "...integrated.map((result) => result.document)")]},
    {"layer": "well-known remote config documents", "source": [cite(corecfg, "...wellknownDocuments.flat()")]},
    {"layer": "global dir: opencode.json(c) then the dir entry", "source": [cite(corecfg, "...globalSupplementary")]},
    {"layer": "OPENCODE_CONFIG (explicit file)", "source": [cite(corecfg, "...explicit,")]},
    {"layer": "project direct opencode.json(c), farthest to closest", "source": [cite(corecfg, "...direct,")]},
    {"layer": "project .opencode/ dirs, farthest to closest", "source": [cite(corecfg, "...projectSupplementary")]},
    {"layer": "personal project overlay (only with project_overlay flag)", "source": [cite(corecfg, "...(overlay?.present")]},
    {"layer": "OPENCODE_CONFIG_CONTENT (inline JSON/JSONC)", "source": [cite(corecfg, "const above = [...content, ...managedSettings]")]},
    {"layer": "managed settings: system dir, then macOS MDM plist (highest; policies stripped, they were loaded first)", "source": [cite(corecfg, "const above = [...content, ...managedSettings]"), cite(corecfg, "MDM")]},
]
env_overrides = [
    {"name": "OPENCODE_CONFIG", "effect": "extra explicit config file", "source": cite(srv, "file: process.env.OPENCODE_CONFIG,")},
    {"name": "OPENCODE_CONFIG_DIR", "effect": "replaces the global config dir", "source": cite(srv, "directory: process.env.OPENCODE_CONFIG_DIR")},
    {"name": "OPENCODE_CONFIG_CONTENT", "effect": "inline config, above project and below managed", "source": cite(srv, "content: process.env.OPENCODE_CONFIG_CONTENT")},
    {"name": "OPENCODE_CONFIG_PROJECT_DISABLE", "effect": "skip project config (alias OPENCODE_DISABLE_PROJECT_CONFIG)", "source": cite(srv, "process.env.OPENCODE_CONFIG_PROJECT_DISABLE ?? process.env.OPENCODE_DISABLE_PROJECT_CONFIG")},
    {"name": "OPENCODE_DISABLE_CLAUDE_CODE", "effect": "no .claude skills and no CLAUDE.md fallback (_SKILLS / _PROMPT variants split the two)", "source": cite(srv, "truthy(process.env.OPENCODE_DISABLE_CLAUDE_CODE) ||")},
    {"name": "OPENCODE_FLAGS", "effect": "comma list of experimental flags, e.g. all,-media_blob", "source": cite("packages/schema/src/config/flag.ts", "OPENCODE_FLAGS")},
    {"name": "OPENCODE_PASSWORD", "effect": "server password (also OPENCODE_SERVER_PASSWORD, deleted from the child env)", "source": cite(srv, "delete process.env.OPENCODE_PASSWORD")},
]
merge_semantics = [
    {"claim": "scalars: closest/highest layer wins; plugins, skills, instructions arrays combine; permission rules append in order; agent definitions merge", "source": d("config")},
    {"claim": "a higher-precedence MCP server entry replaces the whole server object", "source": d("mcp-servers", "replace")},
    {"claim": "policies evaluate in reverse order: managed first, so managed wins; settings alone cannot stop users adding providers/MCP/agents/plugins", "source": [d("policies", "ecedence"), cite(corecfg, "Policies evaluate")]},
]
assert "policies evaluate" in read(corecfg).lower()

# ------------------------------------------------------------------ plugin API: hooks
PLUGIN_EFFECT = "packages/plugin/src/effect/"
hook_defs = {}
for domain, fname, iface in [("session", "session.ts", "SessionHooks"), ("permission", "permission.ts", "PermissionHooks"), ("push", "push.ts", "PushHooks"),
                             ("shell", "shell.ts", "ShellHooks"), ("tool", "tool.ts", "ToolHooks"), ("aisdk", "aisdk.ts", "AISDKHooks")]:
    body = re.search(r"export interface " + iface + r" \{\n(.*?)\n\}", read(PLUGIN_EFFECT + fname), re.S).group(1)
    hook_defs[domain] = re.findall(r'^  (?:readonly )?"?([A-Za-z.]+)"?\s*:', body, re.M)
tool_fail = re.search(r"export interface ToolFailures[^{]*\{\n(.*?)\n\}", read(PLUGIN_EFFECT + "tool.ts"), re.S).group(1)
typed_failures = sorted(f"tool.{n}" for n, t in re.findall(r'"([a-z.]+)":\s*(\S+)', tool_fail) if t != "never")
assert typed_failures == ["tool.execute.before"], typed_failures
for dom in ("aisdk", "session", "permission", "push", "shell"):
    assert f"readonly {dom}: NoFailures<" in read("packages/core/src/plugin/hooks.ts"), dom
total = sum(len(v) for v in hook_defs.values())
assert total == 22, total

docs_text = doc("build/plugins/server") + doc("build/plugins/effect")


def documented(name):
    # documented = a hook(...) example/signature, or a key of the docs' `interface SessionHooks {` reference block
    if re.search(r'hook\(\s*(?:name: )?"' + re.escape(name) + '"', docs_text):
        return True
    block = re.search(r"interface SessionHooks \{\n(.*?)\n\}", docs_text, re.S)
    return bool(block) and re.search(r'^  "?' + re.escape(name) + r'"?: ', block.group(1), re.M) is not None


P = "packages/core/src/"
# name -> (canBlock, blockMechanism, modifies (fields the caller reads back), otherControl, readBack cites, note)
H = {
    "session.fork": (False, None, [], None, [cite(P + "session.ts", 'hooks.trigger("session", "fork"')],
                     "Notification after the history copy; the result is dropped."),
    "session.prompt": (False, None, ["prompt.text", "prompt.files", "prompt.agents", "prompt.skills", "metadata", "delivery"], None,
                       [cite(P + "session/prompt.ts", 'hooks.trigger("session", "prompt"'), cite(P + "session/prompt.ts", "const input = event.prompt"), cite(P + "session/prompt.ts", "metadata: event.metadata"), cite(P + "session/prompt.ts", "delivery: event.delivery")],
                       "No typed reject: a thrown error is a defect, not a rejection."),
    "session.context": (False, None, ["system", "messages", "options", "tools"], None,
                        [cite(P + "session/model-request.ts", "system: shaped.system"), cite(P + "session/model-request.ts", "Object.entries(shaped.options)"), cite(P + "session/model-request.ts", "Object.entries(shaped.tools ?? {})")],
                        "Tools can be removed, renamed (moved to a new key) or have description/schema edited; entries a hook invents are dropped."),
    "session.compaction": (False, None, ["system", "messages", "options", "tools", "result"], "set result to skip the compaction model request",
                           [cite(P + "session/compaction.ts", "if (prepared.event.result) return yield* fromHook")], "Same request fields as context."),
    "session.generate": (False, None, ["system", "messages", "options", "tools"], None, [cite(P + "session/model-request.ts", '"generate", input, agentHook("generate"', 1) if False else cite(P + "session/model-request.ts", 'generate: (input) => prepare("generate"')], "Transient ctx.session.generate requests."),
    "session.title": (False, None, ["system", "messages", "options", "result"], "set result to skip the title model request",
                      [cite(P + "session/title.ts", "if (prepared.event.result !== undefined) return prepared.event.result")], None),
    "session.experimental.model.resolve": (False, None, ["model (same provider only)"], None,
                                           [cite(P + "session/runner/model.ts", 'hooks.trigger("session", "experimental.model.resolve"'), cite(P + "session/runner/model.ts", "ModelUnavailableError")],
                                           "A model from another provider fails the request with ModelUnavailableError (a failure of the request, not of a guard)."),
    "session.model.request": (False, None, ["baseURL", "headers"], None, [cite(P + "session/model-request.ts", "modelHook.baseURL !== undefined"), cite(P + "session/model-request.ts", "modelHook.headers")], None),
    "session.http.request": (False, None, ["request", "response"], "setting response short-circuits the upstream call",
                             [cite(P + "session/model-request.ts", "if (before.response) return yield* reply"), cite(P + "session/model-request.ts", "before.request")], None),
    "session.http.response": (False, None, ["response"], None, [cite(P + "session/model-request.ts", "HttpClientResponse.fromWeb(sent, after.response)")], None),
    "session.experimental.ws.handshake": (False, None, ["url", "headers"], None, [cite(P + "session/model-request.ts", "Effect.map((event) => ({ url: event.url, headers: event.headers }))")], None),
    "session.experimental.ws.send": (False, None, ["frame"], None, [cite(P + "session/model-request.ts", 'hooks\n' if False else '.trigger("session", "experimental.ws.send"')], None),
    "session.experimental.ws.receive": (False, None, ["frame"], None, [cite(P + "session/model-request.ts", '.trigger("session", "experimental.ws.receive"')], None),
    "session.retry": (False, None, ["decision (retry flag, delay)"], "can stop or delay retries only",
                      [cite(P + "session/runner/retry.ts", "if (!event.decision.retry) return event.decision"), cite(P + "session/runner/retry.ts", "Number.isFinite(event.decision.delay)")], None),
    "session.experimental.idle": (False, None, [], "return value ignored; a plugin may admit input through ctx.session so the session keeps working",
                                  [cite(P + "session/runner/llm.ts", '"experimental.idle"'), cite(P + "session/runner/llm.ts", 'SessionInbox.has(db, sessionID, "input")')], "Code-only; runs just before the session goes idle."),
    "permission.evaluate": (True, "set effect=deny (the call is blocked); a configured deny skips the hook and is final", ["effect", "message"], "can lift a configured ask to allow",
                            [cite(P + "permission.ts", 'hooks.trigger("permission", "evaluate"'), cite(P + "permission.ts", "return { effect: event.effect, message: event.message"), cite(P + "permission.ts", 'PermissionPolicy.evaluateAll(base, input.action, input.resources, options) === "deny"')],
                            "Runs only after config deny and policy deny; hook effect is the final effect."),
    "push.send": (False, None, ["title", "body", "attention", "data", "skip"], "skip=true drops the phone notification (not an agent action)",
                  [cite(P + "plugin/host.ts", "if (event.skip) return"), cite(P + "push/watcher.ts", "event.skip || entry.cleared")], "Experimental. Other fields are ignored."),
    "shell.create.before": (False, None, ["command", "cwd", "timeout", "shell", "env"], None,
                            [cite(P + "shell.ts", 'hooks.trigger("shell", "create.before", invocation)'), cite(P + "shell.ts", "ShellSelect.args(invocation.shell, invocation.command)")],
                            "invocation is mutated in place and used for the spawn. Editing command can rewrite what runs, but permission was already granted for the original."),
    "tool.execute.before": (True, "throw Tool.Error (fail channel) rejects the call before it runs; renaming tool to a missing one also fails the call", ["tool", "input"], None,
                            [cite(P + "tool.ts", "const event = yield* beforeExecute(input.call.name"), cite(P + "tool.ts", "Tool is not available for this request"),
                             cite("packages/plugin/src/promise/adapter.ts", "event.tool = adapted.tool"), cite("packages/plugin/src/promise/adapter.ts", "const toolError")],
                            "The only hook with a typed failure; the runtime comment says so."),
    "tool.execute.after": (False, None, ["result (completed)", "error (error)"], None,
                           [cite(P + "tool.ts", "afterEvent.result.content", 1), cite(P + "tool.ts", "return yield* normalizeToolError(afterEvent.error)")], "A thrown error here is a defect."),
    "aisdk.sdk": (False, None, ["sdk"], None, [cite(P + "aisdk.ts", "(yield* service.runSDK({ model, package: packageName, options })")], "Code-only; supplies or replaces the AI SDK provider instance."),
    "aisdk.language": (False, None, ["language"], None, [cite(P + "aisdk.ts", "result.language ??")], "Code-only; supplies or replaces the language model."),
}
hooks = []
for dom, names in hook_defs.items():
    for n in names:
        full = f"{dom}.{n}"
        can_block, mech, mods, other, reads, note = H[full]
        docd = documented(n) if dom != "aisdk" else False
        hooks.append({
            "domain": dom, "name": n, "register": f"ctx.{'experimental.push' if dom == 'push' else dom}.hook(\"{n}\", cb)",
            "canBlock": can_block, "blockMechanism": mech, "canModify": mods, "otherControl": other,
            "observeOnly": (not can_block) and not mods and other is None,
            "codeOnly": not docd, "experimental": n.startswith("experimental.") or dom == "push",
            "note": note, "readBack": reads,
            "source": [cite(PLUGIN_EFFECT + {"session": "session.ts", "permission": "permission.ts", "push": "push.ts", "shell": "shell.ts", "tool": "tool.ts", "aisdk": "aisdk.ts"}[dom], (f'"{n}"' if "." in n else f"readonly {n}:") if dom != "aisdk" else f"  {n}: {{")]
                      + ([d("build/plugins/server")] if docd else []),
        })
assert set(f"{h['domain']}.{h['name']}" for h in hooks) == set(H), set(H) ^ {f"{h['domain']}.{h['name']}" for h in hooks}
code_only = sorted(f"{h['domain']}.{h['name']}" for h in hooks if h["codeOnly"])
assert code_only == ["aisdk.language", "aisdk.sdk", "session.experimental.idle"], code_only
assert sorted(f"{h['domain']}.{h['name']}" for h in hooks if h["canBlock"]) == ["permission.evaluate", "tool.execute.before"]

hooks_note = ("Hooks are registered with ctx.<domain>.hook(name, cb); several plugins run in registration order and see earlier edits "
              + cite(P + "plugin/hooks.ts", "for (const entry of callbacks.get(key(domain, name)) ?? [])")
              + ". Only tool execute.before has a typed failure channel "
              + cite(P + "plugin/hooks.ts", "Only tool execute.before may fail")
              + ". In the Promise variant every other hook is wrapped in Effect.promise, so a throw there is a defect, not a rejection "
              + cite("packages/plugin/src/promise/adapter.ts", "host.permission.hook(name, (event) => Effect.promise")
              + "; the runtime effect of such a defect on the calling turn is [uverifisert].")

plugins = {
    "variant": "promise",
    "variantWhy": ("`@opencode/plugin` (the package root) exports the Promise API and the Effect API is the subpath `@opencode/plugin/effect` "
                   + cite("packages/plugin/package.json", '".": "./src/promise/index.ts"') + "; every docs template (build/plugins/index, quick start, server page) uses "
                   "Plugin.define({ id, async setup(ctx) }) and the docs call the Effect variant an alternative " + d("build/plugins/index", "Effect plugins") +
                   ". Both variants register the same hooks; only the callback type differs."),
    "package": "@opencode/plugin", "version": "2.4.5",
    "define": "export default Plugin.define({ id, async setup(ctx) { ...; return () => cleanup } })",
    "hooks": hooks, "hooksNote": hooks_note, "hookCount": total,
    "codeOnlyHooks": code_only,
    "failureChannelHooks": typed_failures,
    "loading": {
        "autoDiscovery": "every plugins/ (and legacy plugin/) dir of the system dir, global dir and each .opencode dir; direct .ts/.js files and package dirs",
        "configKey": "plugins: [ string | { package, options } ]; a string starting with `-` removes that target (applied after auto-discovered ones)",
        "targets": ["npm spec (name, name@version, @scope/name, name@latest, range)", "git spec", "relative path ./ ../ or file:// resolved against the config file dir", "absolute directory"],
        "localPathRule": "a configured absolute path must be a directory; a single file is skipped with a warning",
        "versionPinSyntax": "`name@1.2.3` pins; a bare name or repository and other dist-tags, Git tags and commits stay on what is installed; `name@latest`, ranges and branches follow newer versions",
        "autoUpdate": "floating specs are rechecked every 24h",
        "source": [cite("packages/core/src/config/plugin/source.ts", 'if (input.length === 1) throw new Error("Plugin remove operation requires a target")'),
                   cite("packages/core/src/config/plugin/source.ts", "configured plugin path must be a directory"),
                   cite("packages/util/src/npm.ts", "Whether newer versions should install on their own"),
                   cite("packages/core/src/plugin/update.ts", "export const interval = 24 * 60 * 60 * 1_000"),
                   d("plugins")],
        "controlList": {"claim": "docs describe a control list with \"*\", \"-id\" and \"id.*\"; code shows `-target` removal only in config parsing", "source": [d("plugins"), "[uverifisert: wildcard handling not read in the fetched files]"]},
    },
    "sandbox": "plugins run in the server process and are not sandboxed " + d("policies", "sandbox plugin code"),
    "v1": "V1 plugins (`@opencode-ai/plugin` function returning a hooks object) do not run in V2 " + d("build/plugins/migrate-v1"),
}

# ------------------------------------------------------------------ permissions
perm_src = "packages/core/src/permission/policy.ts"
tool_names = []
import glob as _g
for f in sorted(_g.glob(os.path.join(CODE, "packages/core/src/tool/plugin/*.ts"))):
    m = re.search(r'^export const name = "([a-z_]+)"', open(f, encoding="utf8").read(), re.M)
    if m:
        tool_names.append(m.group(1))
assert {"read", "edit", "shell", "subagent", "skill", "webfetch", "websearch", "glob", "grep", "question"} <= set(tool_names), tool_names
permissions = {
    "configKey": "permissions: [ { action, resource, effect } ]",
    "ruleSchema": {"action": "string (wildcard)", "resource": "string (wildcard)", "effect": ["allow", "ask", "deny"], "source": cite("packages/schema/src/permission.ts", "export const Rule = Schema.Struct")},
    "effects": ["allow", "ask", "deny"],
    "ordering": {
        "semantics": "last matching rule wins within a ruleset; later layers (session over agent over defaults) are consulted first; no match = ask; several resources combine deny > ask > allow",
        "evidence": [
            {"claim": "matchLast: rules.findLast over the ruleset (last match wins)", "source": cite(perm_src, "rules.findLast(")},
            {"claim": "later `override` layer is matched before its base", "source": cite(perm_src, "matchLast(policy.next, action, resource, options) ?? evaluateRule(policy.base")},
            {"claim": "no matching rule = ask", "source": cite(perm_src, '?? { action, resource: "*", effect: "ask" }')},
            {"claim": "multi-resource: any deny denies, else any ask asks", "source": cite(perm_src, 'if (effects.includes("deny")) return "deny"')},
            {"claim": "fallback layer (saved `always` approvals) only settles `ask`, never overrides allow or deny", "source": cite(perm_src, "if (primary !== undefined && primary.effect !== \"ask\") return primary")},
            {"claim": "layers per call: agent permissions, then session permissions", "source": cite(P + "permission.ts", "PermissionPolicy.fromRules(agent?.permissions ?? missingAgentPermissions, session.permissions ?? [])")},
            {"claim": "global `permissions` are appended to every agent, then the agent's own rules after them", "source": [cite("packages/core/src/config/plugin/agent.ts", "agent.permissions.push(...permissions)"), cite("packages/core/src/config/plugin/agent.ts", "agent.permissions.push(...expandPermissions(item.permissions, global.home))")]},
            {"claim": "order of checks: configured deny, then managed policy deny, then saved approvals, then the permission.evaluate hook", "source": [cite(P + "permission.ts", "const base = yield* configured(input.sessionID, input.agent)"), cite(P + "permission.ts", "ManagedPolicy.toolPolicy(statements, input, options)"), cite(P + "permission.ts", 'hooks.trigger("permission", "evaluate"')]},
        ],
        "docs": d("permissions", "The last matching rule wins"),
    },
    "wildcards": {"*": "any characters including /", "?": "exactly one character", "trailingSpaceStar": "a pattern ending in ' *' also matches the bare command",
                  "backslashToSlash": True, "caseInsensitive": "Windows and macOS file paths (path actions read/edit/external_directory); Windows for all",
                  "source": [cite(P + "util/wildcard.ts", '.replace(/\\*/g, ".*")'), cite(P + "util/wildcard.ts", '.replace(/\\?/g, ".")'), cite(P + "util/wildcard.ts", 'escaped.endsWith(" .*")'), cite(perm_src, "export function ignoresCase")]},
    "actions": {
        "fromCode": sorted({"read", "edit", "external_directory", "shell", "subagent", "skill", "question", "webfetch", "websearch", "glob", "grep"}),
        "toolNames": tool_names,
        "note": "the permission action usually equals the tool name (action: name); write and patch ask the `edit` action; MCP tools use <server>_<tool>; plugins may define any string",
        "source": [cite("packages/core/src/tool/plugin/skill.ts", "action: name"), cite("packages/core/src/tool/plugin/patch.ts", 'action: "edit"'), cite("packages/core/src/tool/plugin/question.ts", 'action: "question"'), d("permissions")],
        "toolNamesSource": "export const name = ... in packages/core/src/tool/plugin/*.ts " + cite("packages/core/src/tool/plugin/shell.ts", 'export const name = "shell"'),
    },
    "pathActions": ["external_directory", "read", "edit"],
    "pathActionsSource": cite(perm_src, 'export const pathActions = ["external_directory", "read", "edit"]'),
    "defaults": {"claim": "base rules allow `*/*`, ask for .env reads except *.env.example, external_directory allowed; build/plan/general/explore have own sets", "source": d("permissions", "external_directory")},
    "approvals": {"values": ["once", "always", "reject"], "source": cite("packages/schema/src/permission.ts", 'Schema.Literals(["once", "always", "reject"])')},
    "nonInteractive": "`opencode run --auto` approves every request not explicitly denied; hidden aliases --yolo and --dangerously-skip-permissions " + cite("packages/cli/src/commands/commands.ts", 'Flag.Boolean("yolo")'),
    "v1Shape": "permission: { bash: {...}, edit: ... } and tools: { x: false } are still read and migrated to rules " + cite("packages/core/src/config/normalize.ts", "migratePermissions(input.permission"),
}

pol_src = read("packages/schema/src/config/policy.ts")
pol_actions = re.findall(r'^  "([a-z.]+)",$', re.search(r"export const Action = Schema\.Literals\(\[(.*?)\]\)", pol_src, re.S).group(1), re.M)
assert len(pol_actions) == 10
policies = {
    "configKey": "policies: [ { action, resource, effect } ]", "effects": ["allow", "deny"], "actions": pol_actions,
    "semantics": "ordered, last match wins, no match = allowed, never prompts, only tightens; evaluated in reverse config precedence so managed wins",
    "source": [cite("packages/schema/src/config/policy.ts", 'export const Effect = Schema.Literals(["allow", "deny"])'), d("policies", "ecedence"), cite(P + "permission.ts", "ManagedPolicy.toolPolicy")],
    "toolUseResource": "<tool>:<input>, e.g. shell:git *", "toolUseSource": cite("packages/schema/src/config/policy.ts", "`tool.use`: resource is `<tool>:<input>`"),
}

# ------------------------------------------------------------------ agents, commands, skills, instructions
agent_fields = re.findall(r"^  ([a-z]+): ", re.search(r'Schema\.Class<Info>\("Config\.Agent"\)\(\{\n(.*?)\n\}\)', read("packages/schema/src/config/agent.ts"), re.S).group(1), re.M)
v1_agent_src = re.search(r"const AgentSchema = Schema\.StructWithRest\(\n  Schema\.Struct\(\{\n(.*?)\n  \}\),", read("packages/core/src/v1/config/agent.ts"), re.S).group(1)
v1_agent_fields = re.findall(r"^    ([A-Za-z_]+): Schema", v1_agent_src, re.M)
cmd_fields = re.findall(r"^  ([a-z]+): ", re.search(r'Schema\.Class<Info>\("Config\.Command"\)\(\{\n(.*?)\n\}\)', read("packages/schema/src/config/command.ts"), re.S).group(1), re.M)
agentpl = "packages/core/src/config/plugin/agent.ts"
agents = {
    "configKey": "agents: { <id>: { ...fields } }",
    "files": {"globs": ["{agent,agents}/**/*.md (subagent unless mode says otherwise)", "{mode,modes}/*.md (forced mode: primary)"],
              "dirs": ["<globalDir>/agents/", "<systemDir>/agents/", ".opencode/agents/ (every .opencode up to root)"],
              "preferred": ".opencode/agents/<name>.md",
              "id": "frontmatter `name` if a string, else the path under the dir without the agents/ prefix and .md (nested path = team/reviewer)",
              "body": "markdown body becomes `system` (V2) / `prompt` (V1)",
              "source": [cite(agentpl, 'const legacySources = ['), cite(agentpl, "typeof markdown.data.name === \"string\""), cite(agentpl, "system: body")]},
    "frontmatterFieldsV2": agent_fields + ["name (id override)", "variant (joined into model as provider/model#variant)"],
    "frontmatterFieldsV2Source": [cite("packages/schema/src/config/agent.ts", 'Schema.Class<Info>("Config.Agent")'), cite(agentpl, 'const agentKeys = new Set(["name", "variant"')],
    "frontmatterFieldsV1": v1_agent_fields,
    "detection": "a file with unsupported keys and none of permissions/request/system/disabled is read as V1; otherwise unknown keys are ignored with a warning",
    "detectionSource": [cite(agentpl, 'const nativeKeys = ["permissions", "request", "system", "disabled"]'), cite(agentpl, "const legacy = unsupported.length > 0")],
    "modes": ["primary", "subagent", "all"], "colorPattern": "#rrggbb (an invalid color is dropped, not the agent)",
    "requestFieldNote": "`request` headers/body are merged into the agent; whether they are sent is [uverifisert] (reference.md claimed not yet sent, docs only)",
    "builtins": {"visible": ["build", "plan", "general", "explore"], "hidden": ["compaction", "title", "summary"], "source": [cite(P + "plugin/agent.ts", 'item.mode = "subagent"'), d("agents")]},
    "disable": "agents.<id>.disabled: true removes the agent " + cite(agentpl, "editor.remove(agentID)"),
}
commands = {
    "configKey": "commands: { <name>: { template, description?, agent?, model?, subagent?, subtask? } }",
    "frontmatterFields": [f for f in cmd_fields if f != "template"], "bodyIsTemplate": True, "deprecatedAlias": {"subtask": "subagent"},
    "files": "{command,commands}/**/*.md under each config dir; name = path under it without the prefix and .md (nested = /team/review)",
    "placeholders": ["$ARGUMENTS", "$1..$n"], "shellInjection": "!`cmd` runs through the shell before the prompt is built, outside the permission flow",
    "source": [cite("packages/core/src/config/plugin/command.ts", 'scan("{command,commands}/**/*.md"'), cite("packages/core/src/config/plugin/command.ts", "const shellRegex = /!`([^`]+)`/g"), cite("packages/core/src/config/plugin/command.ts", "processes\n" if False else "services.processes"), cite("packages/schema/src/config/command.ts", "Deprecated alias for subagent")],
}
skill_fm = re.findall(r'^  "?([a-z-]+)"?: ', re.search(r"const Frontmatter = Schema\.Struct\(\{\n(.*?)\n\}\)", read("packages/core/src/config/plugin/skill-file.ts"), re.S).group(1), re.M)
skills = {
    "file": "SKILL.md in a directory (id = directory name); at the scan root a flat <id>.md also counts; scan depth 6, dotfiles and ignored dirs skipped",
    "frontmatter": skill_fm, "frontmatterNote": "name defaults to the id; metadata.opencode/autoinvoke or disable-model-invocation: false/true controls model auto-invocation",
    "locations": ["<configDir>/skills and <configDir>/skill for the system, global and every .opencode dir", "~/.claude/skills, ~/.agents/skills, project .claude/skills, .agents/skills (compat roots)", "`skills` config entries: paths (relative to the project, ~/ expanded) or http(s) URLs"],
    "precedence": "later source wins by id", "permissionAction": "skill", "policyAction": "skill.use",
    "source": [cite("packages/core/src/config/plugin/skill-scan.ts", "const MAX_DEPTH = 6"), cite("packages/core/src/config/plugin/skill-scan.ts", 'child.name === "SKILL.md"'), cite("packages/core/src/config/plugin/skill.ts", 'path.join(directory, "skills")'), cite("packages/core/src/config/plugin/skill.ts", 'path.join(root, "skills")'), cite("packages/core/src/config/plugin/skill-file.ts", '"opencode/autoinvoke"'), d("skills")],
}
instructions = {
    "files": ["AGENTS.md", "CLAUDE.md (only where a directory has no AGENTS.md; ~/.claude/CLAUDE.md when the global AGENTS.md is missing)"],
    "global": "<globalDir>/AGENTS.md", "configKey": "instructions: [ file | glob | ~/ | absolute | http(s) URL ]", "urlTimeout": "5 seconds",
    "disable": "OPENCODE_DISABLE_PROJECT_CONFIG (project) / OPENCODE_DISABLE_CLAUDE_CODE or _PROMPT (CLAUDE.md fallback)",
    "source": [cite("packages/core/src/instruction-discovery.ts", 'discovery.claude ? ["AGENTS.md", "CLAUDE.md"] : ["AGENTS.md"]'), cite("packages/core/src/config/plugin/instruction.ts", 'Effect.timeout("5 seconds")'), cite("packages/core/src/config/plugin/instruction.ts", 'path.join(global.config, "AGENTS.md")'), d("instructions")],
}

# ------------------------------------------------------------------ mcp, providers
mcp_src = read("packages/schema/src/mcp.ts")


def fields(cls):
    body = re.search(r"export class " + cls + r" extends Schema\.Class<" + cls + r'>\("Mcp\.' + cls + r'"\)\(\{\n(.*?)\n\}\) \{\}', mcp_src, re.S).group(1)
    return re.findall(r"^  ([a-z_]+): ", body, re.M)


mcp = {
    "configKey": "mcp: { timeout: {startup, catalog, execution} (ms), servers: { <name>: Local | Remote } }",
    "local": fields("LocalConfig"), "remote": fields("RemoteConfig"), "oauth": fields("OAuthConfig"), "timeout": fields("TimeoutConfig"),
    "protocol": ["legacy", "auto", "2026-07-28"], "oauthFalse": "oauth: false disables OAuth for a remote server",
    "v1Shape": "mcp.<name> flat map is still read and migrated to mcp.servers.<name> " + cite("packages/core/src/config/normalize.ts", "ConfigMigrateV1.migrateMcpTimeout"),
    "permissionAction": "<server>_<tool>", "policyAction": "mcp.use",
    "source": [cite("packages/schema/src/mcp.ts", 'type: Schema.Literal("local")'), cite("packages/schema/src/mcp.ts", 'type: Schema.Literal("remote")'), cite("packages/schema/src/config/mcp.ts", "servers: Schema.Record(Schema.String, Server)")],
}
prov_src = read("packages/schema/src/config/provider.ts")
prov_fields = re.findall(r"^  ([a-z]+): ", re.search(r'Schema\.Class<Info>\("Config\.Provider"\)\(\{\n(.*?)\n\}\) \{\}', prov_src, re.S).group(1), re.M)
settings_named = re.findall(r"^    ([A-Za-z]+): ", re.search(r"export const Settings = Schema\.StructWithRest\(\n  Schema\.Struct\(\{\n(.*?)\n  \}\),", read("packages/schema/src/provider.ts"), re.S).group(1), re.M)
providers = {
    "configKey": "providers: { <id>: { canonical?, name?, env?, package?, compatibility?, settings?, headers?, body?, models? } }",
    "fields": prov_fields + ["settings", "headers", "body"] if False else sorted(set(prov_fields + ["settings", "headers", "body"])),
    "settingsNamedKeys": settings_named,
    "settingsRest": "every other settings key (for example baseURL, apiKey, reasoningEffort) is passed through to the provider package",
    "gateway": {"pattern": "providers.<id>.settings.baseURL (+ headers) on a catalog provider, or a custom provider with package openai-compatible",
                "baseURLIsNamedKey": False,
                "source": [cite("packages/schema/src/provider.ts", "every other key is a provider option for the provider package"), d("providers", "settings.baseURL"), d("models", "baseURL")]},
    "credentials": ["env vars named in providers.<id>.env", "{env:NAME} / {file:path} substitution in config strings", "opencode auth / /connect (stored outside config)"],
    "substitution": [{"form": "{env:NAME}", "source": cite("packages/core/src/config/variable.ts", "{env:") if os.path.exists(os.path.join(CODE, "packages/core/src/config/variable.ts")) else d("config", "{env:")}, {"form": "{file:path}", "source": d("config", "{file:")}],
    "policyAction": "provider.use", "source": [cite("packages/schema/src/config/provider.ts", 'Schema.Class<Info>("Config.Provider")')],
}
providers["substitution"] = [{"form": "{env:NAME}", "source": d("config", "{env:")}, {"form": "{file:path}", "source": d("config", "{file:")}]

# ------------------------------------------------------------------ headless, server, sdk, telemetry, sandbox
cli = read("packages/cli/src/commands/commands.ts")
run_block = cli[cli.index('Spec.make("run"'):]
run_block = run_block[: run_block.index("\n    Spec.make(", 10)]
flags = []
for m in re.finditer(r'Flag\.(?:String|Boolean|Int|Literals)\("([a-z-]+)"(?:, \[([^\]]*)\])?\)(.*?)(?=\n\s+\w+: (?:Flag|CliFlag|Argument)|\n\s+\.\.\.|\n      \},)', run_block, re.S):
    tail = m.group(3)
    alias = re.search(r'withAlias\("([a-z])"\)', tail)
    flags.append({"flag": "--" + m.group(1), **({"alias": "-" + alias.group(1)} if alias else {}), **({"values": re.findall(r'"(\w+)"', m.group(2))} if m.group(2) else {}), **({"hidden": True} if "withHidden" in tail else {})})
flags.append({"flag": "--worktree", "alias": "-w", "note": "optional value"})
perm_params = re.search(r"const PermissionParams = \{(.*?)\n\}", cli, re.S).group(1)
flags += [{"flag": "--" + n, **({"hidden": True} if n in ("yolo", "dangerously-skip-permissions") else {})} for n in re.findall(r'Flag\.Boolean\("([a-z-]+)"\)', perm_params)]
flags += [{"flag": "--standalone", "global": True}, {"flag": "--server", "global": True}]
seen = set()
flags = [f for f in flags if not (f["flag"] in seen or seen.add(f["flag"]))]
flags.sort(key=lambda f: f["flag"])
assert {"--format", "--model", "--agent", "--file", "--continue", "--session", "--auto"} <= {f["flag"] for f in flags}, flags
headless = {
    "command": "opencode run [message..]", "flags": flags, "formatValues": ["default", "json"],
    "formatJson": "--format json is a documented output mode; whether it is NDJSON event lines is [uverifisert] in the fetched files",
    "autoApprove": "--auto = approve everything not denied; there is no flag that bypasses `deny` rules or policies",
    "backgroundService": "run talks to a background service by default; --standalone starts a private server",
    "source": [cite("packages/cli/src/commands/commands.ts", 'Spec.make("run"'), cite("packages/cli/src/commands/commands.ts", 'Flag.Literals("format", ["default", "json"])'), d("cli/commands")],
}
server = {
    "command": "opencode serve [--hostname] [--port] [--cors <origin>]... [--service] [--stdio]",
    "serveFlags": re.findall(r'Flag\.\w+\("([a-z]+)"\)', cli[cli.index('Spec.make("serve"'):][:900]),
    "openapi": "the HTTP API serves its OpenAPI document at /openapi.json " + cite("packages/server/src/routes.ts", 'openapiPath: "/openapi.json"'),
    "auth": "HTTP basic auth, user `opencode`, password from OPENCODE_PASSWORD (or generated) " + d("cli/web", "OPENCODE_PASSWORD"),
    "source": [cite("packages/cli/src/commands/commands.ts", 'Spec.make("serve"')],
}
sdk = {
    "packages": {"@opencode/sdk": "embedded host (OpenCode.create({plugins})), no listener", "@opencode/client": "network client (Promise and Effect variants)", "@opencode/plugin": "plugin API"},
    "versions": {"sdk": json.loads(read("packages/sdk/package.json"))["name"], "client": json.loads(read("packages/client/package.json"))["name"], "plugin": json.loads(read("packages/plugin/package.json"))["name"]},
    "v1": "the V1 SDK package @opencode-ai/sdk is a different API and is not what the pinned code publishes [docs: migrate-v1]",
    "source": [cite("packages/sdk/package.json", '"name": "@opencode/sdk"'), cite("packages/client/package.json", '"name": "@opencode/client"'), d("build/sdk/index"), d("build/client/index")],
}
telemetry = {
    "otlp": "OTLP export of logs and traces only when OTEL_EXPORTER_OTLP_ENDPOINT is set (headers from OTEL_EXPORTER_OTLP_HEADERS); otherwise local logs only",
    "source": [cite("packages/util/src/observability.ts", "endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT"), cite("packages/util/src/observability.ts", "if (!options.endpoint) return local")],
    "v1ExperimentalOpenTelemetry": "ignored with a warning " + cite("packages/core/src/config/normalize.ts", '"openTelemetry"'),
    "vendorAnalytics": "[uverifisert] a grep of core/cli/util/server src found no analytics client, but not every package was searched; `username` is documented as telemetry identity in the config schema",
    "usernameSource": cite("packages/schema/src/config.ts", "used for telemetry identity"),
}
sandbox = {
    "builtIn": False,
    "claim": "no OS or container sandbox for the agent's shell or plugins; 'sandbox' in core only names remote workspace sandboxes (workspace.ts, environments.ts, file-access.ts). Isolation is permissions, policies, worktrees or running the server elsewhere.",
    "evidence": [d("permissions", "authority") if "authority" in doc("permissions") else d("permissions"), d("policies", "sandbox plugin code"), cite("packages/core/src/environments.ts", "workspace sandbox")],
    "searchedIn": "packages/core/src and packages/cli/src, grep -i sandbox: hits only in project.ts, workspace.ts, environments.ts, file-access.ts, filesystem.ts, automation.ts and generated database files [lokal: grep in the pinned tarball]",
    "configKeysAbsent": [k for k in ("sandbox", "hooks") if k not in v2_names and k not in v1_names],
}
assert sandbox["configKeysAbsent"] == ["sandbox", "hooks"]

profile = {
    "target": "opencode",
    "revision": {"repo": "anomalyco/opencode", "commit": SHA, "short": R, "version": json.loads(read("packages/plugin/package.json"))["version"], "tag": None,
                 "note": "package version 2.4.5 on branch dev; NOT the commit of tag v2.4.5 (tag = 891bb1ba; the pin is 143 commits ahead, 1 behind) [lokal: gh api compare]. Docs pages are the MDX at this commit, not the live site."},
    "marks": {"[kode: path:line@sha]": "read in the pinned commit", "[docs: path@sha]": "doc page at the pinned commit (still a lead; code wins)", "[lokal]": "run locally", "[uverifisert]": "not confirmed"},
    "config": {
        "schemaUrl": "https://opencode.ai/config.json", "schemaDraft": "https://json-schema.org/draft/2020-12/schema",
        "schemaSource": "generated from Config.Info (Effect Schema) merged with the frozen V1 schema config-v1.json; additionalProperties: false, allowComments, allowTrailingCommas",
        "schemaSourceCite": [cite("packages/schema/script/config-schema.ts", "additionalProperties: false"), cite("packages/schema/script/config-schema.ts", "allowComments: true"), cite("packages/schema/src/config.ts", 'export class Info extends Schema.Class<Info>("Config.Info")')],
        "format": ["opencode.json", "opencode.jsonc"],
        "variables": ["{env:NAME}", "{file:path}"],
        "v2Keys": v2_keys, "v2KeyCount": len(v2_keys),
        "v1Aliases": v1_aliases, "v1AliasCount": len(v1_aliases),
        "sharedKeys": shared, "sharedKeysNote": "keys in both V1 and V2 keep the V2 shape and also accept their V1 sub-keys; a changed type accepts either shape (combine in config-schema.ts)",
        "sharedKeysSource": cite("packages/schema/script/config-schema.ts", "keys whose type changed accept"),
        "absentKeys": {"hooks": "no shell-command hooks key", "sandbox": "no sandbox key", "env": "no env map"},
        "absentKeysEvidence": "none of these is in the V2 or V1 key sets above [kode: derived]",
        "experimentalKeys": exp_keys, "experimentalV1Keys": v1_experimental, "experimentalIgnoredWithWarning": exp_ignored,
        "locations": locations, "precedenceLowToHigh": precedence_low_to_high, "envOverrides": env_overrides, "mergeSemantics": merge_semantics,
        "terminalClientConfig": "cli.json (global only) holds terminal-client settings; it is not read by the server config " + d("migrate-v1", "cli.json"),
    },
    "plugins": plugins,
    "permissions": permissions, "policies": policies,
    "agents": agents, "commands": commands, "skills": skills, "instructions": instructions,
    "mcp": mcp, "providers": providers, "sandbox": sandbox,
    "headless": headless, "server": server, "sdk": sdk, "telemetry": telemetry,
}

out = os.path.join(HERE, "opencode-profile.json")
with open(out, "w", encoding="utf8") as f:
    json.dump(profile, f, indent=2, ensure_ascii=False)
    f.write("\n")
print("wrote", out, file=sys.stderr)
