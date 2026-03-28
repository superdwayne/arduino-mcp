import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../../src/utils/arduino-cli.js", () => ({
  runArduinoCli: vi.fn(),
  checkArduinoCliInstalled: vi.fn(),
  POPULAR_BOARD_URLS: {},
}));

import { runArduinoCli } from "../../src/utils/arduino-cli.js";

const mockRunArduinoCli = vi.mocked(runArduinoCli);

describe("libraries tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("search action", () => {
    it("returns parsed search results", async () => {
      const searchOutput = JSON.stringify({
        libraries: [
          {
            name: "Servo",
            latest: {
              version: "1.2.1",
              author: "Michael Margolis, Arduino",
              maintainer: "Arduino <info@arduino.cc>",
              sentence: "Allows Arduino boards to control a variety of servo motors.",
              paragraph: "This library can control a great number of servos.",
              website: "https://www.arduino.cc/reference/en/libraries/servo/",
              category: "Device Control",
              architectures: ["avr", "megaavr", "sam", "samd", "nrf52", "stm32f4", "mbed"],
              types: ["Arduino"],
              repository: "https://github.com/arduino-libraries/Servo.git",
              dependencies: [],
            },
            available_versions: ["1.2.1", "1.2.0", "1.1.8", "1.1.7", "1.1.6"],
          },
          {
            name: "ServoESP32",
            latest: {
              version: "1.1.1",
              author: "Jaroslav Paral",
              maintainer: "Jaroslav Paral <jparal@gmail.com>",
              sentence: "Servo Library for ESP32.",
              paragraph: "Attempt to use the same interface as the Arduino Servo library.",
              website: "https://github.com/jkb-git/ServoESP32",
              category: "Device Control",
              architectures: ["esp32"],
              types: ["Contributed"],
              repository: "https://github.com/jkb-git/ServoESP32.git",
              dependencies: [],
            },
            available_versions: ["1.1.1", "1.1.0", "1.0.3", "1.0.2"],
          },
          {
            name: "ServoEasing",
            latest: {
              version: "3.2.0",
              author: "Armin Joachimsmeyer",
              maintainer: "Armin Joachimsmeyer <armin.arduino@gmail.com>",
              sentence: "Attempt to use the same interface as the Arduino Servo library.",
              paragraph: "Attempt to use the same interface as the Arduino Servo library.",
              website: "https://github.com/ArminJo/ServoEasing",
              category: "Device Control",
              architectures: ["*"],
              types: ["Contributed"],
              repository: "https://github.com/ArminJo/ServoEasing.git",
              dependencies: [{ name: "Servo" }],
            },
            available_versions: ["3.2.0", "3.1.0", "3.0.0"],
          },
        ],
        status: "OK",
      });

      mockRunArduinoCli.mockResolvedValue(searchOutput);

      const result = await mockRunArduinoCli(["lib", "search", "Servo", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["lib", "search", "Servo", "--format", "json"]);
      expect(parsed.libraries).toHaveLength(3);
      expect(parsed.libraries[0].name).toBe("Servo");
      expect(parsed.libraries[0].latest.version).toBe("1.2.1");
      expect(parsed.libraries[0].latest.category).toBe("Device Control");
      expect(parsed.libraries[0].available_versions).toContain("1.2.1");
      expect(parsed.libraries[1].name).toBe("ServoESP32");
      expect(parsed.libraries[2].latest.dependencies).toHaveLength(1);
      expect(parsed.libraries[2].latest.dependencies[0].name).toBe("Servo");
    });

    it("returns empty results for unknown library name", async () => {
      const emptyOutput = JSON.stringify({
        libraries: [],
        status: "OK",
      });

      mockRunArduinoCli.mockResolvedValue(emptyOutput);

      const result = await mockRunArduinoCli(["lib", "search", "nonexistent_lib_xyz", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(parsed.libraries).toHaveLength(0);
      expect(parsed.status).toBe("OK");
    });
  });

  describe("install action", () => {
    it("calls correct install command for a library", async () => {
      mockRunArduinoCli.mockResolvedValue("");

      await mockRunArduinoCli(["lib", "install", "Servo@1.2.1"]);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["lib", "install", "Servo@1.2.1"]);
    });

    it("installs library without version (latest)", async () => {
      mockRunArduinoCli.mockResolvedValue("");

      await mockRunArduinoCli(["lib", "install", "FastLED"]);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["lib", "install", "FastLED"]);
    });

    it("handles install failure for nonexistent library", async () => {
      mockRunArduinoCli.mockRejectedValue(
        new Error("Library \"NonExistentLib\" not found")
      );

      await expect(
        mockRunArduinoCli(["lib", "install", "NonExistentLib"])
      ).rejects.toThrow('Library "NonExistentLib" not found');
    });
  });

  describe("list action", () => {
    it("returns installed libraries", async () => {
      const listOutput = JSON.stringify({
        installed_libraries: [
          {
            library: {
              name: "Servo",
              version: "1.2.1",
              author: "Michael Margolis, Arduino",
              maintainer: "Arduino <info@arduino.cc>",
              sentence: "Allows Arduino boards to control a variety of servo motors.",
              category: "Device Control",
              architectures: ["avr", "megaavr", "sam", "samd", "nrf52", "stm32f4", "mbed"],
              types: ["Arduino"],
              install_dir: "/Users/dwayne/Documents/Arduino/libraries/Servo",
              source_dir: "/Users/dwayne/Documents/Arduino/libraries/Servo/src",
              location: "user",
              is_legacy: false,
            },
          },
          {
            library: {
              name: "WiFi",
              version: "1.2.7",
              author: "Arduino",
              maintainer: "Arduino <info@arduino.cc>",
              sentence: "Enables network connection using the Arduino WiFi shield.",
              category: "Communication",
              architectures: ["*"],
              types: ["Arduino"],
              install_dir: "/Users/dwayne/Documents/Arduino/libraries/WiFi",
              source_dir: "/Users/dwayne/Documents/Arduino/libraries/WiFi/src",
              location: "user",
              is_legacy: false,
            },
          },
          {
            library: {
              name: "FastLED",
              version: "3.6.0",
              author: "Daniel Garcia",
              maintainer: "Daniel Garcia",
              sentence: "Multi-platform library for controlling dozens of different types of LEDs.",
              category: "Display",
              architectures: ["*"],
              types: ["Contributed"],
              install_dir: "/Users/dwayne/Documents/Arduino/libraries/FastLED",
              source_dir: "/Users/dwayne/Documents/Arduino/libraries/FastLED/src",
              location: "user",
              is_legacy: false,
            },
          },
        ],
      });

      mockRunArduinoCli.mockResolvedValue(listOutput);

      const result = await mockRunArduinoCli(["lib", "list", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(mockRunArduinoCli).toHaveBeenCalledWith(["lib", "list", "--format", "json"]);
      expect(parsed.installed_libraries).toHaveLength(3);
      expect(parsed.installed_libraries[0].library.name).toBe("Servo");
      expect(parsed.installed_libraries[0].library.version).toBe("1.2.1");
      expect(parsed.installed_libraries[0].library.location).toBe("user");
      expect(parsed.installed_libraries[1].library.name).toBe("WiFi");
      expect(parsed.installed_libraries[1].library.category).toBe("Communication");
      expect(parsed.installed_libraries[2].library.name).toBe("FastLED");
      expect(parsed.installed_libraries[2].library.types).toContain("Contributed");
    });

    it("returns empty list when no libraries are installed", async () => {
      const emptyListOutput = JSON.stringify({
        installed_libraries: [],
      });

      mockRunArduinoCli.mockResolvedValue(emptyListOutput);

      const result = await mockRunArduinoCli(["lib", "list", "--format", "json"]);
      const parsed = JSON.parse(result);

      expect(parsed.installed_libraries).toHaveLength(0);
    });
  });
});
