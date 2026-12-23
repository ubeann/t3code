#!/usr/bin/env bash
# This fork only: moves `custom` to the nightly the installed T3 Code app runs, then rebuilds the
# custom frontend in apps/web/dist. A conflict, a failed check or a failed build leaves both the
# branch and the running frontend as they were. The app reloads by itself after a new build.
#
#   scripts/custom-update.sh           update and rebuild
#   scripts/custom-update.sh --check   only say whether an update is due
#   scripts/custom-update.sh --push    update, rebuild and push `custom` to origin
set -euo pipefail

app="${T3CODE_APP:-/Applications/T3 Code (Nightly).app}"
branch=custom

say() { printf '%s\n' "$*"; }
die() { printf 'custom-update: %s\n' "$*" >&2; exit 1; }

# Runs one step with its output in a file, so parallel steps do not mix.
step() {
  local name="$1"
  shift
  if "$@" >"$logs/$name.log" 2>&1; then
    say "  $name: ok"
  else
    say "  $name: FAILED"
    tail -n 40 "$logs/$name.log" >&2
    return 1
  fi
}

restore() {
  local code=$?
  trap - EXIT
  rm -rf "$next"
  if [ "$code" -ne 0 ] && [ -n "$merged_from" ]; then
    # Safe: the tree was clean before the merge, and the merge is the only commit since.
    git reset --quiet --hard "$merged_from"
    say "Put $branch back to $(git rev-parse --short HEAD). The frontend in use has not changed."
    vp install --frozen-lockfile >"$logs/restore.log" 2>&1 ||
      say "Run 'vp install' before you build again."
  fi
  if [ "$code" -eq 0 ]; then rm -rf "$logs"; else say "Logs: $logs"; fi
  exit "$code"
}

# A function, because bash reads a script as it runs and the merge can change this file.
main() {
  local check=false push=false
  case "${1:-}" in
    "") ;;
    --check) check=true ;;
    --push) push=true ;;
    *) die "unknown option $1 (use --check or --push)" ;;
  esac

  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  command -v vp >/dev/null || die "vp is not on PATH. Run this from your own terminal."
  [ "$(git branch --show-current)" = "$branch" ] || die "check out $branch first."
  [ -z "$(git status --porcelain)" ] || die "commit or put away your changes first."

  local version tag current
  version="$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" ||
    die "cannot read the version of $app"
  tag="v$version"
  git rev-parse --quiet --verify "refs/tags/$tag" >/dev/null ||
    git fetch --quiet --no-tags upstream "refs/tags/$tag:refs/tags/$tag" ||
    die "upstream has no tag $tag"
  current="$(git describe --tags --abbrev=0 --match 'v*')"

  local due=false built
  built="$(git config --get custom.builtFrom || true)"
  if ! git merge-base --is-ancestor "$tag" HEAD; then
    due=true
    say "Update due: $current -> $tag"
  elif [ "$current" != "$tag" ]; then
    die "$branch is on $current, newer than the installed $tag. Update the app first."
  elif [ "$built" != "$(git rev-parse HEAD)" ] || [ ! -f apps/web/dist/index.html ]; then
    say "On $tag, but the build is out of date."
  else
    say "Up to date: $tag"
    if $push; then git push origin "$branch"; fi
    return
  fi
  if $check; then return; fi

  logs="$(mktemp -d)"
  next="$PWD/apps/web/node_modules/.custom-dist"
  merged_from=""
  trap restore EXIT

  if $due; then
    local before conflicts
    before="$(git rev-parse HEAD)"
    if ! git merge --quiet --no-ff -m "chore: update custom to $tag" "$tag" >"$logs/merge.log" 2>&1; then
      conflicts="$(git diff --name-only --diff-filter=U)"
      git merge --abort 2>/dev/null || true
      cat "$logs/merge.log" >&2
      die "stopped, nothing changed. Conflicts with $tag in: ${conflicts:-see above}"
    fi
    merged_from="$before"
    say "Merged $tag"
  fi

  step install vp install --frozen-lockfile

  # The vp on PATH can be newer than the one this project pins, and then it refuses to build.
  local vp="$PWD/node_modules/.bin/vp"
  [ -x "$vp" ] || die "the install did not add $vp"

  # Only what this fork adds or edits: upstream already tested the rest.
  local file sources=() tests=()
  while IFS= read -r file; do
    case "$file" in *.ts | *.tsx) sources+=("$file") ;; esac
    case "$file" in apps/web/*.test.ts | apps/web/*.test.tsx) tests+=("${file#apps/web/}") ;; esac
  done < <(git diff --name-only --diff-filter=AMR "$tag" HEAD)

  local jobs=() job failed=false
  if [ "${#sources[@]}" -gt 0 ]; then
    step check "$vp" run check "${sources[@]}" &
    jobs+=($!)
  fi
  if [ "${#tests[@]}" -gt 0 ]; then
    (cd apps/web && step tests "$vp" test run "${tests[@]}") &
    jobs+=($!)
  fi
  (cd apps/web && step build "$vp" build --outDir "$next" --emptyOutDir) &
  jobs+=($!)
  for job in "${jobs[@]}"; do wait "$job" || failed=true; done
  if $failed; then die "stopped before replacing the frontend."; fi
  [ -f "$next/index.html" ] || die "the build has no index.html."

  local old="$next-old"
  rm -rf "$old"
  if [ -d apps/web/dist ]; then mv apps/web/dist "$old"; fi
  mv "$next" apps/web/dist
  merged_from=""
  git config custom.builtFrom "$(git rev-parse HEAD)"
  rm -rf "$old"
  say "Built $tag with your features in $PWD/apps/web/dist"

  if $push; then
    git push origin "$branch"
  elif [ "$(git rev-parse HEAD)" != "$(git rev-parse --quiet --verify "origin/$branch" || true)" ]; then
    say "To save it on the fork: scripts/custom-update.sh --push"
  fi
}

main "$@"
