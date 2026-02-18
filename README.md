# Claude Code Agent Dashboard

Terminal TUI das Subagents, Tool-Calls und Session-Stats von Claude Code live anzeigt.

## Features

- **Aktive Agents** — zeigt welche Subagents gerade laufen, Status und aktuelles Tool
- **Live Tool-Feed** — Echtzeit-Stream aller Tool-Calls mit Dauer und Status
- **Token/Kosten-Tracking** — pro Agent (wenn vom Hook geliefert)
- **History** — letzte 200 Tool-Calls scrollbar
- **MCP-Tool Support** — MCP-Tools (`mcp__server__tool`) werden erkannt und farblich markiert

## Installation

### 1. Dashboard installieren

```bash
# Ins Home-Verzeichnis kopieren (oder beliebiger Ort)
mkdir -p ~/.claude-dashboard
cp dashboard.js ~/.claude-dashboard/
cp simulate.js ~/.claude-dashboard/

# Ausführbar machen
chmod +x ~/.claude-dashboard/dashboard.js
```

### 2. Hook-Logger installieren

```bash
mkdir -p ~/.claude/hooks
cp logger.sh ~/.claude/hooks/logger.sh
chmod +x ~/.claude/hooks/logger.sh
```

### 3. Hooks in Claude Code aktivieren

Die Hooks können auf zwei Wegen konfiguriert werden:

**Option A: Via `/hooks` in Claude Code**
Öffne Claude Code, tippe `/hooks` und füge für jedes Event den Befehl hinzu:
```
~/.claude/hooks/logger.sh <event_type>
```

**Option B: `~/.claude/settings.json` bearbeiten**
Den Inhalt von `hooks-config.json` in deine bestehende `~/.claude/settings.json` mergen:

```bash
# Backup
cp ~/.claude/settings.json ~/.claude/settings.json.bak

# Manuell mergen — hooks-config.json Inhalt in settings.json einfügen
```

> ⚠️ **Wichtig:** Wenn du bereits Hooks hast, den `"hooks"` Block mergen, nicht ersetzen!

### 4. Starten

**Terminal 1 — Dashboard:**
```bash
node ~/.claude-dashboard/dashboard.js
```

**Terminal 2 — Claude Code** (wie gewohnt):
```bash
claude
```

### 5. Testen (ohne Claude Code)

```bash
node ~/.claude-dashboard/simulate.js &
node ~/.claude-dashboard/dashboard.js
```

## Optionen

```bash
# Anderer Log-Pfad (muss mit CLAUDE_DASHBOARD_LOG im logger.sh übereinstimmen)
node dashboard.js --log /tmp/mein-log.jsonl

# Im logger.sh den Pfad anpassen:
export CLAUDE_DASHBOARD_LOG=/tmp/mein-log.jsonl
```

## Tastenkürzel

| Taste | Aktion |
|-------|--------|
| `q` / `Ctrl+C` | Beenden |
| `c` | Tool-History leeren |

## Hook-Konfiguration im Detail

Die Hooks erhalten JSON per stdin. Das Format das Claude Code sendet:

**PreToolUse:**
```json
{
  "tool_name": "Read",
  "tool_input": { "file_path": "/path/to/file" },
  "session_id": "abc123..."
}
```

**SubagentStart:**
```json
{
  "subagent_name": "explore-abc123",
  "session_id": "abc123..."
}
```

## Troubleshooting

**Dashboard zeigt nichts:**
- Prüfe ob `~/.claude/hooks/logger.sh` ausführbar ist
- Teste manuell: `echo '{"tool_name":"Read","tool_input":{}}' | ~/.claude/hooks/logger.sh tool_start`
- Prüfe ob `/tmp/claude-events.jsonl` erstellt wird

**Hooks werden nicht ausgelöst:**
- `claude --version` — mindestens v1.0.41 für SubagentStop
- In Claude Code `/hooks` prüfen ob die Hooks registriert sind

**Performance:**
- Hooks haben 5s Timeout — das logger.sh ist bewusst schnell gehalten
- Bei sehr vielen Tool-Calls: `MAX_TOOL_HISTORY` in dashboard.js reduzieren
