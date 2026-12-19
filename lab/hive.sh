#!/usr/bin/env bash
set -euo pipefail
name=${LAB_NAME:-yp-lab}-client
[[ $(docker inspect -f '{{index .Config.Labels "dev.yarnpilot.lab"}}' "$name") == "${LAB_NAME:-yp-lab}" ]]
echo "0c9b6a6359a7341b6029cc9347435ee7b379f93846f779d710b13f795b54bb16  $1" | sha256sum -c -
docker exec -i "$name" bash -ec '
 if ! test -f /opt/hive/.yp-installed; then
   mkdir -p /opt/hive
   tar -xzf - -C /opt/hive --strip-components=1
   for f in /opt/hive/lib/guava-*.jar; do mv "$f" "$f.disabled"; done
   cp "$HADOOP_HOME"/share/hadoop/common/lib/guava-*.jar /opt/hive/lib/
   touch /opt/hive/.yp-installed
 else cat >/dev/null; fi
' < "$1"
docker exec -u pilot -e HOME=/home/pilot "$name" bash -ec 'source ~/.yarnpilot-env; hive --version'
