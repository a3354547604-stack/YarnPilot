echo "user=$(id -un)"
echo "cluster=$actual"
echo "java=$(java -version 2>&1 | head -1)"
echo "hadoop=$(hadoop version 2>/dev/null | head -1)"
echo "fs=$(hdfs getconf -confKey fs.defaultFS 2>/dev/null)"
# Optional hints only. Older clients without these keys remain usable.
for key in yarn.app.mapreduce.am.resource.memory-mb yarn.app.mapreduce.am.resource.mb; do
  if mb=$(hdfs getconf -confKey "$key" 2>/dev/null); then
    [[ "$mb" =~ ^[1-9][0-9]*$ ]] && echo "mrAM=$mb"
    break
  fi
done
if step=$(hdfs getconf -confKey yarn.scheduler.minimum-allocation-mb 2>/dev/null); then
  [[ "$step" =~ ^[1-9][0-9]*$ ]] && echo "allocationStep=$step"
fi
for tool in javac jar hive yarn hdfs base64 nohup sha256sum; do
  if command -v "$tool" >/dev/null; then echo "$tool=yes"; fi
done
if [[ -w "$HOME" ]]; then echo "home=yes"; fi
if hdfs dfs -test -w "$root" && hdfs dfs -test -d "$root"; then echo "writable=yes"; fi
if hdfs dfs -test -r "$root"; then echo "readable=yes"; fi
exit 0
