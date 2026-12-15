import { ConnectionMode, ReactFlow, ReactFlowProvider, type Viewport } from "@xyflow/react";
import { BoardGrid } from "./BoardGrid";
import { edgeTypes, nodeTypes } from "./nodeTypes";
import { ZoomChip } from "./ZoomChip";
import { ZOOM_MAX, ZOOM_MIN } from "./uiState";
import type { HistoryView } from "./useHistory";
import { PlaybackContext } from "../video/PlaybackContext";

const STILL = { playingId: null, touched: new Set<string>(), toggle() {}, stop() {}, step() {}, scrub() {}, register() {}, frameReady: () => true, frameTime: () => null, seekTime() {}, jump() {}, time: () => null };

/** An older version over the board: look, zoom and select, nothing else. `at`: where the board is, so the eye stays in place. */
export function OldBoard({ view, at }: { view: HistoryView; at: Viewport }) {
  return (
    <div className="old-board" aria-label="Older version, read-only">
      <ReactFlowProvider>
        <PlaybackContext.Provider value={STILL}>
          <ReactFlow
            nodes={view.nodes}
            edges={view.edges}
            onNodesChange={view.onNodesChange}
            onEdgesChange={view.onEdgesChange}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            defaultViewport={at}
            minZoom={ZOOM_MIN}
            maxZoom={ZOOM_MAX}
            nodesDraggable={false}
            nodesConnectable={false}
            // Every connection point is a source (Handles), so arrows only find their ends in loose mode.
            connectionMode={ConnectionMode.Loose}
            deleteKeyCode={null}
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            elevateNodesOnSelect={false}
            zoomOnDoubleClick={false}
            panOnScroll
            zoomOnScroll={false}
            zoomOnPinch
          >
            <BoardGrid id="old" />
            <ZoomChip />
          </ReactFlow>
        </PlaybackContext.Provider>
      </ReactFlowProvider>
    </div>
  );
}
