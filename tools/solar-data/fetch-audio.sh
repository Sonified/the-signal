#!/bin/sh
# Builds the six clips in assets/world/solar/audio/. All six are NASA-hosted: five are the soundtracks of NASA/JPL Photojournal videos
# (the video goes to cache/aud/, git-ignored, and only the audio is kept, re-encoded to mp3), one is an mp3 NASA Goddard hosts.
# Terms and credits: assets/world/CREDITS.md and tools/solar-data/../../assets/world/solar/audio-leads.md.
set -e
cd "$(dirname "$0")"; mkdir -p cache/aud ../../assets/world/solar/audio
UA="Mozilla/5.0 (compatible; data-fetch/1.0)"
OUT=../../assets/world/solar/audio
get() { curl -sS -f -L -A "$UA" -o "$2" "$1"; sleep 1; }
PJ=https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia
aud() { ffmpeg -v error -y -i "cache/aud/$1" -vn -c:a libmp3lame -q:a 4 "$OUT/$2"; }
get $PJ/pia21/pia21446/PIA21446_figA_RPWSRev253RPX_h264.mov cache/aud/PIA21446_figA.mov
get $PJ/pia21/pia21446/PIA21446_figB_RPWSRev253RPX_h264.mov cache/aud/PIA21446_figB.mov
get $PJ/pia20/pia20753/PIA20753_jno-bshock-16-176-0700-0900-blk.mp4 cache/aud/PIA20753.mp4
get $PJ/pia21/pia21037/PIA21037_JPL-20160901-JUNOf-0004-180.mp4 cache/aud/PIA21037.mp4
get $PJ/pia25/pia25030/PIA25030.mov cache/aud/PIA25030.mov
aud PIA21446_figA.mov cassini-rpws-2016-12-18-ring-plane-crossing.mp3
aud PIA21446_figB.mov cassini-rpws-2017-04-26-gap-dive-big-empty.mp3
aud PIA20753.mp4      juno-waves-2016-06-24-bow-shock.mp3
# the auroral video is 70 s with silence before and after the 25 s of Waves audio: keep 27.6 s to 52.4 s
ffmpeg -v error -y -ss 27.6 -t 24.8 -i cache/aud/PIA21037.mp4 -vn -c:a libmp3lame -q:a 4 $OUT/juno-waves-2016-08-27-auroral-radio.mp3
aud PIA25030.mov      juno-waves-2021-06-07-ganymede-flyby.mp3
get https://www.nasa.gov/wp-content/uploads/2017/07/chorus.mp3 $OUT/van-allen-probes-emfisis-chorus.mp3
