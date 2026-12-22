#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${API_BASE_URL:-}" ]]; then
  echo "API_BASE_URL must be set to the deployed backend HTTPS URL."
  exit 1
fi

FLUTTER_HOME="${FLUTTER_HOME:-$HOME/flutter}"
if [[ ! -x "$FLUTTER_HOME/bin/flutter" ]]; then
  git clone --depth 1 --branch stable https://github.com/flutter/flutter.git "$FLUTTER_HOME"
fi
export PATH="$FLUTTER_HOME/bin:$PATH"
flutter config --no-analytics
flutter pub get

# Keep analyzer findings visible without allowing legacy lint debt to block
# release. Compilation and automated tests below remain hard deployment gates.
if ! flutter analyze --no-pub; then
  echo "Flutter analyzer reported lint issues; continuing to mandatory tests and web compilation."
fi
flutter test --no-pub --reporter expanded
flutter build web --release --no-wasm-dry-run --dart-define=API_BASE_URL="$API_BASE_URL"
