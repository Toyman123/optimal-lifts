#!/bin/bash
# Double-click this, then plug in your iPhone.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")" && npm run phone
echo; read -rp "Press Return to close."
