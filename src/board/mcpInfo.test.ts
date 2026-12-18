import { describe, expect, it } from "vitest";
import { mcpDot, mcpHint, mcpLines, shellQuote } from "./mcpInfo";

const SERVER = "/Applications/Tastenote.app/Contents/Resources/mcp/tastenote-mcp.js";

describe("mcpLines", () => {
  it("is Ready with the absolute node path in the Desktop JSON", () => {
    const l = mcpLines({ server: SERVER, node: "/opt/homebrew/bin/node" });
    expect(l.status).toBe("Ready");
    expect(l.claudeCode).toBe(`claude mcp add tastenote -- node "${SERVER}"`);
    expect(l.desktopJson).toBe(
      [
        "{",
        '  "mcpServers": {',
        '    "tastenote": {',
        '      "command": "/opt/homebrew/bin/node",',
        '      "args": [',
        `        "${SERVER}"`,
        "      ]",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("says Node.js not found and uses plain node in the JSON", () => {
    const l = mcpLines({ server: SERVER, node: null });
    expect(l.status).toBe("Node.js not found");
    expect(l.claudeCode).toBe(`claude mcp add tastenote -- node "${SERVER}"`);
    expect(JSON.parse(l.desktopJson)).toEqual({ mcpServers: { tastenote: { command: "node", args: [SERVER] } } });
  });

  it("says Server file missing, also when node is missing too", () => {
    expect(mcpLines({ server: null, node: "/usr/local/bin/node" }).status).toBe("Server file missing");
    expect(mcpLines({ server: null, node: null }).status).toBe("Server file missing");
  });

  it("keeps a path with spaces inside double quotes", () => {
    const p = "/Users/a b/My Apps/Tastenote.app/Contents/Resources/mcp/tastenote-mcp.js";
    const l = mcpLines({ server: p, node: "/usr/local/bin/node" });
    expect(l.claudeCode).toBe(`claude mcp add tastenote -- node "${p}"`);
    expect(JSON.parse(l.desktopJson).mcpServers.tastenote.args).toEqual([p]);
  });

  it("JSON-escapes quotes and backslashes in the Desktop JSON", () => {
    const p = '/Users/a/odd "name"\\dir/tastenote-mcp.js';
    const l = mcpLines({ server: p, node: "/usr/local/bin/node" });
    expect(l.desktopJson).toContain('"/Users/a/odd \\"name\\"\\\\dir/tastenote-mcp.js"');
    expect(JSON.parse(l.desktopJson).mcpServers.tastenote.args).toEqual([p]);
  });

  it("single-quotes a path with a double quote in the shell command", () => {
    const p = '/Users/a/odd "name"/tastenote-mcp.js';
    expect(mcpLines({ server: p, node: null }).claudeCode).toBe(`claude mcp add tastenote -- node '/Users/a/odd "name"/tastenote-mcp.js'`);
  });
});

describe("shellQuote", () => {
  it("double-quotes plain paths", () => {
    expect(shellQuote("/a b/c.js")).toBe('"/a b/c.js"');
  });
  it("single-quotes anything a double-quoted string would expand", () => {
    expect(shellQuote("/a/$HOME/c.js")).toBe("'/a/$HOME/c.js'");
    expect(shellQuote("/a/`x`/c.js")).toBe("'/a/`x`/c.js'");
    expect(shellQuote("/a/\\b/c.js")).toBe("'/a/\\b/c.js'");
    expect(shellQuote('/a/"b"/c.js')).toBe(`'/a/"b"/c.js'`);
  });
  it("escapes a single quote inside single quotes as '\\''", () => {
    expect(shellQuote(`/a/"it's"/c.js`)).toBe(`'/a/"it'\\''s"/c.js'`);
  });
  it("keeps a lone single quote inside double quotes", () => {
    expect(shellQuote("/a/it's/c.js")).toBe(`"/a/it's/c.js"`);
  });
});

describe("mcpDot", () => {
  it("is green for Ready, red for the two errors, grey while unknown", () => {
    expect(mcpDot("Ready")).toBe("var(--green)");
    expect(mcpDot("Node.js not found")).toBe("var(--red)");
    expect(mcpDot("Server file missing")).toBe("var(--red)");
    expect(mcpDot(null)).toBe("var(--fg-3)");
  });
});

describe("mcpHint", () => {
  it("gives one next step per error and none when Ready", () => {
    expect(mcpHint("Ready")).toBeNull();
    expect(mcpHint("Node.js not found")).toBe("Install Node.js, then reopen this window.");
    expect(mcpHint("Server file missing")).toBe("Run npm run build:mcp, then reopen this window.");
  });
});
