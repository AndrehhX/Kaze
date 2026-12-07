#!/bin/bash
# Comprueba si Cloudflare deja pasar /app-version.json según el User-Agent.
U="https://www.orunei.sbs/app-version.json"
for ua in "curl/8.5.0" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" "PanBot/1.0 (+https://orunei.sbs)"; do
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 -A "$ua" "$U")
  mit=$(curl -sI -m 15 -A "$ua" "$U" | grep -i '^cf-mitigated' | tr -d '\r')
  echo "UA=${ua:0:40} -> $code $mit"
done
