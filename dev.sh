#!/bin/bash
# Terra dev server — starts backend + mobile together

ROOT="$(cd "$(dirname "$0")" && pwd)"

echo "Starting Terra..."

# Backend
osascript -e "tell application \"Terminal\"
  do script \"cd '$ROOT/backend' && source .venv/bin/activate && uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload\"
end tell"

# Mobile
osascript -e "tell application \"Terminal\"
  do script \"cd '$ROOT/mobile' && npx expo start\"
end tell"

echo "Backend: http://localhost:8000"
echo "Mobile: Expo CLI (scan QR in the new terminal)"
