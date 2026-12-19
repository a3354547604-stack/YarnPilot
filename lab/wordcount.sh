#!/usr/bin/env bash
set -euo pipefail
case ${1:-job} in
  job) words=$'blue blue\nred blue\n'; expected=$'blue\t3\nred\t1' ;;
  baseline) words=$'blue blue\ngreen\n'; expected=$'blue\t2\ngreen\t1' ;;
  *) exit 2 ;;
esac
dir="/user/$(id -un)/yp-$(date +%s)-$$"
echo "HDFS $dir"
hdfs dfs -mkdir -p "$dir/input"
printf '%s' "$words" | hdfs dfs -put - "$dir/input/words"
log=$(mktemp /tmp/logs/wordcount-XXXXXXXX.log)
echo "Client log $log"
hadoop jar "$HADOOP_HOME"/share/hadoop/mapreduce/hadoop-mapreduce-examples-*.jar wordcount "$dir/input" "$dir/output" 2>&1 | tee "$log"
actual=$(hdfs dfs -cat "$dir/output/part-r-*")
printf '%s\n' "$actual"
[[ $actual == "$expected" ]]
