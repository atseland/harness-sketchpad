let generator: () => string = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

/** Stable random identifier for nodes, ports, edges, layers and graphs. */
export const uid = (): string => generator();

/** Replace the ID generator (tests use a deterministic counter). Returns a restore function. */
export function setIdGenerator(next: () => string): () => void {
  const previous = generator;
  generator = next;
  return () => {
    generator = previous;
  };
}
