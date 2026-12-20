#!/usr/bin/env bash
# Installed as /opt/chatty-previews/preview.sh, the only command the preview key may run.
#   up <pr>          start or update a preview; reads a GHCR token on stdin
#   down <pr>        remove a preview and its data
#   prune [<pr>...]  remove every preview except these open pull requests
set -euo pipefail

DIR=${PREVIEW_DIR:-/opt/chatty-previews}
DOMAIN=chatty.129-225-193-173.sslip.io
MAX_PREVIEWS=5
HEALTH_TRIES=${HEALTH_TRIES:-60}

read -r -a args <<< "${SSH_ORIGINAL_COMMAND:-$*}"
action=${args[0]:-}
prs=("${args[@]:1}")
for pr in ${prs[@]+"${prs[@]}"}; do
  if [[ ! $pr =~ ^[1-9][0-9]{0,5}$ ]]; then
    echo "Invalid pull request number." >&2
    exit 2
  fi
done

cd "$DIR"
mkdir -p env
exec 9> .lock
flock -w 600 9

compose() {
  docker compose -p "chatty-pr-$1" --env-file "env/$1" -f docker-compose.yml "${@:2}"
}

healthy() {
  for _ in $(seq "$HEALTH_TRIES"); do
    if curl -fsS --max-time 5 -o /dev/null -H "Host: pr-$1.$DOMAIN" \
      http://127.0.0.1:8090/api/health-check 2> /dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

remove() {
  if [[ ! -f env/$1 ]]; then return 0; fi
  compose "$1" down --volumes --remove-orphans
  docker image rm "ghcr.io/wndgur2/chatty-backend:pr-$1" "ghcr.io/wndgur2/chatty-nginx:pr-$1" > /dev/null 2>&1 || true
  rm "env/$1"
  echo "Removed the preview of #$1."
}

up() {
  local pr=$1
  if [[ ! -f env/$pr ]]; then
    if (($(find env -type f | wc -l) >= MAX_PREVIEWS)); then
      echo "$MAX_PREVIEWS previews are already running. Close a pull request first." >&2
      exit 1
    fi
    (
      umask 077
      {
        echo "PR=$pr"
        echo "PREVIEW_DOMAIN=$DOMAIN"
        for name in MYSQL_ROOT_PASSWORD JWT_SECRET CONNECTOR_SECRET_KEY; do
          echo "$name=$(openssl rand -hex 24)"
        done
      } > "env/$pr"
    )
  fi

  # Keep the short-lived token away from the credentials production uses.
  DOCKER_CONFIG=$(mktemp -d)
  export DOCKER_CONFIG
  trap 'rm -rf "$DOCKER_CONFIG"' EXIT
  docker login ghcr.io -u github-actions --password-stdin > /dev/null 2>&1
  compose "$pr" pull --quiet

  if compose "$pr" up -d && healthy "$pr"; then
    echo "The preview of #$pr is up."
    return 0
  fi

  # A rewritten migration cannot run on the old data, so try once from an empty database.
  echo "The preview did not become healthy. Starting again with an empty database." >&2
  compose "$pr" logs --tail 50 backend >&2 || true
  compose "$pr" down --volumes
  if compose "$pr" up -d && healthy "$pr"; then
    echo "The preview of #$pr is up, with an empty database."
    return 0
  fi
  compose "$pr" logs --tail 50 backend >&2 || true
  return 1
}

case "$action:${#prs[@]}" in
  up:1) up "${prs[0]}" ;;
  down:1) remove "${prs[0]}" ;;
  prune:*)
    for file in env/*; do
      if [[ ! -f $file ]]; then continue; fi
      pr=${file#env/}
      if [[ " ${prs[*]-} " != *" $pr "* ]]; then remove "$pr"; fi
    done
    ;;
  *)
    echo "Usage: up <pr> | down <pr> | prune [<pr>...]" >&2
    exit 2
    ;;
esac
