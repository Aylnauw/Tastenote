// The parts of turndown (and, for tests, the DOM it brings) that the app uses.
declare module "turndown" {
  type Rule = {
    filter: string | string[] | ((node: HTMLElement) => boolean);
    replacement(content: string, node: HTMLElement): string;
  };
  export default class TurndownService {
    constructor(options?: { headingStyle?: "atx"; codeBlockStyle?: "fenced"; bulletListMarker?: "-" });
    turndown(html: string): string;
    remove(filter: string[] | ((node: HTMLElement) => boolean)): this;
    addRule(name: string, rule: Rule): this;
    escape(text: string): string;
  }
}

declare module "@mixmark-io/domino" {
  const domino: { createDocument(html: string, force?: boolean): Document };
  export default domino;
}
