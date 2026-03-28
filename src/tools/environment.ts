import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  runArduinoCli,
  checkArduinoCliInstalled,
  POPULAR_BOARD_URLS,
} from "../utils/arduino-cli.js";
import { loadConfig, updateConfig } from "../config.js";

export function registerEnvironmentTool(server: McpServer): void {
  server.tool(
    "environment",
    {
      action: z.enum(["check", "init", "add_board_url"]),
      url: z.string().url().optional(),
    },
    async ({ action, url }) => {
      switch (action) {
        case "check": {
          const installed = await checkArduinoCliInstalled();

          if (!installed) {
            const platform = process.platform;
            let installCommand: string;

            if (platform === "darwin") {
              installCommand = "brew install arduino-cli";
            } else if (platform === "win32") {
              installCommand = "winget install ArduinoSA.ArduinoCLI";
            } else {
              installCommand =
                "curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh";
            }

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      installed: false,
                      platform,
                      installCommand,
                      message: `arduino-cli is not installed. Install it with: ${installCommand}`,
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          }

          // Get version
          const versionResult = await runArduinoCli(["version", "--format", "json"]);
          let version = "unknown";
          let versionWarning: string | undefined;

          if (versionResult.success) {
            if (versionResult.parsed) {
              const versionData = versionResult.parsed;
              version = versionData.VersionString || versionData.version || "unknown";

              // Check if version is below 0.36.x
              const match = version.match(/^(\d+)\.(\d+)/);
              if (match) {
                const major = parseInt(match[1], 10);
                const minor = parseInt(match[2], 10);
                if (major === 0 && minor < 36) {
                  versionWarning = `arduino-cli version ${version} is below 0.36.x. Some features may not work correctly. Please upgrade.`;
                }
              }
            } else if (versionResult.output) {
              // If JSON parsing failed, try plain text
              version = versionResult.output.trim();
            }
          }

          // Get config path
          const configResult = await runArduinoCli(["config", "dump", "--format", "json"]);
          let configPath = "unknown";
          if (configResult.success && configResult.parsed) {
            const configData = configResult.parsed;
            configPath =
              configData.directories?.data ||
              configData.config?.path ||
              "~/.arduino15";
          }

          // Count installed cores
          const coresResult = await runArduinoCli(["core", "list", "--format", "json"]);
          let installedCores = 0;
          if (coresResult.success && coresResult.parsed) {
            const coresData = coresResult.parsed;
            const coresList = Array.isArray(coresData)
              ? coresData
              : coresData.platforms || [];
            installedCores = coresList.length;
          }

          // Count installed libraries
          const libsResult = await runArduinoCli(["lib", "list", "--format", "json"]);
          let installedLibraries = 0;
          if (libsResult.success && libsResult.parsed) {
            const libsData = libsResult.parsed;
            const libsList = Array.isArray(libsData)
              ? libsData
              : libsData.installed_libraries || [];
            installedLibraries = libsList.length;
          }

          const result: Record<string, unknown> = {
            installed: true,
            version,
            configPath,
            installedCores,
            installedLibraries,
          };

          if (versionWarning) {
            result.warning = versionWarning;
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(result, null, 2),
              },
            ],
          };
        }

        case "init": {
          const results: string[] = [];

          // Run core update-index
          const updateResult = await runArduinoCli(["core", "update-index"]);
          if (updateResult.success) {
            results.push("Core index updated successfully.");
          } else {
            results.push(
              `Core index update failed: ${updateResult.error || "unknown error"}`
            );
          }

          // Register all popular board URLs
          for (const [boardName, boardUrl] of Object.entries(POPULAR_BOARD_URLS)) {
            const addResult = await runArduinoCli([
              "config",
              "add",
              "board_manager.additional_urls",
              boardUrl,
            ]);
            if (addResult.success) {
              results.push(`Registered board URL for ${boardName}: ${boardUrl}`);
            } else {
              results.push(
                `Failed to register ${boardName}: ${addResult.error || "unknown error"}`
              );
            }
          }

          // Run another index update after adding URLs
          const finalUpdate = await runArduinoCli(["core", "update-index"]);
          if (finalUpdate.success) {
            results.push("Final core index update completed.");
          } else {
            results.push(
              `Final index update failed: ${finalUpdate.error || "unknown error"}`
            );
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    action: "init",
                    success: true,
                    details: results,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "add_board_url": {
          if (!url) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "URL is required for add_board_url action",
                  }),
                },
              ],
              isError: true,
            };
          }

          const addResult = await runArduinoCli([
            "config",
            "add",
            "board_manager.additional_urls",
            url,
          ]);

          if (!addResult.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to add board URL: ${addResult.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          // Update the index after adding a new URL
          await runArduinoCli(["core", "update-index"]);

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    success: true,
                    url,
                    message: `Board manager URL added and index updated: ${url}`,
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
