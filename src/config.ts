/**
 * Config persistence for arduino-mcp server.
 * Stores user preferences at ~/.arduino-mcp/config.json.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";

export interface ArduinoMcpConfig {
  defaultBaudRate: number;
  defaultFqbn?: string;
  compileTimeout: number;
  uploadTimeout: number;
  preferredPort?: string;
  customBoardUrls: string[];
}

const CONFIG_DIR = path.join(homedir(), ".arduino-mcp");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

const DEFAULT_CONFIG: ArduinoMcpConfig = {
  defaultBaudRate: 9600,
  defaultFqbn: undefined,
  compileTimeout: 180_000,
  uploadTimeout: 180_000,
  preferredPort: undefined,
  customBoardUrls: [],
};

/** Cached config so we don't hit disk on every call. */
let cachedConfig: ArduinoMcpConfig | null = null;

/**
 * Ensure the config directory and file exist.
 * Creates them with sensible defaults on first access.
 */
async function ensureConfigExists(): Promise<void> {
  try {
    await fs.mkdir(CONFIG_DIR, { recursive: true });
  } catch {
    // directory already exists — fine
  }

  try {
    await fs.access(CONFIG_FILE);
  } catch {
    // file doesn't exist — create it with defaults
    await fs.writeFile(
      CONFIG_FILE,
      JSON.stringify(DEFAULT_CONFIG, null, 2),
      "utf-8"
    );
  }
}

/**
 * Load config from disk. Creates the file with defaults if it
 * doesn't exist yet. Merges with defaults so new keys added in
 * future versions are always present.
 */
export async function loadConfig(): Promise<ArduinoMcpConfig> {
  await ensureConfigExists();

  const raw = await fs.readFile(CONFIG_FILE, "utf-8");

  let parsed: Partial<ArduinoMcpConfig>;
  try {
    parsed = JSON.parse(raw) as Partial<ArduinoMcpConfig>;
  } catch {
    // corrupted file — reset to defaults
    parsed = {};
  }

  const config: ArduinoMcpConfig = {
    ...DEFAULT_CONFIG,
    ...parsed,
  };

  cachedConfig = config;
  return config;
}

/**
 * Write a full config object to disk and update the cache.
 */
export async function saveConfig(config: ArduinoMcpConfig): Promise<void> {
  await ensureConfigExists();
  await fs.writeFile(CONFIG_FILE, JSON.stringify(config, null, 2), "utf-8");
  cachedConfig = config;
}

/**
 * Get the current config. Returns the cached version if available,
 * otherwise loads from disk.
 */
export async function getConfig(): Promise<ArduinoMcpConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }
  return loadConfig();
}

/**
 * Partially update the config. Merges the provided fields into
 * the existing config, writes to disk, and updates the cache.
 */
export async function updateConfig(
  partial: Partial<ArduinoMcpConfig>
): Promise<ArduinoMcpConfig> {
  const current = await getConfig();
  const updated: ArduinoMcpConfig = {
    ...current,
    ...partial,
  };
  await saveConfig(updated);
  return updated;
}
