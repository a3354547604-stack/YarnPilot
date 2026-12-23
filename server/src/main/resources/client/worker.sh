set -euo pipefail
umask 077
status() { echo "$1 $(date +%s%3N)" > next; mv next state; }
finish() {
  if [[ $1 == 0 ]]; then status DONE
  elif [[ -f stop ]]; then status STOPPED
  else status FAILED; fi
}
trap 'finish $?' EXIT
status STARTED
[[ ! -f stop ]] || exit 3
folder=$root/.temp/executions/$run-work
input=$root/$copy
destination=$root/$output
read -ra audit_args <<< "$checks"
audit() {
  hadoop jar "$checker" WorkspaceIO "$root" "$fs" "$actor" "$checkMode" "${audit_args[@]}" || {
    echo YP_INPUT_UNVERIFIED >&2
    exit 4
  }
}
audit
[[ ! -f stop ]] || exit 3
status SUBMITTED
if [[ "$template" == daily ]]; then
export HADOOP_HEAPSIZE=512
hive --hiveconf hive.metastore.schema.verification=false \
  --hiveconf datanucleus.schema.autoCreateAll=true \
  --hiveconf "javax.jdo.option.ConnectionURL=jdbc:derby:;databaseName=$PWD/meta;create=true" \
  --hiveconf "hive.metastore.warehouse.dir=$folder/warehouse" \
  --hiveconf "hive.exec.scratchdir=$folder/scratch" \
  --hiveconf "hive.exec.local.scratchdir=$PWD/scratch" \
  --hiveconf "hive.querylog.location=$PWD/query" \
  --hiveconf "hive.log.dir=$PWD" \
  --hiveconf "mapreduce.job.queuename=$queue" \
  --hiveconf "mapreduce.job.tags=yp-$run" \
  --hiveconf "mapreduce.job.name=yp-$run" \
  --hivevar input="$(dirname "$input")" --hivevar stage="$folder/stage" --hivevar output="$destination" -f daily.sql
  hdfs dfs -cat "$destination/0*" > result.tmp
else
  hadoop jar "$job" PilotJob "$template" "$input" "$destination" "$queue" "$run"
  hdfs dfs -cat "$destination/part-r-*" > result.tmp
fi
audit
mv result.tmp result
