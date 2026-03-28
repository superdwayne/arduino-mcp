import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { runArduinoCli, POPULAR_BOARD_URLS } from "../utils/arduino-cli.js";

export function registerPlatformsTool(server: McpServer): void {
  server.tool(
    "platforms",
    {
      action: z.enum(["list", "install", "search", "update_index"]),
      platform_id: z.string().optional(),
      keyword: z.string().optional(),
    },
    async ({ action, platform_id, keyword }) => {
      switch (action) {
        case "list": {
          const result = await runArduinoCli([
            "core",
            "list",
            "--format",
            "json",
          ]);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to list platforms: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          let platforms: Array<{
            id: string;
            name: string;
            version: string;
          }> = [];

          try {
            const data = result.parsed ?? JSON.parse(result.output);
            const platformList = Array.isArray(data)
              ? data
              : data.platforms || [];

            platforms = platformList.map(
              (p: {
                id?: string;
                ID?: string;
                name?: string;
                installed?: string;
                installed_version?: string;
                latest?: string;
              }) => ({
                id: p.id || p.ID || "unknown",
                name: p.name || "Unknown",
                version: p.installed || p.installed_version || p.latest || "unknown",
              })
            );
          } catch {
            platforms = [];
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    platforms,
                    count: platforms.length,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "install": {
          if (!platform_id) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error:
                      "platform_id is required for install action (e.g. 'esp32:esp32')",
                  }),
                },
              ],
              isError: true,
            };
          }

          const steps: string[] = [];

          // Auto-register the board manager URL if we know it
          // Match by checking if the platform_id starts with a known key
          const platformPrefix = platform_id.split(":")[0]; // e.g. "esp32" from "esp32:esp32"

          for (const [boardKey, boardUrl] of Object.entries(POPULAR_BOARD_URLS)) {
            // Check if the board key matches the platform prefix (case-insensitive)
            if (
              boardKey.toLowerCase().includes(platformPrefix.toLowerCase()) ||
              platformPrefix.toLowerCase().includes(boardKey.toLowerCase())
            ) {
              const addResult = await runArduinoCli([
                "config",
                "add",
                "board_manager.additional_urls",
                boardUrl,
              ]);

              if (addResult.success) {
                steps.push(
                  `Auto-registered board manager URL for ${boardKey}: ${boardUrl}`
                );
              } else {
                steps.push(
                  `Warning: failed to register URL for ${boardKey}: ${addResult.error || "unknown error"}`
                );
              }
              break;
            }
          }

          // Update the index before installing
          const indexResult = await runArduinoCli(["core", "update-index"]);
          if (indexResult.success) {
            steps.push("Core index updated.");
          } else {
            steps.push(
              `Warning: index update failed: ${indexResult.error || "unknown error"}`
            );
          }

          // Install the platform
          const installResult = await runArduinoCli([
            "core",
            "install",
            platform_id,
          ]);

          if (!installResult.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error: `Failed to install platform ${platform_id}: ${installResult.error || "unknown error"}`,
                      steps,
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          steps.push(`Platform ${platform_id} installed successfully.`);

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    success: true,
                    platform_id,
                    steps,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "search": {
          if (!keyword) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "keyword is required for search action",
                  }),
                },
              ],
              isError: true,
            };
          }

          const result = await runArduinoCli([
            "core",
            "search",
            keyword,
            "--format",
            "json",
          ]);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Search failed: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          let platforms: Array<{
            id: string;
            name: string;
            latestVersion: string;
          }> = [];

          try {
            const data = result.parsed ?? JSON.parse(result.output);
            const platformList = Array.isArray(data)
              ? data
              : data.platforms || [];

            platforms = platformList.map(
              (p: {
                id?: string;
                ID?: string;
                name?: string;
                latest?: string;
                latest_version?: string;
              }) => ({
                id: p.id || p.ID || "unknown",
                name: p.name || "Unknown",
                latestVersion: p.latest || p.latest_version || "unknown",
              })
            );
          } catch {
            platforms = [];
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    keyword,
                    platforms,
                    count: platforms.length,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "update_index": {
          const result = await runArduinoCli(["core", "update-index"]);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Index update failed: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    success: true,
                    message: "Core index updated successfully.",
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }
      }
    }
  );
}
