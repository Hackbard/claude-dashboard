#!/usr/bin/env node
/**
 * Claude Code Agent Dashboard
 * Pure Node.js TUI — no dependencies required
 *
 * Usage: node dashboard.js [--log /path/to/claude-events.jsonl]
 */

const fs = require('fs');
const readline = require('readline');
const path = require('path');

// ─── Config ────────────────────────────────────────────────────────────────
const LOG_FILE = (() => {
  const idx = process.argv.indexOf('--log');
  return idx !== -1 ? process.argv[idx + 1] : '/tmp/claude-events.jsonl';
})();

const REFRESH_MS = 250;
const MAX_TOOL_HISTORY = 200;
const MAX_LOG_LINES = 50;

// ─── ANSI helpers ──────────────────────────────────────────────────────────
const ESC = '\x1b[';
const ansi = {
  clear:       () => process.stdout.write('\x1b[2J'),
  home:        () => process.stdout.write('\x1b[H'),
  hideCursor:  () => process.stdout.write('\x1b[?25l'),
  showCursor:  () => process.stdout.write('\x1b[?25h'),
  moveTo:      (r, c) => process.stdout.write(`${ESC}${r};${c}H`),
  bold:        (s) => `\x1b[1m${s}\x1b[0m`,
  dim:         (s) => `\x1b[2m${s}\x1b[0m`,
  color:       (s, c) => `\x1b[${c}m${s}\x1b[0m`,
  bgColor:     (s, c) => `\x1b[${c}m${s}\x1b[0m`,
  write:       (s) => process.stdout.write(s),
  writeln:     (s) => process.stdout.write(s + '\n'),
};

// Colors
const C = {
  reset:    '\x1b[0m',
  bold:     '\x1b[1m',
  dim:      '\x1b[2m',
  // Foreground
  red:      '\x1b[31m',
  green:    '\x1b[32m',
  yellow:   '\x1b[33m',
  blue:     '\x1b[34m',
  magenta:  '\x1b[35m',
  cyan:     '\x1b[36m',
  white:    '\x1b[37m',
  gray:     '\x1b[90m',
  // Bright
  bRed:     '\x1b[91m',
  bGreen:   '\x1b[92m',
  bYellow:  '\x1b[93m',
  bBlue:    '\x1b[94m',
  bMagenta: '\x1b[95m',
  bCyan:    '\x1b[96m',
  bWhite:   '\x1b[97m',
  // BG
  bgBlue:   '\x1b[44m',
  bgGreen:  '\x1b[42m',
  bgRed:    '\x1b[41m',
  bgGray:   '\x1b[100m',
};

const cc = (color, str) => `${C[color] || ''}${str}${C.reset}`;
const pad = (s, n) => String(s).substring(0, n).padEnd(n);
const rpad = (s, n) => String(s).substring(0, n).padStart(n);

// ─── State ─────────────────────────────────────────────────────────────────
const state = {
  agents: new Map(),      // agentId → { name, status, startTime, tools: [], tokens }
  toolHistory: [],        // { ts, agent, tool, status, duration?, input? }
  sessionStats: {
    totalTools: 0,
    totalAgents: 0,
    sessionStart: Date.now(),
    estimatedCost: 0,
  },
  logBuffer: [],          // raw recent log lines
  lastFileSize: 0,
  error: null,
};

// ─── Tool color mapping ─────────────────────────────────────────────────────
const TOOL_COLORS = {
  'Read':         'cyan',
  'Write':        'bYellow',
  'Edit':         'yellow',
  'MultiEdit':    'yellow',
  'Bash':         'bGreen',
  'Glob':         'blue',
  'Grep':         'blue',
  'WebFetch':     'magenta',
  'WebSearch':    'magenta',
  'Task':         'bMagenta',
  'TodoRead':     'gray',
  'TodoWrite':    'bCyan',
};

const TOOL_ICONS = {
  'Read':         '📖',
  'Write':        '✍️ ',
  'Edit':         '✏️ ',
  'MultiEdit':    '📝',
  'Bash':         '⚡',
  'Glob':         '🔍',
  'Grep':         '🔎',
  'WebFetch':     '🌐',
  'WebSearch':    '🔍',
  'Task':         '🤖',
  'TodoRead':     '📋',
  'TodoWrite':    '📋',
};

const STATUS_ICONS = {
  active:    cc('bGreen', '●'),
  idle:      cc('gray',   '○'),
  stopped:   cc('gray',   '■'),
  error:     cc('bRed',   '✗'),
};

function toolColor(toolName) {
  if (toolName.startsWith('mcp__')) return 'bMagenta';
  return TOOL_COLORS[toolName] || 'white';
}

function toolIcon(toolName) {
  if (toolName.startsWith('mcp__')) return '🔌';
  return TOOL_ICONS[toolName] || '🔧';
}

function formatDuration(ms) {
  if (!ms || ms < 0) return '';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms/1000).toFixed(1)}s`;
  return `${Math.floor(ms/60000)}m${Math.floor((ms%60000)/1000)}s`;
}

function timeStr(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('de-DE', { hour12: false });
}

function elapsed(start) {
  return formatDuration(Date.now() - start);
}

// ─── Event processing ───────────────────────────────────────────────────────
function processEvent(line) {
  if (!line.trim()) return;
  let ev;
  try { ev = JSON.parse(line); } catch { return; }

  const { event, ts = Date.now(), agent = 'main', tool, status, duration, input, tokens, cost } = ev;

  switch (event) {
    case 'session_start': {
      state.sessionStats.sessionStart = ts;
      state.sessionStats.totalAgents = 0;
      state.agents.clear();
      // ensure main agent exists
      state.agents.set('main', { name: 'main', status: 'active', startTime: ts, tools: [], lastTool: null, tokenCount: 0 });
      break;
    }
    case 'subagent_start': {
      state.sessionStats.totalAgents++;
      state.agents.set(agent, {
        name: agent,
        status: 'active',
        startTime: ts,
        tools: [],
        lastTool: null,
        tokenCount: 0,
      });
      addToHistory({ ts, agent, tool: '── spawned ──', status: 'info' });
      break;
    }
    case 'subagent_stop': {
      const a = state.agents.get(agent);
      if (a) { a.status = 'stopped'; a.stoppedAt = ts; }
      addToHistory({ ts, agent, tool: '── finished ──', status: 'info' });
      break;
    }
    case 'tool_start': {
      let a = state.agents.get(agent);
      if (!a) {
        a = { name: agent, status: 'active', startTime: ts, tools: [], lastTool: null, tokenCount: 0 };
        state.agents.set(agent, a);
      }
      a.status = 'active';
      a.lastTool = tool;
      a.lastToolStart = ts;
      state.sessionStats.totalTools++;
      addToHistory({ ts, agent, tool, status: 'running', input });
      break;
    }
    case 'tool_end': {
      const a = state.agents.get(agent);
      if (a) { a.lastTool = null; }
      // update last matching tool_start entry
      const entry = state.toolHistory.findLast(e => e.agent === agent && e.tool === tool && e.status === 'running');
      if (entry) {
        entry.status = status === 'error' ? 'error' : 'done';
        entry.duration = duration || (ts - entry.ts);
      }
      break;
    }
    case 'tokens': {
      const a = state.agents.get(agent);
      if (a) { a.tokenCount = (a.tokenCount || 0) + (tokens || 0); }
      if (cost) state.sessionStats.estimatedCost += cost;
      break;
    }
    case 'session_end': {
      state.agents.forEach(a => { if (a.status === 'active') a.status = 'stopped'; });
      break;
    }
  }

  state.logBuffer.push(`${cc('gray', timeStr(ts))} ${line.substring(0, 120)}`);
  if (state.logBuffer.length > MAX_LOG_LINES) state.logBuffer.shift();
}

function addToHistory(entry) {
  state.toolHistory.push(entry);
  if (state.toolHistory.length > MAX_TOOL_HISTORY) state.toolHistory.shift();
}

// ─── File watcher ───────────────────────────────────────────────────────────
let fileWatchBuffer = '';

function readNewLines() {
  try {
    if (!fs.existsSync(LOG_FILE)) {
      state.error = `Waiting for log file: ${LOG_FILE}`;
      return;
    }
    state.error = null;
    const stat = fs.statSync(LOG_FILE);
    if (stat.size === state.lastFileSize) return;

    const fd = fs.openSync(LOG_FILE, 'r');
    const newBytes = stat.size - state.lastFileSize;
    if (newBytes < 0) {
      // file was truncated/reset
      state.lastFileSize = 0;
      fileWatchBuffer = '';
    }
    const buf = Buffer.alloc(Math.max(0, newBytes));
    fs.readSync(fd, buf, 0, buf.length, state.lastFileSize);
    fs.closeSync(fd);
    state.lastFileSize = stat.size;

    fileWatchBuffer += buf.toString('utf8');
    const lines = fileWatchBuffer.split('\n');
    fileWatchBuffer = lines.pop(); // keep incomplete last line

    lines.forEach(processEvent);
  } catch (e) {
    state.error = e.message;
  }
}

// ─── Rendering ──────────────────────────────────────────────────────────────
let termWidth = process.stdout.columns || 120;
let termHeight = process.stdout.rows || 40;

process.stdout.on('resize', () => {
  termWidth = process.stdout.columns || 120;
  termHeight = process.stdout.rows || 40;
});

function hline(char = '─', width = termWidth) {
  return char.repeat(width);
}

function box(title, content, width) {
  const inner = width - 2;
  const titleStr = title ? ` ${title} ` : '';
  const topLine = '┌' + '─'.repeat(Math.floor((inner - titleStr.length) / 2)) +
    cc('bold', titleStr) +
    '─'.repeat(Math.ceil((inner - titleStr.length) / 2)) + '┐';
  const bottomLine = '└' + '─'.repeat(inner) + '┘';
  const lines = [topLine];
  content.forEach(line => {
    const stripped = line.replace(/\x1b\[[0-9;]*m/g, '');
    const padded = stripped.length < inner
      ? line + ' '.repeat(inner - stripped.length)
      : line.substring(0, inner + (line.length - stripped.length));
    lines.push('│' + padded + '│');
  });
  lines.push(bottomLine);
  return lines;
}

function renderHeader() {
  const now = new Date().toLocaleTimeString('de-DE', { hour12: false });
  const uptime = elapsed(state.sessionStats.sessionStart);
  const title = cc('bCyan', cc('bold', ' 🤖 Claude Code Agent Dashboard '));
  const right = cc('gray', `${now}  uptime: ${uptime}`);
  const titleClean = title.replace(/\x1b\[[0-9;]*m/g, '');
  const rightClean = right.replace(/\x1b\[[0-9;]*m/g, '');
  const spaces = termWidth - titleClean.length - rightClean.length - 2;
  ansi.writeln(title + ' '.repeat(Math.max(1, spaces)) + right);
  ansi.writeln(cc('gray', hline('━')));
}

function renderAgentsPanel(width) {
  const agents = Array.from(state.agents.values());
  const content = [];

  if (agents.length === 0) {
    content.push(cc('dim', '  No agents yet — waiting for events...'));
  } else {
    agents.forEach(a => {
      const icon = STATUS_ICONS[a.status] || STATUS_ICONS.idle;
      const nameStr = cc('bold', pad(a.name, 14));
      const statusStr = cc(a.status === 'active' ? 'bGreen' : 'gray', pad(a.status, 8));
      const timeStr2 = a.status === 'active'
        ? cc('yellow', elapsed(a.startTime))
        : cc('gray', formatDuration(a.stoppedAt - a.startTime));
      const toolStr = a.lastTool
        ? cc(toolColor(a.lastTool), `${toolIcon(a.lastTool)} ${a.lastTool}`)
        : cc('gray', '  idle');
      const tokStr = a.tokenCount > 0 ? cc('cyan', ` ${a.tokenCount.toLocaleString()}tok`) : '';
      content.push(` ${icon} ${nameStr} ${statusStr} ${rpad(timeStr2, 8)} ${toolStr}${tokStr}`);
    });
  }

  const stats = [
    cc('gray', `Total agents: `) + cc('bWhite', state.sessionStats.totalAgents),
    cc('gray', `  Tools run: `) + cc('bWhite', state.sessionStats.totalTools),
    state.sessionStats.estimatedCost > 0
      ? cc('gray', `  ~Cost: `) + cc('bYellow', `$${state.sessionStats.estimatedCost.toFixed(4)}`)
      : '',
  ].filter(Boolean).join('  ');

  content.push('');
  content.push(stats);

  return box('Agents', content, width);
}

function renderToolFeed(width, maxLines) {
  const content = [];
  const recent = state.toolHistory.slice(-maxLines);

  if (recent.length === 0) {
    content.push(cc('dim', '  No tool calls yet...'));
  } else {
    recent.forEach(entry => {
      const t = timeStr(entry.ts);
      const agentStr = cc('gray', pad(entry.agent, 10));
      const statusIcon =
        entry.status === 'running' ? cc('bYellow', '▶') :
        entry.status === 'done'    ? cc('bGreen',  '✓') :
        entry.status === 'error'   ? cc('bRed',    '✗') :
        entry.status === 'info'    ? cc('blue',    'ℹ') : ' ';

      const toolStr = entry.tool.startsWith('──')
        ? cc('gray', entry.tool)
        : cc(toolColor(entry.tool), `${toolIcon(entry.tool)} ${entry.tool}`);

      const durStr = entry.duration ? cc('gray', ` ${formatDuration(entry.duration)}`) : '';

      let inputStr = '';
      if (entry.input) {
        const raw = typeof entry.input === 'object' ? JSON.stringify(entry.input) : String(entry.input);
        inputStr = cc('dim', ` ${raw.substring(0, 30)}…`);
      }

      content.push(` ${cc('gray', t)} ${agentStr} ${statusIcon} ${toolStr}${durStr}${inputStr}`);
    });
  }

  return box('Tool Feed (live)', content, width);
}

function renderStatusBar() {
  const logFile = cc('gray', `log: ${LOG_FILE}`);
  const err = state.error ? cc('bRed', ` ⚠ ${state.error}`) : cc('bGreen', ' ● connected');
  const quit = cc('dim', ' [q/Ctrl+C] quit  [c] clear history');
  ansi.writeln(cc('gray', hline('━')));
  ansi.writeln(`${err}  ${logFile}${quit}`);
}

function render() {
  const output = [];
  ansi.clear();
  ansi.home();

  renderHeader();

  // Layout: agents panel (top), tool feed (bottom)
  const agentLines = Math.min(Array.from(state.agents.size) + 6, Math.floor(termHeight * 0.35));
  const feedLines = termHeight - agentLines - 6;

  const agentPanel = renderAgentsPanel(termWidth);
  agentPanel.forEach(l => ansi.writeln(l));

  const feedPanel = renderToolFeed(termWidth, Math.max(5, feedLines - 2));
  feedPanel.forEach(l => ansi.writeln(l));

  renderStatusBar();
}

// ─── Input handling ──────────────────────────────────────────────────────────
function setupInput() {
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);

  process.stdin.on('keypress', (str, key) => {
    if (!key) return;
    if ((key.ctrl && key.name === 'c') || str === 'q') {
      cleanup();
      process.exit(0);
    }
    if (str === 'c') {
      state.toolHistory.length = 0;
      state.logBuffer.length = 0;
    }
  });
}

function cleanup() {
  ansi.showCursor();
  ansi.clear();
  ansi.home();
  console.log('Dashboard closed.');
}

// ─── Boot ────────────────────────────────────────────────────────────────────
console.log(`Starting Claude Code Dashboard...`);
console.log(`Watching: ${LOG_FILE}`);
console.log(`Press Ctrl+C or q to quit.\n`);

setTimeout(() => {
  ansi.hideCursor();
  setupInput();

  // Initial read of existing file
  if (fs.existsSync(LOG_FILE)) {
    const content = fs.readFileSync(LOG_FILE, 'utf8');
    content.split('\n').forEach(processEvent);
    state.lastFileSize = fs.statSync(LOG_FILE).size;
  }

  // Poll for new data + re-render
  setInterval(() => {
    readNewLines();
    render();
  }, REFRESH_MS);

  render();
}, 500);

process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
