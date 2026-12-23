folder="$cache/runs/$run"
mkdir -p "$cache/runs"
mkdir "$folder" || fail ALREADY_STARTED
cd "$folder"
printf '%s' "$hql" | base64 -d > daily.sql
printf '%s' "$worker" | base64 -d > worker.sh
export root run fs actor copy checks checkMode output template queue checker job
echo "QUEUED $(date +%s%3N)" > state
nohup bash worker.sh > client.log 2>&1 < /dev/null &
echo "$!" > pid
echo OK
