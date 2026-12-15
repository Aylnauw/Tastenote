import { createContext, useContext } from "react";
import type { Node, NodeProps } from "@xyflow/react";
import { ClaudeBadge } from "../board/ClaudeMark";
import { Icon } from "../board/icons";
import { Handles, useShowHandles } from "../board/nodes/Handles";
import type { PageData } from "../board/types";
import { pageName, type Wiki } from "../store/wiki";

/** The wiki's pages for the cards on a board, and how a card opens its page. */
export const PagesContext = createContext<{ index: Wiki | null; open(path: string): void }>({ index: null, open: () => {} });

/** A page of the wiki on the board: its folder, title and summary, read from the file. */
export function PageNode({ data, selected }: NodeProps<Node<PageData, "page">>) {
  const showHandles = useShowHandles(selected);
  const { index, open } = useContext(PagesContext);
  const page = index?.pages.get(index.at(data.page) ?? "");
  const missing = index !== null && !page;
  const folder = data.page.split("/").slice(data.page.startsWith("wiki/") ? 1 : 0, -1).join("/") || "wiki";
  return (
    <>
      <div className={["page-card", selected && "is-selected", missing && "is-missing"].filter(Boolean).join(" ")} onDoubleClick={() => page && open(page.path)}>
        <span className="page-card-folder">
          <Icon name="file" />
          {folder}
        </span>
        <b>{page?.title || pageName(data.page)}</b>
        {missing ? <p>This page is not in the wiki.</p> : page?.summary && <p>{page.summary}</p>}
      </div>
      <ClaudeBadge mark={data.claude} selected={selected} />
      <Handles show={showHandles} />
    </>
  );
}
