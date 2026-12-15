import { Background, BackgroundVariant } from "@xyflow/react";

/** The dots behind a board. The open board and an old version of it in History draw the same ones. */
export function BoardGrid({ id }: { id?: string }) {
  return <Background id={id} variant={BackgroundVariant.Dots} gap={24} size={2} color="var(--grid)" />;
}
