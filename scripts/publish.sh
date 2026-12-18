#!/usr/bin/env bash
# Only called after the candidate has passed CI and browser checks.
# Every check ends in `|| die`: Bash 3.2 does not stop on a failed [[ ]] under set -e.
set -euo pipefail
die() { echo "$*" >&2; exit 1; }
repo="repos/$GITHUB_REPOSITORY"
[[ "$VERSION" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die "Bad version $VERSION"
[[ "$COMMIT" =~ ^[a-f0-9]{40}$ ]] || die "Bad commit $COMMIT"
[[ "$(git rev-parse HEAD)" == "$COMMIT" ]] || die "The checkout is not $COMMIT"
main=$(gh api "$repo/commits/main" --jq .sha) || die "Cannot read main"
[[ "$main" == "$COMMIT" ]] || die "main is at $main, not $COMMIT"
[[ "$(node -p "require('./package.json').version")" == "$VERSION" ]] || die "package.json is not $VERSION"
# The settings API requires admin. Verify the new release itself below.
latest=$(gh api "$repo/releases/latest" --jq '.tag_name') || die "Cannot read the latest release"
[[ "$(printf '%s\n' "$latest" "v$VERSION" | sort -V | tail -1)" == "v$VERSION" ]] || die "Latest $latest is newer than v$VERSION"
node scripts/vendor-surf.mjs --check || die "The vendored surf skill does not match its pin"
tag="v$VERSION"
zip="surf-devkit-$VERSION.zip"
git archive --format=zip --prefix="surf-devkit-$VERSION/" -o "$zip" "$COMMIT" || die "git archive failed"
sha256sum "$zip" > "$zip.sha256" || die "sha256sum failed"
digest() { sha256sum "$1" | cut -d' ' -f1; }
assets=$(printf '[{"digest":"sha256:%s","name":"%s"},{"digest":"sha256:%s","name":"%s"}]' \
  "$(digest "$zip")" "$zip" "$(digest "$zip.sha256")" "$zip.sha256") || die "Cannot hash the assets"
# A rerun may find only the tag it made itself; never move a tag.
existing=$(gh api "$repo/git/matching-refs/tags/$tag" \
  --jq ".[] | select(.ref == \"refs/tags/$tag\") | .object.sha") || die "Cannot read tags"
[[ -z "$existing" || "$existing" == "$COMMIT" ]] || die "Tag $tag already points to $existing, not $COMMIT"
if [[ "$latest" == "$tag" ]]; then
  # An earlier run published this release but lost the answer or timed out
  # verifying it. Resume only for its own tag and an immutable release holding
  # exactly the files built here, byte for byte.
  [[ "$existing" == "$COMMIT" ]] || die "Release $tag exists but tag $tag is not at $COMMIT"
  release=$(gh api "$repo/releases/tags/$tag" \
    --jq '"\(.immutable) \([.assets[] | {digest, name}] | sort_by(.name) | tojson)"') || die "Cannot read release $tag"
  [[ "$release" == "true $assets" ]] || die "Release $tag is not the immutable release built from $COMMIT"
else
  if [[ -z "$existing" ]]; then
    gh api "$repo/git/refs" -f ref="refs/tags/$tag" -f sha="$COMMIT" > /dev/null || die "Cannot create tag $tag"
  fi
  gh release create "$tag" "$zip" "$zip.sha256" --verify-tag --latest --generate-notes || die "Release create failed; rerun to resume"
fi
for attempt in {1..12}; do
  if signed=$(gh release verify "$tag" --repo "$GITHUB_REPOSITORY" --format json -q '.verificationResult.statement.subject[0].digest.sha1'); then
    [[ "$signed" == "$COMMIT" ]] || die "Release $tag attests $signed, not $COMMIT"
    exit 0
  fi
  sleep 10
done
die "Release $tag is published but its attestation could not be verified; rerun to resume"
