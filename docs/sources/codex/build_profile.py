#!/usr/bin/env python3
# Builds codex-profile.json from the sources pinned by fetch.sh (.sources/codex, tag rust-v0.174.0).
# Run: python3 -I docs/sources/codex/build_profile.py   (reads only .sources/codex, writes codex-profile.json)
# Every claim carries a source mark: [kode: path@rev] [docs: url] [lokal: command] [uverifisert].
import glob
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
S = os.path.join(HERE, "../../../.sources/codex")
REV = open(os.path.join(S, "REVISION")).read().strip()
assert REV == "rust-v0.174.0", REV
CODE = os.path.join(S, "code")
SRC = os.path.join(CODE, "src")
DOCS = os.path.join(S, "docs")
LEARN = "https://learn.chatgpt.com/docs/"
DEV = "https://developers.openai.com/plugins/build/plugins.md"


def code(path):
    return f"[kode: {path}@{REV}]"


def docs(page, anchor=""):
    return f"[docs: {LEARN}{page}.md{anchor}]"


def read(*p):
    return open(os.path.join(*p), encoding="utf8").read()


def must_contain(path, needle):
    # Guard: a claim that rests on a code string fails the build if the string is not in the pinned file.
    assert needle in read(SRC, path), f"{path} lacks: {needle}"


schema = json.load(open(os.path.join(CODE, "config.schema.json")))
defs = schema["definitions"]
props = schema["properties"]
assert schema.get("additionalProperties") is False and len(props) == 106, (schema.get("additionalProperties"), len(props))

# ---------------------------------------------------------------- hook events (from generated schemas + docs)
GEN = os.path.join(CODE, "hooks-generated")
HOOKS_DIR = "codex-rs/hooks/schema/generated"


def gen(name):
    p = os.path.join(GEN, name)
    return json.load(open(p)) if os.path.exists(p) else None


def deref(sch, node):
    if node and "$ref" in node:
        return sch["definitions"][node["$ref"].split("/")[-1]]
    if node and "allOf" in node and len(node["allOf"]) == 1:
        return deref(sch, node["allOf"][0])
    return node


def input_fields(sch, event):
    out = set(sch.get("properties", {}))
    for v in sch.get("oneOf", []):
        if event in v["properties"].get("hook_event_name", {}).get("enum", []):
            out |= set(v["properties"])
    out.discard("hook_event_name")
    return sorted(out | {"hook_event_name"})


def output_fields(sch):
    if not sch:
        return []
    out = [k for k in sch["properties"]]
    hso = deref(sch, sch["properties"].get("hookSpecificOutput"))
    if hso:
        out += [f"hookSpecificOutput.{k}" for k in hso["properties"] if k != "hookEventName"]
    dec = deref(sch, sch["properties"].get("hookSpecificOutput"))
    if dec and "decision" in dec["properties"]:
        d2 = deref(sch, dec["properties"]["decision"])
        out += [f"hookSpecificOutput.decision.{k}" for k in d2["properties"]]
    return sorted(out)


# event -> (input file, output file or None, matcher, effect, canBlock, blockEffect, canModify, how)
# canAddContext is DERIVED from the output schema (additionalContext present), then cross-checked against
# discovery.rs (the five events that accept additionalContextLimit).
M_TOOL = "tool name (exact, | list or regex; apply_patch also matches Edit and Write; spawn_agent also matches Agent)"
EVENTS = {
    "SessionStart": ("session-start", "session-start", "start source: startup|resume|clear|compact|fork", "context", False, None, False,
        "Plain stdout is added as developer context. JSON hookSpecificOutput.additionalContext adds context. continue:false only ends the turn after a compact-source start; it does not block session start."),
    "SessionEnd": ("session-end", None, "end reason (currently only: other)", "observe", False, None, False,
        "Advisory, always synchronous, 1 s default timeout (max 3 s). No output schema exists; output cannot steer Codex. MCP tool handlers are skipped for this event."),
    "SubagentStart": ("subagent-start", "subagent-start", "subagent type (agent_type)", "context", False, None, False,
        "additionalContext (and plain stdout) is added as developer context for the subagent. continue:false is parsed but does not stop the subagent."),
    "SubagentStop": ("subagent-stop", "subagent-stop", "subagent type (agent_type)", "block", True, "continue-turn", False,
        "decision:block + reason (or exit 2 with stderr) makes the subagent continue with reason as a new prompt. Expects JSON on stdout at exit 0 (plain text is invalid). continue:false wins over block decisions."),
    "UserPromptSubmit": ("user-prompt-submit", "user-prompt-submit", None, "block", True, "prevent-action", False,
        "decision:block + reason (or exit 2) blocks the prompt. additionalContext or plain stdout adds developer context. matcher is ignored."),
    "PreToolUse": ("pre-tool-use", "pre-tool-use", M_TOOL, "block", True, "prevent-action", True,
        "hookSpecificOutput.permissionDecision deny + permissionDecisionReason blocks; legacy decision:block + reason and exit 2 also block. permissionDecision allow + updatedInput rewrites the call (updatedInput without allow is an error; Bash/apply_patch need a string command field). permissionDecision ask, decision approve, continue:false, stopReason, suppressOutput are parsed but unsupported: the hook run is marked failed and the tool call continues."),
    "PermissionRequest": ("permission-request", "permission-request", M_TOOL, "block", True, "prevent-action", False,
        "hookSpecificOutput.decision.behavior allow|deny (+message). Any deny wins, else any allow skips the prompt, else normal approval. updatedInput, updatedPermissions and interrupt:true are reserved and fail closed. Only runs when an approval prompt would be shown."),
    "PostToolUse": ("post-tool-use", "post-tool-use", M_TOOL, "feedback", False, "feedback-after-action", False,
        "Runs after the tool ran. decision:block + reason (or exit 2) replaces the tool result with the feedback and continues the model; it cannot undo the action. continue:false replaces the result with feedback/stop text. updatedMCPToolOutput exists in the schema but the parser rejects it (unsupported). additionalContext adds developer context."),
    "PreCompact": ("pre-compact", "pre-compact", "compaction trigger: manual|auto", "block", True, "stop-before-compaction", False,
        "continue:false stops before compacting. No context or decision fields."),
    "PostCompact": ("post-compact", "post-compact", "compaction trigger: manual|auto", "observe", False, None, False,
        "Observation only; continue:false stops after compacting (does not undo it)."),
    "Stop": ("stop", "stop", None, "block", True, "continue-turn", False,
        "decision:block + reason (or exit 2) keeps Codex going: reason becomes a new continuation prompt. Expects JSON on stdout at exit 0. continue:false wins over block decisions. matcher is ignored."),
    "Interrupt": ("interrupt", "interrupt", None, "observe", False, None, False,
        "Main thread only (not subagents). 1 s default timeout, max 3 s. Output can only carry systemMessage; it cannot prevent the interruption."),
    "PreModelRequest": ("model-request", None, None, "observe", False, None, False,
        "Runs before each model request attempt. Diagnostic only: cannot change context or block. No output schema exists."),
    "PostModelRequest": ("model-request", None, None, "observe", False, None, False,
        "Runs after each model request attempt (status completed|failed|cancelled, error, token_usage, response_id). Diagnostic only. No output schema exists."),
}
hooks_toml = defs["HooksToml"]["properties"]
event_names = sorted(k for k in hooks_toml if k != "state")
assert event_names == sorted(EVENTS), (event_names, sorted(EVENTS))
assert len(event_names) == 14

CONTEXT_EVENTS_CODE = {"PreToolUse", "PostToolUse", "SessionStart", "UserPromptSubmit", "SubagentStart"}
must_contain("codex-rs/hooks/src/engine/discovery.rs", "this event cannot emit additionalContext")
must_contain("codex-rs/hooks/src/engine/output_parser.rs", "PreToolUse hook returned unsupported permissionDecision:ask")
must_contain("codex-rs/hooks/src/engine/output_parser.rs", "PostToolUse hook returned unsupported updatedMCPToolOutput")
must_contain("codex-rs/hooks/src/engine/output_parser.rs", "PermissionRequest hook returned unsupported updatedInput")

hook_events = []
for name in event_names:
    inp, outp, matcher, effect, can_block, block_effect, can_mod, how = EVENTS[name]
    in_s = gen(f"{inp}.command.input.schema.json")
    out_s = gen(f"{outp}.command.output.schema.json") if outp else None
    if outp is None and name in ("SessionEnd", "PreModelRequest", "PostModelRequest"):
        assert not os.path.exists(os.path.join(GEN, f"{inp.replace('model-request', name.lower())}.command.output.schema.json"))
    fields = output_fields(out_s)
    can_ctx = "hookSpecificOutput.additionalContext" in fields
    assert can_ctx == (name in CONTEXT_EVENTS_CODE), (name, can_ctx)
    # canModify: the schema must carry a rewrite field for the claim to be possible
    if can_mod:
        assert "hookSpecificOutput.updatedInput" in fields, name
    srcs = [f"{HOOKS_DIR}/{inp}.command.input.schema.json"]
    if outp:
        srcs.append(f"{HOOKS_DIR}/{outp}.command.output.schema.json")
    hook_events.append({
        "name": name,
        "matcher": matcher,
        "effect": effect,
        "canBlock": can_block,
        "blockEffect": block_effect,
        "canModify": can_mod,
        "canAddContext": can_ctx,
        "how": how,
        "inputFields": input_fields(in_s, name),
        "outputFields": fields,
        "source": [code(s) for s in srcs] + [docs("hooks", "#" + re.sub(r"(?<!^)(?=[A-Z])", "", name).lower())],
    })

HANDLERS = [
    {"type": "command", "runs": True,
     "fields": ["type", "command", "commandWindows", "timeout", "async", "statusMessage", "onFailure", "additionalContextLimit"],
     "note": "async=true runs in the background (informational output only; never for SessionEnd). timeout in seconds, default 600; SessionEnd/Interrupt default 1 and max 3.",
     "source": [code("codex-rs/core/config.schema.json#HookHandlerConfig"), code("codex-rs/hooks/src/engine/discovery.rs")]},
    {"type": "mcp_tool", "runs": True,
     "fields": ["type", "server", "tool", "input", "timeout", "statusMessage", "onFailure", "additionalContextLimit"],
     "note": "Calls a tool on an already-connected MCP server; input templates use ${field.nested}. Not run for SessionEnd (warned and skipped). Errors, missing servers and unavailable tools do not block.",
     "source": [code("codex-rs/hooks/src/engine/discovery.rs"), docs("hooks", "#mcp-tool-hooks")]},
    {"type": "prompt", "runs": False, "fields": ["type"],
     "note": "Accepted by the config schema but skipped at load: 'prompt hooks are not supported yet'.",
     "source": [code("codex-rs/hooks/src/engine/discovery.rs")]},
    {"type": "agent", "runs": False, "fields": ["type"],
     "note": "Accepted by the config schema but skipped at load: 'agent hooks are not supported yet'.",
     "source": [code("codex-rs/hooks/src/engine/discovery.rs")]},
]
must_contain("codex-rs/hooks/src/engine/discovery.rs", "prompt hooks are not supported yet")
must_contain("codex-rs/hooks/src/engine/discovery.rs", "agent hooks are not supported yet")
must_contain("codex-rs/hooks/src/engine/discovery.rs", "MCP hooks are not supported")

# ---------------------------------------------------------------- config keys
def type_of(node):
    if "$ref" in node:
        return node["$ref"].split("/")[-1]
    if "allOf" in node and len(node["allOf"]) == 1:
        return type_of(node["allOf"][0])
    if "enum" in node:
        return "enum:" + "|".join(map(str, node["enum"]))
    if "oneOf" in node or "anyOf" in node:
        return "union"
    t = node.get("type")
    if isinstance(t, list):
        t = "|".join(t)
    if t == "array" and "items" in node:
        return f"array<{type_of(node['items'])}>"
    if t == "object" and isinstance(node.get("additionalProperties"), dict):
        return f"map<{type_of(node['additionalProperties'])}>"
    return t or "any"


def one_line(d):
    d = (d or "").strip().replace("\n", " ")
    return re.split(r"(?<=[.!?])\s", d)[0][:220]


config_keys = [{"key": k, "type": type_of(v), "description": one_line(v.get("description"))} for k, v in sorted(props.items())]

# Project-local denylist: parsed from the pinned loader, not copied.
loader = read(SRC, "codex-rs/config/src/loader/mod.rs")
m = re.search(r"const PROJECT_LOCAL_CONFIG_DENYLIST: &\[&str\] = &\[(.*?)\];", loader, re.S)
user_only = re.findall(r'"([a-z_]+)"', m.group(1))
assert set(user_only) <= set(props), set(user_only) - set(props)
DOC_LIST = ["openai_base_url", "chatgpt_base_url", "apps_mcp_product_sku", "model_provider", "model_providers", "notify", "profile", "profiles",
            "experimental_realtime_ws_base_url", "otel"]
project_honoured = [k for k in sorted(props) if k not in user_only]
PARTIAL = [
    "features.shell_snapshot (when a credential broker is enabled)", "features.respect_system_proxy", "features.system_proxy_fallback",
    "features.credential_masking", "features.guardianv3.{max_instruction_tokens,shadow_board_limit_mib,shadow_enabled}",
    "features.guardianv3.housekeeper.routing_instructions", "features.guardianv3.reviewer.retrieval_instructions",
    "features.multi_agent_v2.message_board_remote", "features.network_proxy.{credential_broker,credentials}",
    "shell_environment_policy.experimental_use_profile (credential broker enabled)",
    "shell_environment_policy.set.{ZDOTDIR,BASH_ENV,provider env keys} (credential broker enabled)",
    "tui.keymap.chat.{previous_permission_mode,next_permission_mode}",
]
for needle in ["features.remove(key)", "previous_permission_mode", "shadow_enabled", "message_board_remote"]:
    assert needle in loader, needle

project_trust = {
    "rule": "Project .codex/ layers (config.toml, hooks.json, rules/) load only when the project is trusted (projects.\"<path>\".trust_level = \"trusted\" in user config); untrusted projects skip them.",
    "source": [docs("config-file/config-advanced", "#project-config-files-codexconfigtoml"), "[lokal: codex mcp list / codex debug prompt-input with a trusted vs untrusted CODEX_HOME, see reference-verified.md Spike]"],
}

# ---------------------------------------------------------------- permissions
approval_ref = defs["AskForApproval"]["oneOf"]
approval = {
    "values": ["on-request", "never", "granular"],
    "granular": sorted(defs["GranularApprovalConfig"]["properties"]),
    "removed": ["untrusted", "on-failure"],
    "note": "approval_policy = \"untrusted\" is rejected by the schema and by the binary ('no longer supported; remove this setting'). 'untrusted' stays valid only inside requirements.toml allowed_approval_policies.",
    "reviewers": defs["ApprovalsReviewer"]["enum"],
    "source": [code("codex-rs/core/config.schema.json#AskForApproval"), docs("config-file/config-reference", "#configtoml")],
}
assert [o.get("enum", ["granular"])[0] for o in approval_ref] == ["on-request", "granular", "never"]
sandbox = {
    "modes": defs["SandboxMode"]["enum"],
    "workspaceWriteKeys": sorted(defs["SandboxWorkspaceWrite"]["properties"]),
    "permissionProfiles": {
        "builtin": [":read-only", ":workspace", ":danger-full-access"],
        "customKeys": sorted(defs["PermissionProfileToml"]["properties"]),
        "keys": ["default_permissions", "permissions.<name>"],
    },
    "webSearchModes": defs["WebSearchMode"]["enum"],
    "source": [code("codex-rs/core/config.schema.json#SandboxMode"), docs("permissions")],
}

# ---------------------------------------------------------------- rules
rules = {
    "locations": ["$CODEX_HOME/rules/*.rules (user)", "<repo>/.codex/rules/*.rules (trusted project only)", "rules/ next to any active config layer (system, team config)"],
    "language": "Starlark",
    "function": "prefix_rule",
    "fields": {
        "pattern": "required, non-empty list; each element is a literal string or a list of alternatives (union at that position)",
        "decision": "allow (default) | prompt | forbidden; the strictest matching decision wins (forbidden > prompt > allow)",
        "justification": "optional non-empty string",
        "match": "optional list of example commands that MUST match some rule (checked at load; a non-matching example is a load error)",
        "not_match": "optional list of examples that must not match",
    },
    "shellWrappers": "bash/zsh/sh -c/-lc scripts made only of plain words joined by && || ; | are split and each command is evaluated; anything with redirection, substitution, variables, wildcards or control flow is evaluated as one [shell,-lc,script] invocation",
    "check": "codex execpolicy check --pretty --rules <file> -- <command...>  (offline; exit 1 with a parse error for a bad file)",
    "requirementsRules": "requirements.toml [rules].prefix_rules: decision is required and may only restrict (prompt|forbidden)",
    "source": [docs("agent-configuration/rules"), docs("enterprise/managed-configuration", "#enforce-command-rules-from-requirements"), "[lokal: codex execpolicy check, see Spike]"],
}

# ---------------------------------------------------------------- skills
skill = {
    "locations": [
        {"scope": "REPO", "path": "$CWD/.agents/skills, every parent up to $REPO_ROOT/.agents/skills"},
        {"scope": "USER", "path": "$HOME/.agents/skills"},
        {"scope": "ADMIN", "path": "/etc/codex/skills"},
        {"scope": "SYSTEM", "path": "bundled (skill-creator, skill-installer)"},
        {"scope": "PLUGIN", "path": "<plugin>/skills/<name>/SKILL.md"},
    ],
    "file": "<dir>/SKILL.md with YAML frontmatter",
    "frontmatter": {"required": ["name", "description"], "note": "Only name and description are documented as frontmatter; extra metadata goes in agents/openai.yaml."},
    "optionalMetadataFile": "agents/openai.yaml: interface{display_name,short_description,icon_small,icon_large,brand_color,default_prompt}, policy.allow_implicit_invocation (default true), dependencies.tools[]",
    "dirs": ["scripts/", "references/", "assets/", "agents/"],
    "sameNameRule": "Skills with the same name are not merged; both appear.",
    "disable": "[[skills.config]] entries with exactly one selector (path or name) and enabled=false; skills.bundled.enabled=false; skills.include_instructions=false",
    "source": [docs("build-skills", "#where-codex-loads-local-skills"), docs("build-skills", "#optional-metadata"), code("codex-rs/core/config.schema.json#SkillsConfig")],
}

# ---------------------------------------------------------------- agents
agent = {
    "locations": ["~/.codex/agents/*.toml (user)", "<repo>/.codex/agents/*.toml (project)", "[agents.<name>] in config.toml with config_file pointing to a role file"],
    "requiredFields": ["name", "description", "developer_instructions"],
    "optionalFields": ["model", "model_reasoning_effort", "model_reasoning_summary", "model_verbosity", "features.{shell_tool,apps,plugins,memories,request_permissions_tool}", "skills.config", "skills.bundled.enabled", "skills.include_instructions"],
    "ignoredInAgentFile": ["sandbox_mode", "approval_policy", "model_provider", "mcp_servers"],
    "ignoredNote": "Documented as not overriding the parent session. [uverifisert in code: the agent-file loader is not part of the pinned files; checked only in docs and with key names of a local agent file]",
    "builtin": ["default", "worker", "explorer"],
    "configRoleKeys": sorted(defs["AgentRoleToml"]["properties"]),
    "globalKeys": sorted(defs["AgentsToml"]["properties"]),
    "schemaFile": None,
    "source": [docs("agent-configuration/subagents", "#custom-agents"), code("codex-rs/core/config.schema.json#AgentRoleToml")],
}

# ---------------------------------------------------------------- plugins
plugin = {
    "manifest": {
        "portable": "plugin.json at plugin root with $schema https://agent-plugins.org/schemas/1.0.0/plugin.schema.json; OpenAI-specific settings under extensions.com.openai; components found by convention (skills/, mcp.json)",
        "legacyCodex": ".codex-plugin/plugin.json (supported compatibility fallback); a .claude-plugin/plugin.json is also read by the loader",
        "legacyFields": ["name", "version", "description", "keywords", "skills", "mcpServers", "apps", "hooks", "interface", "extensions"],
        "interfaceFields": ["displayName", "shortDescription", "longDescription", "developerName", "category", "capabilities", "websiteURL", "privacyPolicyURL", "termsOfServiceURL", "defaultPrompt", "brandColor", "composerIcon", "logo", "logoDark", "screenshots"],
        "pathRule": "paths start with ./ and stay inside the plugin root",
        "hooks": "hooks/hooks.json by default; a manifest 'hooks' entry (path, path array, inline object) replaces the default. Env: PLUGIN_ROOT, PLUGIN_DATA (+ CLAUDE_PLUGIN_ROOT/DATA). Bundled hooks need trust review like any non-managed hook.",
        "source": [code("codex-rs/core-plugins/src/manifest.rs"), f"[docs: {DEV}#plugin-structure]"],
    },
    "marketplace": {
        "files": [".agents/plugins/marketplace.json (repo)", "~/.agents/plugins/marketplace.json (personal)", ".claude-plugin/marketplace.json (legacy-compatible)"],
        "entryFields": ["name", "source", "policy.installation (AVAILABLE|INSTALLED_BY_DEFAULT|NOT_AVAILABLE)", "policy.authentication (ON_INSTALL|...)", "category"],
        "sourceForms": [
            {"source": "local", "fields": ["path"], "pinned": False},
            {"source": "url", "fields": ["url", "ref", "sha"], "pinned": "ref or sha"},
            {"source": "git-subdir", "fields": ["url", "path", "ref", "sha"], "pinned": "ref or sha"},
            {"source": "npm", "fields": ["package", "version", "registry"], "pinned": "version (exact, range or dist-tag)"},
        ],
        "source": [f"[docs: {DEV}#marketplace-metadata]"],
    },
    "cli": {
        "install": "codex plugin add <PLUGIN@MARKETPLACE> | codex plugin add <PLUGIN> --marketplace <MARKETPLACE> [--json]",
        "list": "codex plugin list [--marketplace <M>] [--available] [--json]",
        "remove": "codex plugin remove <PLUGIN@MARKETPLACE> [--json]",
        "marketplaces": [
            "codex plugin marketplace add <SOURCE> [--ref <REF>] [--sparse <PATH>]... [--json]   (SOURCE: local path, owner/repo[@ref], HTTPS Git URL, SSH Git URL)",
            "codex plugin marketplace list", "codex plugin marketplace upgrade [NAME] [--json]", "codex plugin marketplace remove NAME"],
        "noInstallSubcommand": "There is no 'codex plugin install'; the subcommand is 'add'.",
        "source": ["[lokal: codex plugin --help and each subcommand --help, codex-cli 0.174.0]", code("codex-rs/cli/src/plugin_cmd.rs")],
    },
    "config": {
        "enable": "[plugins.\"<plugin>@<marketplace>\"] enabled = true|false (user, trusted project, system or cloud config)",
        "marketplaces": "[marketplaces.<name>] source_type, source, ref, sparse_paths, auto_update, last_revision, last_updated",
        "pluginKeys": sorted(defs["PluginConfig"]["properties"]),
        "marketplaceKeys": sorted(defs["MarketplaceConfig"]["properties"]),
        "source": [code("codex-rs/core/config.schema.json#PluginConfig"), code("codex-rs/core/config.schema.json#MarketplaceConfig")],
    },
    "install": "Installed copy lives at $CODEX_HOME/plugins/cache/<marketplace>/<plugin>/<version>/ (version 'local' for local sources, manifest version otherwise).",
    "pinning": {
        "marketplaceGit": "--ref <REF> on marketplace add, or owner/repo@ref; stored as marketplaces.<name>.ref. 'marketplace upgrade' refreshes Git snapshots (last_revision records the activated revision).",
        "entry": "git url/git-subdir entries accept ref or sha; npm entries accept version.",
        "installCommand": "codex plugin add takes no version or sha argument; the pin lives in the marketplace.",
        "shaViaRefFlag": "[uverifisert] whether --ref accepts a raw commit sha (clone_source takes ref_name; only branches/tags are documented)",
    },
    "hookTrust": "Plugin hooks are non-managed: skipped until the user reviews and trusts the current hook hash in /hooks; a changed bundled script requires a new review.",
}

# ---------------------------------------------------------------- mcp
mcp = {
    "table": "[mcp_servers.<id>]",
    "keys": sorted(defs["RawMcpServerConfig"]["properties"]),
    "strict": defs["RawMcpServerConfig"].get("additionalProperties") is False,
    "transports": {"stdio": ["command", "args", "env", "env_vars", "cwd"], "streamable_http": ["url", "bearer_token_env_var", "http_headers", "env_http_headers"]},
    "toolKeys": sorted(defs["McpServerToolConfig"]["properties"]),
    "source": [code("codex-rs/core/config.schema.json#RawMcpServerConfig"), docs("extend/mcp", "#streamable-http-servers")],
    "removed": "codex mcp-server and the codex-mcp-server binary are removed; use app-server. " + docs("mcp-server"),
}

# ---------------------------------------------------------------- managed
managed_keys = []
ref = read(DOCS, "config-file/config-reference.md")
for mm in re.finditer(r'key: "([^"]+)"', ref[ref.index("## `requirements.toml`"):]):
    k = mm.group(1)
    if k not in managed_keys:
        managed_keys.append(k)
managed = {
    "requirementsKeys": managed_keys,
    "hookKeys": ["allow_managed_hooks_only", "features.hooks", "hooks.managed_dir", "hooks.windows_managed_dir", "hooks.<Event>[] (same shape as config.toml)"],
    "locations": [
        {"scope": "system requirements", "path": "/etc/codex/requirements.toml (Unix), %ProgramData%\\OpenAI\\Codex\\requirements.toml (Windows)"},
        {"scope": "cloud bundle", "path": "Agent Security requirements"},
        {"scope": "legacy managed defaults", "path": "/etc/codex/managed_config.toml (Unix), ~/.codex/managed_config.toml (other); approval_policy/approvals_reviewer/sandbox_mode are reinterpreted as requirements"},
        {"scope": "macOS MDM", "path": "com.openai.codex:requirements_toml_base64 (highest precedence); config_toml_base64 for managed config"},
    ],
    "precedenceLowToHigh": ["system requirements.toml", "cloud config bundle", "legacy managed_config.toml", "macOS MDM"],
    "systemOnlyFiles": ["/etc/codex/config.toml", "/etc/codex/hooks.json", "/etc/codex/skills"],
    "source": [docs("enterprise/managed-configuration", "#locations-and-precedence"), docs("config-file/config-reference", "#requirementstoml"), code("codex-rs/config/src/loader/mod.rs")],
}

# ---------------------------------------------------------------- control / telemetry
control = {
    "interactive": "codex [PROMPT]",
    "headless": {
        "command": "codex exec [PROMPT|-]",
        "flags": ["--json", "--output-schema <FILE>", "-o/--output-last-message <FILE>", "-m/--model", "-p/--profile", "-s/--sandbox read-only|workspace-write|danger-full-access",
                  "-C/--cd", "--add-dir", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--strict-config",
                  "--dangerously-bypass-approvals-and-sandbox", "--dangerously-bypass-hook-trust", "--approve-for-me", "-c key=value", "--enable/--disable FEATURE", "--color"],
        "jsonEvents": ["thread.started", "turn.started", "turn.completed", "turn.failed", "item.*", "error"],
        "auth": "CODEX_API_KEY env var for exec",
        "source": ["[lokal: codex exec --help]", docs("non-interactive-mode")],
    },
    "appServer": {
        "command": "codex app-server [--listen stdio://|ws://IP:PORT|unix://[PATH]|off]",
        "protocol": "JSON-RPC 2.0 (JSONL on stdio; one message per WebSocket text frame); schemas in codex-rs/app-server-protocol/schema/json",
        "status": "marked experimental in codex --help; WebSocket transport experimental and unsupported",
        "source": [docs("app-server"), "[lokal: codex --help]"],
    },
    "sdk": [
        {"language": "TypeScript", "package": "@openai/codex-sdk", "install": "npm install @openai/codex-sdk"},
        {"language": "Python", "package": "openai-codex", "install": "pip install openai-codex"},
    ],
    "sdkSource": docs("codex-sdk"),
    "otherCommands": ["codex review", "codex resume", "codex fork", "codex cloud (experimental)", "codex exec-server (experimental)", "codex debug prompt-input", "codex execpolicy check", "codex features list", "codex doctor"],
}
otel = defs["OtelConfigToml"]["properties"]
telemetry = {
    "table": "[otel]",
    "keys": sorted(otel),
    "exporters": ["none", "statsig", "otlp-http {endpoint, protocol, headers, tls}", "otlp-grpc {endpoint, headers, tls}"],
    "projectLocal": "otel is on the project-local denylist: a project .codex/config.toml cannot set it",
    "sensitive": ["log_user_prompt", "log_agent_responses", "log_guardian_assessments"],
    "source": [code("codex-rs/core/config.schema.json#OtelConfigToml"), code("codex-rs/config/src/loader/mod.rs")],
}

profile = {
    "runtime": "codex",
    "revision": REV,
    "sources": {
        "code": [
            f"https://raw.githubusercontent.com/openai/codex/{REV}/codex-rs/core/config.schema.json",
            f"https://github.com/openai/codex/tree/{REV}/codex-rs/hooks/schema/generated",
            f"https://github.com/openai/codex/tree/{REV}/codex-rs/hooks/src/engine",
            f"https://github.com/openai/codex/blob/{REV}/codex-rs/config/src/loader/mod.rs",
            f"https://github.com/openai/codex/blob/{REV}/codex-rs/core-plugins/src/manifest.rs",
        ],
        "docsNote": "Doc pages are the live 'latest' pages on learn.chatgpt.com and developers.openai.com; they are NOT pinned to the tag. Code claims are pinned; docs claims are checked against code where a code file is cited.",
        "docs": sorted(LEARN + os.path.relpath(p, DOCS) for p in glob.glob(os.path.join(DOCS, "**/*.md"), recursive=True) if "/dev/" not in p) + [DEV],
        "localBinary": "codex-cli 0.174.0 (same version as the tag)",
    },
    "configSchema": {
        "dialect": schema["$schema"],
        "topLevelAdditionalProperties": False,
        "topLevelKeyCount": len(props),
        "strictness": "Closed (additionalProperties:false) at top level and in most nested tables (features, sandbox_workspace_write, mcp_servers.<id>, otel, plugins.<id>, marketplaces.<name>, skills). NOT closed: hook event names under [hooks] (a misspelt event passes) and hook handler objects (unknown keys pass). The binary without --strict-config silently ignores unknown keys, and silently drops unknown hook event names.",
        "formats": sorted({"uint", "int32", "uint16", "int64", "uint8", "uint64", "double", "uint32"}),
        "source": [code("codex-rs/core/config.schema.json"), "[lokal: ajv spike, see reference-verified.md Spike]"],
    },
    "configLayers": {
        "files": {"user": "$CODEX_HOME/config.toml (default ~/.codex)", "project": ".codex/config.toml (trusted projects, root to cwd, closest wins)", "system": "/etc/codex/config.toml (Unix)",
                  "profile": "$CODEX_HOME/<name>.config.toml via --profile", "override": "-c key=value"},
        "precedenceHighToLow": ["CLI flags and -c", "project .codex/config.toml", "profile file", "user config.toml", "cloud-managed defaults", "system config.toml", "built-in defaults"],
        "source": [docs("config-file/config-basic", "#configuration-precedence")],
    },
    "hookEvents": hook_events,
    "hookHandlerTypes": HANDLERS,
    "hookConfig": {
        "locations": ["/etc/codex/hooks.json", "$CODEX_HOME/hooks.json", "<repo>/.codex/hooks.json (trusted project)", "[hooks] tables in any config.toml layer", "requirements.toml [hooks] (managed)", "plugin hooks/hooks.json"],
        "shape": {"hooks.json": "{ description?, hooks: { <Event>: [ { matcher?, hooks: [ handler ] } ] } }", "toml": "[[hooks.<Event>]] matcher = \"...\" + [[hooks.<Event>.hooks]] type = \"command\" ..."},
        "matcher": "empty, '*' or omitted = all; only [A-Za-z0-9_|] = exact list; otherwise a Rust regex. An invalid regex skips the group with a warning.",
        "trust": "Non-managed hooks run only after the user reviews and trusts the exact hook hash (/hooks) or --dangerously-bypass-hook-trust; a scaffold cannot pre-trust them. Managed (system/MDM/cloud/requirements) hooks are trusted by policy.",
        "disable": "[features] hooks = false (codex_hooks is a deprecated alias); requirements.toml can force it.",
        "bothFormats": "A layer with both hooks.json and inline [hooks] loads both and warns.",
        "source": [docs("hooks", "#where-codex-looks-for-hooks"), code("codex-rs/hooks/src/engine/matcher.rs"), code("codex-rs/hooks/src/engine/discovery.rs")],
    },
    "configKeys": config_keys,
    "projectHonouredKeys": {"rule": "Every top-level key in configKeys except userOnlyKeys, in trusted projects only.", "keys": project_honoured, "partiallyFiltered": PARTIAL,
                            "trust": project_trust, "source": [code("codex-rs/config/src/loader/mod.rs")]},
    "userOnlyKeys": {"keys": sorted(user_only), "docsList": DOC_LIST,
                     "docsMissing": sorted(set(user_only) - set(DOC_LIST)),
                     "note": "Removed from project-local config with a startup warning (sanitize_project_config); still honoured from user, system, managed and runtime layers.",
                     "source": [code("codex-rs/config/src/loader/mod.rs"), docs("config-file/config-advanced", "#project-config-files-codexconfigtoml")]},
    "approvalPolicies": approval,
    "sandboxModes": sandbox,
    "rules": rules,
    "skill": skill,
    "agent": agent,
    "plugin": plugin,
    "mcp": mcp,
    "managed": managed,
    "control": control,
    "telemetry": telemetry,
    "open": [
        "Hook trust cannot be pre-approved by a scaffold; plan/conform must say so.",
        "A misspelt hook event name ([[hooks.PreToolUze]]) is silently dropped by the binary with no warning [lokal: app-server hooks/list]; the schema also accepts it. conform must check event names itself. Unknown keys inside a handler object were not tested.",
        "Standalone agent-file loader and its handling of ignored keys (sandbox_mode etc.) are documented only; the loader code is not pinned.",
        "Whether marketplace add --ref accepts a commit sha is undocumented.",
        "Docs pages are not tag-pinned; re-fetch drift is possible.",
    ],
}
out = os.path.join(HERE, "codex-profile.json")
with open(out, "w", encoding="utf8") as f:
    json.dump(profile, f, indent=2, ensure_ascii=False)
    f.write("\n")
print("wrote", out, len(hook_events), "events;", len(config_keys), "keys;", len(user_only), "user-only")
