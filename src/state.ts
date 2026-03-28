/**
 * Lightweight in-memory state module for arduino-mcp server.
 * Tracks detected boards, last-used FQBN/port, serial connections,
 * and compile results.
 */

export interface DetectedBoard {
  name: string;
  fqbn: string;
  port: string;
  protocol: string;
}

export interface CompileError {
  file: string;
  line: number;
  severity: "error" | "warning";
  message: string;
}

export interface CompileResult {
  success: boolean;
  errors: CompileError[];
  binarySize?: number;
  memoryUsage?: number;
  rawOutput: string;
}

export interface SerialConnectionState {
  port: string;
  baudRate: number;
  buffer: string[];
  maxBufferLines: number;
}

export interface ServerState {
  detectedBoards: DetectedBoard[];
  lastFqbn?: string;
  lastPort?: string;
  serialConnection: SerialConnectionState | null;
  lastCompileResult: CompileResult | null;
}

const state: ServerState = {
  detectedBoards: [],
  lastFqbn: undefined,
  lastPort: undefined,
  serialConnection: null,
  lastCompileResult: null,
};

/**
 * Returns the current server state. This is the singleton —
 * mutations are done through the helper functions below.
 */
export function getState(): ServerState {
  return state;
}

/**
 * Replace the detected boards list and optionally auto-set
 * lastFqbn / lastPort when exactly one board is connected.
 */
export function updateDetectedBoards(boards: DetectedBoard[]): void {
  state.detectedBoards = boards;

  if (boards.length === 1) {
    state.lastFqbn = boards[0].fqbn;
    state.lastPort = boards[0].port;
  }
}

/**
 * Resolve which FQBN to use with a clear priority chain:
 *   1. Explicit parameter (caller passed one)
 *   2. lastFqbn (remembered from previous command)
 *   3. Auto-detect when exactly one board is connected
 *   4. Error with available options when multiple boards are detected
 *   5. Error when no boards are detected
 */
export function getResolvedFqbn(explicitFqbn?: string): string {
  if (explicitFqbn) {
    state.lastFqbn = explicitFqbn;
    return explicitFqbn;
  }

  if (state.lastFqbn) {
    return state.lastFqbn;
  }

  if (state.detectedBoards.length === 1) {
    state.lastFqbn = state.detectedBoards[0].fqbn;
    return state.detectedBoards[0].fqbn;
  }

  if (state.detectedBoards.length > 1) {
    const options = state.detectedBoards
      .map((b) => `  - ${b.name} (${b.fqbn}) on ${b.port}`)
      .join("\n");
    throw new Error(
      `Multiple boards detected. Please specify an fqbn:\n${options}`
    );
  }

  throw new Error(
    "No board detected and no FQBN specified. " +
      "Connect a board or pass an explicit fqbn parameter."
  );
}

/**
 * Resolve which port to use with a clear priority chain:
 *   1. Explicit parameter
 *   2. lastPort (remembered from previous command)
 *   3. Auto-detect when exactly one board is connected
 *   4. Error with available options when multiple boards are detected
 *   5. Error when no boards are detected
 */
export function getResolvedPort(explicitPort?: string): string {
  if (explicitPort) {
    state.lastPort = explicitPort;
    return explicitPort;
  }

  if (state.lastPort) {
    return state.lastPort;
  }

  if (state.detectedBoards.length === 1) {
    state.lastPort = state.detectedBoards[0].port;
    return state.detectedBoards[0].port;
  }

  if (state.detectedBoards.length > 1) {
    const options = state.detectedBoards
      .map((b) => `  - ${b.name} on ${b.port} (${b.protocol})`)
      .join("\n");
    throw new Error(
      `Multiple boards detected. Please specify a port:\n${options}`
    );
  }

  throw new Error(
    "No board detected and no port specified. " +
      "Connect a board or pass an explicit port parameter."
  );
}

/**
 * Store the result of the last compile operation.
 */
export function setLastCompileResult(result: CompileResult): void {
  state.lastCompileResult = result;
}

/**
 * Establish a new serial connection state. Does NOT open a physical
 * serial port — that is handled by the serial tool. This just tracks
 * the logical state for buffer management and status reporting.
 */
export function setSerialConnection(
  port: string,
  baudRate: number,
  maxBufferLines: number = 500
): SerialConnectionState {
  state.serialConnection = {
    port,
    baudRate,
    buffer: [],
    maxBufferLines,
  };
  return state.serialConnection;
}

/**
 * Tear down the serial connection state.
 */
export function clearSerialConnection(): void {
  state.serialConnection = null;
}
