set -euo pipefail
umask 077
status() { echo "$1 $(date +%s%3N)" > next; mv next state; }
# Durations only. Never subtract a client timestamp from a server timestamp.
mark() { stamp=$(date +%s%3N) || stamp=""; }
measure() {
  local end
  end=$(date +%s%3N) || return 0
  if [[ $stamp =~ ^[0-9]{13}$ && $end =~ ^[0-9]{13}$ && $end -ge $stamp ]]; then
    printf '%s=%s\n' "$1" "$((end-stamp))" >> timing || true
  fi
}
verify_on_exit=no
finish() {
  # A failing Hadoop command or a killed application skips the normal post-check.
  if [[ $verify_on_exit == yes ]]; then mark; audit || true; measure post; fi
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
  if ! hadoop jar "$checker" WorkspaceIO "$root" "$fs" "$actor" "$checkMode" "${audit_args[@]}" 2>audit.log; then
    cat audit.log >&2
    if grep -Eq '^YP_ERROR (INPUT_CHANGED|INPUT_MISSING|BAD_ROOT|FILE_BUSY)$' audit.log; then
      echo YP_INPUT_UNVERIFIED >&2
    else
      echo YP_AUDIT_UNAVAILABLE >&2
    fi
    return 4
  fi
}
mark
audit
measure pre
[[ ! -f stop ]] || exit 3
verify_on_exit=yes
status SUBMITTED
mark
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
  measure engine
  mark
  hdfs dfs -cat "$destination/0*" > result.tmp
else
  hadoop jar "$job" PilotJob "$template" "$input" "$destination" "$queue" "$run"
  measure engine
  mark
  hdfs dfs -cat "$destination/part-r-*" > result.tmp
fi
measure read
verify_on_exit=no
mark
audit
measure post
mv result.tmp result
