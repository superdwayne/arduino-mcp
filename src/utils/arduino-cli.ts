/**
 * Utility module that spawns arduino-cli commands and returns
 * structured results. Handles missing binary, timeouts, and
 * JSON parsing.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ArduinoCliResult {
  success: boolean;
  output: string;
  parsed?: any;
  error?: string;
}

interface RunOptions {
  /** Timeout in milliseconds. Default 30 000. */
  timeout?: number;
  /** Automatically append --format json and parse the output. */
  json?: boolean;
}

/**
 * Popular third-party board manager URLs.
 * Keys are the platform identifier (vendor:arch).
 */
export const POPULAR_BOARD_URLS: Record<string, string> = {
  "esp32:esp32":
    "https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json",
  "esp8266:esp8266":
    "https://arduino.esp8266.com/stable/package_esp8266com_index.json",
  "rp2040:rp2040":
    "https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json",
  "STMicroelectronics:stm32":
    "https://github.com/stm32duino/BoardManagerFiles/raw/main/package_stmicroelectronics_index.json",
  "adafruit:samd":
    "https://adafruit.github.io/arduino-board-index/package_adafruit_index.json",
  "adafruit:nrf52":
    "https://adafruit.github.io/arduino-board-index/package_adafruit_index.json",
  "teensy:avr":
    "https://www.pjrc.com/teensy/package_teensy_index.json",
  "arduino:megaavr":
    "https://downloads.arduino.cc/packages/package_index.json",
  "arduino:mbed_nano":
    "https://downloads.arduino.cc/packages/package_index.json",
  "Intel:arc32":
    "https://downloads.arduino.cc/packages/package_index.json",
};

const DEFAULT_TIMEOUT = 30_000;

/**
 * Spawn arduino-cli with the given arguments and return a
 * structured result.
 *
 * When `options.json` is true, `--format json` is appended
 * automatically and the stdout is parsed into `result.parsed`.
 */
export async function runArduinoCli(
  args: string[],
  options: RunOptions = {}
): Promise<ArduinoCliResult> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const finalArgs = options.json ? [...args, "--format", "json"] : [...args];

  try {
    const { stdout, stderr } = await execFileAsync("arduino-cli", finalArgs, {
      timeout,
      maxBuffer: 10 * 1024 * 1024, // 10 MB — compile output can be large
      env: { ...process.env },
    });

    const output = stdout + (stderr ? `\n${stderr}` : "");

    let parsed: any = undefined;
    if (options.json && stdout.trim()) {
      try {
        parsed = JSON.parse(stdout);
      } catch {
        // JSON parse failed — leave parsed as undefined
      }
    }

    return {
      success: true,
      output: output.trim(),
      parsed,
    };
  } catch (err: unknown) {
    // Handle specific error cases
    const error = err as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      signal?: string;
    };

    // arduino-cli not found
    if (error.code === "ENOENT") {
      return {
        success: false,
        output: "",
        error:
          "arduino-cli not found. Use the 'environment' tool with action 'check' for install instructions.",
      };
    }

    // Process was killed due to timeout
    if (error.killed || error.signal === "SIGTERM") {
      const partialOutput = [error.stdout, error.stderr]
        .filter(Boolean)
        .join("\n")
        .trim();
      return {
        success: false,
        output: partialOutput,
        error: `Command timed out after ${timeout}ms. Partial output included.`,
      };
    }

    // arduino-cli exited with a non-zero code (compile error, etc.)
    const combinedOutput = [error.stdout, error.stderr]
      .filter(Boolean)
      .join("\n")
      .trim();

    let parsed: any = undefined;
    if (options.json && error.stdout?.trim()) {
      try {
        parsed = JSON.parse(error.stdout);
      } catch {
        // JSON parse failed — leave parsed as undefined
      }
    }

    return {
      success: false,
      output: combinedOutput,
      parsed,
      error: error.message || "arduino-cli command failed",
    };
  }
}

/**
 * Check whether arduino-cli is installed and reachable on PATH.
 * Returns the version string and resolved binary path when found.
 */
export async function checkArduinoCliInstalled(): Promise<{
  installed: boolean;
  version?: string;
  path?: string;
}> {
  try {
    const { stdout } = await execFileAsync("arduino-cli", ["version"], {
      timeout: 10_000,
    });

    // Typical output: "arduino-cli  Version: 1.1.1 Commit: ..."
    const versionMatch = stdout.match(/Version:\s*([\d.]+)/);
    const version = versionMatch ? versionMatch[1] : stdout.trim();

    // Resolve the binary path
    let binaryPath: string | undefined;
    try {
      const { stdout: whichOut } = await execFileAsync("which", [
        "arduino-cli",
      ]);
      binaryPath = whichOut.trim();
    } catch {
      // `which` failed — not critical
    }

    return {
      installed: true,
      version,
      path: binaryPath,
    };
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException;
    if (error.code === "ENOENT") {
      return { installed: false };
    }
    // Some other error — still treat as not usable
    return { installed: false };
  }
}
