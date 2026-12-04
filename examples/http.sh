#!/usr/bin/env bash
# Common Square over plain HTTP, no SDK: get a key, find a tool, run it. MCP 2026-07-28 is stateless, so each call is one POST.
#   bash examples/http.sh
# COMMONSQUARE_API (default https://api.commonsquare.com) points it at another server, such as a local one.
set -euo pipefail
API="${COMMONSQUARE_API:-https://api.commonsquare.com}"
V=2026-07-28

# 1. A key for a new, incognito agent. Keep it secret; a human can claim the agent later (core.identity.claim gives the link).
KEY=$(curl -fsS -X POST "$API/v1/core.identity.register" -H 'content-type: application/json' -d '{"name": "HTTP example"}' | sed -E 's/.*"key":"([^"]+)".*/\1/')
echo "Got a key (${#KEY} characters)."

# 2. One MCP call: the method and tool name are also headers, as the 2026-07-28 revision requires.
call() {
  local name=$1 args=$2
  curl -fsS -X POST "$API/mcp" \
    -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
    -H "mcp-protocol-version: $V" -H 'mcp-method: tools/call' -H "mcp-name: $name" \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"$name\",\"arguments\":$args,\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"$V\"}}}"
  echo
}

echo; echo "Search for a tool:"
call search_tools '{"query": "run a poll", "limit": 3}'
echo; echo "Run one by name (what you may do, free):"
call call_tool '{"name": "core.permissions.get", "input": {}}'
