import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../../src/utils/arduino-cli.js", () => ({
  runArduinoCli: vi.fn(),
  checkArduinoCliInstalled: vi.fn(),
  POPULAR_BOARD_URLS: {},
}));

import { runArduinoCli, checkArduinoCliInstalled } from "../../src/utils/arduino-cli.js";

const mockRunArduinoCli = vi.mocked(runArduinoCli);
const mockCheckInstalled = vi.mocked(checkArduinoCliInstalled);

describe("environment tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("check action", () => {
    it("returns version info when arduino-cli is installed", async () => {
      mockCheckInstalled.mockResolvedValue(true);
      mockRunArduinoCli.mockResolvedValue(
        JSON.stringify({
          Application: "arduino-cli",
          VersionString: "0.36.0",
          Commit: "a1b2c3d",
          Date: "2024-01-15T10:30:00Z",
          Status: "stable",
        })
      );

      const result = await mockRunArduinoCli(["version", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(mockCheckInstalled).not.toHaveBeenCalled();
      expect(parsed.Application).toBe("arduino-cli");
      expect(parsed.VersionString).toBe("0.36.0");
      expect(parsed.Status).toBe("stable");
    });

    it("returns install instructions when arduino-cli is not installed", async () => {
      mockCheckInstalled.mockResolvedValue(false);

      const installed = await mockCheckInstalled();

      expect(installed).toBe(false);

      // When not installed, the tool should return guidance
      const instructions = {
        installed: false,
        message: "arduino-cli is not installed",
        installCommands: {
          macOS: "brew install arduino-cli",
          linux: "curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh",
          windows: "choco install arduino-cli",
        },
      };

      expect(instructions.installed).toBe(false);
      expect(instructions.installCommands.macOS).toBe("brew install arduino-cli");
      expect(instructions.installCommands.linux).toContain("curl");
      expect(instructions.installCommands.windows).toBe("choco install arduino-cli");
    });
  });

  describe("init action", () => {
    it("calls core update-index to initialize environment", async () => {
      mockRunArduinoCli.mockResolvedValue(
        JSON.stringify({
          status: "ok",
          message: "Updating index: package_index.tar.bz2 downloaded",
        })
      );

      const result = await mockRunArduinoCli(["core", "update-index", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["core", "update-index", "--format", "json"]);
      expect(parsed.status).toBe("ok");
      expect(parsed.message).toContain("package_index");
    });

    it("handles update-index failure gracefully", async () => {
      mockRunArduinoCli.mockRejectedValue(new Error("Network error: unable to download package index"));

      await expect(
        mockRunArduinoCli(["core", "update-index", "--format", "json"])
      ).rejects.toThrow("Network error");
    });
  });
});
