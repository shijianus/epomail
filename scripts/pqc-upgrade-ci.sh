#!/usr/bin/env bash
# Linux CI, after both clean GITHUB_SHA builds and the candidate archive comparison.
set -euo pipefail
umask 077

fail() { printf 'PQC upgrade: %s\n' "$*" >&2; exit 1; }
pre=f12e2a9eb926009390d7021dfff973342a181bf0
reader=391eed2937177d80c6eaaa55b399d5d982548205
current=${GITHUB_SHA:?missing candidate revision}
export GIT_NO_REPLACE_OBJECTS=1
[[ $# == 2 ]] || fail 'expected the current dry-run and its independent rebuild'
[[ $current =~ ^[0-9a-f]{40}$ && $(git rev-parse --verify HEAD) == "$current" ]] || fail 'wrong checkout'
for file in "$1" "$2"; do
  [[ -f $file && -s $file && ! -L $file ]] || fail 'invalid current Worker output'
done
[[ ! $1 -ef $2 ]] || fail 'expected two independent build outputs'
cmp -- "$1" "$2"

work=$(mktemp -d -- "${RUNNER_TEMP:?}/pqc-upgrade.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# No ambient credentials, deploy configuration, module paths or shared state.
isolated() {
  local root=$1
  shift
  (
    cd "$root"
    env -i PATH="$PATH" HOME="$root/home" TMPDIR="$root/tmp" CI=true WRANGLER_SEND_METRICS=false "$@"
  )
}

prepare() {
  local root=$work/$1 rev=$2
  shift 2
  [[ $(git rev-parse --verify "$rev^{commit}") == "$rev" ]] || fail "missing commit $rev"
  mkdir -p "$root"/{home,tmp,out}
  git archive --format=tar --output="$root/source.tar" "$rev" -- \
    mail-worker/{src,package.json,pnpm-lock.yaml,pnpm-workspace.yaml,patches} "$@"
  [[ $(git get-tar-commit-id < "$root/source.tar") == "$rev" ]] || fail "wrong source for $rev"
  tar -xf "$root/source.tar" -C "$root"
  # Each revision resolves its own Wrangler, patches and dependencies from its frozen lock.
  isolated "$root" pnpm --dir mail-worker install --frozen-lockfile
}

build_history() {
  local root=$work/$1
  prepare "$1" "$2"
  # Match the historical runtime without resource bindings, assets or production build hooks.
  printf '%s\n' 'name = "pqc-upgrade"' 'main = "src/index.js"' \
    'compatibility_date = "2025-06-04"' 'compatibility_flags = ["nodejs_als"]' > "$root/mail-worker/wrangler.toml"
  isolated "$root" pnpm --dir mail-worker exec wrangler deploy --dry-run --config wrangler.toml --outdir "$root/out"
}

# Run the original harness and its Miniflare from a clean current source copy.
# Test the actual release dry-run bytes, not a third, differently configured current build.
prepare current "$current" tests/pqc-upgrade.mjs mail-worker/test/helpers doc/release/pqc-attachment-inventory.sql
cp -- "$1" "$work/current/out/index.js"
# A Worker can have a compiled accelerator alongside index.js. Verify both
# independent builds and copy exactly the reviewed, tracked module as well.
shopt -s nullglob
first_modules=("$(dirname -- "$1")/"*.wasm)
second_modules=("$(dirname -- "$2")/"*.wasm)
[[ ${#first_modules[@]} == 1 && ${#second_modules[@]} == 1 ]] || fail 'expected one accelerator in each current build'
module_name=$(basename -- "${first_modules[0]}")
[[ $module_name =~ ^[0-9a-f]{40}-pbkdf2-sha256\.wasm$ && $(basename -- "${second_modules[0]}") == "$module_name" ]] || fail 'unexpected accelerator name'
cmp -- "${first_modules[0]}" "${second_modules[0]}"
cmp -- "${first_modules[0]}" mail-worker/src/utils/pbkdf2-sha256.wasm
cp -- "${first_modules[0]}" "$work/current/out/$module_name"
shopt -u nullglob
build_history pre "$pre"
build_history reader "$reader"

digest() {
  local file=$work/$1/out/index.js sum
  [[ -f $file && -s $file && ! -L $file ]] || fail "missing $1 Worker"
  sum=$(sha256sum -- "$file") || fail "cannot hash $1 Worker"
  printf '%s\n' "${sum%% *}"
}
pre_hash=$(digest pre)
current_hash=$(digest current)
reader_hash=$(digest reader)
[[ $pre_hash != "$current_hash" && $pre_hash != "$reader_hash" && $reader_hash != "$current_hash" ]] || fail 'duplicate Worker bundle'
printf '| %s | `%s` | `%s` |\n' pre-A1 "$pre" "$pre_hash" current "$current" "$current_hash" A1-reader "$reader" "$reader_hash" | tee "$work/hashes"

isolated "$work/current" node tests/pqc-upgrade.mjs \
  "$work/pre/out/index.js" "$work/current/out/index.js" "$work/reader/out/index.js" | tee "$work/results"
for mode in single dual; do
  grep -q "^D01 $mode:" "$work/results" || fail "missing D01 $mode evidence"
  grep -q "^D02 $mode:" "$work/results" || fail "missing D02 $mode evidence"
done
cmp -- "$1" "$work/current/out/index.js"
{
  printf '### D01 local upgrades and D02 reader rollback only (single and dual D1)\n\n'
  printf '| Worker | Source commit | index.js SHA-256 |\n|---|---|---|\n'
  cat "$work/hashes"
  printf '\nNot full D02 recovery or G-A release approval.\n'
} >> "${GITHUB_STEP_SUMMARY:?}"
