set -euo pipefail
umask 077
fail() { echo "YP_ERROR $1" >&2; exit 1; }
if [[ -f "$HOME/.yarnpilot-env" ]]; then source "$HOME/.yarnpilot-env"; fi
[[ $(id -u) != 0 ]] || fail BAD_USER
export LC_ALL=C.UTF-8 YP_CLUSTER_ID="$cluster"
info=$(curl -fsS --max-time 6 --noproxy '*' -H 'Accept: application/json' "$manager/ws/v1/cluster/info") || fail CLIENT_MANAGER
actual=$(sed -nE 's/.*"id"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' <<< "$info")
[[ "$cluster" == "$actual" ]] || fail SOURCE_CHANGED
