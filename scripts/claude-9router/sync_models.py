#!/usr/bin/env python3
"""Rebuild the Claude Code /model picker lineup from the 9Router gateway."""
import json, pathlib, sys, urllib.request

SETTINGS = pathlib.Path.home() / ".claude" / "settings.json"

def main() -> int:
    d = json.loads(SETTINGS.read_text())
    env = d.get("env", {})
    base = (env.get("ANTHROPIC_BASE_URL") or sys.exit("ANTHROPIC_BASE_URL is not set in settings.json")).rstrip("/")
    token = env.get("ANTHROPIC_AUTH_TOKEN") or env.get("ANTHROPIC_API_KEY") or ""
    req = urllib.request.Request(
        f"{base}/models?limit=1000",
        headers={"Authorization": f"Bearer {token}", "anthropic-version": "2023-06-01"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        payload = json.load(r)
    ids = sorted({m["id"] for m in payload.get("data", []) if m.get("id")})
    d["modelPicker"] = {
        "replaceBuiltInOptions": True,
        "options": [{"model": i, "label": i} for i in ids],
    }
    SETTINGS.write_text(json.dumps(d, indent=2) + "\n")
    print(f"modelPicker lineup rebuilt: {len(ids)} models from {base}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
