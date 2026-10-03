#!/bin/sh
# Input must contain at least 7.5 seconds of video.
# Usage: sh make-loop.sh talking-raw.mp4 talking-loop.mp4
set -eu
if [ "$#" -ne 2 ]; then
  echo 'Usage: sh make-loop.sh input.mp4 output.mp4' >&2
  exit 2
fi
ffmpeg -hide_banner -loglevel error -n -i "$1" \
  -filter_complex '[0:v]fps=30,scale=720:1280,setsar=1,split=2[body][head];[body]trim=start=0.5:end=7.5,setpts=PTS-STARTPTS,settb=AVTB[b];[head]trim=start=0:end=0.5,setpts=PTS-STARTPTS,settb=AVTB[h];[b][h]xfade=transition=fade:duration=0.5:offset=6.5,trim=duration=7,format=yuv420p[out]' \
  -map '[out]' -an -t 7 -c:v libx264 -crf 18 -preset medium -movflags +faststart "$2"
