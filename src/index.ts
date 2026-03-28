#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerEnvironmentTool } from "./tools/environment.js";
import { registerBoardsTool } from "./tools/boards.js";
import { registerPlatformsTool } from "./tools/platforms.js";
import { registerLibrariesTool } from "./tools/libraries.js";
import { registerSketchTool } from "./tools/sketch.js";
import { registerSerialTool } from "./tools/serial.js";
import { registerConfigTools } from "./tools/config-tools.js";

const server = new McpServer({
  name: "arduino-mcp",
  version: "0.1.0",
});

// Register all tools
registerEnvironmentTool(server);
registerBoardsTool(server);
registerPlatformsTool(server);
registerLibrariesTool(server);
registerSketchTool(server);
registerSerialTool(server);
registerConfigTools(server);

// Start server with stdio transport
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Arduino MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
