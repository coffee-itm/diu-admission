#!/usr/bin/env bash
# Rebuild this machine's Claude Code setup for the 9Router gateway: user-level settings,
# the /model picker lineup, and the model-picker plugin. Idempotent; run once per machine.
#
# Token: uses $ANTHROPIC_AUTH_TOKEN if set, else the value already in ~/.claude/settings.json.
# modelPicker is user-scoped by design, so this cannot live in the repo's .claude/settings.json.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO/scripts/claude-9router"
PLUGIN="$HOME/.claude/9router-models"
SETTINGS="$HOME/.claude/settings.json"
BASE_URL="${ANTHROPIC_BASE_URL:-https://ajtyip.tail30b0cf.ts.net/v1}"
DEFAULT_MODEL="${DEFAULT_MODEL:-tokenharbor/deepseek-v4.1-flash:free}"

command -v python3 >/dev/null || { echo "python3 required" >&2; exit 1; }
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"

mkdir -p "$PLUGIN"
cp -R "$SRC/." "$PLUGIN/"
chmod 755 "$PLUGIN/sync_models.py"

python3 - "$SETTINGS" "$BASE_URL" "$DEFAULT_MODEL" "${ANTHROPIC_AUTH_TOKEN:-}" <<'PY'
import json, pathlib, sys
settings, base, model, token = sys.argv[1:5]
p = pathlib.Path(settings)
d = json.loads(p.read_text() or "{}")
env = d.setdefault("env", {})
if token:
    env["ANTHROPIC_AUTH_TOKEN"] = token
if not env.get("ANTHROPIC_AUTH_TOKEN"):
    sys.exit("no ANTHROPIC_AUTH_TOKEN in env or settings.json")
env["ANTHROPIC_BASE_URL"] = base
for alias in ("OPUS", "SONNET", "HAIKU"):
    env[f"ANTHROPIC_DEFAULT_{alias}_MODEL"] = model
d["model"] = model
p.write_text(json.dumps(d, indent=2) + "\n")
print("settings.json: env + model written")
PY

python3 - "$REPO" <<'PY'
import json, pathlib, sys
p = pathlib.Path.home() / ".claude.json"
d = json.loads(p.read_text() or "{}") if p.exists() else {}
d.setdefault("projects", {}).setdefault(sys.argv[1], {})["hasTrustDialogAccepted"] = True
p.write_text(json.dumps(d, indent=2) + "\n")
print("trusted project dir:", sys.argv[1])
PY

claude plugin marketplace add "$PLUGIN" 2>&1 | tail -1 || true
claude plugin install model-picker@9router-models 2>&1 | tail -1 || true
python3 "$PLUGIN/sync_models.py"
echo "done: restart claude, then /model lists every gateway model (refresh with /sync)"
