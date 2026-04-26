#!/usr/bin/env bash
# Notification hook — fires when Claude Code sends a notification
# Sends push notification via ntfy.sh to phone

NTFY_TOPIC="ahmetutku"

# Read notification JSON from stdin
INPUT=$(cat)

# Extract message — try jq first, fall back to grep
if command -v jq &>/dev/null; then
  MESSAGE=$(echo "$INPUT" | jq -r '.message // empty' 2>/dev/null)
fi
if [ -z "$MESSAGE" ]; then
  MESSAGE=$(echo "$INPUT" | grep -oE '"message":"[^"]*"' | sed 's/"message":"//;s/"//')
fi
if [ -z "$MESSAGE" ]; then
  MESSAGE="Claude Code needs your attention"
fi

# Truncate to 200 chars
MESSAGE_SAFE=$(echo "$MESSAGE" | head -c 200)

# Send push notification via ntfy.sh
curl -s -o /dev/null \
  -H "Title: Claude Code" \
  -H "Priority: high" \
  -H "Tags: robot" \
  -d "$MESSAGE_SAFE" \
  "https://ntfy.sh/$NTFY_TOPIC" &

echo "Notification sent: $MESSAGE_SAFE"
