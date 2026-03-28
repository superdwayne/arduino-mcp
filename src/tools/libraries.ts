import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { runArduinoCli } from "../utils/arduino-cli.js";

export function registerLibrariesTool(server: McpServer): void {
  server.tool(
    "libraries",
    {
      action: z.enum(["search", "install", "remove", "list", "update"]),
      keyword: z.string().optional(),
      name: z.string().optional(),
      version: z.string().optional(),
    },
    async ({ action, keyword, name, version }) => {
      switch (action) {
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
            "lib",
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
                    error: `Library search failed: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          let libraries: Array<{
            name: string;
            version: string;
            description: string;
            author: string;
          }> = [];

          try {
            const parsed = result.parsed;
            // arduino-cli lib search returns { libraries: [...] } or a raw array
            const rawLibs = Array.isArray(parsed)
              ? parsed
              : parsed.libraries || [];

            libraries = rawLibs.slice(0, 20).map(
              (lib: {
                name?: string;
                latest?: { version?: string; author?: string; sentence?: string; paragraph?: string };
                versions?: string[];
              }) => ({
                name: lib.name || "unknown",
                version: lib.latest?.version || (lib.versions ? lib.versions[0] : "unknown"),
                description: lib.latest?.sentence || lib.latest?.paragraph || "",
                author: lib.latest?.author || "unknown",
              })
            );
          } catch {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "Failed to parse library search results",
                    rawOutput: result.output,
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
                    action: "search",
                    keyword,
                    resultCount: libraries.length,
                    libraries,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "install": {
          if (!name) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "name is required for install action",
                  }),
                },
              ],
              isError: true,
            };
          }

          const libSpec = version ? `${name}@${version}` : name;
          const result = await runArduinoCli(["lib", "install", libSpec]);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to install library "${libSpec}": ${result.error || "unknown error"}`,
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
                    action: "install",
                    library: libSpec,
                    success: true,
                    message: `Library "${libSpec}" installed successfully.`,
                    output: result.output || result.error || "",
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "remove": {
          if (!name) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "name is required for remove action",
                  }),
                },
              ],
              isError: true,
            };
          }

          const result = await runArduinoCli(["lib", "uninstall", name]);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to remove library "${name}": ${result.error || "unknown error"}`,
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
                    action: "remove",
                    library: name,
                    success: true,
                    message: `Library "${name}" removed successfully.`,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "list": {
          const result = await runArduinoCli([
            "lib",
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
                    error: `Failed to list libraries: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          let installedLibraries: Array<{
            name: string;
            version: string;
            location: string;
          }> = [];

          try {
            const parsed = result.parsed;
            // arduino-cli lib list returns { installed_libraries: [...] } or a raw array
            const rawLibs = Array.isArray(parsed)
              ? parsed
              : parsed.installed_libraries || [];

            installedLibraries = rawLibs.map(
              (entry: {
                library?: {
                  name?: string;
                  version?: string;
                  install_dir?: string;
                  location?: string;
                };
                name?: string;
                version?: string;
                install_dir?: string;
                location?: string;
              }) => {
                // The lib list format wraps each library in a { library: {...} } object
                const lib = entry.library || entry;
                return {
                  name: lib.name || "unknown",
                  version: lib.version || "unknown",
                  location: lib.install_dir || lib.location || "unknown",
                };
              }
            );
          } catch {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "Failed to parse library list",
                    rawOutput: result.output,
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
                    action: "list",
                    count: installedLibraries.length,
                    libraries: installedLibraries,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "update": {
          const args = name
            ? ["lib", "upgrade", name]
            : ["lib", "upgrade"];

          const result = await runArduinoCli(args);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to update ${name || "all"} libraries: ${result.error || "unknown error"}`,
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
                    action: "update",
                    target: name || "all",
                    success: true,
                    message: name
                      ? `Library "${name}" updated successfully.`
                      : "All libraries updated successfully.",
                    output: result.output || result.error || "",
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
