#!/bin/bash
# Run from the repository root with bash apple/prepare-samples.sh OUTPUT_DIRECTORY.
set -euo pipefail
[[ $# == 1 && -n "$1" ]] || { echo "Usage: $0 OUTPUT_DIRECTORY" >&2; exit 2; }
src=web/examples/rig-voorbeeld-op-je-foto-v1.mp4
digest=1f3a3ed5934ef4b91cf1f1aa912bd1ed4a58ab49d483f6f71e9bf7f56a3b452b
printf '%s  %s\n' "$digest" "$src" | shasum -a 256 -c -
mkdir -p -- "$1"
dest=$(cd -- "$1" && pwd -P)
photo="$dest/Portret.jpg"
clip="$dest/Beweging.mp4"
for path in "$photo" "$clip"; do
    [[ ! -e "$path" && ! -L "$path" ]] || { echo "Already exists: $path" >&2; exit 1; }
done
input=(ffmpeg -nostdin -n -v error -protocol_whitelist file -i "$src" -map 0:v:0 -an)
"${input[@]}" -vf 'crop=114:204:16:16,scale=456:816:flags=lanczos' \
    -frames:v 1 -q:v 2 -update 1 "$photo"
"${input[@]}" -vf 'crop=114:204:144:16,scale=456:816:flags=lanczos' \
    -c:v libx264 -preset fast -crf 18 -threads 12 -movflags +faststart "$clip"
