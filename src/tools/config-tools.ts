import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getConfig, updateConfig } from "../config.js";

const VALID_BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;
const MIN_TIMEOUT = 10000;
const MAX_TIMEOUT = 600000;

export function registerConfigTools(server: McpServer): void {
  // ── get_config ──────────────────────────────────────────────────────
  server.tool(
    "get_config",
    "Retrieve the current Arduino MCP configuration",
    {},
    async () => {
      const config = await getConfig();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                config: {
                  default_baud_rate: config.defaultBaudRate,
                  default_fqbn: config.defaultFqbn,
                  compile_timeout: config.compileTimeout,
                  upload_timeout: config.uploadTimeout,
                  preferred_port: config.preferredPort,
                  custom_board_urls: config.customBoardUrls,
                },
                config_path: "~/.arduino-mcp/config.json",
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // ── set_config ──────────────────────────────────────────────────────
  server.tool(
    "set_config",
    "Update Arduino MCP configuration values",
    {
      default_baud_rate: z.number().optional(),
      default_fqbn: z.string().optional(),
      compile_timeout: z.number().optional(),
      upload_timeout: z.number().optional(),
      preferred_port: z.string().optional(),
      custom_board_urls: z.array(z.string()).optional(),
    },
    async (params) => {
      const errors: string[] = [];
      const updates: Record<string, unknown> = {};

      // Validate default_baud_rate
      if (params.default_baud_rate !== undefined) {
        if (
          !(VALID_BAUD_RATES as readonly number[]).includes(
            params.default_baud_rate
          )
        ) {
          errors.push(
            `Invalid baud rate: ${params.default_baud_rate}. Must be one of: ${VALID_BAUD_RATES.join(", ")}.`
          );
        } else {
          updates.defaultBaudRate = params.default_baud_rate;
        }
      }

      // Validate default_fqbn
      if (params.default_fqbn !== undefined) {
        if (params.default_fqbn.trim().length === 0) {
          errors.push("default_fqbn cannot be an empty string.");
        } else {
          updates.defaultFqbn = params.default_fqbn;
        }
      }

      // Validate compile_timeout
      if (params.compile_timeout !== undefined) {
        if (
          params.compile_timeout < MIN_TIMEOUT ||
          params.compile_timeout > MAX_TIMEOUT
        ) {
          errors.push(
            `Invalid compile_timeout: ${params.compile_timeout}. Must be between ${MIN_TIMEOUT} and ${MAX_TIMEOUT} ms.`
          );
        } else {
          updates.compileTimeout = params.compile_timeout;
        }
      }

      // Validate upload_timeout
      if (params.upload_timeout !== undefined) {
        if (
          params.upload_timeout < MIN_TIMEOUT ||
          params.upload_timeout > MAX_TIMEOUT
        ) {
          errors.push(
            `Invalid upload_timeout: ${params.upload_timeout}. Must be between ${MIN_TIMEOUT} and ${MAX_TIMEOUT} ms.`
          );
        } else {
          updates.uploadTimeout = params.upload_timeout;
        }
      }

      // Validate preferred_port
      if (params.preferred_port !== undefined) {
        if (params.preferred_port.trim().length === 0) {
          errors.push("preferred_port cannot be an empty string.");
        } else {
          updates.preferredPort = params.preferred_port;
        }
      }

      // Validate custom_board_urls
      if (params.custom_board_urls !== undefined) {
        const invalidUrls = params.custom_board_urls.filter((url) => {
          try {
            new URL(url);
            return false;
          } catch {
            return true;
          }
        });

        if (invalidUrls.length > 0) {
          errors.push(
            `Invalid URLs in custom_board_urls: ${invalidUrls.join(", ")}. Each entry must be a valid URL.`
          );
        } else {
          updates.customBoardUrls = params.custom_board_urls;
        }
      }

      // If there are validation errors, return them all
      if (errors.length > 0) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  error: "Validation failed",
                  details: errors,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Check if any updates were provided
      if (Object.keys(updates).length === 0) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  error: "No configuration fields provided to update.",
                  hint: "Provide at least one of: default_baud_rate, default_fqbn, compile_timeout, upload_timeout, preferred_port, custom_board_urls.",
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Apply updates
      try {
        await updateConfig(updates);
        const updatedConfig = await getConfig();

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: true,
                  updated_fields: Object.keys(updates),
                  config: {
                    default_baud_rate: updatedConfig.defaultBaudRate,
                    default_fqbn: updatedConfig.defaultFqbn,
                    compile_timeout: updatedConfig.compileTimeout,
                    upload_timeout: updatedConfig.uploadTimeout,
                    preferred_port: updatedConfig.preferredPort,
                    custom_board_urls: updatedConfig.customBoardUrls,
                  },
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (err: unknown) {
        const error = err as Error;
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  error: `Failed to update configuration: ${error.message}`,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }
    }
  );
}
