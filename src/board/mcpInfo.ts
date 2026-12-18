import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

/** Where the bundled MCP server and node are. null: not found. */
export type McpInfo = { server: string | null; node: string | null };
export type McpStatus = "Ready" | "Node.js not found" | "Server file missing";
export type McpLines = { status: McpStatus; claudeCode: string; desktopJson: string };

/** Shown in the lines when there is no server file, so the dialog keeps its shape. */
const PLACEHOLDER = "/path/to/tastenote/mcp/dist/tastenote-mcp.js";

/**
 * Quote a path for zsh/bash. Double quotes keep it readable; a path with a character that double quotes
 * would expand or end (`"`, `$`, backtick, backslash) goes in single quotes, with `'` written as `'\''`.
 */
export function shellQuote(s: string): string {
  if (!/["$`\\]/.test(s)) return `"${s}"`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function mcpLines(info: McpInfo): McpLines {
  const status: McpStatus = info.server === null ? "Server file missing" : info.node === null ? "Node.js not found" : "Ready";
  const server = info.server ?? PLACEHOLDER;
  // Claude Code runs the command from a shell with PATH, so plain `node` works there.
  const claudeCode = `claude mcp add tastenote -- node ${shellQuote(server)}`;
  // Claude Desktop starts the server without the login shell's PATH: give it the absolute node.
  const desktopJson = JSON.stringify({ mcpServers: { tastenote: { command: info.node ?? "node", args: [server] } } }, null, 2);
  return { status, claudeCode, desktopJson };
}

/** In the browser dev server (no Tauri) there is nothing to look up: the dialog still renders. */
export async function loadMcpInfo(): Promise<McpInfo> {
  if (!isTauri()) return { server: PLACEHOLDER, node: null };
  try {
    return await invoke<McpInfo>("mcp_info");
  } catch {
    return { server: null, node: null };
  }
}

/** navigator.clipboard first; if the webview refuses, the native pasteboard. Resolves false when both fail. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (!isTauri()) return false;
    try {
      await invoke("write_pasteboard_text", { text });
      return true;
    } catch {
      return false;
    }
  }
}

/** Colour of the title-bar dot: green when Ready, red for an error, grey until the lookup is back. */
export function mcpDot(status: McpStatus | null): string {
  if (status === null) return "var(--fg-3)";
  return status === "Ready" ? "var(--green)" : "var(--red)";
}

/** The one next step shown under the status when the server cannot run. */
export function mcpHint(status: McpStatus): string | null {
  if (status === "Node.js not found") return "Install Node.js, then reopen this window.";
  if (status === "Server file missing") return "Run npm run build:mcp, then reopen this window.";
  return null;
}

/** Looks the info up once when the caller mounts; the title bar owns it and hands it to the dialog. */
export function useMcpInfo(): McpInfo | null {
  const [info, setInfo] = useState<McpInfo | null>(null);
  useEffect(() => {
    let live = true;
    void loadMcpInfo().then((i) => { if (live) setInfo(i); });
    return () => { live = false; };
  }, []);
  return info;
}
