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
folder=$root/runs/$run
input=$root/inputs/$dataset
hadoop jar "$checker" WorkspaceIO "$root" "$fs" "$actor" validate "$dataset" "$digest" "$run"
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
  --hivevar input="$input" --hivevar stage="$folder/stage" --hivevar output="$folder/output" -f daily.sql
  hdfs dfs -cat "$folder/output/0*" > result.tmp
else
  hadoop jar "$job" PilotJob "$template" "$input/data" "$folder/output" "$queue" "$run"
  hdfs dfs -cat "$folder/output/part-r-*" > result.tmp
fi
mv result.tmp result
