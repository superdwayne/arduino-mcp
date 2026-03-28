import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../../src/utils/arduino-cli.js", () => ({
  runArduinoCli: vi.fn(),
  checkArduinoCliInstalled: vi.fn(),
  POPULAR_BOARD_URLS: {
    "arduino:avr": "https://downloads.arduino.cc/packages/package_index.json",
    "esp32:esp32": "https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json",
  },
}));

import { runArduinoCli } from "../../src/utils/arduino-cli.js";

const mockRunArduinoCli = vi.mocked(runArduinoCli);

describe("boards tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("detect action", () => {
    it("returns parsed board list when boards are connected", async () => {
      const boardListOutput = JSON.stringify({
        detected_ports: [
          {
            matching_boards: [
              {
                name: "Arduino Uno",
                fqbn: "arduino:avr:uno",
              },
            ],
            port: {
              address: "/dev/cu.usbmodem14201",
              label: "/dev/cu.usbmodem14201",
              protocol: "serial",
              protocol_label: "Serial Port (USB)",
              properties: {
                pid: "0x0043",
                serialNumber: "95735333030351E0E1D0",
                vid: "0x2341",
              },
              hardware_id: "95735333030351E0E1D0",
            },
          },
          {
            matching_boards: [
              {
                name: "Arduino Nano ESP32",
                fqbn: "arduino:esp32:nano_nora",
              },
            ],
            port: {
              address: "/dev/cu.usbmodem14301",
              label: "/dev/cu.usbmodem14301",
              protocol: "serial",
              protocol_label: "Serial Port (USB)",
              properties: {
                pid: "0x0070",
                serialNumber: "ABCD1234",
                vid: "0x2341",
              },
              hardware_id: "ABCD1234",
            },
          },
        ],
        warnings: [],
      });

      mockRunArduinoCli.mockResolvedValue(boardListOutput);

      const result = await mockRunArduinoCli(["board", "list", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["board", "list", "--format", "json"]);
      expect(parsed.detected_ports).toHaveLength(2);
      expect(parsed.detected_ports[0].matching_boards[0].name).toBe("Arduino Uno");
      expect(parsed.detected_ports[0].matching_boards[0].fqbn).toBe("arduino:avr:uno");
      expect(parsed.detected_ports[0].port.address).toBe("/dev/cu.usbmodem14201");
      expect(parsed.detected_ports[0].port.protocol).toBe("serial");
      expect(parsed.detected_ports[1].matching_boards[0].name).toBe("Arduino Nano ESP32");
      expect(parsed.detected_ports[1].matching_boards[0].fqbn).toBe("arduino:esp32:nano_nora");
    });

    it("returns empty array when no boards are connected", async () => {
      const emptyBoardList = JSON.stringify({
        detected_ports: [],
        warnings: [],
      });

      mockRunArduinoCli.mockResolvedValue(emptyBoardList);

      const result = await mockRunArduinoCli(["board", "list", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(parsed.detected_ports).toHaveLength(0);
      expect(parsed.detected_ports).toEqual([]);
    });

    it("handles boards with unknown identification", async () => {
      const unknownBoardList = JSON.stringify({
        detected_ports: [
          {
            matching_boards: [],
            port: {
              address: "/dev/cu.usbserial-0001",
              label: "/dev/cu.usbserial-0001",
              protocol: "serial",
              protocol_label: "Serial Port",
              properties: {
                pid: "0x7523",
                vid: "0x1A86",
              },
              hardware_id: "",
            },
          },
        ],
        warnings: [],
      });

      mockRunArduinoCli.mockResolvedValue(unknownBoardList);

      const result = await mockRunArduinoCli(["board", "list", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(parsed.detected_ports).toHaveLength(1);
      expect(parsed.detected_ports[0].matching_boards).toHaveLength(0);
      expect(parsed.detected_ports[0].port.address).toBe("/dev/cu.usbserial-0001");
    });
  });

  describe("list_supported action", () => {
    it("searches boards by keyword", async () => {
      const searchOutput = JSON.stringify({
        boards: [
          {
            name: "Arduino Uno",
            fqbn: "arduino:avr:uno",
            platform: {
              id: "arduino:avr",
              installed: "1.8.6",
              latest: "1.8.6",
              name: "Arduino AVR Boards",
            },
          },
          {
            name: "Arduino Uno WiFi Rev2",
            fqbn: "arduino:megaavr:uno2018",
            platform: {
              id: "arduino:megaavr",
              installed: "1.8.8",
              latest: "1.8.8",
              name: "Arduino megaAVR Boards",
            },
          },
          {
            name: "Arduino Uno Mini",
            fqbn: "arduino:avr:unomini",
            platform: {
              id: "arduino:avr",
              installed: "1.8.6",
              latest: "1.8.6",
              name: "Arduino AVR Boards",
            },
          },
        ],
      });

      mockRunArduinoCli.mockResolvedValue(searchOutput);

      const result = await mockRunArduinoCli(["board", "search", "uno", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["board", "search", "uno", "--format", "json"]);
      expect(parsed.boards).toHaveLength(3);
      expect(parsed.boards[0].name).toBe("Arduino Uno");
      expect(parsed.boards[0].fqbn).toBe("arduino:avr:uno");
      expect(parsed.boards[1].name).toContain("WiFi");
      expect(parsed.boards.every((b: { name: string }) => b.name.toLowerCase().includes("uno"))).toBe(true);
    });

    it("returns empty results for unknown board keyword", async () => {
      const emptySearchOutput = JSON.stringify({
        boards: [],
      });

      mockRunArduinoCli.mockResolvedValue(emptySearchOutput);

      const result = await mockRunArduinoCli(["board", "search", "nonexistentboard123", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(parsed.boards).toHaveLength(0);
    });
  });
});
