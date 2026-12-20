#!/usr/bin/env bash
# Private WSL/Docker lab only. Keep the standalone gateway and its data separate.
set -euo pipefail
lab=${LAB_NAME:-yp-lab}
port=${HBASE_DIST_PORT:-18480}
[[ $lab =~ ^[a-z][a-z0-9-]{0,40}$ && $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 ]] || exit 2
prefix=$lab-hbd
master=$prefix-master
nodes=("$master" "$prefix-rs1" "$prefix-rs2")
owned() {
  [[ $(docker inspect -f '{{index .Config.Labels "dev.yarnpilot.hbd"}}' "$1") == "$lab" ]] ||
    { echo "Unrelated container: $1" >&2; exit 1; }
}
daemon() {
  docker exec -e HBASE_ZOOKEEPER_OPTS=-Dzookeeper.admin.enableServer=false "$1" bash -ec '
    cd /tmp/hbase
    pid=/tmp/hbase-yp-$2.pid
    if [[ -s $pid ]] && kill -0 "$(cat "$pid")" 2>/dev/null; then
      [[ $1 == start ]] || bin/hbase-daemon.sh stop "$2"
    elif [[ $1 == start ]]; then
      bin/hbase-daemon.sh start "$2"
    fi' -- "$2" "$3"
}
case ${1:-up} in
  shell)
    owned "$master"
    exec docker exec -i "$master" /tmp/hbase/bin/hbase shell -n ;;
  stop)
    for n in "${nodes[@]}"; do owned "$n"; done
    running() { [[ $(docker inspect -f '{{.State.Running}}' "$1") == true ]]; }
    if running "$master"; then daemon "$master" stop rest; fi
    for n in "${nodes[@]:1}"; do
      if running "$n"; then daemon "$n" stop regionserver; fi
    done
    if running "$master"; then
      daemon "$master" stop master
      daemon "$master" stop zookeeper
    fi
    docker stop "${nodes[@]}"; exit ;;
  up) ;;
  *) echo "Usage: bash lab/hbase-distributed.sh up [archive] | stop | shell" >&2; exit 2 ;;
esac
[[ $(docker network inspect -f '{{index .Labels "dev.yarnpilot.lab"}}' "$lab") == "$lab" ]]
[[ $(docker inspect -f '{{index .Config.Labels "dev.yarnpilot.lab"}}' "$lab-master") == "$lab" ]]
docker exec "$lab-master" hdfs dfsadmin -safemode get | grep -F 'Safe mode is OFF'
archive=${2:-}
sha=d7ffcbcd8c8905f0f72af0d8c5e63ccc5221fd4cda3183a79ffe19fe89245d8d8a2d3c7074ab58877a9c13dd4a9fbc3dc2ec56c7ea305082eabb02b3a7d1932f
if [[ -n $archive ]]; then
  [[ -f $archive && $(sha512sum -- "$archive" | cut -d' ' -f1) == "$sha" ]] ||
    { echo "Expected the HBase 2.5.16 Hadoop 3 archive" >&2; exit 2; }
fi
for n in "${nodes[@]}"; do
  if docker container inspect "$n" >/dev/null 2>&1; then
    owned "$n"
    docker start "$n" >/dev/null
  else
    [[ -n $archive ]] || { echo 'Supply archive on first start.' >&2; exit 2; }
    opts=()
    if [[ $n == "$master" ]]; then opts+=(-p "127.0.0.1:$port:8080"); fi
    docker run -d --name "$n" --hostname "$n" --network "$lab" --label "dev.yarnpilot.hbd=$lab" \
      --init --user nobody --cap-drop ALL --security-opt no-new-privileges \
      -e HOME=/tmp -e HBASE_DISABLE_HADOOP_CLASSPATH_LOOKUP=true -e HBASE_IDENT_STRING=yp \
      -e HBASE_LOG_DIR=/tmp/hbase-logs -e HBASE_PID_DIR=/tmp -e HBASE_HEAPSIZE=256m \
      "${opts[@]}" "${HADOOP_IMAGE:-hadoop336:1.0}" sleep infinity
  fi
  if [[ $n == "$master" ]]; then
    docker port "$master" 8080 | grep -Fx "127.0.0.1:$port"
  fi
  if ! docker exec "$n" test -f /tmp/hbase/.ready; then
    [[ -n $archive ]] || { echo 'Missing HBase archive.' >&2; exit 2; }
    docker exec -i "$n" bash -ec 'mkdir -p /tmp/hbase; tar -xzf - -C /tmp/hbase --strip-components=1' < "$archive"
    docker exec -i "$n" bash -ec 'cd /tmp/hbase; cat > conf/hbase-site.xml; touch .ready' <<XML
<configuration>
  <property><name>hbase.cluster.distributed</name><value>true</value></property>
  <property><name>hbase.rootdir</name><value>hdfs://master:9000/$prefix</value></property>
  <property><name>dfs.replication</name><value>2</value></property>
  <property><name>hbase.zookeeper.quorum</name><value>$master</value></property>
  <property><name>hbase.zookeeper.property.dataDir</name><value>/tmp/yp-zk</value></property>
  <property><name>hbase.master.wait.on.regionservers.mintostart</name><value>2</value></property>
  <property><name>hbase.rest.threads.max</name><value>32</value></property>
  <property><name>hbase.regionserver.handler.count</name><value>8</value></property>
</configuration>
XML
  fi
done
daemon "$master" start zookeeper
daemon "$master" start master
for n in "${nodes[@]:1}"; do daemon "$n" start regionserver; done
daemon "$master" start rest
for attempt in {1..60}; do
  if status=$(docker exec "$master" curl -fs --max-time 4 -H 'Accept: application/json' http://127.0.0.1:8080/status/cluster) &&
    [[ $status == *"\"$prefix-rs1:"* || $status == *"\"$prefix-rs1.$lab:"* ]] &&
    [[ $status == *"\"$prefix-rs2:"* || $status == *"\"$prefix-rs2.$lab:"* ]] &&
    docker exec "$master" curl -fs --max-time 4 -H 'Accept: application/json' http://127.0.0.1:8080/ >/dev/null; then
    echo 'Both RegionServers registered. REST table listing is available.'
    exit 0
  fi
  sleep 2
done
echo 'Check /tmp/hbase-logs in the three lab containers.' >&2
exit 1
