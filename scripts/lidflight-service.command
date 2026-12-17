#!/bin/zsh
set -e

node_path="$1"
cd "${0:A:h:h}"
./bin/macmotion | "$node_path" server.mjs
