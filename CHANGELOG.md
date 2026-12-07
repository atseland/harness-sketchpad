# Endringslogg

## Ikke utgitt

- **Freehand-blueprint:** Microsoft Research sin minimale harness (arXiv 2612.02442), festet til commit `1ac2ba4`, som referansepunkt for en harness som overlater avgjørelsene til modellen. Den består av ett verktøy (bash, der modellen velger timeouten selv), en `transcript.json` som modellen selv kan redigere, og en statuslinje som måler. En `replaces`-relasjon viser at måleren erstatter terskelkomprimering. Kartet viser også at produktet ikke har noen sandkasse: `bash` får en advarsel om manglende håndheving, og containeren fra eksperimentene står utenfor Freehand. Agentløkka, måleren og komprimeringen peker til kodefiler som bare er sett i filtreet, ikke lest. Notatene på nodene sier fra om dette.

- **Codex som mål:** Sett Codex som mål og bygg rundt det. Codex er åpen kildekode og er én vanlig `agent`-blokk; målet modellerer det som settes opp rundt den. Se [docs/codex-target.md](docs/codex-target.md).
  - **Profil:** Festet til `rust-v0.174.0` (14 hook-hendelser, handlertyper, konfignøkler, brukerbare nøkler, godkjenningsverdier). En test holder kopien lik kildeprofilen. Dokumentsidene bak er ikke festet til taggen.
  - **Validering:** `codex_*`-koder (ukjent hook-hendelse, `block` eller `modify` på hendelse som ikke kan det, matcher, handler som hoppes over (`prompt`, `agent`), ikke festet plugin, skill- og subagentfelt, regelsyntaks, `approval_policy` og `sandbox_mode`, shell uten sandkasse, brukerbare nøkler, verktøyregistrering, ukjent scope, styringsmodus eller kilde).
  - **Byggeplan, scaffold og conform:** `.codex/config.toml` (bare nøkler et prosjekt kan sette), `.codex/hooks.json`, regler, skills, subagenter, `AGENTS.md`, egen plugin i en lokal marketplace og controller. Nøkler som Codex fjerner fra prosjekt-config (`model_provider`, `otel` og flere) står i planen som instruksjoner for brukerens config. Hooks kan ikke forhåndsgodkjennes; planen og conform sier fra.
  - **Offline sjekk:** Testene validerer `config.toml` mot en innsjekket kopi av `config.schema.json` (ajv) og har en negativ test. `pnpm --filter @harness/core verify:codex` kjører `codex execpolicy check`, installerer egen plugin fra lokal marketplace, kjører `codex debug prompt-input` og `hooks/list` via `codex app-server`, i en tom `CODEX_HOME` og uten nett.
  - **Appen og eksempel:** Codex i Target-dialogen, hook-hendelser og handlertyper som forslag, og «Example: Codex project» under Templates (0 feil og 0 advarsler i begge moduser).

- **Claude Code som mål:** Sett Claude Code som mål og bygg rundt det. Claude Code er lukket kildekode og er derfor én ugjennomsiktig blokk (`claude_code`) uten delgraf og uten Drill in. Se [docs/claude-code-target.md](docs/claude-code-target.md).
  - **Katalog:** Ny blokk `claude_code` (`opaque`) med de dokumenterte utvidelsespunktene som porter, og blueprintet «Claude Code». Profilen er festet til dokumentasjonen hentet 2026-12-06. Fakta kommer bare derfra.
  - **Validering:** `cc_*`-koder (ukjent hook-hendelse, `block` på hendelse som ikke kan blokkere, matcher uten støtte, manglende handler, ikke festet plugin, skill- og subagentnavn og beskrivelser, tillatelsessyntaks, shell uten sandkasse, verktøy uten MCP, AGENTS.md skjult av CLAUDE.md, ukjent scope, styringsmodus eller kilde) som bare gjelder når målet er Claude Code.
  - **Byggeplan, scaffold og conform:** Samme `harness plan`, `harness scaffold` og `harness conform` som for Pi, med Claude Code-seksjoner (`.claude/settings.json`, hooks, skills, subagenter, `.mcp.json`, plugins i en lokal marketplace, controller). Conform er statisk. `pnpm --filter @harness/core verify:claude-code` kjører `claude plugin validate` på skjelettet, uten nett.
  - **Appen:** Claude Code i Target-dialogen (feltet heter nå «Version»), marketplace-felt og festing per mål i Packages, artefakttype per mål i inspektøren, hook-hendelser og handlertyper som forslag. Den lukkede blokken har lås-markering og en merknad i inspektøren, og får aldri Drill in eller «Make subharness». Kjernen avviser også å pakke den inn i en subharness.
  - **Eksempel:** «Example: Claude Code project» under Templates. Begge eksemplene validerer nå uten feil og uten advarsler i begge moduser, og en test sjekker det for alle eksempler.
  - **Agent access:** `set_target` godtar `claude-code`. Ingen nye operasjoner.

- **Vern, krykke og måler:** Hver blokk kan merkes `guard` (beskytter noe utenfor oppgaven og blir stående for alle modeller), `crutch` (tar en avgjørelse for modellen og kan fjernes for sterkere modeller) eller `meter` (viser modellen dens egen tilstand, så den kan avgjøre selv). Bakgrunnen er Freehand-studien (arXiv 2612.02442). Brukeren bestemte at egenskapen skulle inn. Tre verdier, navnene, modellnivåene og standardverdiene i katalogen er Claudes forslag.
  - **Filformat:** Valgfrie `stance` og `builtFor` (`small`, `mid` eller `frontier`) på noder og delte komponenter, og `modelTier` på agenter. Ny relasjonstype `replaces`, fra en måler til krykken den kan erstatte. Versjonen er fortsatt 6.
  - **Katalog:** Standardverdier der valget er entydig. Vern: sandbox, policy, approval, secret, audit, egress_proxy, credential_broker, identity, guardrail, invariant og idempotency. Krykke: planner, critic, compaction, router, retry, stall og context_budget. Måler: metrics. Andre blokker, blant annet gate og budget, har ingen standardverdi fordi det avhenger av regelen.
  - **Validering:** `CRUTCH_OUTGROWN` advarer når en agents modellnivå er høyere enn det en krykke i harnessen er laget for. Det er en oppfordring til å vurdere, ikke en feil, fordi ingen vet hvor krykker slutter å hjelpe.
  - **Spesifikasjon og eksport:** Spec-en har `stance` (oppløst) og `builtFor` per node og komponent. Markdown har seksjonen «Guards, crutches and meters», med krykkene og målerne som kan erstatte dem.
  - **Appen:** Badge for vern, krykke og måler på noden, der krykker viser modellnivået. Feltene **Stance** og **Built for** i inspektøren, og **Model tier** i agentdialogen. **Design → Hide crutches** skjuler krykkene på canvas uten å endre filen.
  - **Agent access:** `stance` og `builtFor` på `add_block` og `update_node`, og `modelTier` på `upsert_agent`.

- **Agent access:** Åpne en lokal CLI-økt for det aktive prosjektet. Agenter kan lese selektivt og foreslå typede designendringer som gjennomgås og kan angres samlet.
- Ny **T3 Code**-kategori med søkbare MCP-verktøynavn, og et kildebelagt blueprint for asynkron delegering til én av Pi, OpenCode eller Codex.
- Inspektøren forklarer hver blokktype på engelsk og viser fakta fra den valgte noden, komponenten eller behovsplasseringen. Prosjektnotater og filformat er uendret.
- Implementasjonsspesifikasjon v5 og Markdown tar med teksten og katalogrevisjonen for blokktypene som brukes. Se [innholdsstandarden](docs/content-design.md).

- **Pi som mål:** Sett Pi som mål og få en byggeplan, et startskjelett og en sjekk mot det ferdige prosjektet. Se [docs/pi-target.md](docs/pi-target.md).
  - **Filformat:** Valgfrie `target`, `packages` og `agents` på prosjektet, og `packageId` og `runsIn` på noder og delte komponenter. Versjonen er fortsatt 6, og eksisterende filer leses som før.
  - **Katalog:** Ny blokk `command` (slash-kommando). Nye felt på `tool`, `skill`, `hook` og instruksjonsblokker, og felt kan foreslå verdier (`options`) uten å låse dem. Hook-faser foreslår Pi-hendelser.
  - **Validering:** `pi_*`-koder (ikke festet versjon, ukjent hendelse, `block` på observe-hendelse, skill-navn og -beskrivelse, verktøynavn, bash uten sandkasse, ubrukt pakke, manglende «Runs in», ukjent verktøy hos agent) som bare gjelder når målet er Pi.
  - **Spesifikasjon og eksport:** Implementasjonsspesifikasjonen er schemaVersion 6 med mål, pakker, agenter og pakke per node. Markdown har en egen Target-seksjon.
  - **Byggeplan, scaffold og conform:** `harness plan`, `harness scaffold` og `harness conform` i CLI-en. Scaffold deler `provider/model` i `defaultProvider` og `defaultModel`. Conform er statisk og kjører ikke Pi.
  - **Appen:** Dialogene Target, Packages og Agents, **Package** og **Runs in** i inspektøren, en liten pakkebadge på noder, og byggeplan som Markdown eller JSON under Export.
  - **Agent access:** De nye operasjonene `set_target`, `upsert_package`, `delete_package`, `upsert_agent` og `delete_agent`, og `packageId` og `runsIn` på `add_block` og `update_node`. Se [oppsett og eksempler](docs/agent-access.md).
  - **Eksempel:** **Templates → Example: Pi project** åpner et komplett Pi-design som eget prosjekt. Pakkenavnene under `@example` er ikke ekte.
  - **Mål-adaptere:** Pi ligger bak et adaptergrensesnitt valgt på `target.runtime` (`packages/core/src/targets/`). Pi-utdata er uendret. Enumene er utvidet for Claude Code (`claude-code`, `marketplace`, `user`/`local`/`managed`, `headless`), og Pi flagger verdier som ikke finnes der (`pi_scope_unsupported`, `pi_control_unsupported`, `pi_source_unsupported`). Claude Code har ingen adapter ennå: plan, scaffold og conform gir en tydelig feilmelding.

### Design

- **Bygg fra kartet:** Søk etter blokker med **Add block** eller `Tab`, legg til kompatible blokker fra en utgang, eller bruk `+` på en linje for å sette inn en blokk. Dra endepunkter for å koble om. Enkeltklikk markerer uten å åpne inspektøren. **Tidy selection** rydder bare markeringen, og **Parent graph** gjenoppretter utsnitt og markering.
- **Ikoner på kartet:** Lucide-former skiller blant annet lagring, modeller, agenter og gates. Samme ikon vises på kartet, i biblioteket og i inspektøren. Fargene viser fortsatt blokkens rolle.
- **Nytt designsystem** ([docs/design-system.md](docs/design-system.md)):
  - Varme, kullgrå flater og fem rollefarger.
  - Fontene er Geist, Outfit og Geist Mono, lagret lokalt.
  - Noder har 8 px radius, grupper 12 px, og bevegelsene er korte.
  - Lys modus er en variant av samme palett.
- **Roller i katalogen.** Hver blokk har nå `role`: orchestrator, agent, state, execution eller entry. Farger kommer fra rollen, ikke fra de 14 gruppene. Katalogens `groups` er en liste.
- **Canvas-først-layout:**
  - En ikonskinne til venstre, med byggeklossene i en skuff ved siden av canvas.
  - En flytende linje med brødsmuler og dybde.
  - En inspektør som glir inn når noe er valgt.
  - Zoom og lagringsstatus i piller nederst.
- **Noder:**
  - Viser rolle, tittel og én linje om ansvaret.
  - Portene vises ved hover, ved valg og mens du drar en kobling.
  - Subharnesser har **Drill in** og viser antall noder.
- **Kanter:**
  - Har kildens rollefarge. Tilbakekoblinger er stiplet terrakotta, og datakanter har fine prikker.
- **Ryddigere linjer:**
  - Rette linjer med avrundede hjørner er standard, og kurver kan velges under Design.
  - Koblingene til noden du holder over eller har valgt, fremheves.
  - Etiketter vises bare når de er relevante.
  - Koblinger som går bakover, går i egne spor rundt grafen.
  - Når portene er skjult, fordeles festepunktene langs kanten av noden.
- **Rettelser:**
  - En tom graf zoomer ikke lenger inn på den første blokken du slipper.
  - Når du folder ut en gruppe, blir gruppen valgt.

## 6.0.0 (2026-12-05)

Pakkene (`@harness/core`, `@harness/app`, `@harness/cli`) følger nå filformatets hovedversjon.

### Filformat og eksport

- **Filformat v6:** delte komponenter (`components[]`), behov (`graph.needs`), plasseringer (`graph.shared`) og bindinger (`node.bindings`).
- **Bare v6 leses.** Støtten for v4.1 er fjernet: migreringer fra v1–v5, import fra v4.1-`localStorage`, `harness migrate`, golden-testene mot v4.1 og `legacy/`-mappen.
- **Kortere baselines:** fingeravtrykket per node er en hash, ikke hele nodens innhold som JSON.
- **`graph.view.folded`:** hvilke lag som vises foldet. Det er visningstilstand og har ingen betydning for arkitekturen.
- **Spesifikasjon schemaVersion 4:**
  - Versjon 3 la til `components[]` med `usedBy`, og per graf `needs` og `sharedRefs`, og `bindings` på instanser.
  - Versjon 4 legger til `harnessCard`.
- **Ny Markdown-eksport:**
  - Sammendrag med valideringsstatus og antall øverst, så harness-kortet, så hver graf.
  - Elementtype, opphav, scopes, ekstern håndheving og overrides står på hver node, i stedet for i en JSON-blokk på slutten.
  - Valideringsfunn har kode og sted.
  - Tomme avsnitt utelates.

### Editor

- **Delte komponenter:** opprett, plasser, del en node, deklarer behov og bind dem per instans.
- **Abstraksjon:**
  - Fold flere noder til én node, bare i visningen.
  - Gjør noder om til en subharness med utledet grensesnitt.
  - Pakk ut en subharness igjen, og gjør en instans unik.
- **Harness-kort** i valideringsdialogen, med lenker til nodene.
- **Kanter legger seg ikke lenger over nodene** når en node er valgt.

### Katalog

- **17 nye blokker** for harness-infrastruktur:
  - Environment: `egress_proxy`, `snapshot`, `browser`, `vcs`.
  - Integration: `mcp_gateway`, `agent_gateway`, `registry`.
  - Control: `credential_broker`.
  - Context: `instructions`, `task_list`, `context_reset`.
  - Evaluation: `dataset`, `review_queue`, `harness_editor`, `probe`.
  - State: `harness_library`.
  - Observability: `change_record`.
- **Nye felt:**
  - `grader` har fått modus og stikkprøve-rate.
  - `trace` har fått semantiske konvensjoner.
- **Maler bruker bibliotekets typede porter.** Koblinger går til innganger med riktig type, i stedet for én generert inngang per kobling.
- **Unike ikoner** for alle blokker.
- **Seks nye maler:** Long-running coding agent, Planner/generator/evaluator, Self-improving harness, Secure execution platform, Enterprise agent gateway og Eval flywheel.
- **Utvidet håndheving:** `egress_proxy`, `mcp_gateway` og `credential_broker` teller som håndheving for det de er koblet til.

### Validering

- **Nye koder for delte komponenter:** `UNBOUND_NEED`, `BINDING_TYPE_MISMATCH`, `UNUSED_COMPONENT`, `UNUSED_NEED` og `ISOLATED_SHARED`.

### CLI

- **`harness card`** skriver harness-kortet, også som `--json`.
- **`harness --version`** skriver versjonen.
- **`harness migrate` er fjernet.** CLI-en leser v6-filer.

## 5.0.0

Første versjon av monorepoet: v4.1 skrevet om til TypeScript med core, app og CLI, og filformat v5 der kanter peker på port-id-er.
