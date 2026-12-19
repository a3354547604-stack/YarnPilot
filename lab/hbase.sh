#!/usr/bin/env bash
# Optional standalone HBase for the private lab. Data survives stop/start.
set -euo pipefail
prefix=${LAB_NAME:-yp-lab}
[[ $prefix =~ ^[a-z][a-z0-9-]*$ ]] || exit 2
name=$prefix-hbase
port=${HBASE_PORT:-18080}
image=${HADOOP_IMAGE:-hadoop336:1.0}
owned() {
  [[ $(docker inspect -f '{{index .Config.Labels "dev.yarnpilot.hbase"}}' "$name") == "$prefix" ]] ||
    { echo "Not a YarnPilot HBase container" >&2; exit 1; }
}
case ${1:-up} in
  stop)
    owned
    if [[ $(docker inspect -f '{{.State.Running}}' "$name") == true ]]; then
      docker exec "$name" bash -c 'cd /tmp/hbase; bin/hbase-daemon.sh stop rest; bin/hbase-daemon.sh stop master'
      docker stop "$name"
    fi
    exit ;;
  shell)
    owned
    exec docker exec -i "$name" /tmp/hbase/bin/hbase shell -n ;;
  up) ;;
  *) echo "Usage: bash lab/hbase.sh up [archive] | stop | shell" >&2; exit 2 ;;
esac
if docker container inspect "$name" >/dev/null 2>&1; then
  owned
  docker start "$name" >/dev/null
else
  [[ -f ${2:-} ]] || { echo 'Supply hbase-2.5.16-hadoop3-bin.tar.gz on first start.' >&2; exit 2; }
  docker run -d --name "$name" --hostname "$name" --label "dev.yarnpilot.hbase=$prefix" \
    --user nobody --cap-drop ALL --security-opt no-new-privileges --init \
    -p "127.0.0.1:$port:8080" -e HOME=/tmp -e HBASE_DISABLE_HADOOP_CLASSPATH_LOOKUP=true \
    -e HBASE_LOG_DIR=/tmp/hbase-logs -e HBASE_HEAPSIZE=448m -e HBASE_PID_DIR=/tmp \
    "$image" sleep infinity
fi
if ! docker exec "$name" test -f /tmp/hbase/.ready; then
  archive=${2:?Supply the HBase distribution archive}
  sha=d7ffcbcd8c8905f0f72af0d8c5e63ccc5221fd4cda3183a79ffe19fe89245d8d8a2d3c7074ab58877a9c13dd4a9fbc3dc2ec56c7ea305082eabb02b3a7d1932f
  printf '%s  %s\n' "$sha" "$archive" | sha512sum -c -
  docker exec -i "$name" bash -ec 'mkdir -p /tmp/hbase; tar -xzf - --strip-components=1 -C /tmp/hbase; touch /tmp/hbase/.ready' < "$archive"
fi
docker exec -i "$name" bash -es <<'BOOT'
cd /tmp/hbase
cat > conf/hbase-site.xml <<'XML'
<configuration>
 <property><name>hbase.cluster.distributed</name><value>false</value></property>
 <property><name>hbase.rootdir</name><value>file:///tmp/yp-hbase/data</value></property>
 <property><name>hbase.zookeeper.property.dataDir</name><value>/tmp/yp-hbase/zk</value></property>
 <property><name>hbase.unsafe.stream.capability.enforce</name><value>false</value></property>
 <property><name>hbase.rest.port</name><value>8080</value></property>
 <property><name>hbase.rest.threads.max</name><value>32</value></property>
</configuration>
XML
for role in master rest; do
  pid=/tmp/hbase-${HBASE_IDENT_STRING:-${USER:-}}-$role.pid
  if ! [[ -s $pid ]] || ! kill -0 "$(cat "$pid")" 2>/dev/null; then
    bin/hbase-daemon.sh start "$role"
  fi
done
BOOT
for attempt in {1..45}; do
  if docker exec "$name" curl -sf --max-time 2 -H 'Accept: application/json' http://127.0.0.1:8080/ >/dev/null; then
    docker port "$name" 8080
    exit 0
  fi
  sleep 1
done
echo 'HBase not ready. Inspect /tmp/hbase-logs in the lab container.' >&2
exit 1
