#!/usr/bin/env bash
set -euo pipefail

node "$1/scripts/brewers-friend/build.mjs" "$1" "$2"
