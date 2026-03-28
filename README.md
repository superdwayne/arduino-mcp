# Arduino MCP Server

An MCP (Model Context Protocol) server that wraps `arduino-cli`, enabling Claude Code to compile, upload, and manage Arduino projects through natural language. Detect boards, install libraries, manage sketches, and monitor serial output -- all from your AI coding assistant.

## Prerequisites

- **Node.js** 18+ (LTS recommended)
- **arduino-cli** 0.36.x or newer

### Installing arduino-cli

**macOS (Homebrew):**
```bash
brew install arduino-cli
```

**Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh
```

**Windows (Chocolatey):**
```bash
choco install arduino-cli
```

After installing, initialize the environment:
```bash
arduino-cli core update-index
```

## Installation

```bash
git clone https://github.com/your-org/arduino-mcp.git
cd arduino-mcp
npm install
npm run build
```

## Claude Code Configuration

Add the following to your Claude Code MCP config (`~/.claude/config.json` or project-level `.mcp.json`):

```json
{
  "mcpServers": {
    "arduino": {
      "command": "node",
      "args": ["/path/to/arduino-mcp/dist/index.js"]
    }
  }
}
```

Replace `/path/to/arduino-mcp` with the actual path where you cloned the project.

## Tool Reference

| Tool | Actions | Parameters | Description |
|------|---------|------------|-------------|
| `arduino_environment` | `check`, `init` | -- | Verify arduino-cli installation, initialize core index |
| `arduino_boards` | `detect`, `list_supported` | `keyword?` | Detect connected boards, search supported boards |
| `arduino_platforms` | `install`, `list`, `search` | `platform_id`, `keyword?` | Manage board platform cores (e.g., `arduino:avr`) |
| `arduino_libraries` | `search`, `install`, `uninstall`, `list` | `name`, `version?` | Search, install, and manage Arduino libraries |
| `arduino_sketch` | `create`, `compile`, `upload`, `compile_and_upload` | `name`, `code?`, `fqbn`, `port?` | Create sketches, compile, and upload to boards |
| `arduino_serial` | `start`, `read`, `send`, `stop` | `port`, `baud_rate?`, `data?` | Open serial connections, read/write data |
| `arduino_config` | `get`, `set`, `list` | `key?`, `value?` | Read and write arduino-cli configuration |
| `arduino_monitor` | `start`, `stop` | `port`, `config?` | Start/stop serial monitor sessions |

## Running Tests

**Unit tests:**
```bash
npm test
```

**Hardware integration tests** (requires a connected Arduino board):
```bash
npm run test:hardware
```

## Architecture Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Transport | stdio | Matches Claude Code's MCP transport; no HTTP overhead |
| CLI wrapper | `child_process.execFile` | Leverages existing arduino-cli binary; no native USB dependencies |
| Output format | `--format json` | All arduino-cli calls use JSON output for reliable parsing |
| Serial comms | `serialport` npm package | Cross-platform serial I/O with Node.js stream API |
| Sketch storage | Temp directory per session | Avoids polluting user workspace; auto-cleanup on exit |
| Board detection | `board list` polling | Simple, reliable; avoids continuous USB watch complexity |
| Error handling | Structured error objects | Compile errors parsed into file/line/message for AI consumption |
| Config | arduino-cli native config | Respects user's existing arduino-cli setup and paths |

## Project Structure

```
arduino-mcp/
  src/
    index.ts              # Entry point, server setup
    tools/
      environment.ts      # arduino_environment tool
      boards.ts           # arduino_boards tool
      platforms.ts        # arduino_platforms tool
      libraries.ts        # arduino_libraries tool
      sketch.ts           # arduino_sketch tool
      serial.ts           # arduino_serial tool
      config-tools.ts     # arduino_config + arduino_monitor tools
    utils/
      arduino-cli.ts      # CLI runner, path resolution, JSON parsing
  tests/
    unit/                 # Mock-based unit tests
    hardware/             # Integration tests (require physical board)
  dist/                   # Compiled output (generated)
```

## License

MIT
