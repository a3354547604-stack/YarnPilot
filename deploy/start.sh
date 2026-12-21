#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose version >/dev/null
docker load -i yarnpilot.tar
docker compose up -d --wait
echo "YarnPilot: http://$(docker compose port yarnpilot 8080)/"
