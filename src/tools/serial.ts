import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SerialPort } from "serialport";
import {
  getState,
  setSerialConnection,
  clearSerialConnection,
  getResolvedPort,
} from "../state.js";
import { getConfig } from "../config.js";

let activePort: SerialPort | null = null;

const VALID_BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;
const MAX_BUFFER_LINES = 500;

let ringBuffer: string[] = [];
let partialLine = "";

function pushLine(line: string): void {
  ringBuffer.push(line);
  if (ringBuffer.length > MAX_BUFFER_LINES) {
    ringBuffer.shift();
  }
}

export function registerSerialTool(server: McpServer): void {
  server.tool(
    "serial",
    "Manage serial port connections to Arduino boards",
    {
      action: z.enum(["start", "read", "send", "stop"]),
      port: z.string().optional(),
      baud_rate: z
        .enum(["9600", "19200", "38400", "57600", "115200"])
        .optional(),
      lines: z.number().int().min(1).max(500).optional(),
      data: z.string().optional(),
    },
    async (params) => {
      const { action } = params;

      switch (action) {
        case "start": {
          if (activePort && activePort.isOpen) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error:
                        "Serial connection already active. Stop the current connection first.",
                      current_port: getState().serialConnection?.port,
                      current_baud: getState().serialConnection?.baudRate,
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          const config = await getConfig();
          const resolvedPort = params.port || getResolvedPort();

          if (!resolvedPort) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error: "No port specified and no port could be resolved.",
                      hint: "Provide a port parameter or set preferred_port in config.",
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          const baudRate = params.baud_rate
            ? parseInt(params.baud_rate, 10)
            : config.defaultBaudRate || 9600;

          // Reset buffer and partial line state
          ringBuffer = [];
          partialLine = "";

          try {
            const serialPort = new SerialPort({
              path: resolvedPort,
              baudRate,
              autoOpen: false,
            });

            await new Promise<void>((resolve, reject) => {
              serialPort.open((err) => {
                if (err) {
                  reject(err);
                } else {
                  resolve();
                }
              });
            });

            serialPort.on("data", (chunk: Buffer) => {
              // Decode UTF-8, replacing invalid bytes with '?'
              const text = chunk.toString("utf-8").replace(/\uFFFD/g, "?");
              const parts = text.split(/\r?\n/);

              // First part appends to any partial line from previous chunk
              partialLine += parts[0];

              // Middle parts are complete lines
              for (let i = 1; i < parts.length; i++) {
                pushLine(partialLine);
                partialLine = parts[i];
              }
            });

            serialPort.on("error", (err) => {
              console.error(`Serial port error: ${err.message}`);
            });

            activePort = serialPort;
            setSerialConnection(resolvedPort, baudRate, MAX_BUFFER_LINES);

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      success: true,
                      port: resolvedPort,
                      baud_rate: baudRate,
                      message: `Serial connection opened on ${resolvedPort} at ${baudRate} baud.`,
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err: unknown) {
            const error = err as Error & { code?: string };
            let message = error.message || "Unknown error opening serial port.";
            let hint: string | undefined;

            if (
              error.code === "EACCES" ||
              error.message?.includes("Access denied")
            ) {
              hint =
                "Port access denied. Check permissions or if another process is using the port.";
            } else if (
              error.message?.includes("Resource busy") ||
              error.message?.includes("locked") ||
              error.code === "EBUSY"
            ) {
              message = `Port ${resolvedPort} is already in use by another process.`;
              hint =
                "Close any other serial monitors (Arduino IDE, screen, minicom) and try again.";
            } else if (
              error.message?.includes("No such file") ||
              error.code === "ENOENT"
            ) {
              message = `Port ${resolvedPort} not found.`;
              hint =
                "Check that the Arduino board is connected and the port path is correct.";
            }

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    { error: message, ...(hint && { hint }) },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }
        }

        case "read": {
          const lineCount = params.lines ?? 50;
          const totalLines = ringBuffer.length;
          const startIndex = Math.max(0, totalLines - lineCount);
          const readLines = ringBuffer.slice(startIndex);

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    lines: readLines,
                    returned: readLines.length,
                    total_in_buffer: totalLines,
                    connected: activePort !== null && activePort.isOpen,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "send": {
          if (!params.data) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error: "The 'data' parameter is required for the send action.",
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          if (!activePort || !activePort.isOpen) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error: "No active serial connection.",
                      hint: 'Use serial with action "start" to open a connection first.',
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          let dataToSend = params.data;
          if (!dataToSend.endsWith("\n")) {
            dataToSend += "\n";
          }

          try {
            await new Promise<void>((resolve, reject) => {
              activePort!.write(dataToSend, (err) => {
                if (err) {
                  reject(err);
                } else {
                  activePort!.drain((drainErr) => {
                    if (drainErr) {
                      reject(drainErr);
                    } else {
                      resolve();
                    }
                  });
                }
              });
            });

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      success: true,
                      bytes_sent: Buffer.byteLength(dataToSend, "utf-8"),
                      message: "Data sent successfully.",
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
                      error: `Failed to send data: ${error.message}`,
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

        case "stop": {
          if (!activePort || !activePort.isOpen) {
            // Idempotent: clean up state even if already stopped
            activePort = null;
            ringBuffer = [];
            partialLine = "";
            clearSerialConnection();

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      success: true,
                      message: "No active connection. State cleared.",
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          }

          try {
            await new Promise<void>((resolve, reject) => {
              activePort!.close((err) => {
                if (err) {
                  reject(err);
                } else {
                  resolve();
                }
              });
            });
          } catch (err: unknown) {
            // Even if close fails, clean up
            const error = err as Error;
            console.error(`Error closing serial port: ${error.message}`);
          }

          activePort = null;
          ringBuffer = [];
          partialLine = "";
          clearSerialConnection();

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    success: true,
                    message: "Serial connection closed and buffer cleared.",
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        default: {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    error: `Unknown action: ${action}`,
                    valid_actions: ["start", "read", "send", "stop"],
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
    }
  );
}
