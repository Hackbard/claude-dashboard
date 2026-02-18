#!/usr/bin/env node
/**
 * Simulates Claude Code events for dashboard testing
 * Usage: node simulate.js [--log /tmp/claude-events.jsonl]
 */

const fs = require('fs');

const LOG_FILE = (() => {
  const idx = process.argv.indexOf('--log');
  return idx !== -1 ? process.argv[idx + 1] : '/tmp/claude-events.jsonl';
})();

// Clear log
fs.writeFileSync(LOG_FILE, '');
console.log(`Simulating events → ${LOG_FILE}`);

const agents = ['main', 'explore-abc123', 'plan-def456'];
let t = Date.now() - 5000;

function write(obj) {
  fs.appendFileSync(LOG_FILE, JSON.stringify(obj) + '\n');
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function run() {
  // Session start
  write({ event: 'session_start', ts: t, agent: 'main' });
  t += 100;

  // Main agent tools
  write({ event: 'tool_start', ts: t, agent: 'main', tool: 'Read', input: '/Users/benjamin/project/src/app.php' });
  t += 300;
  write({ event: 'tool_end', ts: t, agent: 'main', tool: 'Read', status: 'done', duration: 300 });
  t += 50;

  write({ event: 'tool_start', ts: t, agent: 'main', tool: 'Bash', input: 'git status' });
  t += 150;
  write({ event: 'tool_end', ts: t, agent: 'main', tool: 'Bash', status: 'done', duration: 150 });
  t += 50;

  await sleep(500);

  // Subagent spawns
  write({ event: 'subagent_start', ts: t, agent: 'explore-abc123' });
  t += 100;
  write({ event: 'tool_start', ts: t, agent: 'explore-abc123', tool: 'Glob', input: '**/*.php' });
  t += 200;

  write({ event: 'subagent_start', ts: t, agent: 'plan-def456' });
  t += 100;
  write({ event: 'tool_start', ts: t, agent: 'plan-def456', tool: 'Grep', input: 'class.*Controller' });

  await sleep(800);

  write({ event: 'tool_end', ts: t, agent: 'explore-abc123', tool: 'Glob', status: 'done', duration: 1100 });
  t += 50;
  write({ event: 'tool_start', ts: t, agent: 'explore-abc123', tool: 'Read', input: '/src/Http/Controllers/UserController.php' });

  await sleep(400);
  write({ event: 'tool_end', ts: t, agent: 'plan-def456', tool: 'Grep', status: 'done', duration: 900 });
  t += 50;
  write({ event: 'subagent_stop', ts: t, agent: 'plan-def456' });

  await sleep(600);
  write({ event: 'tool_end', ts: t, agent: 'explore-abc123', tool: 'Read', status: 'done', duration: 600 });
  t += 50;
  write({ event: 'subagent_stop', ts: t, agent: 'explore-abc123' });

  // MCP tool usage
  await sleep(500);
  write({ event: 'tool_start', ts: t, agent: 'main', tool: 'mcp__atlassian__search', input: 'bug fixes sprint 42' });
  t += 800;

  await sleep(1000);
  write({ event: 'tool_end', ts: t, agent: 'main', tool: 'mcp__atlassian__search', status: 'done', duration: 1200 });

  // Continue with live-like events
  let step = 0;
  const tools = ['Read', 'Write', 'Bash', 'Grep', 'mcp__miro__create_sticky', 'TodoWrite'];
  const liveAgents = ['main'];

  setInterval(() => {
    step++;
    t = Date.now();
    const agent = liveAgents[Math.floor(Math.random() * liveAgents.length)];
    const tool = tools[Math.floor(Math.random() * tools.length)];
    write({ event: 'tool_start', ts: t, agent, tool, input: `live-input-${step}` });
    setTimeout(() => {
      write({ event: 'tool_end', ts: Date.now(), agent, tool, status: 'done', duration: Math.floor(Math.random() * 2000) + 100 });
    }, Math.floor(Math.random() * 1500) + 200);
  }, 2000);

  console.log('Simulation running (Ctrl+C to stop)...');
}

run().catch(console.error);
