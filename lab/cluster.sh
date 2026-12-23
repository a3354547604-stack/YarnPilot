#!/usr/bin/env bash
# Run in WSL with Docker Engine. Preserve the container filesystems across stops.
set -euo pipefail
cd "$(dirname "$0")"
image=${HADOOP_IMAGE:-hadoop336:1.0}
prefix=${LAB_NAME:-yp-lab}
port=${RM_PORT:-18088}
hdfs_port=${HDFS_PORT:-19870}
[[ $prefix =~ ^[a-z][a-z0-9-]*$ ]] || exit 2
label="dev.yarnpilot.lab=$prefix"
master=$prefix-master
nodes=("$master" "$prefix-worker1" "$prefix-worker2")
# Retain an existing third worker across restarts. Never remove a DataNode on scale-down.
if [[ ${LAB_WORKERS:-2} != 2 && ${LAB_WORKERS:-2} != 3 ]]; then
  echo "LAB_WORKERS must be 2 or 3" >&2; exit 2
fi
if [[ ${LAB_WORKERS:-2} == 3 ]] || docker container inspect "$prefix-worker3" >/dev/null 2>&1; then
  nodes+=("$prefix-worker3")
fi
workers=$(( ${#nodes[@]} - 1 ))

owned() {
  [[ $(docker inspect -f '{{index .Config.Labels "dev.yarnpilot.lab"}}' "$1") == "$prefix" ]] ||
    { echo "Unrelated container: $1" >&2; exit 1; }
}
case ${1:-up} in
  stop)
    for n in "${nodes[@]}"; do owned "$n"; done
    if docker container inspect "$prefix-client" >/dev/null 2>&1; then
      owned "$prefix-client"
      docker stop "$prefix-client"
    fi
    docker stop "${nodes[@]}"; exit ;;
  job|baseline)
    owned "$master"
    docker exec "$master" bash /lab/wordcount.sh "$1"; exit ;;
  up) ;;
  *) echo 'Usage: bash lab/cluster.sh [up|job|baseline|stop]' >&2; exit 2 ;;
esac
if docker network inspect "$prefix" >/dev/null 2>&1; then
  [[ $(docker network inspect -f '{{index .Labels "dev.yarnpilot.lab"}}' "$prefix") == "$prefix" ]] || exit 1
else
  docker network create --label "$label" "$prefix"
fi
for n in "${nodes[@]}"; do
  if docker container inspect "$n" >/dev/null 2>&1; then
    owned "$n"
    docker start "$n"
  else
    opts=()
    if [[ $n == "$master" ]]; then
      opts+=(--network-alias master -p "127.0.0.1:$port:8088" -p "127.0.0.1:$hdfs_port:9870")
    fi
    docker run -d --name "$n" --hostname "$n" --network "$prefix" --label "$label" \
      --user nobody --cap-drop ALL --security-opt no-new-privileges --init \
      --mount "type=bind,src=$PWD,dst=/lab,readonly" \
      -e HOME=/tmp -e HADOOP_CONF_DIR=/tmp/conf -e HADOOP_LOG_DIR=/tmp/logs \
      -e HADOOP_HEAPSIZE_MAX=320 \
      "${opts[@]}" "$image" sleep infinity
  fi
  docker exec "$n" bash /lab/daemons.sh "${n#"$prefix"-}"
done
docker port "$master" 8088
for attempt in {1..60}; do
  if docker exec "$master" curl -sf -H 'Accept: application/json' http://master:8088/ws/v1/cluster/metrics |
        grep -Eq '"activeNodes"[ ]*:[ ]*'"$workers"'([,}])'; then
    docker exec "$master" hdfs dfsadmin -report | grep -E 'Live datanodes|Hostname'
    docker exec "$master" yarn node -list
    exit 0
  fi
  sleep 2
done
echo 'Check /tmp/logs in the lab containers.' >&2
exit 1
