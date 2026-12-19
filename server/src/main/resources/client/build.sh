cache="$HOME/.yarnpilot-client"
mkdir -p "$cache"
chmod 700 "$cache"
jarfile="$cache/$artifact.jar"
if [[ ! -s "$jarfile" ]]; then
  tmp=$(mktemp -d "$cache/build.XXXXXXXX")
  printf '%s' "$src" | base64 -d > "$tmp/$main.java"
  javac -encoding UTF-8 -cp "$(hadoop classpath --glob)" -d "$tmp" "$tmp/$main.java" || fail COMPILE_FAILED
  jar cf "$tmp/tool.jar" -C "$tmp" .
  mv "$tmp/tool.jar" "$jarfile"
  rm -f "$tmp"/*.class "$tmp/$main.java"
  rmdir "$tmp"
fi
