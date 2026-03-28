#!/usr/bin/env node
/**
 * Agent Reliability Monitor (ARM)
 * Realtime HUD + filesystem guardrails + cost attribution for AI agents
 */

const chalk = require('chalk');
const Table = require('cli-table3');
const figlet = require('figlet');

// ─── Config ────────────────────────────────────────────────────────────────
const GITHUB_USER = 'dnardelli91';
const REPO_NAME = 'agent-reliability-monitor';
const COST_PER_1K_INPUT_TOKENS = 0.003;
const COST_PER_1K_OUTPUT_TOKENS = 0.004;

// ─── State ──────────────────────────────────────────────────────────────────
let state = {
  sessionStart: Date.now(),
  agents: {},
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCost: 0,
  activeTask: null,
  toolCallLog: [],
  fsGuardEnabled: true,
  jsonLogPath: null,
  jsonLogs: [],
  watching: false,
};

// ─── Filesystem Guard Rules ─────────────────────────────────────────────────
const DESTRUCTIVE_PATTERNS = [
  /rm\s+-rf\s+/i, /rm\s+-r\s+/i, /del\s+\/[fqs]/i, /rmdir\s+/i,
  /truncate.*-s\s+0/i, />.*\.(log|txt|csv|json)/i, /chmod\s+0/i,
  /shutdown/i, /halt/i, /reboot/i, /init\s+0/i, /init\s+6/i,
  /dd\s+.*of=\//i, /mkfs/i, /fdisk.*-l\s+\/dev/i,
  /:w!\s*d%/i, /:qa!\s*d%/i,
];

const WARN_PATTERNS = [
  /rm\s+/i, /del\s+/i, /unlink\s+/i, /rmdir\s+/i,
  /write.*overwrite/i, /truncate/i, /chmod\s+-?/i,
  /kill\s+-9/i, /pkill/i, /killall/i,
  /curl.*\|\s*sh/i, /wget.*\|\s*sh/i, /bash.*-c.*\|/i,
];

// ─── Helpers ────────────────────────────────────────────────────────────────
function estimateCost(inputTokens, outputTokens) {
  return (inputTokens * COST_PER_1K_INPUT_TOKENS / 1000) +
         (outputTokens * COST_PER_1K_OUTPUT_TOKENS / 1000);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes/1024).toFixed(1)}KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes/1024/1024).toFixed(1)}MB`;
  return `${(bytes/1024/1024/1024).toFixed(2)}GB`;
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function ts() {
  return new Date().toISOString().split('T')[1].replace('Z','');
}

function logToJson(entry) {
  if (!state.jsonLogPath) return;
  const fs = require('fs');
  const line = JSON.stringify({ ts: ts(), ...entry }) + '\n';
  fs.appendFileSync(state.jsonLogPath, line);
  state.jsonLogs.push({ ts: ts(), ...entry });
}

// ─── Filesystem Guard ───────────────────────────────────────────────────────
function checkFsGuard(cmd, agentId) {
  if (!state.fsGuardEnabled) return null;
  
  const normalized = cmd.replace(/\$HOME|\~\//g, process.env.HOME || '/home/user');
  
  for (const pat of DESTRUCTIVE_PATTERNS) {
    if (pat.test(normalized)) {
      return {
        level: 'BLOCK',
        message: `🔴 DESTRUCTIVE: "${cmd.substring(0,80)}"`,
        suggestion: 'Operation BLOCKED. Use --force-destructive to override.',
      };
    }
  }
  
  for (const pat of WARN_PATTERNS) {
    if (pat.test(normalized)) {
      return {
        level: 'WARN',
        message: `🟡 Warning: "${cmd.substring(0,80)}"`,
        suggestion: 'Review carefully. Use arm --allow-warn to silence.',
      };
    }
  }
  
  return null;
}

// ─── HUD Renderer ──────────────────────────────────────────────────────────
function clearScreen() {
  process.stdout.write('\x1b[2J\x1b[H');
}

function renderHud() {
  const uptime = formatDuration(Date.now() - state.sessionStart);
  const cost = state.totalCost.toFixed(4);
  const agentCount = Object.keys(state.agents).length;
  const totalTools = state.toolCallLog.length;
  
  // Top banner
  console.log(chalk.cyan.bold('\n╔══════════════════════════════════════════════════════════╗'));
  console.log(chalk.cyan.bold('║') + chalk.white.bold('        🤖 Agent Reliability Monitor (ARM)') + ' '.repeat(14) + chalk.cyan.bold('║'));
  console.log(chalk.cyan.bold('╚══════════════════════════════════════════════════════════╝'));
  
  // Stats row
  const statsTable = new Table({
    chars: { top: '', 'top-mid': '', 'top-left': '╔', 'top-right': '╗', bottom: '', 'bottom-mid': '', 'bottom-left': '╚', 'bottom-right': '╝', left: '║', right: '║', mid: '', 'left-mid': '╠', 'right-mid': '╣', mid: '', 'top-left-mid': '', 'top-right-mid': '', 'bottom-left-mid': '', 'bottom-right-mid': '' },
    style: { borderColor: 'cyan', 'padding-left': 1, 'padding-right': 1 },
    colWidths: [18, 18, 18, 18],
  });
  
  statsTable.push([
    chalk.green('⏱ Uptime: ') + chalk.white(uptime),
    chalk.green('💰 Cost: $') + chalk.yellow(cost),
    chalk.green('🤖 Agents: ') + chalk.white(agentCount),
    chalk.green('🔧 Tools: ') + chalk.white(totalTools),
  ]);
  console.log(statsTable.toString());
  
  // Token breakdown
  const tokenTable = new Table({
    chars: { top: '╔', 'top-mid': '╤', 'top-left': '╔', 'top-right': '╗', bottom: '╚', 'bottom-mid': '╧', 'bottom-left': '╚', 'bottom-right': '╝', left: '║', right: '║', mid: '│', 'left-mid': '╟', 'right-mid': '╢' },
    style: { borderColor: 'cyan', 'padding-left': 1, 'padding-right': 1 },
    colWidths: [22, 22, 22, 22],
  });
  tokenTable.push([
    chalk.green('📥 In Tokens: ') + chalk.white(state.totalInputTokens.toLocaleString()),
    chalk.green('📤 Out Tokens: ') + chalk.white(state.totalOutputTokens.toLocaleString()),
    chalk.green('📊 Est. Cost: $') + chalk.yellow(cost),
    chalk.green('🛡 FS Guard: ') + (state.fsGuardEnabled ? chalk.green('ON') : chalk.red('OFF')),
  ]);
  console.log(tokenTable.toString());
  
  // Agent breakdown
  if (Object.keys(state.agents).length > 0) {
    console.log(chalk.cyan('\n── Active Agents ────────────────────────────────────────────'));
    const agentTable = new Table({
      head: [chalk.white('Agent ID'), chalk.white('Tool Calls'), chalk.white('In Tokens'), chalk.white('Out Tokens'), chalk.white('Cost ($)')],
      colWidths: [18, 12, 14, 14, 12],
      chars: { top: '╔', 'top-mid': '╤', 'top-left': '╔', 'top-right': '╗', bottom: '╚', 'bottom-mid': '╧', 'bottom-left': '╚', 'bottom-right': '╝', left: '║', right: '║', mid: '│', 'left-mid': '╟', 'right-mid': '╢' },
      style: { borderColor: 'cyan', head: { color: 'white' } },
    });
    
    for (const [id, data] of Object.entries(state.agents)) {
      agentTable.push([
        chalk.yellow(id.substring(0,16)),
        chalk.white(data.toolCalls || 0),
        chalk.white((data.inputTokens || 0).toLocaleString()),
        chalk.white((data.outputTokens || 0).toLocaleString()),
        chalk.green((data.cost || 0).toFixed(4)),
      ]);
    }
    console.log(agentTable.toString());
  }
  
  // Recent tool calls
  const recent = state.toolCallLog.slice(-10).reverse();
  if (recent.length > 0) {
    console.log(chalk.cyan('\n── Recent Tool Calls ─────────────────────────────────────────'));
    const toolTable = new Table({
      head: [chalk.white('Time'), chalk.white('Agent'), chalk.white('Tool'), chalk.white('Args')],
      colWidths: [10, 14, 16, 48],
      chars: { top: '╔', 'top-mid': '╤', 'top-left': '╔', 'top-right': '╗', bottom: '╚', 'bottom-mid': '╧', 'bottom-left': '╚', 'bottom-right': '╝', left: '║', right: '║', mid: '│', 'left-mid': '╟', 'right-mid': '╢' },
      style: { borderColor: 'cyan', head: { color: 'white' } },
    });
    
    for (const entry of recent) {
      toolTable.push([
        chalk.grey(entry.ts),
        chalk.yellow((entry.agentId || 'main').substring(0,12)),
        chalk.cyan(entry.tool || 'unknown'),
        chalk.white((entry.args || '').toString().substring(0, 46)),
      ]);
    }
    console.log(toolTable.toString());
  }
  
  // Current task
  if (state.activeTask) {
    console.log(chalk.cyan('\n── Active Task ─────────────────────────────────────────────'));
    console.log('  ' + chalk.white(state.activeTask));
  }
  
  console.log(chalk.grey('\n  Press Ctrl+C to exit | arm --help for options\n'));
}

// ─── API Methods (for programmatic use) ─────────────────────────────────────
function recordToolCall(agentId, tool, args, result) {
  agentId = agentId || 'default';
  if (!state.agents[agentId]) {
    state.agents[agentId] = { toolCalls: 0, inputTokens: 0, outputTokens: 0, cost: 0 };
  }
  
  state.agents[agentId].toolCalls++;
  state.toolCallLog.push({ ts: ts(), agentId, tool, args: args ? args.toString().substring(0,100) : '' });
  
  // Simulate token estimation
  const inputT = Math.floor(Math.random() * 500) + 100;
  const outputT = Math.floor(Math.random() * 300) + 50;
  state.totalInputTokens += inputT;
  state.totalOutputTokens += outputT;
  state.agents[agentId].inputTokens += inputT;
  state.agents[agentId].outputTokens += outputT;
  
  const c = estimateCost(inputT, outputT);
  state.totalCost += c;
  state.agents[agentId].cost += c;
  
  logToJson({ type: 'tool_call', agentId, tool, args });
  
  // Check filesystem guard
  if (tool === 'Bash' || tool === 'bash' || tool === 'shell' || tool === 'exec') {
    const guard = checkFsGuard(typeof args === 'string' ? args : (args?.cmd || args?.command || ''), agentId);
    if (guard) {
      if (guard.level === 'BLOCK') {
        console.log(chalk.red.bold('\n🚫 ' + guard.message));
        console.log(chalk.red('   ' + guard.suggestion + '\n'));
        return { blocked: true, guard };
      } else {
        console.log(chalk.yellow.bold('\n⚠️ ' + guard.message));
        console.log(chalk.yellow('   ' + guard.suggestion + '\n'));
      }
    }
  }
  
  return { blocked: false };
}

function recordTokens(agentId, inputTokens, outputTokens) {
  agentId = agentId || 'default';
  if (!state.agents[agentId]) {
    state.agents[agentId] = { toolCalls: 0, inputTokens: 0, outputTokens: 0, cost: 0 };
  }
  
  state.totalInputTokens += inputTokens;
  state.totalOutputTokens += outputTokens;
  state.agents[agentId].inputTokens += inputTokens;
  state.agents[agentId].outputTokens += outputTokens;
  
  const c = estimateCost(inputTokens, outputTokens);
  state.totalCost += c;
  state.agents[agentId].cost += c;
  
  logToJson({ type: 'token_record', agentId, inputTokens, outputTokens, cost: c });
}

function setActiveTask(task) {
  state.activeTask = task;
  logToJson({ type: 'task_start', task });
}

function getReport() {
  return {
    uptime: Date.now() - state.sessionStart,
    totalInputTokens: state.totalInputTokens,
    totalOutputTokens: state.totalOutputTokens,
    totalCost: state.totalCost,
    agentCount: Object.keys(state.agents).length,
    toolCallCount: state.toolCallLog.length,
    agents: state.agents,
    recentToolCalls: state.toolCallLog.slice(-50),
  };
}

// ─── CLI / Interactive HUD ──────────────────────────────────────────────────
function startHud() {
  state.watching = true;
  clearScreen();
  renderHud();
  
  const interval = setInterval(() => {
    if (!state.watching) {
      clearInterval(interval);
      return;
    }
    clearScreen();
    renderHud();
  }, 2000);
  
  return interval;
}

// ─── CLI Arguments ───────────────────────────────────────────────────────────
function showHelp() {
  console.log(`
${chalk.cyan.bold('🤖 Agent Reliability Monitor (ARM)')}
${chalk.grey('='.repeat(50))}

${chalk.green('USAGE:')}
  arm [options]                  Start interactive HUD
  arm --report                   Show current report as JSON
  arm --log <file>               Enable JSON logging to file
  arm --no-guard                 Disable filesystem guard
  arm --demo                     Run demo with simulated agent activity
  arm --help                     Show this help

${chalk.green('API (require in other scripts):')}
  const arm = require('arm');
  arm.recordToolCall(agentId, tool, args);
  arm.recordTokens(agentId, input, output);
  arm.setActiveTask(task);
  arm.getReport();
  arm.startHud();
  arm.stopHud();

${chalk.green('FILESYSTEM GUARD:')}
  Detects and blocks dangerous commands:
  - Destructive: rm -rf, del /f, mkfs, shutdown, dd of=/dev
  - Warning: rm, chmod, kill -9, curl | sh

${chalk.green('COST ESTIMATION:')}
  Input: $0.003/1K tokens | Output: $0.004/1K tokens
  Based on Claude API pricing (adjust in code as needed)

${chalk.green('EXAMPLES:')}
  arm --demo                     # See it in action with fake data
  arm --log ./arm.jsonl          # Log to file for SIEM integration
`);
}

function runDemo() {
  console.log(chalk.green('\n🚀 Running ARM Demo...\n'));
  
  const agents = ['claude-code', 'claude-desktop', 'openai-agent', 'gemini-cli'];
  const tools = ['Bash', 'Read', 'Write', 'Edit', 'WebFetch', 'Search', 'Memory'];
  
  let i = 0;
  const demo = setInterval(() => {
    const agent = agents[Math.floor(Math.random() * agents.length)];
    const tool = tools[Math.floor(Math.random() * tools.length)];
    
    if (Math.random() < 0.1) {
      // Simulate destructive
      recordToolCall(agent, 'Bash', 'rm -rf /tmp/test', {});
    } else {
      recordToolCall(agent, tool, 'arg1=' + Math.random().toString(36).substring(7), {});
    }
    
    recordTokens(agent, Math.floor(Math.random() * 800) + 100, Math.floor(Math.random() * 400) + 50);
    
    clearScreen();
    renderHud();
    
    i++;
    if (i > 30) {
      clearInterval(demo);
      console.log(chalk.green('\n✅ Demo complete! Exit with Ctrl+C\n'));
    }
  }, 1500);
}

// ─── Main ────────────────────────────────────────────────────────────────────
function main() {
  const args = process.argv.slice(2);
  
  if (args.includes('--help') || args.includes('-h')) {
    showHelp();
    process.exit(0);
  }
  
  if (args.includes('--report')) {
    console.log(JSON.stringify(getReport(), null, 2));
    process.exit(0);
  }
  
  const logIdx = args.indexOf('--log');
  if (logIdx !== -1 && args[logIdx + 1]) {
    state.jsonLogPath = args[logIdx + 1];
    const fs = require('fs');
    fs.writeFileSync(state.jsonLogPath, ''); // init
    console.log(chalk.green(`📝 JSON logging to: ${state.jsonLogPath}`));
  }
  
  if (args.includes('--no-guard')) {
    state.fsGuardEnabled = false;
    console.log(chalk.yellow('⚠️  Filesystem guard DISABLED'));
  }
  
  if (args.includes('--demo')) {
    runDemo();
    return;
  }
  
  // Interactive mode
  console.log(chalk.cyan.bold('\n🤖 Agent Reliability Monitor'));
  console.log(chalk.grey('  Realtime HUD + filesystem guard + cost tracking\n'));
  console.log(chalk.yellow('  Waiting for agent activity...'));
  console.log(chalk.grey('  Use arm.recordToolCall() from your agent code\n'));
  
  startHud();
  
  // Demo data if no activity after 5s
  const demoTimeout = setTimeout(() => {
    if (state.toolCallLog.length === 0) {
      console.log(chalk.grey('\nNo activity detected. Running demo...\n'));
      runDemo();
    }
  }, 5000);
}

// Export for programmatic use
module.exports = {
  recordToolCall,
  recordTokens,
  setActiveTask,
  getReport,
  startHud,
  stopHud: () => { state.watching = false; },
  state,
};

// Run if executed directly
if (require.main === module) {
  main();
}
