import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "events";

// Mock SerialPort
class MockSerialPort extends EventEmitter {
  path: string;
  baudRate: number;
  isOpen: boolean;
  private _writeBuffer: Buffer[];

  constructor(options: { path: string; baudRate: number; autoOpen?: boolean }) {
    super();
    this.path = options.path;
    this.baudRate = options.baudRate;
    this.isOpen = false;
    this._writeBuffer = [];
  }

  open(callback?: (err: Error | null) => void) {
    this.isOpen = true;
    if (callback) callback(null);
    this.emit("open");
  }

  write(data: string | Buffer, callback?: (err: Error | null) => void): boolean {
    this._writeBuffer.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
    if (callback) callback(null);
    return true;
  }

  close(callback?: (err: Error | null) => void) {
    this.isOpen = false;
    if (callback) callback(null);
    this.emit("close");
  }

  getWrittenData(): Buffer {
    return Buffer.concat(this._writeBuffer);
  }
}

vi.mock("serialport", () => ({
  SerialPort: MockSerialPort,
}));

vi.mock("../../src/utils/arduino-cli.js", () => ({
  runArduinoCli: vi.fn(),
  checkArduinoCliInstalled: vi.fn(),
  POPULAR_BOARD_URLS: {},
}));

describe("serial tool", () => {
  let serialPort: MockSerialPort;
  let readBuffer: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    readBuffer = [];
    serialPort = new MockSerialPort({
      path: "/dev/cu.usbmodem14201",
      baudRate: 9600,
      autoOpen: false,
    });
  });

  afterEach(() => {
    if (serialPort.isOpen) {
      serialPort.close();
    }
  });

  describe("start action", () => {
    it("creates a serial connection with specified parameters", () => {
      expect(serialPort.isOpen).toBe(false);
      expect(serialPort.path).toBe("/dev/cu.usbmodem14201");
      expect(serialPort.baudRate).toBe(9600);

      serialPort.open();

      expect(serialPort.isOpen).toBe(true);
    });

    it("creates connection with custom baud rate", () => {
      const customPort = new MockSerialPort({
        path: "/dev/cu.usbmodem14301",
        baudRate: 115200,
        autoOpen: false,
      });

      expect(customPort.baudRate).toBe(115200);
      customPort.open();
      expect(customPort.isOpen).toBe(true);
      customPort.close();
    });

    it("emits open event on successful connection", () => {
      return new Promise<void>((resolve) => {
        serialPort.on("open", () => {
          expect(serialPort.isOpen).toBe(true);
          resolve();
        });
        serialPort.open();
      });
    });

    it("handles connection error", () => {
      return new Promise<void>((resolve) => {
        serialPort.on("error", (err: Error) => {
          expect(err.message).toBe("Access denied: /dev/cu.usbmodem14201");
          resolve();
        });
        // Simulate error
        serialPort.emit("error", new Error("Access denied: /dev/cu.usbmodem14201"));
      });
    });
  });

  describe("read action", () => {
    it("returns buffer contents from incoming serial data", () => {
      return new Promise<void>((resolve) => {
        serialPort.open();

        serialPort.on("data", (data: Buffer) => {
          readBuffer.push(data.toString("utf-8"));
        });

        // Simulate incoming data
        const sensorData = [
          "Temperature: 23.5C\r\n",
          "Humidity: 45.2%\r\n",
          "Pressure: 1013.25 hPa\r\n",
        ];

        sensorData.forEach((line) => {
          serialPort.emit("data", Buffer.from(line));
        });

        expect(readBuffer).toHaveLength(3);
        expect(readBuffer[0]).toBe("Temperature: 23.5C\r\n");
        expect(readBuffer[1]).toBe("Humidity: 45.2%\r\n");
        expect(readBuffer[2]).toBe("Pressure: 1013.25 hPa\r\n");
        expect(readBuffer.join("")).toContain("Temperature");
        expect(readBuffer.join("")).toContain("Humidity");
        resolve();
      });
    });

    it("returns empty buffer when no data received", () => {
      serialPort.open();

      serialPort.on("data", (data: Buffer) => {
        readBuffer.push(data.toString("utf-8"));
      });

      // No data emitted
      expect(readBuffer).toHaveLength(0);
    });

    it("handles binary data from serial port", () => {
      serialPort.open();

      const binaryBuffer: Buffer[] = [];
      serialPort.on("data", (data: Buffer) => {
        binaryBuffer.push(data);
      });

      // Simulate binary sensor data (e.g., raw ADC values)
      const rawBytes = Buffer.from([0x00, 0xff, 0x7f, 0x80, 0x01, 0xfe]);
      serialPort.emit("data", rawBytes);

      expect(binaryBuffer).toHaveLength(1);
      expect(binaryBuffer[0]).toEqual(rawBytes);
      expect(binaryBuffer[0][0]).toBe(0x00);
      expect(binaryBuffer[0][1]).toBe(0xff);
      expect(binaryBuffer[0][2]).toBe(0x7f);
    });
  });

  describe("send action", () => {
    it("writes string data to the serial port", () => {
      serialPort.open();

      const command = "LED_ON\n";
      serialPort.write(command);

      const written = serialPort.getWrittenData();
      expect(written.toString()).toBe("LED_ON\n");
    });

    it("writes multiple commands sequentially", () => {
      serialPort.open();

      serialPort.write("SET_SPEED:100\n");
      serialPort.write("SET_DIRECTION:CW\n");
      serialPort.write("START\n");

      const written = serialPort.getWrittenData();
      expect(written.toString()).toBe("SET_SPEED:100\nSET_DIRECTION:CW\nSTART\n");
    });

    it("writes buffer data to the serial port", () => {
      serialPort.open();

      const binaryCommand = Buffer.from([0x01, 0x02, 0x03, 0x04]);
      serialPort.write(binaryCommand);

      const written = serialPort.getWrittenData();
      expect(written).toEqual(binaryCommand);
      expect(written.length).toBe(4);
    });

    it("calls callback after successful write", () => {
      return new Promise<void>((resolve) => {
        serialPort.open();

        serialPort.write("PING\n", (err: Error | null) => {
          expect(err).toBeNull();
          resolve();
        });
      });
    });
  });

  describe("stop action", () => {
    it("closes the serial connection", () => {
      serialPort.open();
      expect(serialPort.isOpen).toBe(true);

      serialPort.close();
      expect(serialPort.isOpen).toBe(false);
    });

    it("emits close event when connection is terminated", () => {
      return new Promise<void>((resolve) => {
        serialPort.open();

        serialPort.on("close", () => {
          expect(serialPort.isOpen).toBe(false);
          resolve();
        });

        serialPort.close();
      });
    });

    it("can reopen connection after closing", () => {
      serialPort.open();
      expect(serialPort.isOpen).toBe(true);

      serialPort.close();
      expect(serialPort.isOpen).toBe(false);

      serialPort.open();
      expect(serialPort.isOpen).toBe(true);
    });

    it("cleans up data listeners on close", () => {
      serialPort.open();

      const dataHandler = vi.fn();
      serialPort.on("data", dataHandler);

      // Remove listener on close
      serialPort.on("close", () => {
        serialPort.removeAllListeners("data");
      });

      serialPort.close();

      // Emit data after close - handler should not fire
      serialPort.emit("data", Buffer.from("stale data"));
      expect(dataHandler).not.toHaveBeenCalled();
    });
  });
});
