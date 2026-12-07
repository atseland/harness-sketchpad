# Writing a component explanation

A reader selecting a node should be able to say what it is for, how it works, and what this particular drawing does **not** specify. Write UI copy in English. The drawing is a design, not a trace of a running harness.

| Surface             | Reader's question                                     | Source                                                    |
| ------------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| Library description | Is this the block I want?                             | Short `description` in the block catalog                  |
| Purpose             | Why put this kind of component in a harness?          | One sentence in the explanation catalog                   |
| How it works        | Who uses what information, how, and with what result? | Two or three short sentences in the explanation catalog   |
| In this graph       | What is set, connected, or left unspecified here?     | The selected graph, placement and project configuration   |
| Project note        | Why did the author choose to use it this way?         | Existing editable `notes` on the node or shared component |

Use ordinary verbs and identify the decision maker. “Ensures quality” does not explain a Quality Gate. “Compares a result with explicit acceptance criteria” does. A person, not the condition that triggers review, decides a Human Approval. For a store or rule, describe who reads or applies it rather than inventing an execution step.

## Editing and releases

- Edit `packages/core/src/catalog/data/explanations.en.json`. Keys are stable block IDs, never display names. Each type, including interface boundaries, needs its own `purpose` and `how`. An optional `field` selects **one** configuration key that helps explain this type. Don't pick a secret value, or put markup, code or template expressions in the copy.
- Keep type guidance general enough to remain true when a user renames or replaces the default ports. Port names and neighbors shown under **In this graph** come from the actual endpoints. “No outgoing connection is drawn” is observable; “the run stops” is not. Placements have relations, not ports, and a declared need is not a bound component.
- Increment the catalog `revision` for a published wording or field-selection change. Increment `formatVersion` and update the reader when the content structure changes. Review changes in Git alongside the block definitions. Neither version is a project-file version.
- The implementation spec snapshots the English text once per type used, along with its catalog revision and format version. The Markdown export includes a readable glossary. The editable `.harness.json` file and blueprint baselines never store this guidance.
- Run `pnpm check` and `pnpm e2e`. Core tests check coverage, nonempty text, real field keys, renamed ports, missing wiring, scoped placement facts and export isolation. The UI tests exercise the explanation with the actual inspector.

## Comprehension check for reviewers

Try Quality Gate, Human Approval, Agent Loop, Context Compaction and Memory. Without opening configuration or reading code, can a reader say **who decides**, **what information changes or persists**, and **what this graph leaves unspecified**? Try changing a criterion, following a connection, and selecting a shared placement. If the answer only repeats the node name, revise the explanation rather than adding a longer description.
