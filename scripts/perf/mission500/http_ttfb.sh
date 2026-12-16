#!/bin/bash
# Mission 500: real HTTP time to first byte (includes PHP / Laravel boot, which the in-process
# benchmark does not). Prints, per path: HTTP status and size of one call, then the first (cold)
# call and warm p50 / p95 / min / max / avg in ms. The X-Phase-* headers of one call split the
# server time into boot / app / db (PhaseTimings middleware).
#
# usage: TOKEN=<api token> scripts/perf/mission500/http_ttfb.sh <base_url> <runs> <path>...
#   e.g. TOKEN=123|abc scripts/perf/mission500/http_ttfb.sh https://staging.example.com 20 \
#          "/api/vendors?page=1&per_page=10" "/api/products?page=1&per_page=10"
base=$1; n=$2; shift 2
: "${TOKEN:?set TOKEN to an API token of a test user}"
for p in "$@"; do
  ts=()
  for i in $(seq 1 "$n"); do
    ts+=("$(curl -s -o /dev/null -w "%{time_starttransfer}" -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" -H "Accept-Encoding: gzip" "$base$p")")
  done
  st=$(curl -s -o /dev/null -w "%{http_code} %{size_download}B" -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" -H "Accept-Encoding: gzip" "$base$p")
  phase=$(curl -s -D - -o /dev/null -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" "$base$p" | tr -d '\r' | grep -i '^x-phase-' | sed 's/^x-phase-//I' | tr '\n' ' ')
  printf "%s\n" "${ts[@]:1}" | sort -n | awk -v p="$p" -v c="${ts[0]}" -v st="$st" '{a[NR]=$1*1000; s+=$1*1000} END {i95=int(NR*0.95+0.999); printf "%-52s %-14s cold=%5.0f p50=%5.0f p95=%5.0f min=%5.0f max=%5.0f avg=%5.0f\n", substr(p,1,52), st, c*1000, a[int((NR+1)/2)], a[i95], a[1], a[NR], s/NR}'
  [ -n "$phase" ] && echo "    phases: $phase"
done
