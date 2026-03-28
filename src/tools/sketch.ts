import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { promises as fs } from "node:fs";
import path from "node:path";
import { runArduinoCli } from "../utils/arduino-cli.js";
import {
  getState,
  getResolvedFqbn,
  getResolvedPort,
  setLastCompileResult,
  clearSerialConnection,
  CompileError,
} from "../state.js";
import { getConfig } from "../config.js";

// ---------------------------------------------------------------------------
// Sketch templates
// ---------------------------------------------------------------------------

function generateSketchContent(
  sketchName: string,
  template: "blank" | "blink" | "serial" | "wifi",
  libraries?: string[]
): string {
  const includes = (libraries || [])
    .map((lib) => {
      // Normalise: if caller already wrote "#include <Foo.h>" just keep it,
      // otherwise wrap in #include <...>
      if (lib.startsWith("#include")) return lib;
      const clean = lib.replace(/[<>"]/g, "").trim();
      return `#include <${clean}>`;
    })
    .join("\n");

  const includeBlock = includes ? `${includes}\n\n` : "";

  switch (template) {
    case "blink":
      return `${includeBlock}// ${sketchName} — Blink example
// Turns the built-in LED on and off every second.

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  delay(1000);
}
`;

    case "serial":
      return `${includeBlock}// ${sketchName} — Serial example
// Prints a counter to the serial monitor every second.

unsigned long counter = 0;

void setup() {
  Serial.begin(9600);
  while (!Serial) {
    ; // Wait for serial port to connect (needed for native USB boards)
  }
  Serial.println("${sketchName} started");
}

void loop() {
  Serial.print("Counter: ");
  Serial.println(counter++);
  delay(1000);
}
`;

    case "wifi":
      return `#include <WiFi.h>
${includeBlock}// ${sketchName} — WiFi example
// Connects to a WiFi network (ESP32/ESP8266).

const char* ssid     = "YOUR_SSID";
const char* password = "YOUR_PASSWORD";

void setup() {
  Serial.begin(115200);
  delay(100);

  Serial.println();
  Serial.print("Connecting to ");
  Serial.println(ssid);

  WiFi.begin(ssid, password);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  Serial.println("WiFi connected");
  Serial.print("IP address: ");
  Serial.println(WiFi.localIP());
}

void loop() {
  // Your code here
  delay(1000);
}
`;

    case "blank":
    default:
      return `${includeBlock}// ${sketchName}

void setup() {
  // Initialisation code here
}

void loop() {
  // Main loop code here
}
`;
  }
}

// ---------------------------------------------------------------------------
// Compiler output parser
// ---------------------------------------------------------------------------

interface CompilerDiagnostic {
  file: string;
  line: number;
  severity: "error" | "warning";
  message: string;
}

function parseCompilerOutput(rawOutput: string): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];

  // Try to parse the JSON output from arduino-cli compile --format json
  try {
    const parsed = JSON.parse(rawOutput);

    // arduino-cli compile --format json may include compiler_err / compiler_out
    const compilerErr: string =
      parsed.compiler_err || parsed.compiler_stderr || "";
    const compilerOut: string =
      parsed.compiler_out || parsed.compiler_stdout || "";
    const combined = `${compilerOut}\n${compilerErr}`;

    // Also check diagnostics array if present
    if (Array.isArray(parsed.diagnostics)) {
      for (const diag of parsed.diagnostics) {
        diagnostics.push({
          file: diag.file || diag.filename || "unknown",
          line:
            typeof diag.line === "number"
              ? diag.line
              : parseInt(diag.line, 10) || 0,
          severity:
            diag.severity === "error" || diag.level === "error"
              ? "error"
              : "warning",
          message: diag.message || diag.detail || "",
        });
      }
    }

    // Parse GCC-style lines from compiler output
    parseGccLines(combined, diagnostics);
  } catch {
    // If not valid JSON, parse the raw text directly
    parseGccLines(rawOutput, diagnostics);
  }

  return diagnostics;
}

/**
 * Parse GCC-style diagnostic lines:
 *   /path/to/file.ino:12:5: error: 'foo' was not declared in this scope
 *   /path/to/file.ino:12:5: warning: unused variable 'x' [-Wunused-variable]
 */
function parseGccLines(
  text: string,
  diagnostics: CompilerDiagnostic[]
): void {
  // Regex: file:line:col: (error|warning): message
  const lineRegex =
    /^(.+?):(\d+):\d+:\s+(error|warning):\s+(.+)$/gm;

  let match: RegExpExecArray | null;
  const seen = new Set<string>();

  while ((match = lineRegex.exec(text)) !== null) {
    const key = `${match[1]}:${match[2]}:${match[3]}:${match[4]}`;
    if (seen.has(key)) continue;
    seen.add(key);

    diagnostics.push({
      file: match[1],
      line: parseInt(match[2], 10),
      severity: match[3] as "error" | "warning",
      message: match[4].trim(),
    });
  }
}

// ---------------------------------------------------------------------------
// Memory / binary size parser
// ---------------------------------------------------------------------------

interface BuildSizeInfo {
  binarySize?: number;
  memoryUsage?: number;
}

function parseBuildSize(rawOutput: string): BuildSizeInfo {
  const info: BuildSizeInfo = {};

  try {
    const parsed = JSON.parse(rawOutput);

    // arduino-cli compile --format json puts size info in builder_result
    const builderResult = parsed.builder_result || parsed;

    if (builderResult.executable_sections_size) {
      const sections = builderResult.executable_sections_size;
      if (Array.isArray(sections)) {
        // Sum up the sizes of all sections
        info.binarySize = sections.reduce(
          (sum: number, s: { size?: number }) => sum + (s.size || 0),
          0
        );
      }
    }

    // Some versions report these directly
    if (typeof builderResult.size === "number") {
      info.binarySize = builderResult.size;
    }

    // Memory usage percentage may be in compiler output
    const compilerOut: string =
      parsed.compiler_out || parsed.compiler_stdout || parsed.stderr || "";

    // Pattern: "Sketch uses 12345 bytes (47%) of program storage space."
    const sketchSizeMatch = compilerOut.match(
      /Sketch uses (\d+) bytes \((\d+)%\)/
    );
    if (sketchSizeMatch) {
      info.binarySize = parseInt(sketchSizeMatch[1], 10);
    }

    // Pattern: "Global variables use 1234 bytes (12%) of dynamic memory"
    const memMatch = compilerOut.match(
      /Global variables use (\d+) bytes \((\d+)%\)/
    );
    if (memMatch) {
      info.memoryUsage = parseInt(memMatch[2], 10);
    }
  } catch {
    // Try parsing the raw text for size info
    const sketchSizeMatch = rawOutput.match(
      /Sketch uses (\d+) bytes \((\d+)%\)/
    );
    if (sketchSizeMatch) {
      info.binarySize = parseInt(sketchSizeMatch[1], 10);
    }

    const memMatch = rawOutput.match(
      /Global variables use (\d+) bytes \((\d+)%\)/
    );
    if (memMatch) {
      info.memoryUsage = parseInt(memMatch[2], 10);
    }
  }

  return info;
}

// ---------------------------------------------------------------------------
// Upload error helpers
// ---------------------------------------------------------------------------

function classifyUploadError(stderr: string): string {
  const lower = stderr.toLowerCase();

  if (
    lower.includes("no such board") ||
    lower.includes("board not found") ||
    lower.includes("unknown fqbn")
  ) {
    return (
      "Wrong board FQBN. Check the connected board with the 'board' tool (action: detect) " +
      "and use the correct FQBN."
    );
  }

  if (
    lower.includes("port is busy") ||
    lower.includes("resource busy") ||
    lower.includes("access denied") ||
    lower.includes("could not open port")
  ) {
    return (
      "Port is busy or inaccessible. Close any serial monitors or other programs using the port, " +
      "then try again."
    );
  }

  if (
    lower.includes("permission denied") ||
    lower.includes("permission error")
  ) {
    return (
      "Permission denied on the serial port. On Linux, add your user to the 'dialout' group: " +
      "sudo usermod -a -G dialout $USER (then log out and back in). On macOS, check System " +
      "Preferences > Security & Privacy."
    );
  }

  if (
    lower.includes("no upload port") ||
    lower.includes("port not found")
  ) {
    return (
      "Upload port not found. Make sure the board is connected and the USB cable supports data " +
      "transfer (not charge-only)."
    );
  }

  return `Upload failed: ${stderr}`;
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

export function registerSketchTool(server: McpServer): void {
  server.tool(
    "sketch",
    {
      action: z.enum([
        "create",
        "analyze",
        "compile",
        "upload",
        "compile_and_upload",
      ]),
      // create params
      name: z.string().optional(),
      path: z.string().optional(),
      template: z.enum(["blank", "blink", "serial", "wifi"]).optional(),
      libraries: z.array(z.string()).optional(),
      // compile / upload params
      sketch_path: z.string().optional(),
      fqbn: z.string().optional(),
      port: z.string().optional(),
      programmer: z.string().optional(),
      build_properties: z.array(z.string()).optional(),
      board_options: z.string().optional(),
    },
    async ({
      action,
      name: sketchName,
      path: sketchDir,
      template,
      libraries: libsParam,
      sketch_path,
      fqbn,
      port,
      programmer,
      build_properties,
      board_options,
    }) => {
      switch (action) {
        // -------------------------------------------------------------------
        // CREATE
        // -------------------------------------------------------------------
        case "create": {
          if (!sketchName) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: "name is required for create action",
                  }),
                },
              ],
              isError: true,
            };
          }

          const baseDir = sketchDir || process.cwd();
          const dir = path.join(baseDir, sketchName);
          const inoFile = path.join(dir, `${sketchName}.ino`);
          const tpl = template || "blank";

          try {
            await fs.mkdir(dir, { recursive: true });

            const content = generateSketchContent(
              sketchName,
              tpl,
              libsParam
            );
            await fs.writeFile(inoFile, content, "utf-8");
          } catch (err: unknown) {
            const message =
              err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Failed to create sketch: ${message}`,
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
                    action: "create",
                    success: true,
                    sketchName,
                    directory: dir,
                    file: inoFile,
                    template: tpl,
                    libraries: libsParam || [],
                    message: `Sketch "${sketchName}" created at ${dir}`,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // -------------------------------------------------------------------
        // ANALYZE
        // -------------------------------------------------------------------
        case "analyze": {
          const targetPath = sketch_path || sketchDir;
          if (!targetPath) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error:
                      "sketch_path (or path) is required for analyze action",
                  }),
                },
              ],
              isError: true,
            };
          }

          // Resolve the .ino file
          let inoPath: string;
          const dirName = path.basename(targetPath);

          try {
            const stat = await fs.stat(targetPath);
            if (stat.isDirectory()) {
              // Convention: <dir>/<dir>.ino
              inoPath = path.join(targetPath, `${dirName}.ino`);
              try {
                await fs.access(inoPath);
              } catch {
                // Fallback: find any .ino file in the directory
                const entries = await fs.readdir(targetPath);
                const inoFiles = entries.filter((e) => e.endsWith(".ino"));
                if (inoFiles.length === 0) {
                  return {
                    content: [
                      {
                        type: "text" as const,
                        text: JSON.stringify({
                          error: `No .ino files found in ${targetPath}`,
                        }),
                      },
                    ],
                    isError: true,
                  };
                }
                inoPath = path.join(targetPath, inoFiles[0]);
              }
            } else {
              inoPath = targetPath;
            }
          } catch (err: unknown) {
            const message =
              err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Cannot access path: ${message}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          // Read the .ino file
          let inoContent: string;
          try {
            inoContent = await fs.readFile(inoPath, "utf-8");
          } catch (err: unknown) {
            const message =
              err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error: `Cannot read .ino file: ${message}`,
                  }),
                },
              ],
              isError: true,
            };
          }

          // Parse #include directives
          const includeRegex = /#include\s*[<"]([^>"]+)[>"]/g;
          const includes: string[] = [];
          let incMatch: RegExpExecArray | null;
          while ((incMatch = includeRegex.exec(inoContent)) !== null) {
            includes.push(incMatch[1]);
          }

          // List all .h / .cpp files in the sketch directory
          const sketchDirectory = path.dirname(inoPath);
          let localFiles: string[] = [];
          try {
            const entries = await fs.readdir(sketchDirectory);
            localFiles = entries.filter(
              (e) =>
                e.endsWith(".h") ||
                e.endsWith(".cpp") ||
                e.endsWith(".c") ||
                e.endsWith(".ino")
            );
          } catch {
            // directory listing failed — not critical
          }

          // Get installed libraries
          const libListResult = await runArduinoCli([
            "lib",
            "list",
            "--format",
            "json",
          ]);

          const installedLibNames = new Set<string>();
          if (libListResult.success && libListResult.output) {
            try {
              const parsed = libListResult.parsed ?? JSON.parse(libListResult.output);
              const rawLibs = Array.isArray(parsed)
                ? parsed
                : parsed.installed_libraries || [];
              for (const entry of rawLibs) {
                const lib = entry.library || entry;
                if (lib.name) {
                  installedLibNames.add(lib.name.toLowerCase());
                }
              }
            } catch {
              // ignore parse errors
            }
          }

          // Classify each included header
          const includedLibraries: Array<{
            header: string;
            libraryName: string;
            installed: boolean;
          }> = [];
          const missingLibraries: string[] = [];

          for (const header of includes) {
            // Strip .h to get the probable library name
            const libName = header.replace(/\.h$/, "");

            // Check if this is a local file in the sketch directory
            if (localFiles.includes(header)) {
              includedLibraries.push({
                header,
                libraryName: `(local file)`,
                installed: true,
              });
              continue;
            }

            // Check against installed libraries (case-insensitive)
            const isInstalled = installedLibNames.has(libName.toLowerCase());
            includedLibraries.push({
              header,
              libraryName: libName,
              installed: isInstalled,
            });

            if (!isInstalled) {
              // Skip standard Arduino / AVR headers that don't need installing
              const builtinHeaders = new Set([
                "arduino",
                "wire",
                "spi",
                "eeprom",
                "servo",
                "softwareserial",
                "hid",
                "keyboard",
                "mouse",
                "serial",
                "wifi",
                "ethernet",
                "sd",
                "liquidcrystal",
              ]);
              if (!builtinHeaders.has(libName.toLowerCase())) {
                missingLibraries.push(libName);
              }
            }
          }

          const suggestedActions = missingLibraries.map(
            (lib) =>
              `Install missing library: use libraries tool with action "install" and name "${lib}"`
          );

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    action: "analyze",
                    sketchFile: inoPath,
                    fileStructure: localFiles,
                    includedLibraries,
                    missingLibraries,
                    suggestedActions:
                      suggestedActions.length > 0
                        ? suggestedActions
                        : ["All included libraries appear to be installed."],
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // -------------------------------------------------------------------
        // COMPILE
        // -------------------------------------------------------------------
        case "compile": {
          const compilePath = sketch_path || sketchDir;
          if (!compilePath) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error:
                      "sketch_path (or path) is required for compile action",
                  }),
                },
              ],
              isError: true,
            };
          }

          let resolvedFqbn: string;
          try {
            resolvedFqbn = getResolvedFqbn(fqbn);
          } catch (err: unknown) {
            const message =
              err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({ error: message }),
                },
              ],
              isError: true,
            };
          }

          const config = await getConfig();

          const args: string[] = [
            "compile",
            "--fqbn",
            resolvedFqbn,
            compilePath,
            "--format",
            "json",
          ];

          if (build_properties && build_properties.length > 0) {
            for (const prop of build_properties) {
              args.push("--build-property", prop);
            }
          }

          if (board_options) {
            args.push("--board-options", board_options);
          }

          const result = await runArduinoCli(args, { timeout: config.compileTimeout });

          const rawOutput = result.output || result.error || "";
          const diagnostics = parseCompilerOutput(rawOutput);
          const errors = diagnostics.filter((d) => d.severity === "error");
          const warnings = diagnostics.filter(
            (d) => d.severity === "warning"
          );

          const compileResult = {
            success: result.success,
            errors: diagnostics as CompileError[],
            binarySize: undefined as number | undefined,
            memoryUsage: undefined as number | undefined,
            rawOutput,
          };

          if (result.success) {
            const sizeInfo = parseBuildSize(rawOutput);
            compileResult.binarySize = sizeInfo.binarySize;
            compileResult.memoryUsage = sizeInfo.memoryUsage;
          }

          setLastCompileResult(compileResult);

          const firstError =
            errors.length > 0 ? errors[0] : null;

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    action: "compile",
                    success: result.success,
                    fqbn: resolvedFqbn,
                    sketchPath: compilePath,
                    errorCount: errors.length,
                    warningCount: warnings.length,
                    first_error: firstError,
                    errors: diagnostics,
                    binarySize: compileResult.binarySize,
                    memoryUsage: compileResult.memoryUsage
                      ? `${compileResult.memoryUsage}%`
                      : undefined,
                    rawOutput,
                  },
                  null,
                  2
                ),
              },
            ],
            isError: !result.success,
          };
        }

        // -------------------------------------------------------------------
        // UPLOAD
        // -------------------------------------------------------------------
        case "upload": {
          const uploadPath = sketch_path || sketchDir;
          if (!uploadPath) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error:
                      "sketch_path (or path) is required for upload action",
                  }),
                },
              ],
              isError: true,
            };
          }

          let resolvedFqbn: string;
          let resolvedPort: string;
          try {
            resolvedFqbn = getResolvedFqbn(fqbn);
            resolvedPort = getResolvedPort(port);
          } catch (err: unknown) {
            const message =
              err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({ error: message }),
                },
              ],
              isError: true,
            };
          }

          // Check and close active serial connection
          const stateSnapshot = getState();
          let serialWasClosed = false;
          if (stateSnapshot.serialConnection) {
            clearSerialConnection();
            serialWasClosed = true;
          }

          const config = await getConfig();

          const args: string[] = [
            "upload",
            "--fqbn",
            resolvedFqbn,
            "--port",
            resolvedPort,
            uploadPath,
          ];

          if (programmer) {
            args.push("--programmer", programmer);
          }

          const result = await runArduinoCli(args, { timeout: config.uploadTimeout });

          if (!result.success) {
            const actionableMessage = classifyUploadError(
              result.error || result.output || ""
            );

            const response: Record<string, unknown> = {
              action: "upload",
              success: false,
              fqbn: resolvedFqbn,
              port: resolvedPort,
              error: actionableMessage,
              rawOutput: result.error || result.output || "",
            };

            if (serialWasClosed) {
              response.note =
                "Serial monitor was auto-closed for upload. Restart with serial tool action 'start'.";
            }

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(response, null, 2),
                },
              ],
              isError: true,
            };
          }

          const response: Record<string, unknown> = {
            action: "upload",
            success: true,
            fqbn: resolvedFqbn,
            port: resolvedPort,
            message: `Sketch uploaded successfully to ${resolvedPort}`,
            output: result.output || result.error || "",
          };

          if (serialWasClosed) {
            response.note =
              "Serial monitor was auto-closed for upload. Restart with serial tool action 'start'.";
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(response, null, 2),
              },
            ],
          };
        }

        // -------------------------------------------------------------------
        // COMPILE AND UPLOAD
        // -------------------------------------------------------------------
        case "compile_and_upload": {
          const cuPath = sketch_path || sketchDir;
          if (!cuPath) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error:
                      "sketch_path (or path) is required for compile_and_upload action",
                  }),
                },
              ],
              isError: true,
            };
          }

          let resolvedFqbn: string;
          let resolvedPort: string;
          try {
            resolvedFqbn = getResolvedFqbn(fqbn);
            resolvedPort = getResolvedPort(port);
          } catch (err: unknown) {
            const message =
              err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({ error: message }),
                },
              ],
              isError: true,
            };
          }

          const config = await getConfig();

          // ---- COMPILE PHASE ----
          const compileArgs: string[] = [
            "compile",
            "--fqbn",
            resolvedFqbn,
            cuPath,
            "--format",
            "json",
          ];

          if (build_properties && build_properties.length > 0) {
            for (const prop of build_properties) {
              compileArgs.push("--build-property", prop);
            }
          }

          if (board_options) {
            compileArgs.push("--board-options", board_options);
          }

          const compileResult = await runArduinoCli(
            compileArgs,
            { timeout: config.compileTimeout }
          );
          const compileRaw = compileResult.output || compileResult.error || "";
          const diagnostics = parseCompilerOutput(compileRaw);
          const compileErrors = diagnostics.filter(
            (d) => d.severity === "error"
          );
          const compileWarnings = diagnostics.filter(
            (d) => d.severity === "warning"
          );

          const storeResult = {
            success: compileResult.success,
            errors: diagnostics as CompileError[],
            binarySize: undefined as number | undefined,
            memoryUsage: undefined as number | undefined,
            rawOutput: compileRaw,
          };

          if (compileResult.success) {
            const sizeInfo = parseBuildSize(compileRaw);
            storeResult.binarySize = sizeInfo.binarySize;
            storeResult.memoryUsage = sizeInfo.memoryUsage;
          }

          setLastCompileResult(storeResult);

          // If compile failed, return errors without uploading
          if (!compileResult.success) {
            const firstError =
              compileErrors.length > 0 ? compileErrors[0] : null;

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      action: "compile_and_upload",
                      phase: "compile",
                      success: false,
                      fqbn: resolvedFqbn,
                      errorCount: compileErrors.length,
                      warningCount: compileWarnings.length,
                      first_error: firstError,
                      errors: diagnostics,
                      message:
                        "Compilation failed. Upload was skipped. Fix the errors above and try again.",
                      rawOutput: compileRaw,
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          // ---- UPLOAD PHASE ----
          const stateSnapshot = getState();
          let serialWasClosed = false;
          if (stateSnapshot.serialConnection) {
            clearSerialConnection();
            serialWasClosed = true;
          }

          const uploadArgs: string[] = [
            "upload",
            "--fqbn",
            resolvedFqbn,
            "--port",
            resolvedPort,
            cuPath,
          ];

          if (programmer) {
            uploadArgs.push("--programmer", programmer);
          }

          const uploadResult = await runArduinoCli(
            uploadArgs,
            { timeout: config.uploadTimeout }
          );

          if (!uploadResult.success) {
            const actionableMessage = classifyUploadError(
              uploadResult.error || uploadResult.output || ""
            );

            const response: Record<string, unknown> = {
              action: "compile_and_upload",
              phase: "upload",
              compileSuccess: true,
              uploadSuccess: false,
              fqbn: resolvedFqbn,
              port: resolvedPort,
              binarySize: storeResult.binarySize,
              memoryUsage: storeResult.memoryUsage
                ? `${storeResult.memoryUsage}%`
                : undefined,
              warningCount: compileWarnings.length,
              error: actionableMessage,
              rawOutput: uploadResult.error || uploadResult.output || "",
            };

            if (serialWasClosed) {
              response.note =
                "Serial monitor was auto-closed for upload. Restart with serial tool action 'start'.";
            }

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(response, null, 2),
                },
              ],
              isError: true,
            };
          }

          // Both succeeded
          const response: Record<string, unknown> = {
            action: "compile_and_upload",
            success: true,
            fqbn: resolvedFqbn,
            port: resolvedPort,
            binarySize: storeResult.binarySize,
            memoryUsage: storeResult.memoryUsage
              ? `${storeResult.memoryUsage}%`
              : undefined,
            warningCount: compileWarnings.length,
            message: `Sketch compiled and uploaded successfully to ${resolvedPort}`,
            compileOutput: compileRaw,
            uploadOutput: uploadResult.output || uploadResult.error || "",
          };

          if (serialWasClosed) {
            response.note =
              "Serial monitor was auto-closed for upload. Restart with serial tool action 'start'.";
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(response, null, 2),
              },
            ],
          };
        }
      }
    }
  );
}
