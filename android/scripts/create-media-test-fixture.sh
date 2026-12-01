#!/bin/sh
set -eu
android_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
fixture="${1:-$android_root/app/build/generated/rigTestAssets/native-media-fixture.mp4}"
mkdir -p "$(dirname -- "$fixture")"
ffmpeg -hide_banner -loglevel error \
  -f lavfi -i "color=c=0x264337:s=720x1280:r=30:d=8.96,drawbox=x=0:y=0:w=360:h=640:color=red:t=fill,drawbox=x=360:y=640:w=360:h=640:color=blue:t=fill,drawbox=x=240:y=440:w=240:h=400:color=yellow:t=fill:enable='between(t,1,3.9)',drawbox=x=240:y=440:w=240:h=400:color=magenta:t=fill:enable='gte(t,4)'" \
  -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=8.96' \
  -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 28 \
  -c:a aac -b:a 64k -movflags +faststart -shortest -y "$fixture"

# A full-length, 23-second clip for the Pro trial-versus-full editor flow.
ffmpeg -hide_banner -loglevel error \
  -f lavfi -i 'color=c=0x264337:s=320x480:r=15:d=23' \
  -c:v libx264 -pix_fmt yuv420p -preset ultrafast -movflags +faststart \
  -y "$(dirname -- "$fixture")/motion-23s.mp4"

# A visible cut at 3 s exposes even one frame leaking beyond the selected end.
ffmpeg -hide_banner -loglevel error \
  -f lavfi -i 'color=red:s=480x480:r=30:d=6,drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable=gte(t\,3)' \
  -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=6' \
  -c:v libx264 -pix_fmt yuv420p -bf 0 -g 30 -preset ultrafast -c:a aac -shortest -movflags +faststart \
  -y "$(dirname -- "$fixture")/reference-boundary-6s.mp4"
ffmpeg -hide_banner -loglevel error -i "$(dirname -- "$fixture")/reference-boundary-6s.mp4" \
  -map 0:v:0 -t 3 -c copy -movflags +faststart -y "$(dirname -- "$fixture")/reference-exact-3s.mp4"
