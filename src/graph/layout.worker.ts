// The graph's layout, off the window's thread: 5,000 cards take seconds, and the window must stay alive meanwhile.
import { type Graph, layout } from "../store/graph";

self.onmessage = (e: MessageEvent<{ graph: Graph; steps: number }>) => {
  const at = layout(e.data.graph, e.data.steps);
  (self as unknown as { postMessage(m: unknown): void }).postMessage([...at]);
};
