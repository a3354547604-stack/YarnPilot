#!/usr/bin/env bash
set -euo pipefail
mkdir -p /tmp/logs
if [[ ! -e "$HADOOP_CONF_DIR/.ready" ]]; then
  mkdir -p "$HADOOP_CONF_DIR"
  cp -r "$HADOOP_HOME/etc/hadoop/." "$HADOOP_CONF_DIR/"
  cp /lab/*-site.xml "$HADOOP_CONF_DIR/"
  touch "$HADOOP_CONF_DIR/.ready"
fi
start() {
  if ! "$1" --daemon status "$2" >/dev/null 2>&1; then
    "$1" --daemon start "$2"
  fi
}
if [[ $1 == master ]]; then
  if [[ ! -d /tmp/yp-hdfs/name ]]; then
    hdfs namenode -format -nonInteractive > /tmp/logs/format.log 2>&1
  fi
  start hdfs namenode
  start yarn resourcemanager
else
  start hdfs datanode
  start yarn nodemanager
fi
