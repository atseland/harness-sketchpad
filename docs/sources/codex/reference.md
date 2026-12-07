# Codex CLI: konfigurasjon og utvidelsesmekanismer rundt harnessen

Forskning for harness-verktøyet (Harness-workspace). Skrevet 2026-12-07.
Ikke commitet. Ingen modellkall er gjort; ingen verdier fra ~/.codex er lest.

## Kort svar

- **Settings.json-lignende mekanisme: ja, og den er bred.** Codex har `config.toml` (TOML, ikke JSON) i lag: system, bruker, profilfil, prosjekt (`.codex/`, kun betrodde prosjekter), CLI-overstyring (`-c`), pluss admin-`requirements.toml` og legacy `managed_config.toml`. 106 toppnivånøkler i JSON-skjemaet. Ligger tett opp mot Claude Code: hooks, permissions, sandbox, MCP, skills, subagenter, plugins, managed policy finnes alle.
- **Hooks finnes og ligner Claude Code sterkt.** 14 hendelser, command- og mcp_tool-handlere, JSON på stdin/stdout, exit 2 blokkerer, `PreToolUse` kan skrive om input (`updatedInput`). Hooks må godkjennes (hash-tillit) før de kjører.
- **Pi-lignende utvidelsesmekanisme (kode som abonnerer på livssyklus og registrerer verktøy/kommandoer i prosess): nei for sluttbrukere.** Det finnes et Rust-crate `codex-extension-api` med rundt 17 "contributor"-traits, men det er kompilert inn i binæren (brukes av OpenAIs egne funksjoner som memories, goals, guardian). Ingen kjøretids-lasting av tredjepartskode funnet i kode. Nærmeste funksjonelle ekvivalent: app-server-protokollen (JSON-RPC) med `dynamicTools` (klienten eksponerer egne verktøy og svarer på `item/tool/call`, eksperimentelt), pluss MCP-servere og hooks som eksterne prosesser.
- **Codex som MCP-server er fjernet** (`codex mcp-server` finnes ikke i 0.174.0). Erstattet av `codex app-server`.
- **Verdt å modellere som byggemål (forslag fra meg, ikke vedtak):**
  1. Config-lag + `config.toml` med de sentrale nøklene (model, approval_policy, sandbox_mode / permission-profiler, features, shell_environment_policy).
  2. Hooks (14 hendelser, nesten 1:1 med Claude Code-modellen, bare annen filform og hendelsesliste).
  3. `.rules` (Starlark `prefix_rule`) for kommandoregler.
  4. MCP-servere (`[mcp_servers.<id>]`).
  5. Skills (`SKILL.md`, samme åpne standard som Claude Code) og AGENTS.md.
  6. Egendefinerte subagenter (`.codex/agents/*.toml`: name, description, developer_instructions pluss modell).
  7. Plugins (manifest + skills + mcp.json + hooks) som pakkeformat.
  8. `requirements.toml` som egen managed-flate.
  Lavere prioritet: app-server/SDK (grensesnitt, ikke konfigurasjon), OTel, custom prompts (deprecated), Starlark-regler utover prefix_rule.

Versjon: installert 0.174.0 er siste stabile release (rust-v0.174.0, 2026-12-04). Kildekoden jeg leste er `main` @ 474d0572 (2026-12-07), 310 commits foran taggen. Toppnivånøkler i skjemaet (106) og hook-hendelser (14) er identiske på taggen og på main.

## Kilder og merking

- [docs: URL] = offisiell dokumentasjon. Dokumentasjonen er flyttet til https://learn.chatgpt.com/docs/ (hver side har en `.md`-tvilling; samme innhold ble også servert fra developers.openai.com/codex/...). Jeg siterer .md-tvillingene jeg faktisk leste.
- [kode: sti@commit] = lest i https://github.com/openai/codex. Der ikke annet er oppgitt er commit `474d0572d3bd` (main). `@0.174.0` betyr verifisert mot taggen `rust-v0.174.0` (ref-sha 1aa9d8b4d373).
- [lokal: kommando] = kjørt på denne maskinen (codex-cli 0.174.0).
- [uverifisert] = ikke bekreftet mot kode eller kjøring.
- Lokalt: `~/.codex/config.toml` finnes IKKE på denne maskinen [lokal: `ls -a ~/.codex`]. Det finnes `AGENTS.md`, `agents/forsker.toml`, `auth.json` (ikke åpnet), `plugins/cache`, `skills/` (tom), SQLite-filer, `sessions`. Ingen `hooks.json`, ingen `rules/`. `CODEX_HOME` er ikke satt. Derfor ingen lokal config-nøkkelliste.

## 1. Konfigurasjonsfiler

### 1.1 Plassering og lag

Format: TOML. Hjem: `CODEX_HOME` (standard `~/.codex`) [docs: https://learn.chatgpt.com/docs/config-file/environment-variables.md].

Presedens, høyest først [docs: https://learn.chatgpt.com/docs/config-file/config-basic.md]:
1. CLI-flagg og `-c key=value` (verdi parses som TOML, ellers streng)
2. Prosjektfiler `.codex/config.toml`, fra prosjektrot ned til cwd (nærmest vinner; kun betrodde prosjekter)
3. Profilfil valgt med `--profile navn`: `$CODEX_HOME/navn.config.toml`
4. Brukerconfig `$CODEX_HOME/config.toml`
5. Sky-managed config.toml (for innlogget workspace)
6. System: `/etc/codex/config.toml` (Unix)
7. Innebygde standarder

Legacy managed (egen rekkefølge, over lokalt) [docs: https://learn.chatgpt.com/docs/enterprise/managed-configuration.md]: macOS MDM (domene `com.openai.codex`, nøkkel `config_toml_base64`) over `/etc/codex/managed_config.toml` over brukerens `config.toml`. Merk at dokumentet sier at disse legger seg over CLI-overstyring.

Kodens egen lagmodell har 9 kilder: PackagedDefaults, Mdm, System, EnterpriseManaged, User(file, profile), Project(.codex), SessionFlags, LegacyManagedConfigTomlFromFile, LegacyManagedConfigTomlFromMdm [kode: codex-rs/config/src/config_layer_source.rs].

Prosjektrot: `.git` som standard, endres med `project_root_markers` [docs: .../config-advanced.md#project-root-detection].

Prosjektlag kan IKKE sette: `openai_base_url`, `chatgpt_base_url`, `apps_mcp_product_sku`, `model_provider`, `model_providers`, `notify`, `profile`, `profiles`, `experimental_realtime_ws_base_url`, `otel` (ignoreres med advarsel) [docs: config-advanced.md#project-config-files]. Ubetrodd prosjekt hopper over `.codex/`-lag inkludert config, hooks og rules; bruker- og systemlag lastes fortsatt.

Profiler: fra 0.134.0 leses ikke `[profiles.navn]` i config.toml lenger og toppnivå `profile = ...` er ikke støttet; bruk filen `navn.config.toml` med vanlige toppnivånøkler [docs: config-advanced.md#profiles]. CLI-hjelpen bekrefter `-p, --profile <CONFIG_PROFILE_V2>` ("Layer $CODEX_HOME/<name>.config.toml on top of the base user config") [lokal: `codex exec --help`]. Skjemaet har fortsatt `profile` og `profiles` som toppnivånøkler [kode: codex-rs/core/config.schema.json@0.174.0]; hvordan de oppfører seg ved lesing er [uverifisert].

Andre lokale filer i `CODEX_HOME` [docs: config-advanced.md#config-and-state-locations; lokal: `ls ~/.codex`]: `auth.json` eller nøkkelring, `history.jsonl`, `AGENTS.md` / `AGENTS.override.md`, `agents/*.toml`, `rules/*.rules`, `hooks.json`, `prompts/*.md` (deprecated), `skills/`, `plugins/cache`, `sessions/`, `*.sqlite`.

CLI-flagg som styrer config: `-c/--config`, `--enable/--disable <FEATURE>` (= `-c features.<name>=...`), `--strict-config` (feil på ukjente nøkler), `--ignore-user-config`, `--ignore-rules`, `-p`, `-C`, `--add-dir`, `--oss`, `--search` [lokal: `codex --help`, `codex exec --help`].

Skjema for editor-støtte: `#:schema https://developers.openai.com/codex/config-schema.json` [docs: config-reference.md]. Generert skjema i repoet: `codex-rs/core/config.schema.json` [kode].

### 1.2 Toppnivånøkler i config.toml (106, fra JSON-skjema)

Kilde: [kode: codex-rs/core/config.schema.json@0.174.0], beskrivelser forkortet. Dokumentert referanse har 338 flate (punktnotasjon) nøkler under `config.toml`, i tillegg 219 under `requirements.toml` [docs: config-reference.md, talt av meg].

| Nøkkel | Betydning |
| --- | --- |
| `agents` | Agent-related settings (thread limits, etc.). |
| `allow_login_shell` | Whether the model may request a login shell for shell-based tools. Default to `true` |
| `allow_symlinked_codex_home` | Allow macOS sandbox writable roots at or beneath CODEX_HOME to traverse symlinks. Read only from the host's user config at startup |
| `analytics` | When `enabled` is `false`, disables OpenAI analytics across Codex product surfaces on this machine. Custom OTLP metrics exporters  |
| `approval_policy` | Default approval policy for executing commands. |
| `approvals_reviewer` | Configures who approval requests are routed to for review once they have been escalated. This does not disable separate safety che |
| `apps` | Settings for app-specific controls. |
| `apps_mcp_product_sku` | Optional product SKU forwarded on host-owned Codex Apps MCP requests. |
| `audio` | Machine-local realtime audio device preferences used by realtime voice. |
| `auto_review` | Optional policy instructions for the guardian auto-reviewer. |
| `background_terminal_max_timeout` | Maximum poll window for background terminal output (`write_stdin`), in milliseconds. Default: `300000` (5 minutes). |
| `browser_use` | (se definisjon BrowserUseConfigToml) |
| `chatgpt_base_url` | Base URL for requests to ChatGPT (as opposed to the OpenAI API). |
| `check_for_update_on_startup` | When `true`, checks for Codex updates on startup and surfaces update prompts. Set to `false` only if your Codex updates are centra |
| `cli_auth_credentials_store` | Preferred backend for storing CLI auth credentials. file (default): Use a file in the Codex home directory. keyring: Use an OS-spe |
| `cloud` | Cloud-owned feature settings. |
| `code_mode` | Code Mode session settings. |
| `compact_prompt` | Compact prompt used for history compaction. |
| `computer_use` | (se definisjon ComputerUseConfigToml) |
| `daybreak` | Default Daybreak preference for new threads and non-interactive turns. |
| `default_permissions` | Default permissions profile to apply. Names starting with `:` refer to built-in profiles; other names are resolved from the `[perm |
| `desktop` | Opaque desktop settings stored alongside the rest of config.toml. |
| `developer_instructions` | Developer instructions inserted as a `developer` role message. |
| `disable_paste_burst` | Legacy fallback for `tui.disable_paste_burst`. Prefer the setting under `[tui]`. |
| `experimental_compact_prompt_file` | (se definisjon AbsolutePathBuf) |
| `experimental_realtime_start_instructions` | Experimental / do not use. Replaces the built-in realtime start instructions inserted into developer messages when realtime become |
| `experimental_realtime_webrtc_call_base_url` | Experimental / do not use. Overrides only the WebRTC realtime call creation base URL. This is separate from `experimental_realtime |
| `experimental_realtime_ws_backend_prompt` | Experimental / do not use. Overrides only the realtime conversation websocket transport instructions (the `Op::RealtimeConversatio |
| `experimental_realtime_ws_base_url` | Experimental / do not use. Overrides only the realtime conversation websocket transport base URL (the `Op::RealtimeConversation` ` |
| `experimental_realtime_ws_model` | Experimental / do not use. Selects the realtime websocket model/snapshot used for the `Op::RealtimeConversation` connection. |
| `experimental_realtime_ws_startup_context` | Experimental / do not use. Replaces the synthesized realtime startup context appended to websocket session instructions. An empty  |
| `experimental_thread_store` | Experimental / do not use. Selects the thread store implementation. |
| `experimental_use_unified_exec_tool` | (ingen beskrivelse i skjema) |
| `features` | Centralized feature flags (new). Prefer this over individual toggles. |
| `feedback` | When `false`, disables feedback collection across Codex product surfaces. Defaults to `true`. |
| `file_opener` | Optional URI-based file opener. If set, citations to files in the model output will be hyperlinked using the specified URI scheme. |
| `forced_chatgpt_workspace_id` | When set, restricts ChatGPT login to one or more workspace identifiers. |
| `forced_login_method` | When set, restricts the login mechanism users may use. |
| `ghost_snapshot` | Compatibility-only settings retained so legacy `ghost_snapshot` config still loads. |
| `goals` | Goal-related settings. |
| `hide_agent_reasoning` | When set to `true`, `AgentReasoning` events will be hidden from the UI/output. Defaults to `false`. |
| `history` | Settings that govern if and what will be written to `~/.codex/history.jsonl`. |
| `hooks` | Lifecycle hooks configured inline in TOML plus user-level overrides. |
| `include_apps_instructions` | Whether to inject the `<apps_instructions>` developer block. |
| `include_collaboration_mode_instructions` | Whether to inject the `<collaboration_mode>` developer block. |
| `include_environment_context` | Whether to inject the `<environment_context>` user block. |
| `include_environment_context_time` | Whether environment context includes the current date and timezone. |
| `include_permissions_instructions` | Whether to inject the `<permissions instructions>` developer block. |
| `instructions` | System instructions. |
| `log_dir` | Directory for log files. Setting this value explicitly also routes the SQLite logs database here and enables the TUI text log in t |
| `marketplaces` | User-level marketplace entries keyed by marketplace name. |
| `mcp_enterprise_managed_auth` | Trusted enterprise IdP shared by EMA-enabled MCP servers and plugins. |
| `mcp_oauth_callback_port` | Optional fixed port for the local HTTP callback server used during MCP OAuth login. When unset, Codex will bind to an ephemeral po |
| `mcp_oauth_callback_url` | Optional redirect URI to use during MCP OAuth login. When set, this URI is used in the OAuth authorization request instead of the  |
| `mcp_oauth_credentials_store` | Preferred backend for storing MCP OAuth credentials. keyring: Use an OS-specific keyring service. https://github.com/openai/codex/ |
| `mcp_optional_startup_grace_ms` | Milliseconds to wait for optional MCP servers while building the initial tool catalog. |
| `mcp_servers` | Definition for MCP servers that Codex can reach out to for tool calls. |
| `memories` | Memories subsystem settings. |
| `model` | Optional override of model selection. |
| `model_auto_compact_token_limit` | Token usage threshold triggering auto-compaction of conversation history. |
| `model_auto_compact_token_limit_scope` | Controls whether the auto-compaction limit applies to the full context or only to tokens after the carried prefix in the current c |
| `model_catalog_json` | Optional path to a JSON model catalog (applied on startup only). Per-thread `config` overrides are accepted but do not reapply thi |
| `model_context_window` | Size of the context window for the model, in tokens. |
| `model_instructions_file` | Optional path to a file containing model instructions that will override the built-in instructions for the selected model. Users a |
| `model_post_turn_compact_threshold_percent` | Percentage of the usable context window that triggers compaction after a final response. Existing auto-compaction limits still app |
| `model_provider` | Provider to use from the model_providers map. |
| `model_providers` | User-defined provider entries that extend the built-in list. Built-in IDs cannot be overridden. |
| `model_reasoning_effort` | (se definisjon ReasoningEffort) |
| `model_reasoning_summary` | (se definisjon ReasoningSummary) |
| `model_verbosity` | Optional verbosity control for GPT-5 models (Responses API `text.verbosity`). |
| `notice` | Collection of in-product notices (different from notifications) See [`crate::types::Notice`] for more details |
| `notify` | Optional external command to spawn for end-user notifications. |
| `openai_base_url` | Base URL override for the built-in `openai` model provider. |
| `orchestrator` | Orchestrator-owned feature settings. |
| `oss_provider` | Preferred OSS provider for local models, e.g. "lmstudio" or "ollama". |
| `otel` | OTEL configuration. |
| `permissions` | Named permissions profiles. |
| `personality` | Deprecated: `friendly` and `pragmatic` no longer select a style. |
| `plan_mode_reasoning_effort` | (se definisjon ReasoningEffort) |
| `plugins` | Default and per-plugin settings keyed by exact `<plugin>@<marketplace>` IDs. |
| `profile` | Profile to use from the `profiles` map. |
| `profiles` | Named profiles to facilitate switching between different configurations. |
| `project_doc_fallback_filenames` | Ordered list of fallback filenames to look for when AGENTS.md is missing. |
| `project_doc_max_bytes` | Maximum total bytes of project instruction content across all selected environments. |
| `project_root_markers` | Markers used to detect the project root when searching parent directories for `.codex` folders. Defaults to [".git"] when unset. |
| `projects` | (ingen beskrivelse i skjema) |
| `realtime` | Experimental / do not use. Realtime websocket session selection. `version` controls v1/v2 and `type` controls conversational/trans |
| `responses` | Controls how Codex processes model responses. |
| `responses_api_metadata` | Bounded, product-owned metadata attached to every Responses API request. |
| `review_model` | Review model override used by the `/review` feature. |
| `rollout_trace` | Capture limits for local rollout traces when recording is enabled. |
| `sandbox_mode` | Sandbox mode to use. |
| `sandbox_workspace_write` | Sandbox configuration to apply if `sandbox` is `WorkspaceWrite`. |
| `service_tier` | Optional explicit service tier request id for new turns (for example `default`, `priority`, or `flex`; legacy `fast` also works). |
| `shell_environment_policy` | (ingen beskrivelse i skjema) |
| `show_raw_agent_reasoning` | When set to `true`, `AgentReasoningRawContentEvent` events will be shown in the UI/output. Defaults to `false`. |
| `skills` | User-level skill config entries keyed by SKILL.md path. |
| `sqlite_home` | Directory where Codex stores the SQLite state DB. Defaults to `$CODEX_SQLITE_HOME` when set. Otherwise uses `$CODEX_HOME`. |
| `suppress_unstable_features_warning` | Suppress warnings about unstable (under development) features. |
| `thread_unload_delay_secs` | Seconds a thread must have no subscribers and no activity before app-server unloads it. Defaults to 60 (1 minute); zero unloads im |
| `tool_output_token_limit` | Token budget applied when storing tool/function outputs in the context manager. |
| `tool_suggest` | Additional discoverable tools that can be suggested for installation. |
| `tools` | Nested tools section for feature toggles |
| `tui` | Collection of settings that are specific to the TUI. |
| `web_search` | Controls the web search tool mode: disabled, cached, indexed, or live. |
| `windows` | Windows-specific configuration. |

Underskjema av betydning (fra skjemaets definisjoner) [kode@0.174.0]:
- `ModelProviderInfo`: auth, aws, base_url, capabilities, credential_file, env_http_headers, env_key, env_key_instructions, experimental_bearer_token, gateway_oauth, http_headers, location, model_catalog_url, name, project_id, query_params, request_max_retries, requires_openai_auth, stream_idle_timeout_ms, stream_max_retries, supports_standalone_web_search, supports_websockets, usage_url, websocket_connect_timeout_ms, wire_api.
- `OtelConfigToml`: environment, exporter, headers_helper, headers_helper_refresh_interval_ms, log_agent_responses, log_guardian_assessments, log_sse_deltas, log_user_prompt, metrics_exporter, span_attributes, tool_result, trace_exporter, tracestate.
- `ShellEnvironmentPolicyToml`: exclude, experimental_use_profile, filters, ignore_default_excludes, include_only, inherit, set.
- `SandboxWorkspaceWrite`: exclude_slash_tmp, exclude_tmpdir_env_var, network_access, writable_roots.
- `GranularApprovalConfig`: mcp_elicitations, request_permissions, rules, sandbox_approval, skill_approval.
- `McpServerAuth`-varianter: oauth, chatgpt, enterprise-managed (EMA).

### 1.3 Feature flags

`[features]` er en tabell med boolske flagg (noen tabeller, f.eks. `features.network_proxy`) [docs: config-basic.md#feature-flags]. `codex features list|enable|disable` [lokal]. Lokalt 234 flagg: 73 stable (67 på, 6 av), 99 under development, 6 experimental, 4 deprecated, 52 removed [lokal: `codex features list`, talt av meg]. Relevante: `hooks` (stable, på), `plugins` (stable, på), `apps`, `goals`, `memories` (stable, av lokalt), `guardian_approval`, `network_proxy` (experimental, av), `multi_agent` (deprecated, på), `shell_tool`, `unified_exec`, `code_mode_host`.

## 2. Livssyklus-hooks

Ja, Codex har hooks. Aktivert som standard (`[features].hooks = true`; `codex_hooks` er utdatert alias). [docs: https://learn.chatgpt.com/docs/hooks.md; kode: codex-rs/hooks/, codex-rs/config/src/hook_config.rs]

### 2.1 Hvor hooks defineres
- `hooks.json` på: `/etc/codex/hooks.json` (Win: `%ProgramData%\OpenAI\Codex\hooks.json`), `$CODEX_HOME/hooks.json`, `.codex/hooks.json` (betrodd prosjekt). Alternativt inline `[[hooks.<Event>]]` i `config.toml` i samme lag. Begge i samme lag: lastes begge, advarsel.
- Plugins: `hooks/hooks.json` i plugin-roten eller `hooks` i manifestet (sti, liste av stier, eller inline) [docs: hooks.md#plugin-bundled-hooks].
- Managed: `[hooks]` i `requirements.toml` med `managed_dir` / `windows_managed_dir`; `allow_managed_hooks_only = true` ignorerer bruker-, prosjekt-, sesjons- og plugin-hooks; `[features].hooks = true` pinner på [docs: hooks.md; docs/config.md i repoet].
- Alle matchende hooks fra alle filer kjører; command-hooks for samme hendelse startes samtidig.
- Tillit: ikke-managed hooks må gjennomgås og godkjennes (hash av definisjonen, `hooks.state.<key>.trusted_hash`) før de kjører; `/hooks` i TUI; `--dangerously-bypass-hook-trust` (finnes i 0.174.0) hopper over [docs: hooks.md#review-and-trust-hooks; lokal: `codex exec --help`; kode: HooksToml.state@0.174.0].

### 2.2 Struktur
Tre nivåer: hendelse, matcher-gruppe (`matcher` = regex mot hendelsens felt; tom/`*`/utelatt = alle), handlere [kode: MatcherGroup@0.174.0].

Handlertyper [kode: HookHandlerConfig i config.schema.json@0.174.0]:
- `command`: `command`, `commandWindows` (TOML også `command_windows`), `timeout` (sek, standard 600), `async`, `statusMessage`, `additionalContextLimit` (standard 2500 tokens, over dette spilles til disk), `onFailure` (`continue` | `block`).
- `mcp_tool`: `server`, `tool`, `input` (mal med `${felt.sti}`), `timeout`, `statusMessage`, `additionalContextLimit` (maks 10 000), `onFailure`. Bruker en allerede tilkoblet MCP-server; kjører synkront.
- `prompt` og `agent`: finnes i skjemaet men "parsed but skipped" [docs: hooks.md; kode-skjema viser kun `type`].

### 2.3 Alle hendelser (14) [kode: HooksToml@0.174.0; docs: hooks.md; kode: codex-rs/hooks/schema/generated/*.json]

| Hendelse | Matcher filtrerer | Kan blokkere/endre | Nøkkelfelt inn (utover session_id, transcript_path, cwd, hook_event_name, model) |
| --- | --- | --- | --- |
| `SessionStart` | source: startup, resume, clear, compact, fork | legger til kontekst (stdout-tekst eller `additionalContext`); `continue:false` etter compact avslutter turen | `source`, `permission_mode` |
| `SessionEnd` | reason (nå alltid `other`) | rådgivende; timeout 1 s (maks 3); kun synkron | `reason` |
| `UserPromptSubmit` | ignorert | `decision:"block"` + `reason` (eller exit 2) blokkerer prompt; `additionalContext` | `prompt`, `turn_id` |
| `PreToolUse` | tool_name (Bash, apply_patch/Edit/Write, MCP-navn `mcp__srv__tool`, andre lokale funksjonsverktøy; `spawn_agent` matcher også `Agent`) | `permissionDecision:"deny"` (eller `decision:"block"`, exit 2) blokkerer; `permissionDecision:"allow"` + `updatedInput` skriver om input; `additionalContext`. `ask`, `continue:false` m.fl. ikke støttet (hook-kjøringen feiler, verktøyet kjører) | `tool_name`, `tool_use_id`, `tool_input`, `turn_id` |
| `PermissionRequest` | tool_name | `decision.behavior` allow/deny (+`message`); deny vinner; ellers vanlig godkjenningsflyt. `updatedInput` o.l. feiler lukket | `tool_name`, `tool_input` (+`description`) |
| `PostToolUse` | tool_name | `decision:"block"` erstatter verktøyresultatet med tilbakemelding (angrer ikke); `continue:false`; `additionalContext`. `updatedMCPToolOutput` ikke støttet | `tool_name`, `tool_use_id`, `tool_input`, `tool_response` |
| `PreModelRequest` | ikke støttet | kun diagnostikk | `request_id`, `attempt_number`, `kind` (sampling, foreground_compaction, background_compaction), `thread_id`, `agent_id/type` |
| `PostModelRequest` | ikke støttet | kun diagnostikk | som over + `status` (completed/failed/cancelled), `error`, `token_usage` |
| `PreCompact` | trigger: manual, auto | `continue:false` stopper komprimering | `trigger` |
| `PostCompact` | trigger: manual, auto | `continue:false` stopper etter komprimering | `trigger` |
| `SubagentStart` | agent_type | `additionalContext` til subagenten; `continue:false` parses men stopper ikke | `agent_id`, `agent_type` |
| `SubagentStop` | agent_type | `decision:"block"` + `reason` (eller exit 2) fortsetter subagenten; `continue:false` vinner | `agent_id`, `agent_type`, `agent_transcript_path`, `stop_hook_active`, `last_assistant_message` |
| `Stop` | ignorert | `decision:"block"` + `reason` fortsetter agenten med `reason` som ny brukerprompt; krever JSON ved exit 0 | `stop_hook_active`, `last_assistant_message` |
| `Interrupt` | ignorert | kan ikke hindre avbrudd; `systemMessage`; timeout 1 s (maks 3); ikke for subagenter | `turn_id`, `permission_mode` |

Felles ut-felt (SessionStart, PreCompact, PostCompact, UserPromptSubmit, SubagentStop, Stop m.fl.): `continue`, `stopReason`, `systemMessage`, `suppressOutput` (parses, ikke implementert). Exit 0 uten output = fortsett. Exit 2 + stderr = blokker/fortsett med grunn der hendelsen støtter det [docs: hooks.md; exit-kode-semantikken er kun lest i docs, ikke testet].

Tilleggsfelt i PreToolUse/PostToolUse-skjemaet på main: `agent_id`, `agent_type`, `parent_tool_use_id`, `tool_target_is_remote`, `workspace_cwd`, `review_only` (PreToolUse) [kode: hooks/schema/generated@474d057]. `permission_mode` er Claude Code-kompatibel (`default`, `acceptEdits`, `plan`, `dontAsk`, `bypassPermissions`).

Dekning: PreToolUse/PostToolUse dekker shell (matcher som `Bash`), unified exec, `apply_patch`, MCP-verktøy og andre lokale funksjonsverktøy; ikke hostede verktøy som WebSearch. Docs kaller det "a useful guardrail, not a complete enforcement boundary".

Bakgrunnshooks: `async: true` (maks 8 samtidige per sesjon); kan ikke blokkere eller endre.

Forskjeller mot Claude Code (for modellering): hendelsesnavn overlapper (SessionStart/End, UserPromptSubmit, PreToolUse, PostToolUse, PermissionRequest, Stop, SubagentStart/Stop, PreCompact), men Codex mangler `Notification`, og har i tillegg `PostCompact`, `PreModelRequest`, `PostModelRequest`, `Interrupt`. Verktøynavn-normalisering: shell = `Bash`, patch = `apply_patch` (alias `Edit`/`Write`). `prompt`/`agent`-handlere (Claude Code har `prompt`/`agent`-hooks) er ikke i drift i Codex. [Claude Code-sammenligning er min egen, fra kunnskap om Claude Code, ikke verifisert mot Claude Code-dokumentasjon i denne økten: uverifisert.]

## 3. Tillatelser, godkjenning og sandkasse

### 3.1 Approval policy (`approval_policy`)
Verdier i skjemaet: `on-request`, `never`, `{ granular = { sandbox_approval, rules, mcp_elicitations, request_permissions, skill_approval } }` (boolske; `false` = automatisk avvist) [kode: AskForApproval@0.174.0]. CLI `-a/--ask-for-approval` viser `on-request` og `never` [lokal]. `untrusted` er avviklet som eksplisitt verdi (kan hindre oppstart); den strengere oppførselen fås via `[projects."/sti"] trust_level = "untrusted"` [docs: https://learn.chatgpt.com/docs/agent-approvals-security.md]. `on-failure` finnes ikke lenger i skjemaet. `--full-auto` støttes ikke lenger (bruk `--sandbox workspace-write` eller `--approve-for-me`) [docs: non-interactive-mode.md].

`approvals_reviewer`: `user` | `auto_review` (legacy `guardian_subagent`). Auto-review ruter godkjenningsforespørsler til en reviewer-agent (policy kan erstattes via `[auto_review].policy` eller managed `guardian_policy_config`) [docs: https://learn.chatgpt.com/docs/sandboxing/auto-review.md; kode: ApprovalsReviewer].

### 3.2 Sandkassemoduser (`sandbox_mode`)
`read-only`, `workspace-write`, `danger-full-access` [kode: SandboxMode@0.174.0]. `[sandbox_workspace_write]`: `writable_roots`, `network_access` (standard av), `exclude_tmpdir_env_var`, `exclude_slash_tmp`. Beskyttede stier under skrivbare røtter er skrivebeskyttet: `.git`, `.agents`, `.codex`, `.aws` [docs: agent-approvals-security.md]. OS: macOS Seatbelt (`sandbox-exec`), Linux bwrap + seccomp, Windows MXC (legacy `elevated`/`unelevated` i `[windows].sandbox`) [docs]. `codex sandbox <cmd>` kjører en kommando i sandkassen [lokal]. `codex exec` er read-only som standard [docs: non-interactive-mode.md].

### 3.3 Permission-profiler (beta, erstatter sandbox_mode)
`default_permissions = "navn"` eller innebygd `:read-only`, `:workspace`, `:danger-full-access`. Egne profiler: `[permissions.<navn>]` med `extends`, `description`, `workspace_roots."<sti>"=true`, `filesystem` (`"<sti>" = read|write|deny`, `:workspace_roots`-underkart, glob, `glob_scan_max_depth`), `network` (`enabled`, `domains` allow/deny med `*.x` og `**.x`, `unix_sockets`, `proxy_url`, `enable_socks5`, `socks_url`, `allow_local_binding`, m.fl.). Kan ikke blandes med `sandbox_mode` i samme konfig [docs: https://learn.chatgpt.com/docs/permissions.md]. `features.network_proxy` må være på for at domeneregler håndheves [docs: agent-approvals-security.md#network-isolation; lokal: network_proxy er experimental/av].

### 3.4 Kommandoregler (execpolicy, `.rules`)
- Filer: `rules/*.rules` ved siden av hvert aktivt config-lag (`~/.codex/rules/default.rules`, `.codex/rules/` i betrodd prosjekt, team-config, system). Når du legger en kommando på allowlist i TUI skrives den til `~/.codex/rules/default.rules`.
- Språk: Starlark. `prefix_rule(pattern=[...], decision="allow"|"prompt"|"forbidden", justification=..., match=[...], not_match=[...])`. Mest restriktive vinner (forbidden > prompt > allow). `bash -lc` splittes med tree-sitter når det er enkle ord og `&&`, `||`, `;`, `|`; ellers vurderes hele strengen.
- Test: `codex execpolicy check --pretty --rules fil -- kommando` (underkommandoen finnes i 0.174.0 men er skjult i hovedhjelpen) [docs: https://learn.chatgpt.com/docs/agent-configuration/rules.md; lokal: `codex execpolicy --help`]. `--ignore-rules` hopper over.
- Admin: `[rules] prefix_rules = [{ pattern = [{ token = "rm" }], decision = "forbidden" }]` i requirements (kun prompt/forbidden) [docs: managed-configuration.md].

### 3.5 Shell-miljø og nettverk
`[shell_environment_policy]`: `inherit` (all/core/none), `ignore_default_excludes`, `exclude`, `include_only`, `set`, `filters`. Nettverksproxy (`features.network_proxy` + domeneregler), `[experimental_network]`/`[network_proxy]` i requirements [docs].

## 4. MCP

### 4.1 Codex som klient
`[mcp_servers.<id>]` i config.toml. Nøkler [docs: config-reference.md; kode: RawMcpServerConfig@0.174.0]: stdio: `command`, `args`, `env`, `env_vars`, `cwd`; HTTP (streamable): `url`, `bearer_token_env_var`, `http_headers`, `env_http_headers`, `http_headers_helper`; `auth` (oauth / chatgpt / EMA), `oauth.client_id|client_secret|callback_url|callback_port`, `scopes`, `oauth_resource`; styring: `enabled`, `required` (exec feiler hvis serveren ikke starter), `startup_readiness` (connection|catalog), `startup_timeout_sec|ms`, `tool_timeout_sec`, `enabled_tools`, `disabled_tools`, `supports_parallel_tool_calls`, `tool_input_schema_max_bytes`, `omit_tools_from`, `default_tools_approval_mode` (auto|prompt|writes|approve), `tools.<tool>.approval_mode|output_token_limit`, `environment_id`. Globale: `mcp_oauth_callback_port|url`, `mcp_oauth_credentials_store`, `mcp_optional_startup_grace_ms`, `mcp_enterprise_managed_auth`. Plugin-bundlede servere styres under `plugins.<plugin>.mcp_servers.<server>`.
CLI: `codex mcp list|get|add|remove|login|logout` (`add` har `--url`, `--env`, `--bearer-token-env-var`, `--oauth-client-id`, ...) [lokal: `codex mcp --help`]. Prosjektdefinerte MCP-servere lastes bare for betrodde prosjekter.
Managed: `[mcp_servers.<id>] identity = { command = ... } | { url = ... }` som tillatelsesliste (exact/prefix/regex på args og url); tom tabell = alle MCP-servere av [docs: managed-configuration.md#enforce-command-rules-from-requirements].

### 4.2 Codex som MCP-server
FJERNET. `codex mcp-server` og binæren `codex-mcp-server` er borte; docs peker til `codex app-server` (JSON-RPC, ikke MCP) [docs: https://learn.chatgpt.com/docs/mcp-server.md, codex-sdk.md]. [lokal: `codex --help` har ingen `mcp-server`; `codex mcp` har bare list/get/add/remove/login/logout]. Eldre versjoner hadde den: [uverifisert hvilken versjon den ble fjernet i].

## 5. Plugins, skills, prompts, subagenter, AGENTS.md

### 5.1 Skills (åpen agent skills-standard, samme `SKILL.md` som Claude Code)
- Katalog med `SKILL.md` (frontmatter `name`, `description` påkrevd), valgfritt `scripts/`, `references/`, `assets/`, `agents/openai.yaml` (UI-metadata `interface`, `policy.allow_implicit_invocation`, `dependencies.tools` for MCP) [docs: https://learn.chatgpt.com/docs/build-skills.md].
- Steder: REPO `.agents/skills` (cwd opp til repo-rot), USER `$HOME/.agents/skills`, ADMIN `/etc/codex/skills`, SYSTEM innebygd (`skill-creator`, `skill-installer`); symlinker følges. Ikke `~/.codex/skills` i docs; lokalt finnes `~/.codex/skills` men er tom. [docs; kode: codex-rs/ext/skills/src/host_roots.rs (`.agents`/`skills`)]
- Aktivering: eksplisitt `$skill` / `/skills`, eller implisitt fra description. Budsjett for startlisten ~2 % av kontekstvinduet (`skills.max_context_tokens` opptil 10 000).
- Config: `[[skills.config]]` (`path` eller `name`, `enabled`), `skills.bundled.enabled`, `skills.include_instructions`.

### 5.2 Plugins
- Pakkeformat: `plugin.json` i roten (portabelt, `$schema` agent-plugins.org), valgfritt `.codex-plugin/plugin.json` som overlay (OpenAI-spesifikt: apps, hooks, interface, onboardingSkill), `extensions.com.openai` i rot-manifestet erstatter overlayet, `skills/`, `mcp.json` (`mcpServers`), `.app.json`, `hooks/hooks.json`, `assets/`. Aksepterer også Claude-kompatible manifester (`.claude-plugin/plugin.json`) [docs: https://developers.openai.com/plugins/build/plugins.md; kode: codex-rs/plugin/src/manifest.rs (name, version, description, keywords, skills, onboarding_skill, mcp_servers, apps, hooks, interface), codex-rs/core-plugins/src/manifest.rs].
- Plugin-hooks får `PLUGIN_ROOT`, `PLUGIN_DATA` (og `CLAUDE_PLUGIN_ROOT/DATA`). Manifestet har INGEN slot for subagenter eller slash-kommandoer [kode: PluginManifestPaths]; kommandoer migreres via `command_migration` [kode: core-plugins/src/command_migration.rs, uverifisert detaljer].
- Markedsplasser: `[marketplaces.<navn>]` (`source_type` git|local, `source`, `ref`, `sparse_paths`); `codex plugin add|list|remove|marketplace` [lokal]; `[plugins.<id@marketplace>] enabled`, `plugins._default.enabled`. Lokalt cache: `~/.codex/plugins/cache/{created-by-me-remote,openai-curated-remote}` [lokal].

### 5.3 Custom prompts
Deprecated. `~/.codex/prompts/*.md` med frontmatter `description`, `argument-hint`; `$1..$9`, `$ARGUMENTS`, `$NAVN`; kalles `/prompts:navn`. Anbefalt erstatning: skills [docs: https://learn.chatgpt.com/docs/custom-prompts.md].

### 5.4 Subagenter og agentroller
- Innebygde: `default`, `worker`, `explorer`. Egne: frittstående TOML i `~/.codex/agents/` og `.codex/agents/`; påkrevd `name`, `description`, `developer_instructions`; valgfritt `model`, `model_reasoning_effort`, `model_reasoning_summary`, `model_verbosity`, `features.*`-av (shell_tool, apps, plugins, memories, request_permissions_tool), `skills.config`. `sandbox_mode`, `approval_policy`, `model_provider`, `mcp_servers` i agentfilen overstyrer IKKE forelderen; subagenter arver forelderens sandkasse/godkjenning [docs: https://learn.chatgpt.com/docs/agent-configuration/subagents.md]. Lokal `~/.codex/agents/forsker.toml` har likevel en `sandbox_mode`-nøkkel (nøkkelnavn sett, ikke verdi) [lokal]; at den ignoreres er kun dokumentert, ikke testet.
- `[agents]`: `enabled`, `max_concurrent_threads_per_session` (`max_threads` legacy), `default_subagent_model`, `default_subagent_reasoning_effort`, `interrupt_message`, `agents.<navn>.description|config_file` (rolle registrert i config) [docs: config-reference.md]. Kode: codex-rs/agent-roles/.
- Ingen frontmatter-markdown for agenter (som Claude Code `.claude/agents/*.md`); formatet er TOML.

### 5.5 AGENTS.md
Global: `$CODEX_HOME/AGENTS.override.md` ellers `AGENTS.md` (første ikke-tomme). Prosjekt: fra rot ned til cwd, i hver mappe `AGENTS.override.md`, så `AGENTS.md`, så `project_doc_fallback_filenames`. Slås sammen rot-først; stopper ved `project_doc_max_bytes` (32 KiB). Ren markdown uten frontmatter [docs: https://learn.chatgpt.com/docs/agent-configuration/agents-md.md; kode: codex-rs/core/src/agents_md.rs]. Flere instruksjonsnøkler: `instructions`, `developer_instructions`, `model_instructions_file`, `compact_prompt`.

### 5.6 Slash-kommandoer og "extension"
Innebygde slash-kommandoer i TUI (/hooks, /skills, /subagents, /permissions, /review, ...) [docs: developer-commands.md?surface=cli]; ingen brukerdefinerte utenom deprecated prompts og skills.

### 5.7 Pi-lignende utvidelser: funnet
- `codex-rs/ext/extension-api` (crate `codex-extension-api`): contributor-traits `McpServerContributor`, `ContextContributor`, `ThreadLifecycleContributor`, `TurnLifecycleContributor`, `TurnInputContributor`, `ConfigContributor`, `TokenUsageContributor`, `SkillInvocationContributor`, `ToolContributor`, `ToolLifecycleContributor`, `ApprovalReviewContributor`, `TurnItemContributor`, `MessageLifecycleContributor`, `ModelRequestContributor`/`ModelResponseInterceptor`, `UserInstructionsProvider`, `TurnStartAdmission` m.fl. Registreres via `ExtensionRegistryBuilder` av verten (Rust, kompilert inn). Brukes av `ext/{memories,goal,guardian-*,skills,web-search,connectors,...}` (15 crates) [kode: codex-rs/ext/extension-api/src/lib.rs, notes.md, examples/enabled_extensions.rs; finnes også @0.174.0]. Søk i workspace-Cargo.toml etter libloading/dlopen/wasm fant ingenting, så ingen dynamisk lasting; V8 er med for "code mode" (modellens JS-verktøy), ikke for utvidelser [kode: Cargo.toml]. Konklusjon: ikke tilgjengelig for brukere uten å bygge egen Codex.
- Funksjonelle erstatninger: hooks (command/mcp_tool), MCP-servere, app-server `dynamicTools` + `item/tool/call` (eksperimentelt), SDK/app-server for å eie loopen.
- TUI: feature `tui_extensions_statusline` (experimental), `tui.status_line`-leverandør [lokal: features list; kode: config_layer_source.rs]. Detaljer [uverifisert].

## 6. Managed/enterprise-policy

- `requirements.toml` (admin-håndhevede begrensninger, brukeren kan ikke overstyre). Lokal plassering: `/etc/codex/requirements.toml` (Win: `%ProgramData%\OpenAI\Codex\requirements.toml`). Prioritet lav til høy: system-fil, sky (Agent Security / config-bundle), legacy managed_config-felt tolket som krav, macOS MDM `com.openai.codex:requirements_toml_base64`. Skalarer/lister: høyere lag overstyrer; tabeller slås på nøkkel; rules/hooks/filsystem har egne regler [docs: https://learn.chatgpt.com/docs/enterprise/managed-configuration.md#locations-and-precedence].
- Eget konfigurasjonsserver-opplegg: `[config_server] base_url` (henter bundle fra `/codex/config/bundle`) [docs: https://learn.chatgpt.com/docs/enterprise/configuration-server.md; kode: codex-rs/config/src/config_server.rs].
- Legacy `managed_config.toml`: `/etc/codex/managed_config.toml` (Win/ikke-Unix `~/.codex/managed_config.toml`), MDM `config_toml_base64`.
- Toppnivånøkler i requirements.toml (45 unike; 219 flate oppføringer) [docs: config-reference.md#requirementstoml]:

| Nøkkel | Type | Betydning |
| --- | --- | --- |
| `config_server` | table | Enroll Codex with a configuration server. Set this in local administrator-controlled requirements. |
| `sqlite_home` | string (path) | Enforce the directory where Codex stores SQLite-backed runtime state. |
| `unsafe_enforce_sqlite_journal_mode` | boolean | On Linux, set to `true` to migrate existing SQLite databases on NFS from WAL to DELETE journaling before opening them for writes. Defaults to `false`. |
| `log_dir` | string (path) | Enforce the directory where Codex writes local log files. |
| `model_catalog_json` | string (path) | Enforce the JSON model catalog Codex uses at startup. |
| `check_for_update_on_startup` | boolean | Enforce whether Codex checks for updates when it starts. |
| `allow_login_shell` | boolean | Enforce whether shell tools can start a login shell. |
| `allowed_login_methods` | array<string> | Allow `chatgpt`, `api`, or both. If omitted, this setting doesn't restrict login methods. If set, the list must contain at least one method. `api` per |
| `allowed_chatgpt_workspaces` | array<string> | Restrict ChatGPT login, including Codex access tokens, to the listed workspace IDs. An empty list disables ChatGPT login; API authentication remains a |
| `cli_auth_credentials_store` | file | keyring | auto | ephemeral | Enforce the CLI credential store before authentication loads. `file` uses `CODEX_HOME/auth.json`; `keyring` requires the OS credential store; `auto` f |
| `chatgpt_base_url` | string | Enforce the ChatGPT service base URL before authentication and cloud-policy retrieval. This doesn't configure every Codex network destination. Set thr |
| `feedback` | table | Managed feedback settings. |
| `allowed_approval_policies` | array<string> | Allowed approval policies, such as `on-request`, `never`, and `granular`. Include `untrusted` to permit the stricter policy derived from an untrusted  |
| `allowed_approvals_reviewers` | array<string> | Allowed values for `approvals_reviewer`, such as `user` and `auto_review`. |
| `guardian_policy_config` | string | Managed Markdown text that replaces the default Auto-review policy. This takes precedence over local `[auto_review].policy`. Blank values are ignored. |
| `additional_developer_instructions` | string | Managed developer instructions added as a separate developer message. Codex rejects instructions that exceed a limit of 10,000 estimated tokens, inclu |
| `auto_review` | table | Managed automatic-review requirements. |
| `allowed_permission_profiles` | table<boolean> | Complete list of allowed permission profiles. Profiles set to `true` are allowed. Profiles that are omitted or set to `false` are denied, including pr |
| `default_permissions` | string | Managed default permission profile. The profile must be allowed by `allowed_permission_profiles`. Set this explicitly for predictable behavior; if omi |
| `enforce_residency` | string | Require Codex service traffic to use a supported data residency. Currently accepts `us`. |
| `model_provider` | string | Enforce the model provider ID, overriding local and session configuration. |
| `model_providers` | map<string, table> | Managed model provider definitions. Each entry replaces the complete configured provider with the same ID; fields aren't merged with the user's defini |
| `models` | table | Contains the `[models.new_thread]` table. |
| `permissions` | table | Admin-defined permission profiles keyed by profile name. Uses the same profile fields as `config.toml`. |
| `allowed_sandbox_modes` | array<string> | Allowed values for `sandbox_mode`. |
| `windows` | table | Native Windows sandbox requirements. |
| `remote_sandbox_config` | array<table> | Host-specific sandbox requirements. The first entry whose `hostname_patterns` match the resolved host name overrides top-level `allowed_sandbox_modes` |
| `allowed_web_search_modes` | array<string> | Allowed values for `web_search` (`disabled`, `cached`, `indexed`, `live`). `disabled` is always allowed; an empty list effectively allows only `disabl |
| `allow_managed_hooks_only` | boolean | When `true`, Codex skips user, project, session, and plugin hooks while still allowing managed hooks from `requirements.toml` and other managed config |
| `allow_appshots` | boolean | Set to `false` to disable Appshots for managed users. If omitted, Appshots remain unconstrained by requirements and follow normal product availability |
| `allow_remote_control` | boolean | Set to `false` to disable device remote control for managed users. If omitted, device remote control remains unconstrained by requirements and follows |
| `allow_browser_and_computer_use` | boolean | Set to `false` to block both agent-driven Browser Use and native-app Computer Use. Setting it to `true` or omitting it does not enable either feature; |
| `features` | table | Pinned feature values. Use canonical names from `config.toml` for runtime features; documented app-only requirement keys are also supported here. |
| `in_app_browser` | table | Requirements for the built-in browser pane. These settings do not control agent-driven Browser Use. |
| `browser_use` | table | Managed requirements for agent-driven Browser Use. |
| `computer_use` | table | Managed requirements for agent-driven work in native desktop apps. Managed app rules and `config.toml` app rules are both enforced; an app must be all |
| `application` | table | Managed desktop application requirements. |
| `otel` | table | Enforce the specified OpenTelemetry settings. Each exporter replaces the entire corresponding exporter definition. Span attributes and tracestate fiel |
| `network_proxy` | table | Administrator-managed network requirements for sandboxed local commands. Codex accepts `[network_proxy]` and its alias `[experimental_network]`. Use o |
| `hooks` | table | Admin-enforced managed lifecycle hooks. Requires a managed hook directory and uses the same event schema as inline `[hooks]` in `config.toml`. |
| `mcp_servers` | table | Allowlist of MCP servers that may be enabled. Both the server name (`<id>`) and its identity must match for the MCP server to be enabled. Any configur |
| `plugins` | table | Plugin-specific MCP server allowlists keyed by plugin identifier. When this table is present, plugin-bundled servers without a matching plugin and ser |
| `marketplaces` | table | Admin requirements for plugin marketplace sources. Rules take effect when `restrict_to_allowed_sources` is `true`. |
| `apps` | table | Managed app requirements keyed by app identifier. Requirements can disable an app or constrain approval behavior for individual tools. |
| `rules` | table | Admin-enforced command rules merged with `.rules` files. Requirements rules must be restrictive. |

- Appen kan kalle `configRequirements/read` (app-server) for å lese gjeldende krav. `codex app-server --print-startup-config` skriver ut krav som JSON uten å starte serveren [lokal: `codex app-server --help`].

## 7. Programmatisk styring

### 7.1 `codex exec` (alias `e`) [lokal: `codex exec --help`; docs: https://learn.chatgpt.com/docs/non-interactive-mode.md]
Underkommandoer: `resume [ID|--last]`, `fork`, `review`. Flagg: `-m`, `--oss`, `--local-provider`, `-p`, `-s read-only|workspace-write|danger-full-access`, `--approve-for-me`, `--dangerously-bypass-approvals-and-sandbox`, `--dangerously-bypass-hook-trust`, `-C`, `--worktree`, `--add-dir`, `--skip-git-repo-check`, `--trust`, `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, `--strict-config`, `--output-schema <fil>` (JSON Schema for siste svar), `--json` (JSONL-hendelser), `-o/--output-last-message <fil>`, `--color`, `-i` (bilder), `--remote <ADDR>` / `--remote-auth-token-env`, `--thread-source`, `-c`, `--enable/--disable`.
Utdata: uten `--json` går fremdrift til stderr og kun siste melding til stdout. Med `--json`: JSONL med typene `thread.started`, `turn.started`, `turn.completed` (med `usage`), `turn.failed`, `item.started|updated|completed`, `error`; elementtyper agent_message, reasoning, command_execution, file_change, mcp_tool_call, web_search, plan-oppdateringer. Auth i CI: `CODEX_API_KEY` (kun exec/review/TS-SDK/exec-server). Krever git-repo med mindre `--skip-git-repo-check`. `required = true` MCP-server som feiler gir exit-feil.

### 7.2 app-server (JSON-RPC 2.0 uten `jsonrpc`-felt) [docs: https://learn.chatgpt.com/docs/app-server.md; kode: codex-rs/app-server-protocol/schema/json/]
- Transporter: `stdio://` (standard, JSONL), `unix://[sti]`, `ws://IP:PORT` (eksperimentell, ustøttet; auth `capability-token` eller `signed-bearer-token`), `off`. `codex app-server generate-ts` / `generate-json-schema` genererer typer [lokal].
- Grensesnitt: 110 klientforespørsler, 10 serverforespørsler (godkjenninger, `item/tool/call`, elicitation, user input, token-refresh, m.fl.), 88 servervarsler på main (110 og 87 på 0.174.0) [kode: ClientRequest.json / ServerRequest.json / ServerNotification.json, talt av meg].
- Sentrale metoder: `thread/start|resume|fork|read|list|archive|compact/start|goal/*`, `turn/start|steer|interrupt`, `review/start`, `command/exec*`, `process/*`, `model/list`, `skills/list|config/write`, `hooks/list`, `plugin/*`, `marketplace/*`, `app/*`, `mcpServer*`, `config/read|value/write|batchWrite`, `configRequirements/read`, `externalAgentConfig/detect|import` (migrerer fra andre agenter: CLAUDE.md, skills, MCP, subagenter, hooks, kommandoer), `fs/*`, auth-endepunkter.
- Eksperimentelt: `capabilities.experimentalApi` og `dynamicTools` på `thread/start`.

### 7.3 SDK
- TypeScript: `@openai/codex-sdk` (`new Codex()`, `startThread({model, modelReasoningEffort, sandboxMode, threadSource})`, `thread.run()`, `resumeThread(id)`, `config` / `configOverrides`). Node 18+. [docs: https://learn.chatgpt.com/docs/codex-sdk.md; kode: sdk/typescript/package.json]
- Python: `openai-codex` (`Codex`, `AsyncCodex`, `CodexConfig`, `Sandbox`, `thread_start`, `thread.run`, `thread_resume`) [docs; kode: sdk/python/pyproject.toml]. Pakkeversjoner i repoet er `0.0.0-dev`; publisert versjon [uverifisert].
- Begge styrer en lokal Codex-prosess; ingen MCP-serverbasert Agents SDK-vei lenger.

## 8. Modellleverandører, gateway, miljøvariabler, telemetri

- `model_provider` + `[model_providers.<id>]` (felt: se 1.2). Reserverte id-er: `openai`, `ollama`, `lmstudio`, `amazon-bedrock` m.fl. (kan ikke overstyres) [docs: config-advanced.md#custom-model-providers]. `wire_api = "responses"`. Auth: `env_key`, `[model_providers.<id>.auth] command/args/timeout_ms/refresh_interval_ms` (token-hjelper på stdout), `gateway_oauth` (authorization/token-URL, client id, `device_authorization_url`), `aws` (Bedrock), `http_headers`, `env_http_headers`, `query_params`. Enkel proxy: `openai_base_url`. Lokale modeller: `--oss`, `oss_provider` = lmstudio | ollama. Dedikerte sider for gateway: enterprise/connect-to-a-gateway.md, gateway-compatibility.md, Bedrock, Vertex AI [docs].
- Miljøvariabler (stabile, offentlige) [docs: https://learn.chatgpt.com/docs/config-file/environment-variables.md]: `CODEX_HOME`, `CODEX_SQLITE_HOME`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN`, `OPENAI_FEDERATION_RULE_ID`, `OPENAI_IDENTITY_TOKEN_FILE`, `OPENAI_WORKLOAD_IDENTITY_CONTEXT`, `CODEX_CA_CERTIFICATE`, `SSL_CERT_FILE`, `RUST_LOG`, installer: `CODEX_NON_INTERACTIVE`, `CODEX_INSTALL_DIR`. Leverandørnøkler heter det du setter i `env_key`. Env til kommandoer styres med `shell_environment_policy`.
- Auth: `cli_auth_credentials_store` (file | keyring | auto | ephemeral), `forced_login_method` (chatgpt | api), `forced_chatgpt_workspace_id`; `codex login|logout`.
- Telemetri: `[otel]` (av som standard): `exporter` / `trace_exporter` / `metrics_exporter` = `none` | `statsig` | `otlp-http` {endpoint, protocol, headers, tls} | `otlp-grpc`; `environment`, `log_user_prompt` (standard av), `log_agent_responses`, `log_guardian_assessments`, `headers_helper` (+ refresh), `span_attributes`, `tracestate`. Hendelser: `codex.conversation_starts`, `codex.api_request`, `codex.sse_event`, `codex.websocket_*`, `codex.user_prompt`, `codex.agent_response`, `codex.guardian_assessment`, `codex.tool_decision`, `codex.tool_result`; pluss metrikkatalog [docs: config-advanced.md#observability-and-telemetry; kode: OtelConfigToml@0.174.0]. Admin kan pinne via `[otel]` i requirements. `analytics.enabled`, `feedback.enabled` styrer OpenAI-analyse/feedback. `notify` = ekstern kommando for varsler (ikke i prosjektlag), `tui.notifications`.

## 9. Versjon og avvik mellom docs og installert 0.174.0

- Installert: codex-cli 0.174.0 [lokal: `codex --version`]. Siste stabile GitHub-release: `rust-v0.174.0`, 2026-12-04; alpha 0.176.0-alpha.35 samme dag som kildekoden jeg leste [kode via `gh api repos/openai/codex/releases`]. `main` @ 474d0572 er 310 commits foran taggen.
- Dokumentasjonen er "main"-/siste-release-orientert (hooks-siden advarer: skjemaene på main kan ha felt som ikke er i gjeldende release). Sjekket: toppnivånøkler (106) og hook-hendelser (14) identiske mellom tag og main; klient-RPC 110/110, servervarsler 87 vs 88; `ext/`-crates samme liste.
- Doc-påstander bekreftet lokalt: `hooks` er stable/på; `--dangerously-bypass-hook-trust`, `--strict-config`, `--ignore-rules`, `--ignore-user-config`, `--approve-for-me`, `-p <CONFIG_PROFILE_V2>` finnes; `codex mcp-server` finnes ikke; `codex execpolicy` finnes (skjult); `codex plugin add|list|marketplace|remove` finnes; `-a` aksepterer kun `on-request` og `never`.
- Avvik/forbehold:
  - Docs kaller profiler `<navn>.config.toml`; skjemaet har fortsatt `profile`/`profiles` [uverifisert oppførsel].
  - Docs sier `.codex/agents/*.toml` ikke kan overstyre sandkasse; lokal agentfil har likevel `sandbox_mode`-nøkkel [uverifisert hva som skjer].
  - Docs-eksemplene bruker modellnavn (`gpt-6.1-sol`, `gpt-6-luna` m.fl.); ikke verifisert mot `models_cache.json` (ikke åpnet).
  - Docs-sidene var delvis delt mellom learn.chatgpt.com (ChatGPT Work + Codex) og developers.openai.com/codex; noen docs-avsnitt gjelder skrivebordsappen/Work Cloud og ikke CLI.
  - `docs/` i repoet er nesten tomt (peker til nettsiden); eneste substansielle repo-doc om config er `docs/config.md` (managed hooks) [kode: docs/config.md].
  - Lokalt `~/.codex/config.toml` mangler, så bruker-config er ikke sammenlignet.

## Uverifisert-liste
1. Exit-kode-2-semantikk og JSON-kontrakt for hooks er lest i docs og JSON-skjemaer, ikke kjørt.
2. Faktisk lesing av `profile`/`profiles` (legacy) i 0.174.0.
3. Om `sandbox_mode` i agent-TOML ignoreres (docs sier ja; lokal fil har nøkkelen).
4. Hvilken versjon som fjernet `codex mcp-server`.
5. Claude Code-sammenligningene (hendelsesnavn, `prompt`/`agent`-hooks, `Notification`) er fra min egen kunnskap om Claude Code, ikke sjekket i denne økten.
6. Publiserte SDK-versjoner (repoet viser 0.0.0-dev).
7. Detaljer for TUI-utvidelser (`tui_extensions_statusline`) og plugin `command_migration`.
8. Modellnavn i docs.
9. Alle `[kode]`-henvisninger utenom config.schema.json, hook-hendelsene, `ext/`-listen og RPC-tallene er lest på main (474d0572), ikke på 0.174.0-taggen.
