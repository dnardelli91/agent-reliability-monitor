# 🤖 Agent Reliability Monitor (ARM)

Realtime agent HUD + filesystem guardrails + cost attribution for AI agent systems.

## Problem

Teams deploying multi-agent systems have zero visibility into agent behavior, tool calls, token usage, and failure modes. Agents are dangerous without guardrails.

## Solution

ARM intercepts and monitors your AI agents in real-time, providing:
- **Live HUD** — see every tool call, token count, and cost as it happens
- **Filesystem Guard** — warns (or blocks) destructive operations before damage
- **Cost Attribution** — know exactly how much each agent/task costs
- **JSON Logs** — optional structured output for SIEM/dashboard integration

## Install

```bash
npm install -g agent-reliability-monitor
# or
npm install agent-reliability-monitor
```

## Quick Start

```bash
# Interactive HUD (waits for activity, runs demo if silent)
arm

# Run built-in demo
arm --demo

# Log to JSON file for integration
arm --log ./arm.jsonl

# Show current report as JSON
arm --report

# Disable filesystem guard (not recommended)
arm --no-guard

# Help
arm --help
```

## Programmatic API

Use ARM from your agent code to instrument tool calls:

```javascript
const arm = require('agent-reliability-monitor');

// Record a tool call
arm.recordToolCall('my-agent', 'Bash', { cmd: 'rm -rf /tmp/cache' });
// Output:
// 🔴 DESTRUCTIVE: "rm -rf /tmp/cache"
//    Operation BLOCKED. Use --force-destructive to override.

// Record token usage
arm.recordTokens('my-agent', 1200, 400); // input, output tokens

// Set active task description
arm.setActiveTask('Processing batch job #42');

// Get full report
const report = arm.getReport();
console.log(report.totalCost, report.agents);

// Start live HUD (optional, runs alongside)
arm.startHud();

// Stop HUD
arm.stopHud();
```

## Filesystem Guard

ARM detects dangerous commands in real-time:

| Level | Commands | Behavior |
|-------|----------|----------|
| 🔴 BLOCK | `rm -rf`, `dd of=/dev`, `mkfs`, `shutdown` | Blocked by default |
| 🟡 WARN | `rm`, `chmod`, `kill -9`, `curl \| sh` | Warning only |

Destructive commands are **blocked** unless you pass `--force-destructive` (not implemented in v1 — use with care).

## Cost Estimation

Default pricing (adjust in `index.js`):

| Type | Price |
|------|-------|
| Input tokens | $0.003 / 1K |
| Output tokens | $0.004 / 1K |

Based on Claude API pricing. Adjust `COST_PER_1K_INPUT_TOKENS` / `COST_PER_1K_OUTPUT_TOKENS` in code for other models.

## JSON Log Output

Log to file for SIEM, analytics, or replay:

```bash
arm --log ./arm-$(date +%Y%m%d).jsonl
```

Each line is a JSON object:

```json
{"ts":"12:07:33.421","type":"tool_call","agentId":"claude-code","tool":"Bash","args":"ls -la"}
{"ts":"12:07:34.102","type":"token_record","agentId":"claude-code","inputTokens":342,"outputTokens":128,"cost":0.001598}
{"ts":"12:07:34.891","type":"task_start","task":"Deploy v2.3.1"}
```

## HUD Layout

```
╔══════════════════════════════════════════════════════════╗
║        🤖 Agent Reliability Monitor (ARM)                ║
╚══════════════════════════════════════════════════════════╝

⏱ Uptime: 2m 34s   💰 Cost: $0.0423   🤖 Agents: 4   🔧 Tools: 127

📥 In Tokens: 45,231   📤 Out Tokens: 18,902   📊 Est. Cost: $0.0423   🛡 FS Guard: ON

── Active Agents ────────────────────────────────────────────
Agent ID        Tool Calls  In Tokens  Out Tokens  Cost ($)
claude-code     89          31,200     12,400      0.0291
openai-agent    38          14,031     6,502       0.0132

── Recent Tool Calls ────────────────────────────────────────
Time       Agent          Tool             Args
12:07:31   claude-code    Bash             ls -la /data
12:07:30   claude-code    Read             package.json
12:07:29   openai-agent   WebFetch         https://...
```

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                  Your AI Agents                       │
│   (Claude Code, OpenAI, Gemini, custom, etc.)        │
└──────────────────────┬──────────────────────────────┘
                       │ instrument with arm.recordToolCall()
                       ▼
┌─────────────────────────────────────────────────────┐
│           Agent Reliability Monitor (ARM)            │
│  ┌───────────┐  ┌────────────┐  ┌──────────────┐   │
│  │  HUD      │  │ FS Guard    │  │ Cost Tracker │   │
│  │  Display  │  │ (rm -rf...) │  │ ($/token)    │   │
│  └───────────┘  └────────────┘  └──────────────┘   │
│  ┌───────────────────────────────────────────────┐  │
│  │  JSON Logger (optional, for SIEM/analytics)   │  │
│  └───────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────┘
```

## TODO

- [ ] Hook into Claude Code IPC/log stream directly
- [ ] `--force-destructive` flag for sandboxed use
- [ ] WebSocket server for remote HUD viewing
- [ ] Prometheus metrics endpoint
- [ ] Per-model pricing config file
- [ ] Agent failure/retry tracking

## License

MIT
