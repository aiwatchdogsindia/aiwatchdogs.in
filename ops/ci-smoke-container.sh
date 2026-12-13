#!/usr/bin/env bash
set -euo pipefail

container_name=$1
port_mapping=$2
health_path=$3
shift 3
base_url="http://127.0.0.1:${port_mapping%:*}"

container_id=$(docker create --name "$container_name" -p "$port_mapping" \
    --cap-drop=ALL --read-only --memory 1g \
    -e AIWATCHDOGS_ENV=production \
    -e AIWATCHDOGS_TOKEN_PEPPER=ci-smoke-token-pepper-0123456789abcdef \
    -e AIWATCHDOGS_IP_HASH_SECRET=ci-smoke-ip-hash-secret-0123456789abcdef \
    -e AIWATCHDOGS_VOTE_SALT=ci-smoke-vote-salt-0123456789abcdef \
    "$@")

cleanup() {
    local status=$?
    if (( status != 0 )); then
        echo "Docker state for $container_name before cleanup"
        docker inspect --format '{{json .State}}' "$container_id" || true
    fi
    docker logs --timestamps "$container_id" || true
    docker rm -fv "$container_id" || true
    exit "$status"
}
trap cleanup EXIT
docker start "$container_id"

# Mumbai allows a 300-second start period plus six 10-second health retries.
deadline=$((SECONDS + 300 + 6 * 10))
until curl -fs --max-time 3 "$base_url$health_path" | grep -F '"db_ok":true' >/dev/null; do
    if [[ $(docker inspect --format '{{.State.Running}}' "$container_id") != true ]]; then
        echo "$container_name stopped before $health_path became ready" >&2
        exit 1
    fi
    if (( SECONDS >= deadline )); then
        echo "$container_name failed $health_path readiness within the startup window" >&2
        exit 1
    fi
    sleep 1
done

join_sh=$(curl -fsS "$base_url/join.sh")
test -n "$join_sh"
printf '%s\n' "$join_sh" | sh -n
curl -fsS "$base_url/.well-known/crowdsourcecompute.json" | grep -F '"protocol"' >/dev/null
curl -fsS "$base_url/v1/projects" | grep -F '"projects"' >/dev/null
