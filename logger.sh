#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Claude Code Event Logger Hook
# Schreibt alle Hook-Events als JSONL nach /tmp/claude-events.jsonl
#
# Installation: Dieses Skript in ~/.claude/hooks/logger.sh kopieren
# und chmod +x setzen.
# ─────────────────────────────────────────────────────────────────────────────

LOG_FILE="${CLAUDE_DASHBOARD_LOG:-/tmp/claude-events.jsonl}"
EVENT_TYPE="${1:-unknown}"

# JSON aus stdin lesen
INPUT=$(cat)

# Hilfsfunktion: JSON-String escapen
json_escape() {
  printf '%s' "$1" | python3 -c 'import sys, json; print(json.dumps(sys.stdin.read()))' 2>/dev/null || echo '""'
}

# Basis-Felder aus Hook-Input extrahieren (via python3 für robustes JSON-Parsing)
extract() {
  echo "$INPUT" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    print(d.get('$1', ''))
except:
    print('')
" 2>/dev/null
}

TOOL_NAME=$(extract tool_name)
SESSION_ID=$(extract session_id)
AGENT_NAME=$(extract subagent_name)
TOOL_INPUT=$(echo "$INPUT" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    inp = d.get('tool_input', {})
    # Kurze Darstellung des Inputs
    if isinstance(inp, dict):
        # Wichtigste Felder
        for key in ['command', 'file_path', 'path', 'query', 'url', 'pattern']:
            if key in inp:
                val = str(inp[key])[:80]
                print(json.dumps(val))
                sys.exit(0)
        print(json.dumps(str(inp)[:80]))
    else:
        print(json.dumps(str(inp)[:80]))
except:
    print('null')
" 2>/dev/null)

TS=$(date -u +%s%3N)

# Agent-Name bestimmen
# Bei Subagent-Events kommt der Name aus dem Payload
# Bei normalen Tool-Events: "main" (es sei denn, wir erkennen Subagent-Kontext)
if [ -n "$AGENT_NAME" ]; then
  AGENT="$AGENT_NAME"
elif [ -n "$SESSION_ID" ]; then
  # Wir nutzen die letzten 8 Zeichen der Session-ID als Identifier
  AGENT="${SESSION_ID: -8}"
else
  AGENT="main"
fi

# Event-Typ mappen
case "$EVENT_TYPE" in
  "session_start")
    EVENT_JSON="{\"event\":\"session_start\",\"ts\":$TS,\"agent\":\"main\",\"session\":$(json_escape "$SESSION_ID")}"
    ;;
  "session_end")
    EVENT_JSON="{\"event\":\"session_end\",\"ts\":$TS,\"agent\":\"main\"}"
    ;;
  "subagent_start")
    EVENT_JSON="{\"event\":\"subagent_start\",\"ts\":$TS,\"agent\":$(json_escape "$AGENT"),\"session\":$(json_escape "$SESSION_ID")}"
    ;;
  "subagent_stop")
    EVENT_JSON="{\"event\":\"subagent_stop\",\"ts\":$TS,\"agent\":$(json_escape "$AGENT")}"
    ;;
  "tool_start")
    EVENT_JSON="{\"event\":\"tool_start\",\"ts\":$TS,\"agent\":$(json_escape "$AGENT"),\"tool\":$(json_escape "$TOOL_NAME"),\"input\":$TOOL_INPUT}"
    ;;
  "tool_end")
    # Dauer aus Input extrahieren wenn verfügbar
    DURATION=$(echo "$INPUT" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    print(d.get('duration_ms', 'null'))
except:
    print('null')
" 2>/dev/null)
    STATUS=$(echo "$INPUT" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    r = d.get('tool_response', {})
    if isinstance(r, dict) and r.get('exit_code', 0) != 0:
        print('error')
    else:
        print('done')
except:
    print('done')
" 2>/dev/null)
    EVENT_JSON="{\"event\":\"tool_end\",\"ts\":$TS,\"agent\":$(json_escape "$AGENT"),\"tool\":$(json_escape "$TOOL_NAME"),\"status\":\"$STATUS\",\"duration\":$DURATION}"
    ;;
  *)
    # Unbekanntes Event ignorieren (oder loggen wenn DEBUG)
    if [ "${CLAUDE_DASHBOARD_DEBUG:-0}" = "1" ]; then
      EVENT_JSON="{\"event\":\"unknown\",\"ts\":$TS,\"type\":$(json_escape "$EVENT_TYPE"),\"raw\":$(json_escape "${INPUT:0:200}")}"
    else
      exit 0
    fi
    ;;
esac

# Atomar in Logfile schreiben
echo "$EVENT_JSON" >> "$LOG_FILE"

# Immer exit 0 — Hook darf nie blockieren
exit 0
