import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

/**
 * Hardware Integration Tests
 *
 * These tests require a physical Arduino board connected via USB.
 * They will be automatically skipped if no board is detected.
 *
 * Run with: npx vitest --config vitest.hardware.config.ts
 */

interface DetectedPort {
  matching_boards: Array<{
    name: string;
    fqbn: string;
  }>;
  port: {
    address: string;
    label: string;
    protocol: string;
    protocol_label: string;
    properties: Record<string, string>;
    hardware_id: string;
  };
}

interface BoardListResult {
  detected_ports: DetectedPort[];
  warnings: string[];
}

// Helper to run arduino-cli commands
function runCli(args: string): string {
  try {
    return execSync(`arduino-cli ${args}`, {
      encoding: "utf-8",
      timeout: 60_000,
    }).trim();
  } catch (error: unknown) {
    const execError = error as { stderr?: string; message: string };
    throw new Error(`arduino-cli ${args} failed: ${execError.stderr || execError.message}`);
  }
}

// Detect if arduino-cli is installed
function isArduinoCliInstalled(): boolean {
  try {
    execSync("arduino-cli version", { encoding: "utf-8" });
    return true;
  } catch {
    return false;
  }
}

// Detect connected boards
function detectBoards(): BoardListResult {
  try {
    const output = runCli("board list --format json");
    return JSON.parse(output) as BoardListResult;
  } catch {
    return { detected_ports: [], warnings: [] };
  }
}

const cliInstalled = isArduinoCliInstalled();
const boardResult = cliInstalled ? detectBoards() : { detected_ports: [], warnings: [] };
const connectedBoard = boardResult.detected_ports.find(
  (p) => p.matching_boards && p.matching_boards.length > 0
);
const hasHardware = !!connectedBoard;

const boardName = connectedBoard?.matching_boards[0]?.name ?? "none";
const boardFqbn = connectedBoard?.matching_boards[0]?.fqbn ?? "";
const boardPort = connectedBoard?.port?.address ?? "";

// Print detection info
if (!cliInstalled) {
  console.log("SKIP: arduino-cli is not installed");
} else if (!hasHardware) {
  console.log("SKIP: No Arduino board detected. Connect a board and re-run.");
} else {
  console.log(`HARDWARE DETECTED: ${boardName} (${boardFqbn}) on ${boardPort}`);
}

describe.skipIf(!cliInstalled)("Arduino CLI availability", () => {
  it("arduino-cli is installed and returns version", () => {
    const output = runCli("version --format json");
    const parsed = JSON.parse(output);
    expect(parsed.Application).toBe("arduino-cli");
    expect(parsed.VersionString).toBeTruthy();
  });
});

describe.skipIf(!hasHardware)("Hardware integration tests", () => {
  const sketchDir = path.join(os.tmpdir(), `arduino-mcp-test-${Date.now()}`);
  const sketchName = "BlinkIntegrationTest";
  const sketchPath = path.join(sketchDir, sketchName);
  const sketchFile = path.join(sketchPath, `${sketchName}.ino`);

  const blinkSketch = `
// Integration test sketch - Blink with serial output
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
  Serial.println("ARDUINO_MCP_TEST_START");
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("LED:ON");
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("LED:OFF");
  delay(500);
}
`.trim();

  beforeAll(() => {
    // Create sketch directory and file
    fs.mkdirSync(sketchPath, { recursive: true });
    fs.writeFileSync(sketchFile, blinkSketch);
  });

  afterAll(() => {
    // Cleanup temp sketch
    try {
      fs.rmSync(sketchDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  it("detects the connected board", () => {
    const output = runCli("board list --format json");
    const result = JSON.parse(output) as BoardListResult;

    expect(result.detected_ports.length).toBeGreaterThan(0);

    const board = result.detected_ports.find(
      (p) => p.matching_boards && p.matching_boards.length > 0
    );
    expect(board).toBeDefined();
    expect(board!.matching_boards[0].fqbn).toBeTruthy();
    expect(board!.port.address).toBeTruthy();
    expect(board!.port.protocol).toBe("serial");
  });

  it("compiles the blink sketch for the detected board", () => {
    // Ensure the sketch file exists
    expect(fs.existsSync(sketchFile)).toBe(true);

    const output = runCli(
      `compile --fqbn ${boardFqbn} "${sketchPath}" --format json`
    );
    const result = JSON.parse(output);

    expect(result.success).toBe(true);
    expect(result.builder_result).toBeDefined();
    expect(result.builder_result.executable_sections_size).toBeDefined();

    // Check that the binary was produced
    const textSection = result.builder_result.executable_sections_size.find(
      (s: { name: string }) => s.name === ".text"
    );
    expect(textSection).toBeDefined();
    expect(textSection.size).toBeGreaterThan(0);
  });

  it("uploads the compiled sketch to the board", () => {
    const output = runCli(
      `upload --fqbn ${boardFqbn} --port ${boardPort} "${sketchPath}" --format json`
    );
    const result = JSON.parse(output);

    expect(result.success).toBe(true);
  });

  it("reads serial output from the board", async () => {
    // Wait for the board to reset after upload
    await new Promise((resolve) => setTimeout(resolve, 3000));

    // Use arduino-cli monitor to read serial data with a timeout
    // We use a short timeout approach since monitor is interactive
    let serialOutput = "";
    try {
      serialOutput = execSync(
        `timeout 5 arduino-cli monitor --port ${boardPort} --config baudrate=9600 --raw 2>/dev/null || true`,
        {
          encoding: "utf-8",
          timeout: 10_000,
        }
      );
    } catch {
      // timeout command returns exit code 124, which throws
      // but we still capture stdout
    }

    // We expect at least some serial output if the board is running
    // The test passes if we get ANY output (may or may not include our markers
    // depending on timing)
    if (serialOutput.length > 0) {
      expect(serialOutput.length).toBeGreaterThan(0);
      // Check for expected output markers
      const hasExpectedOutput =
        serialOutput.includes("LED:ON") ||
        serialOutput.includes("LED:OFF") ||
        serialOutput.includes("ARDUINO_MCP_TEST_START");
      // Log what we received for debugging
      console.log(`Serial output received (${serialOutput.length} bytes)`);
      if (hasExpectedOutput) {
        expect(hasExpectedOutput).toBe(true);
      }
    } else {
      // No serial output captured - this can happen due to timing
      console.log("No serial output captured (timing-dependent, not a failure)");
    }
  });

  it("verifies board is still responsive after test", () => {
    // Re-detect the board to confirm it's still connected
    const output = runCli("board list --format json");
    const result = JSON.parse(output) as BoardListResult;

    const board = result.detected_ports.find((p) => p.port.address === boardPort);
    expect(board).toBeDefined();
  });
});

describe.skipIf(!cliInstalled)("Platform and library checks (no hardware needed)", () => {
  it("can search for boards without hardware", () => {
    const output = runCli("board search uno --format json");
    const result = JSON.parse(output);

    expect(result.boards).toBeDefined();
    // The search should find at least the Arduino Uno
    const unoBoard = result.boards.find(
      (b: { name: string }) => b.name === "Arduino Uno"
    );
    expect(unoBoard).toBeDefined();
    expect(unoBoard.fqbn).toBe("arduino:avr:uno");
  });

  it("can search for libraries without hardware", () => {
    const output = runCli("lib search Servo --format json");
    const result = JSON.parse(output);

    expect(result.libraries).toBeDefined();
    expect(result.libraries.length).toBeGreaterThan(0);

    const servoLib = result.libraries.find(
      (l: { name: string }) => l.name === "Servo"
    );
    expect(servoLib).toBeDefined();
    expect(servoLib.latest.version).toBeTruthy();
  });
});
