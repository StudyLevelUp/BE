#!/usr/bin/env bash
# DEV ONLY: make the seeded demo videos playable.
#
# The seed creates READY video rows (seed/videos/<n>/master.m3u8 with 360p and
# 720p renditions) but no files. This script generates a real HLS test pattern
# for each of them, matching the duration in the database, and uploads it to
# MinIO under the same keys. The picture shows a running seconds counter, so
# resume, seeking and chapters can be checked by eye.
#
# Needs: Docker, and the compose stack running (`docker compose up -d`).
# Usage: scripts/dev/demo-videos.sh
#        FFMPEG_IMAGE=<another ffmpeg image> scripts/dev/demo-videos.sh
set -euo pipefail

FFMPEG_IMAGE="${FFMPEG_IMAGE:-jrottenberg/ffmpeg:7.1-alpine}"
AWS_IMAGE="${AWS_IMAGE:-amazon/aws-cli:2.43.4}"
PROJECT="${COMPOSE_PROJECT_NAME:-al-courses}"
NETWORK="${PROJECT}_default"
POSTGRES="${PROJECT}-postgres-1"
BUCKET="${S3_BUCKET:-al-courses}"
WORK_VOLUME="${PROJECT}-demo-hls"
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep container paths as written

rows=$(docker exec "$POSTGRES" psql -U alcourses -d alcourses -At -F ' ' -c \
  "select hls_manifest_key, coalesce(duration_seconds, 60) from videos
   where hls_manifest_key like 'seed/videos/%/master.m3u8' order by video_id")
if [ -z "$rows" ]; then
  echo "No seeded videos found. Run the seed first." >&2
  exit 1
fi

docker volume create "$WORK_VOLUME" >/dev/null
trap 'docker volume rm "$WORK_VOLUME" >/dev/null 2>&1 || true' EXIT

in_work() { docker run --rm -v "$WORK_VOLUME:/out" --entrypoint sh "$FFMPEG_IMAGE" -c "$1"; }

while read -r manifest duration; do
  prefix="${manifest%master.m3u8}" # seed/videos/<n>/
  echo "Generating ${prefix} (${duration}s)"
  in_work "mkdir -p /out/${prefix}360p /out/${prefix}720p"

  # Low frame rate and high CRF keep 30-minute files small and fast to encode.
  docker run --rm -v "$WORK_VOLUME:/out" "$FFMPEG_IMAGE" -hide_banner -loglevel error -y \
    -f lavfi -i "testsrc=size=1280x720:rate=10:duration=${duration}" \
    -f lavfi -i "sine=frequency=440:sample_rate=44100:duration=${duration}" \
    -filter_complex "[0:v]split=2[v1][v2];[v1]scale=640:360[v360]" \
    -map "[v360]" -map 1:a -c:v libx264 -preset ultrafast -crf 32 -g 60 -c:a aac -b:a 48k -ac 1 \
    -f hls -hls_time 6 -hls_playlist_type vod \
    -hls_segment_filename "/out/${prefix}360p/seg_%04d.ts" "/out/${prefix}360p/index.m3u8" \
    -map "[v2]" -map 1:a -c:v libx264 -preset ultrafast -crf 30 -g 60 -c:a aac -b:a 64k -ac 1 \
    -f hls -hls_time 6 -hls_playlist_type vod \
    -hls_segment_filename "/out/${prefix}720p/seg_%04d.ts" "/out/${prefix}720p/index.m3u8"

  # Master playlist with relative variant paths (the API signs the segments).
  in_work "printf '%s\n' '#EXTM3U' '#EXT-X-VERSION:3' \
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360' '360p/index.m3u8' \
    '#EXT-X-STREAM-INF:BANDWIDTH=2600000,RESOLUTION=1280x720' '720p/index.m3u8' \
    > /out/${manifest}"
done <<<"$rows"

echo "Uploading to s3://${BUCKET}/seed/videos/"
docker run --rm --network "$NETWORK" -v "$WORK_VOLUME:/out" \
  -e AWS_ACCESS_KEY_ID=minioadmin -e AWS_SECRET_ACCESS_KEY=minioadmin -e AWS_DEFAULT_REGION=us-east-1 \
  "$AWS_IMAGE" --endpoint-url http://minio:9000 s3 cp /out/seed/videos "s3://${BUCKET}/seed/videos" \
  --recursive --only-show-errors

echo "Done: the seeded lessons and previews now play."
