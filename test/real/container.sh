#!/usr/bin/env bash
# Builds the container and checks that it answers, says it is healthy, and keeps its data when it is made anew.
set -euo pipefail
docker build -q -t rights-test . && docker volume create rights-test > /dev/null
echo 'test-only-password' | docker run --rm -i -v rights-test:/data rights-test node rights.mjs add-admin Root
run() { docker run -d --name rights-test -v rights-test:/data -e RIGHTS_BEHIND_PROXY=1 -p 127.0.0.1:8750:8750 rights-test > /dev/null; for _ in $(seq 30); do curl -fs http://127.0.0.1:8750/api/health && return 0; sleep 1; done; docker logs rights-test; return 1; }
login() { curl -fs -H 'Content-Type: application/json' -d '{"name":"Root","password":"test-only-password"}' http://127.0.0.1:8750/api/login | grep -q '"role":"admin"'; }
trap 'docker rm -f rights-test > /dev/null; docker volume rm rights-test > /dev/null' EXIT
run; login
for _ in $(seq 80); do [ "$(docker inspect -f "{{.State.Health.Status}}" rights-test)" = healthy ] && break; sleep 1; done; [ "$(docker inspect -f "{{.State.Health.Status}}" rights-test)" = healthy ]
docker rm -f rights-test > /dev/null; run; login
[ "$(docker exec rights-test id -un)" = node ]
