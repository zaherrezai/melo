#!/bin/sh
# Builds Melo-Windows.zip: the built app + a double-click launcher that serves it on http://localhost
# (the microphone needs https or localhost). Run after `npm run build`.
set -e
cd "$(dirname "$0")/.."
rm -rf /tmp/Melo-Windows && mkdir -p /tmp/Melo-Windows
cp windows/Start-Melo.bat windows/melo-server.ps1 windows/README.txt /tmp/Melo-Windows/
cp -r dist /tmp/Melo-Windows/app
rm -f /tmp/Melo-Windows.zip
(cd /tmp && zip -qr Melo-Windows.zip Melo-Windows)
echo /tmp/Melo-Windows.zip
