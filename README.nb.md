# Harness Sketchpad

En visuell editor for å tegne arkitekturen til AI-agent-harnesser: blokker, typede porter, relasjoner, lag og scopes, subharnesser og referanse-blueprints (OpenCode, Pi, Codex og T3 Code). Den eksporterer en maskinlesbar spesifikasjon, Markdown og Mermaid.

Gjeldende versjon er **6.0.0** (se [CHANGELOG.md](CHANGELOG.md)).

## Struktur

```
packages/
  core/   Ren TypeScript, ingen React. Katalog, Zod-skjema og filformat, validering, eksport, auto-layout.
  app/    React Flow-editoren (Vite, Zustand, Tailwind, Radix).
  cli/    `harness`: leser .harness.json og gir validering, spec, Markdown eller Mermaid, for CI og agenter.
```

| Område         | Valg                                                                                   |
| -------------- | -------------------------------------------------------------------------------------- |
| Språk og bygg  | TypeScript 7 (strict), Vite 8, pnpm workspaces                                         |
| UI             | React 19, React Flow (`@xyflow/react` 13), Tailwind v4, Radix-primitiver i shadcn-stil |
| Tilstand       | Zustand med Immer og zundo (angre/gjør om, 100 steg)                                   |
| Skjema         | Zod 4: validering og `z.toJSONSchema()`                                                |
| Layout         | elkjs (lastes først når auto-layout brukes)                                            |
| Lagring        | IndexedDB via Dexie, og `.harness.json`-filer via File System Access API               |
| Test           | Vitest (core, cli, app-store), Playwright (dra og slipp, portkobling, import)          |
| Lint og format | Biome                                                                                  |

## Kom i gang

```sh
pnpm install
pnpm dev            # editoren på http://localhost:5173
pnpm check          # biome + typecheck + alle enhetstester
pnpm e2e            # Playwright (bygger og starter vite preview selv)
pnpm build          # statisk bygg i packages/app/dist
pnpm build:single   # én selvstendig HTML-fil i packages/app/dist-single, kan åpnes fra file://
```

`pnpm build` gir en statisk mappe som kan legges på hvilken som helst statisk hosting (`base: "./"`, så den fungerer også i en undermappe).

## Grensesnitt

Appen følger designsystemet i [docs/design-system.md](docs/design-system.md): rolig, teknisk og mørk som standard, med en lys variant av samme palett.

- **Canvas først.** Grafen fyller vinduet.
  - Til venstre er det en smal ikonskinne med byggeklosser, maler, prosjekter, søk, ny subharness, gruppe, inspektør, tema og hjelp.
  - Skuffen med byggeklosser legger seg inntil canvas når den er åpen.
- **Flytende topplinje.**
  - Til venstre står hvor du er: brødsmuler med dybde. Klikk på navnet for å gi grafen nytt navn.
  - Til høyre er handlingene: validering, visninger, angre og gjør om, åpne, lagre og eksportere.
- **Bygg direkte på kartet.** Velg **Add block**, trykk `Tab` på kartet eller høyreklikk et tomt sted. På en valgt node åpner `+` ved utgangen en søkbar liste over kompatible blokker og kobler til den du velger. På en valgt linje setter `+` inn en blokk mellom endene. Dra et endepunkt for å koble om; en ugyldig kobling lar den gamle stå. Hver endring kan angres i ett steg.
- **Velg før du redigerer.** Ett klikk markerer; dobbeltklikk, `Enter` eller **Edit selection** åpner inspektøren. Esc eller × lukker den uten å fjerne markeringen. **Fit to view** holder av plass til en åpen inspektør. Marker flere noder for **Tidy selection**, som bare flytter dem du har valgt.
- **Fem rollefarger** viser hva en blokk har ansvar for:

  | Rolle        | Farge      | Hva                                                |
  | ------------ | ---------- | -------------------------------------------------- |
  | Orchestrator | Teal       | Deterministisk styring, porter, policy, livssyklus |
  | Agent        | Terrakotta | Modeller, agentløkker, planleggere, LLM-dommere    |
  | State        | Oker       | Kontekst, minne, artefakter, spor og logger        |
  | Execution    | Kobolt     | Verktøy, sandkasser, miljøer og integrasjoner      |
  | Boundary     | Nøytral    | Triggere, input, output og mennesker               |

  Rollen er et felt på hver blokk i katalogen. Fargen brukes bare til å vise rolle, og alltid sammen med tekst eller ikon.
- **Progressiv visning.**
  - På avstand ser du ikon og navn. Rolle og sammendrag vises når du zoomer inn eller fokuserer en node.
  - De typede portene kommer fram når du holder over noden, velger den eller drar en kobling.
  - Bruk **Drill in** for å åpne en subharness. **Parent graph** går tilbake til forrige utsnitt og markering.
- **Ryddige linjer:**
  - Som standard er linjene rette med avrundede hjørner. Under **Design → Connection lines** kan du velge kurver i stedet. Valget huskes i nettleseren.
  - Når du holder over eller velger en node, vises koblingene dens i full farge, og resten tones ned.
  - Etiketter på linjene vises for det du ser på, for valgt kobling, eller når du har zoomet inn til minst 75 %.
  - Koblinger som går bakover, legges i egne spor under eller over grafen, avhengig av hva som gir kortest omvei. De krysser ikke gjennom midten.
  - Når portene er skjult, fordeles festepunktene langs kanten av noden i samme rekkefølge som portene.
- **Kanter** har kildens rollefarge:

  | Type       | Strek              |
  | ---------- | ------------------ |
  | `flow`     | Heltrukken         |
  | `control`  | Lange streker      |
  | `data`     | Fine prikker       |
  | `feedback` | Stiplet terrakotta |
  | Relasjoner | Prikket, nøytral   |

## CLI

```sh
pnpm harness validate design.harness.json --mode implementation --fail-on warning
pnpm harness spec design.harness.json -o spec.json
pnpm harness markdown design.harness.json -o design.md
pnpm harness mermaid design.harness.json --graph "Pi Agent"
pnpm harness diff design.harness.json          # endringer siden lagret baseline
pnpm harness card design.harness.json          # hvilke av de åtte harness-komponentene designet beskriver
pnpm harness plan design.harness.json -o plan.md          # byggeplan for målet (Pi, Claude Code eller Codex); --json for maskinlesbar
pnpm harness scaffold design.harness.json --out my-project  # PLAN.md, .pi/ eller .claude/ med innstillinger, skills og controller
pnpm harness conform design.harness.json --dir my-project   # statisk sjekk av prosjektmappen mot designet
pnpm harness schema -o harness.schema.json
```

CLI-en leser filformat v6 og godtar `-` for stdin. Exit-kode 0 betyr OK, 1 betyr at valideringen feilet, 2 betyr bruks- eller inputfeil. `--json` gir maskinlesbar utdata for `validate`, `diff`, `plan` og `conform`. `scaffold` skriver aldri over eksisterende filer uten `--force`, og `conform` leser bare filer og kjører verken Pi, Claude Code eller Codex.

### Samarbeid med en agent i den åpne editoren

Kjør `pnpm dev`, velg **Agent access → Open local session**, og bruk `pnpm harness live --help`. Agenten kan lese en oversikt, én graf eller noden du har valgt, og sende et endringsforslag. Endringen vises til gjennomgang og blir ett angresteg hvis du godkjenner. Se [oppsett og eksempler](docs/agent-access.md).

## Pi som mål

Sett **Target** til Pi, så blir designet til noe en agent kan bygge fra: pakker (tredjepart eller egne), agenter, hvilken pakke hver blokk hører til, og om den kjører i agenten, i en controller rundt Pi eller i infrastruktur. **Validate** får Pi-sjekker (`pi_*`), og **Export** får byggeplan i Markdown og JSON. CLI-en lager et startskjelett med `scaffold` og sjekker det ferdige prosjektet med `conform`, som er statisk og ikke kjører Pi. Åpne **Templates → Example: Pi project** for et komplett eksempel. Se [docs/pi-target.md](docs/pi-target.md) for arbeidsflyt, koder og begrensninger.

## Claude Code som mål

Sett **Target** til Claude Code, så bygger du rundt det i stedet for inni det. Claude Code er lukket kildekode, så det er én **ugjennomsiktig** blokk uten delgraf og uten **Drill in**. Den viser bare de dokumenterte utvidelsespunktene som porter: instruksjoner, skills, subagenter, MCP-verktøy, tillatelser, hooks og innstillinger inn, og resultat, hook-hendelser og telemetri ut. Du designer hooks, skills, subagenter, MCP, tillatelsesregler, sandkasse, modellgateway, OpenTelemetry og en controller rundt den. **Validate** får `cc_*`-sjekker, **Export** får byggeplan, og CLI-en lager skjelett og sjekker prosjektet som for Pi. Pakker er plugins (`plugin@marketplace`, med marketplace festet til en tag eller en commit). Åpne **Templates → Example: Claude Code project** for et komplett eksempel. `pnpm --filter @harness/core verify:claude-code` kjører den lokale `claude plugin validate` på skjelettet, uten nett og uten modellkall. Se [docs/claude-code-target.md](docs/claude-code-target.md) for kartet fra blokk til artefakt, koder og begrensninger.

## Codex som mål

Sett **Target** til Codex. Codex er åpen kildekode, men målet modellerer bare det som settes opp rundt: `.codex/config.toml`, hooks (`.codex/hooks.json`), regler (`.codex/rules/*.rules`), skills, subagenter, `AGENTS.md`, plugins og MCP. Én `agent`-blokk er Codex selv, og controlleren styrer den med `codex exec --json`, SDK-en eller `codex app-server`. **Validate** får `codex_*`-sjekker, **Export** får byggeplan, og CLI-en lager skjelett og sjekker prosjektet som for de andre målene. Noen nøkler (`model_provider`, `otel` og flere) kan bare stå i brukerens egen config, så de ligger i planen som instruksjoner og aldri i prosjektet. Hooks må godkjennes av et menneske i `/hooks` før de kjører. Åpne **Templates → Example: Codex project** for et komplett eksempel. `pnpm --filter @harness/core verify:codex` kjører den ekte `codex`-binæren mot skjelettet (regelsjekk, plugin-installasjon fra lokal marketplace, hva Codex laster og `hooks/list`), uten nett, uten modellkall og uten å røre `~/.codex`. Se [docs/codex-target.md](docs/codex-target.md) for kartet fra blokk til artefakt, koder og begrensninger.

## Filformat v6

```jsonc
{
  "format": "harness-sketchpad",
  "version": 6,
  "projectId": "…",
  "root": {
    "id": "root",
    "name": "…",
    "nodes": [],
    "edges": [],
    "relations": [],
    "layers": [],
    "needs": [],
    "shared": [],
    "view": { "x": 0, "y": 0, "zoom": 1 }
  },
  "subgraphs": [],
  "components": [],
  "schemas": {},
  "profiles": []
}
```

I tillegg kan prosjektet ha tre valgfrie felt på øverste nivå: `target` (runtime, versjon og kontrollmodus), `packages` (pakker) og `agents` (agenter). Noder og delte komponenter kan ha `packageId` og `runsIn`. Eksisterende v6-filer leses som før.

Kanter peker på port-id-er: `{ id, from: { node, port }, to: { node, port }, kind, label }`, så rekkefølgen på porter kan endres uten at koblinger flytter seg. Baselines for repo-referanser lagrer en kort hash per node i stedet for hele innholdet.

Skjemaet ligger i [`packages/core/schema/harness.schema.json`](packages/core/schema/harness.schema.json) (JSON Schema 2020-12, generert med `pnpm --filter @harness/core schema`). En test feiler hvis den committede filen ikke stemmer med Zod-skjemaet.

Appen og CLI-en leser bare versjon 6. En fil med en annen versjon avvises med en tydelig melding.

## Delte komponenter

Infrastruktur som flere agenter bruker (en modell-gateway, en kø, et sporingsmottak, en policy) finnes én gang i prosjektet og kan plasseres i så mange grafer du vil.

| Begrep     | I filen          | Hva det er                                                                                  |
| ---------- | ---------------- | ------------------------------------------------------------------------------------------- |
| Komponent  | `components[]`   | Selve komponenten: blokktype, navn, notater og config. Ingen porter.                        |
| Plassering | `graph.shared[]` | At komponenten (eller et behov) vises i en graf, med posisjon. Relasjoner kan peke på den.  |
| Behov      | `graph.needs[]`  | En subharness-definisjon sier «jeg trenger en `model_gateway`». Bare på undergrafer.        |
| Binding    | `node.bindings`  | På en subharness-instans: behov → komponent, eller videresendt til et behov i grafen rundt. |

Bindingene gjør at én agentdefinisjon kan brukes med ulike gatewayer: Planlegger bindes til `gw-1`, Reviewer til `gw-2`. Videresending gjør at et team kan ta imot en gateway og sende den videre til agentene inni seg.

Bare relasjoner (`uses`, `observes`, `constrains` …) går til en plassering. Typet dataflyt går fortsatt gjennom grensesnittportene, så subharnessene beholder innkapslingen.

I editoren:

- **Library → Shared components → + New shared component** lager en komponent og plasserer den. Dra den fra listen for å plassere den i en annen graf.
- Velg en node, delt komponent eller behovsplassering for å se **Purpose**, **How it works** og **In this graph** før redigeringsfeltene. Klikk på en koblet node i forklaringen for å inspisere den. **Project note** beholder eksisterende notater. Se [standarden for forklaringstekster](docs/content-design.md).
- **Make shared component** i Inspector gjør en vanlig node om til en delt komponent. Relasjoner og lag flyttes med; typede koblinger fjernes.
- Inne i en subharness: **Library → Needs of … → + Declare a need**.
- Velg en subharness-instans for å binde behovene under **Needs · bindings**. Kortet viser hvor mange som er ubundne.
- Velg en plassering for å se hvem som bruker komponenten langs hver instanssti, og hoppe dit.

Validering:

| Kode                    | Alvor    | Når                                                           |
| ----------------------- | -------- | ------------------------------------------------------------- |
| `UNBOUND_NEED`          | feil     | En instans binder ikke et påkrevd behov.                      |
| `BINDING_TYPE_MISMATCH` | feil     | Bundet til en komponent eller et behov av en annen blokktype. |
| `UNUSED_COMPONENT`      | advarsel | Komponenten er verken plassert eller bundet noe sted.         |
| `UNUSED_NEED`           | advarsel | Behovet er verken plassert eller videresendt i definisjonen.  |
| `ISOLATED_SHARED`       | advarsel | En plassering uten relasjoner.                                |

En delt `policy`, `guardrail`, `identity`, `egress_proxy`, `mcp_gateway` eller `credential_broker` som `constrains` et tool, teller som håndheving på samme måte som en lokal policy-node.

Spesifikasjonen har `components[]` med `usedBy` per instanssti, og per graf `needs` og `sharedRefs`, og `bindings` på instanser. Markdown og Mermaid tar med det samme.

## Markdown-eksporten

Markdown er den lesbare versjonen av spesifikasjonen, for mennesker og kodeagenter. Rekkefølgen er:

1. Tittel og sammendrag: valideringsstatus med antall feil og advarsler, og antall grafer, noder og delte komponenter.
2. Harness-kortet.
3. Hver graf, rotgrafen først: grensesnitt og behov, nodene (type, elementtype, opphav ved repo-referanse, config, porter, scopes, ekstern håndheving, overrides og bindinger), deretter koblinger, relasjoner, grupper, delte plasseringer og endringer siden baseline.
4. Delte komponenter med hvem som bruker dem.
5. Valideringsfunn med kode og sted (graf › node).
6. Register (skjemaer og profiler).

Avsnitt uten innhold utelates. Stabile id-er står bare i JSON-spesifikasjonen.

## Abstraksjon: fold sammen eller gjør til subharness

Velg flere noder, et lag eller én node. Under **Abstract** i Inspector velger du hvordan detaljene skal skjules:

| Valg                   | Hva som endres                               | Når                                                                       |
| ---------------------- | -------------------------------------------- | ------------------------------------------------------------------------- |
| **Fold into one node** | Bare visningen. Arkitektur og spec er like.  | For å få oversikt over et område uten å bestemme noe om arkitekturen.     |
| **Make subharness…**   | Modellen: noder flyttes inn i en definisjon. | Når gruppen er en egen enhet med grensesnitt, og kanskje skal gjenbrukes. |

**Fold** lager et lag (eller bruker det valgte) og viser det som én node. Koblinger inn og ut tegnes til den, og parallelle koblinger slås sammen med et antall («3 × flow»). Interne koblinger skjules. Hvilke lag som er foldet, lagres som visningstilstand i `graph.view.folded`. Det er ikke et angresteg og påvirker ikke validering eller eksport. Dobbeltklikk, **Unfold**, eller å velge et medlem eller en kobling inni (for eksempel fra søk eller valideringen) folder ut igjen.

En foldet node oppfører seg som medlemmene sine: å dra, slette eller gruppere den gjelder alle medlemmene, og bare ekte node-id-er havner i filen. Overlapper to foldede grupper, er det den største som vises, så å folde en ytre gruppe sluker en foldet gruppe inni den.

**Make subharness…** viser grensesnittet før noe endres:

- Én inngang per kilde utenfor som kobler seg inn (flere mottakere inni slås sammen), og én utgang per port inni som leder ut. Portene kan få nye navn i dialogen, men navnene må være unike per side.
- Delte plasseringer som gruppen bruker, blir behov i definisjonen. Instansen binder dem til den samme komponenten (eller videresender behovet i en nestet graf), så sporing og gateway blir med.
- Relasjoner fra gruppen til noder utenfor peker etterpå på instansen. Lag som ligger helt inni, flyttes med; andre lag får instansen i stedet.

En foldet gruppe har også **Subharness…**, så du kan starte med å folde og gjøre det til en subharness senere. Én node kan pakkes inn med **Wrap in subharness…**.

Veiene tilbake, i Inspector for en subharness-instans:

- **Unpack here** erstatter instansen med innholdet og kobler grensesnittet tilbake. Definisjonen slettes hvis ingen andre instanser bruker den. Relasjoner som pekte på selve instansen, kan ikke fordeles på nodene inni og fjernes; antallet vises. Det samme gjelder notater og overrides på instansen, og meldingen sier fra om det.
- **Make unique** (når flere instanser deler definisjonen) gir denne instansen sin egen kopi, så endringer inni ikke gjelder de andre.

Alt er ett angresteg.

## Katalogen

Blokker, port-presets, maler og referanse-blueprints er data, ikke kode: `packages/core/src/catalog/data/*.json`, validert med Zod ved innlasting. Hver blokk har et eget ikon.

Malene beskriver bare noder og koblinger. Når en mal brukes, får nodene de vanlige typede portene fra biblioteket, og hver kobling går til den første ledige inngangen med samme type (deretter en `any`-inngang). Bare når ingen inngang passer, lages en ny. Innganger som ingen kobling går til, blir valgfrie.

### T3 Code: orkestrering på tvers av harnesser

Velg **T3 Code · Cross-harness delegation** under **Repository blueprints**, og deretter **Insert + open architecture**. Grafen viser én asynkron delegering: finn et kvalifisert mål, send oppgaven til én av Pi, OpenCode eller Codex, og les resultatet etter at T3 Code melder at barnet er ferdig. De tre er alternative mål, ikke parallellkjøring. Hver harness beholder sin egen agentløkke, kontekst og verktøy. Blueprintet viser støttede integrasjoner, ikke hvilke som er aktivert hos deg.

Kategorien **T3 Code** i biblioteket dekker også trådkoordinering, kontekstoverføring, planlagte oppgaver, workflows, miljøer og worktrees. Inspektøren viser eksakte navn under **MCP tools**, og navnene kan brukes som søkeord i biblioteket. Kartet er knyttet til en bestemt [T3 Code-revisjon](https://github.com/pingdotgg/t3code/tree/6c0626ae605ac2fa390dba27e0bc6013c050719a). Det er ikke en live MCP-klient, og faktisk eksponering av verktøy avhenger av miljø og kallertype.

### Harness-infrastruktur

Basert på Google Harness² ([repo](https://github.com/google-research/harness2)), [«Towards Portable Specification of the Agent Harness»](https://arxiv.org/abs/2610.40917), Anthropic sine innlegg om [langvarige agenter](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) og [planner/generator/evaluator](https://anthropic.com/engineering/harness-design-long-running-apps), OpenAI sitt [harness engineering](https://openai.com/index/harness-engineering/) og praksis for sandkasser, gatewayer og evaluering. 17 nye blokker, alle med egne ikoner:

| Gruppe        | Blokk               | Hva den beskriver                                                                                          |
| ------------- | ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Environment   | `egress_proxy`      | Nettverksutgang som nekter alt som ikke er tillatt, og legger på credentials utenfor sandkassen.           |
| Environment   | `snapshot`          | Pause, fortsett eller klon et miljø (filsystem og prosesser).                                              |
| Environment   | `browser`           | Nettleser eller computer use, for eksempel for en evaluator som tester appen.                              |
| Environment   | `vcs`               | Git som sjekkpunkt og rollback, én branch eller worktree per agent.                                        |
| Integration   | `mcp_gateway`       | Én proxy foran MCP-servere: tokens per server, tillatte verktøy, audit.                                    |
| Integration   | `agent_gateway`     | A2A-trafikk mellom agenter med autentisering, policy og sporing.                                           |
| Integration   | `registry`          | Godkjente agenter, MCP-servere og skills, med kort og oppslag.                                             |
| Control       | `credential_broker` | Kortlevde, avgrensede tokens langs delegasjonskjeden (token exchange).                                     |
| Context       | `instructions`      | AGENTS.md / CLAUDE.md: operativ kunnskap som lastes ved start. Veiledning, ikke håndheving.                |
| Context       | `task_list`         | Strukturert plan utenfor chatten der agenten bare endrer status.                                           |
| Context       | `context_reset`     | Ny kontekst fra et strukturert overleveringsdokument, i stedet for komprimering.                           |
| Evaluation    | `dataset`           | Regresjonstilfeller bygget fra feilende spor.                                                              |
| Evaluation    | `review_queue`      | Menneskelig gjennomgang som kalibrerer LLM-judger.                                                         |
| Evaluation    | `harness_editor`    | Foreslår endringer i harness-komponentene. Verktøy, guardrails og tillatelser krever godkjenning.          |
| Evaluation    | `probe`             | Kjører en kandidat-harness på samme oppgave og registrerer forskjellen i oppførsel.                        |
| State         | `harness_library`   | Adopterte harnesser med erfaringsnotater.                                                                  |
| Observability | `change_record`     | Logg over endringer i harnessen under kjøring som bare kan legges til, utenfor det agenten kan skrive til. |

To eksisterende blokker har fått nye felt: `grader` har modus (offline / online) og stikkprøve-rate, og `trace` har semantiske konvensjoner / eksport (for eksempel OpenTelemetry GenAI). Nye noder får feltene; eksisterende noder beholder sin config.

Seks nye maler under **Templates**: _Long-running coding agent_, _Planner, generator and evaluator_, _Self-improving harness (Harness²-style)_, _Secure execution platform_, _Enterprise agent gateway_ og _Eval flywheel_.

### Harness-kort

**Validate** viser et harness-kort under funnene, og `pnpm harness card` skriver det samme. Kortet fordeler blokkene på de åtte komponentene fra artikkelen over, i tre bånd:

| Bånd      | Komponenter                                                                                 |
| --------- | ------------------------------------------------------------------------------------------- |
| Kognitivt | Orkestrering og planlegging · Kontekst og minne · Verktøy og handlinger · Operativ kunnskap |
| Kontroll  | Sandkasse · Tillatelser                                                                     |
| Sikring   | Verifisering, evaluering og observerbarhet · Runtime og livssyklus                          |

Sandkasse og tillatelser holdes adskilt fordi de svikter uavhengig av hverandre, og det samme gjelder operativ kunnskap og kontekst. Kortet viser også modell per rolle (modeller koblet til agent, planner, worker, critic og harness editor, eller navngitt i config) og hva en `harness_editor` er erklært å kunne endre. En komponent som ikke er beskrevet, er ikke designet her; det betyr ikke at den mangler i drift. Spesifikasjonen har kortet som `harnessCard` (schemaVersion 6, med et versjonert `explanationCatalog` for typene i prosjektet), og Markdown-eksporten har det som avsnittet «Harness card», med tabell over komponentene, modell per rolle og erklært endringsbare deler.

## Tastatur

| Tast               | Handling                                    |
| ------------------ | ------------------------------------------- |
| ⌘/Ctrl+S, ⇧⌘S      | Lagre til fil, lagre som                    |
| ⌘Z, ⇧⌘Z / ⌘Y       | Angre, gjør om                              |
| ⌘C, ⌘V, ⌘D         | Kopier, lim inn, dupliser                   |
| ⌘K                 | Søk etter noder og grafer                   |
| Delete / Backspace | Slett valgte                                |
| Shift-dra          | Velg flere                                  |
| Esc                | Lukk dialog, fjern valg og lukk inspektøren |
