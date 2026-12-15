import { createContext } from "react";

export { SAVED_DIR, type Saved, savedFor } from "../store/savedFiles";

/** What a card's PDF and Text marks do. */
export const SavedContext = createContext<{ openPdf(name: string): void; showText(node: string): void }>({ openPdf: () => {}, showText: () => {} });
