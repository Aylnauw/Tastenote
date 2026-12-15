import { Icon } from "../board/icons";
import { places, plain } from "../store/connect";
import { edgeKey, type Graph, type GraphKind, type GraphNode, thingOfNode } from "../store/graph";
import { openPageName, type Wiki } from "../store/wiki";
import { ConnectButton, ConnectionRow } from "../wiki/Connections";
import type { RefLooks } from "../wiki/refs";
import type { Connect } from "../wiki/useConnect";

const KIND: Record<GraphKind, string> = { board: "Board", page: "Page", card: "Card", idea: "Idea" };
const ORDER: GraphKind[] = ["idea", "board", "page", "card"];
const PLURAL: Record<GraphKind, string> = { board: "Boards", page: "Pages", card: "Cards", idea: "Ideas" };

type Common = {
  graph: Graph;
  wiki: Wiki | null;
  connect: Connect | null;
  onPick: (id: string) => void;
  onClose: () => void;
};

/** The dot that is picked: what it is, what it is joined to, and what can be done with it. */
export function NodePanel({ node, graph, wiki, connect, looks, near, onNear, onOpen, onConnect, onPick, onClose }: Common & {
  node: GraphNode;
  looks: RefLooks | null;
  near: boolean;
  onNear: () => void;
  onOpen: () => void;
  onConnect: () => void;
}) {
  const me = thingOfNode(node);
  const ids = new Set(graph.edges.flatMap(([a, b]) => (a === node.id ? [b] : b === node.id ? [a] : [])));
  const joined = graph.nodes.filter((n) => ids.has(n.id));
  const look = node.kind === "card" ? looks?.look(node.board!, node.file!) : null;
  const about = node.kind === "page" ? plain(wiki?.pages.get(node.page!)?.summary ?? "") : node.kind === "card" ? `On ${node.board}` : "";
  // The index and a page that is only read hold no link of ours; another page or an idea may still lead to them.
  return (
    <aside className="gv-panel" aria-label={`${KIND[node.kind]} ${node.label}`}>
      <Head kicker={node.idea?.done ? "Idea, done" : KIND[node.kind]} onClose={onClose} />
      {look?.state === "ok" && look.card.src && <div className="insp-thumb"><img src={look.card.src} alt="" /></div>}
      <div className="insp-name is-text">{node.label}</div>
      {about && <p className="gv-about">{about}</p>}
      <div className="gv-acts">
        <button type="button" className="gv-btn is-main" onClick={onOpen}>{node.kind === "idea" ? "Show in Ideas" : node.kind === "card" ? "Show on board" : "Open"}</button>
        <button type="button" className="gv-btn" aria-pressed={near} title="Show only what is within two steps" onClick={onNear}>Near</button>
      </div>
      <div className="gv-joined">
        {joined.length === 0 && <p className="pp-note">Not connected to anything yet.</p>}
        {ORDER.map((kind) => {
          const of = joined.filter((n) => n.kind === kind).sort((a, b) => a.label.localeCompare(b.label));
          return of.length === 0 ? null : (
            <div key={kind}>
              <div className="insp-label">{PLURAL[kind]}</div>
              {of.map((n) => <ConnectionRow key={n.id} thing={thingOfNode(n)} title={n.label} of={me} wiki={wiki!} connect={wiki ? connect : null} onGo={() => onPick(n.id)} />)}
            </div>
          );
        })}
        {connect && <ConnectButton onClick={onConnect} />}
      </div>
    </aside>
  );
}

/** The link that is picked: where it is written, and the way to take it away. */
export function LinkPanel({ a, b, graph, wiki, connect, onPick, onClose, onCut }: Common & { a: GraphNode; b: GraphNode; onCut: () => void }) {
  const why = graph.why.get(edgeKey(a.id, b.id)) ?? [];
  const held = wiki ? places(wiki, thingOfNode(a), thingOfNode(b)) : [];
  const board = a.kind === "board" ? a : b.kind === "board" ? b : null;
  const other = board === a ? b : a;
  return (
    <aside className="gv-panel" aria-label={`Link between ${a.label} and ${b.label}`}>
      <Head kicker="Link" onClose={onClose} />
      <div className="gv-ends">
        {[a, b].map((n) => <ConnectionRow key={n.id} thing={thingOfNode(n)} title={n.label} of={thingOfNode(n)} wiki={wiki!} connect={null} onGo={() => onPick(n.id)} />)}
      </div>
      <div className="gv-joined">
        {held.map((p) => (
          <div key={p.on.kind} className="gv-place">
            <div className="insp-label">{p.on.kind === "page" ? `On ${openPageName(p.on.path)}` : "In the idea"}</div>
            {p.lines.slice(0, 4).map((l, i) => <p key={i}>{l}</p>)}
            {p.lines.length > 4 && <p className="pp-note">{`and ${p.lines.length - 4} more`}</p>}
            {p.fixed && <p className="pp-note">{p.fixed}</p>}
          </div>
        ))}
        {why.includes("holds") && board && <p className="pp-note">{`${other.label} is on the board. Take it off there to remove this link.`}</p>}
        {why.includes("arrow") && <p className="pp-note">An arrow joins them on the board.</p>}
        {why.includes("source") && <p className="pp-note">Both come from the same web address.</p>}
        {why.includes("through") && board && <p className="pp-note">{`${other.label} leads to a card on ${board.label}. Turn on Cards to see which.`}</p>}
      </div>
      {connect && (held.some((p) => !p.fixed) || why.includes("arrow")) && (
        <button type="button" className="gv-btn is-danger" onClick={onCut}>{why.includes("arrow") ? "Remove arrow" : "Remove link"}</button>
      )}
    </aside>
  );
}

const Head = ({ kicker, onClose }: { kicker: string; onClose: () => void }) => (
  <div className="gv-head">
    <span className="insp-kicker">{kicker}</span>
    <button type="button" className="cx-cut is-shown" aria-label="Close this panel" title="Close (Esc)" onClick={onClose}>
      <Icon name="close" />
    </button>
  </div>
);
