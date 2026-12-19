#!/usr/bin/env bash
set -euo pipefail
dir="/user/$(id -un)/yp-$(date +%s)-$$"
echo "HDFS $dir"
hdfs dfs -mkdir -p "$dir/input"
printf 'blue blue\nred blue\n' | hdfs dfs -put - "$dir/input/words"
hadoop jar "$HADOOP_HOME"/share/hadoop/mapreduce/hadoop-mapreduce-examples-*.jar wordcount "$dir/input" "$dir/output"
actual=$(hdfs dfs -cat "$dir/output/part-r-*")
printf '%s\n' "$actual"
[[ $actual == $'blue\t3\nred\t1' ]]
