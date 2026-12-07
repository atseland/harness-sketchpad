import type { ExplanationFact, NodeExplanation } from "@harness/core";

function Fact({ fact, onFollow }: { fact: ExplanationFact; onFollow: (id: string) => void }) {
  const { text, target } = fact;
  return (
    <li className="whitespace-pre-line break-words">
      {text.length > 240 ? (
        <details>
          <summary className="cursor-pointer">{text.slice(0, 180)}…</summary>
          {text}
        </details>
      ) : (
        text
      )}
      {target && (
        <button type="button" className="text-accent underline underline-offset-2" onClick={() => onFollow(target.id)}>
          {target.label}
        </button>
      )}
    </li>
  );
}

export function NodeGuide({ guide, onFollow }: { guide?: NodeExplanation; onFollow: (id: string) => void }) {
  if (!guide) return null;
  const facts = guide.facts.map((fact) => <Fact key={fact.key} fact={fact} onFollow={onFollow} />);
  return (
    <section aria-label="Component explanation" className="mb-4 border-y border-line py-3 text-[13px] leading-5">
      <dl className="space-y-2.5">
        <div>
          <dt className="font-semibold">Purpose</dt>
          <dd>{guide.purpose}</dd>
        </div>
        <div>
          <dt className="font-semibold">How it works</dt>
          <dd>{guide.how}</dd>
        </div>
        <div>
          <dt className="font-semibold">In this graph</dt>
          <dd>
            <ul className="space-y-1 text-muted">{facts.slice(0, 3)}</ul>
            {facts.length > 3 && (
              <details>
                <summary className="cursor-pointer text-muted">More connections ({facts.length - 3})</summary>
                <ul className="space-y-1 text-muted">{facts.slice(3)}</ul>
              </details>
            )}
          </dd>
        </div>
        {guide.mcpTools && (
          <div>
            <dt className="font-semibold">MCP tools</dt>
            <dd>
              <ul className="mt-1 flex flex-wrap gap-1" aria-label="MCP tools">
                {guide.mcpTools.map((tool) => (
                  <li
                    key={tool}
                    className="max-w-full rounded border border-line bg-raised px-1.5 font-mono text-[11px] break-all text-muted"
                  >
                    {tool}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
