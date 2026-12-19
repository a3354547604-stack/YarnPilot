dir="$HOME/.yarnpilot-client/runs/$run"
[[ -r "$dir/state" ]] || fail NO_RECEIPT
cd "$dir"
if [[ "$cancel" == yes ]]; then touch stop; fi
read -r phase stamp < state
if [[ "$phase" != DONE && "$phase" != FAILED && "$phase" != STOPPED ]] && [[ -f pid ]]; then
  if ! kill -0 "$(cat pid)" 2>/dev/null; then phase=UNKNOWN; fi
fi
echo "$phase $stamp"
tail -c 12288 client.log | base64 -w0
echo
if [[ "$phase" == DONE ]]; then
  [[ -f result && $(wc -c < result) -le 1048576 ]] || fail OUTPUT_SIZE
  base64 -w0 result
fi
echo
