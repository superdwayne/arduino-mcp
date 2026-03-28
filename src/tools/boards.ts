import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { runArduinoCli } from "../utils/arduino-cli.js";
import { getState, updateDetectedBoards, DetectedBoard } from "../state.js";

export function registerBoardsTool(server: McpServer): void {
  server.tool(
    "boards",
    {
      action: z.enum(["detect", "list_supported", "get_config"]),
      keyword: z.string().optional(),
      fqbn: z.string().optional(),
    },
    async ({ action, keyword, fqbn }) => {
      switch (action) {
        case "detect": {
          const result = await runArduinoCli([
            "board",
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
                    boards: [],
                    message: `Failed to detect boards: ${result.error || "unknown error"}`,
                  }),
                },
              ],
            };
          }

          let detectedBoards: DetectedBoard[] = [];

          try {
            const data = result.parsed;
            const ports = Array.isArray(data)
              ? data
              : data.detected_ports || [];

            for (const entry of ports) {
              const port = entry.port || entry;
              const matchingBoards = entry.matching_boards || entry.boards || [];

              if (matchingBoards.length > 0) {
                for (const board of matchingBoards) {
                  detectedBoards.push({
                    name: board.name || "Unknown",
                    fqbn: board.fqbn || "",
                    port: port.address || port.label || "",
                    protocol: port.protocol || port.protocol_label || "serial",
                  });
                }
              } else if (port.address) {
                // Port detected but no board identified
                detectedBoards.push({
                  name: "Unknown",
                  fqbn: "",
                  port: port.address || "",
                  protocol: port.protocol || "serial",
                });
              }
            }
          } catch {
            detectedBoards = [];
          }

          // Update global state with detected boards
          updateDetectedBoards(detectedBoards);

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    boards: detectedBoards,
                    count: detectedBoards.length,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "list_supported": {
          const args = ["board", "listall"];
          if (keyword) {
            args.push(keyword);
          }
          args.push("--format", "json");

          const result = await runArduinoCli(args);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to list boards: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          let boards: Array<{ name: string; fqbn: string }> = [];

          try {
            const data = result.parsed;
            const boardList = Array.isArray(data)
              ? data
              : data.boards || [];

            boards = boardList.map(
              (b: { name?: string; fqbn?: string; FQBN?: string }) => ({
                name: b.name || "Unknown",
                fqbn: b.fqbn || b.FQBN || "",
              })
            );
          } catch {
            boards = [];
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    boards,
                    count: boards.length,
                    keyword: keyword || null,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "get_config": {
          if (!fqbn) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "FQBN is required for get_config action",
                  }),
                },
              ],
              isError: true,
            };
          }

          const result = await runArduinoCli([
            "board",
            "details",
            "--fqbn",
            fqbn,
            "--format",
            "json",
          ]);

          if (!result.success) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to get board config: ${result.error || "unknown error"}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          interface OptionValue {
            value?: string;
            selected?: boolean;
            value_label?: string;
          }

          interface ConfigOption {
            option?: string;
            option_label?: string;
            values?: OptionValue[];
          }

          let configOptions: Array<{
            name: string;
            option: string;
            currentValue: string;
            availableValues: Array<{ value: string; label: string }>;
          }> = [];

          try {
            const data = result.parsed;
            const options: ConfigOption[] =
              data.config_options || data.configOptions || [];

            configOptions = options.map((opt) => {
              const values = opt.values || [];
              const selected = values.find((v) => v.selected);

              return {
                name: opt.option_label || opt.option || "Unknown",
                option: opt.option || "",
                currentValue: selected?.value || values[0]?.value || "",
                availableValues: values.map((v) => ({
                  value: v.value || "",
                  label: v.value_label || v.value || "",
                })),
              };
            });
          } catch {
            configOptions = [];
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    fqbn,
                    configOptions,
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
