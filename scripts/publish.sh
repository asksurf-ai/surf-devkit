#!/usr/bin/env bash
# Only called after the candidate has passed CI and browser checks.
set -euo pipefail
[[ "$VERSION" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
[[ "$COMMIT" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$COMMIT" ]]
[[ "$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)" == "$COMMIT" ]]
[[ "$(node -p "require('./package.json').version")" == "$VERSION" ]]
# The settings API requires admin. Verify the new release itself below.
latest=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq '.tag_name')
test "$(printf '%s\n' "$latest" "v$VERSION" | sort -V | tail -1)" = "v$VERSION"
node scripts/vendor-surf.mjs --check
tag="v$VERSION"
zip="surf-devkit-$VERSION.zip"
# A rerun may find only the tag it made itself; never move a tag.
existing=$(gh api "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/$tag" \
  --jq ".[] | select(.ref == \"refs/tags/$tag\") | .object.sha")
if [[ -n "$existing" && "$existing" != "$COMMIT" ]]; then
  echo "Tag $tag already points to $existing, not $COMMIT" >&2
  exit 1
fi
if [[ "$latest" == "$tag" ]]; then
  # An earlier run published this release but lost the answer or timed out
  # verifying it. Resume only for its own tag, immutable, with exactly our assets.
  [[ "$existing" == "$COMMIT" ]]
  [[ "$(gh api "repos/$GITHUB_REPOSITORY/releases/tags/$tag" \
    --jq '"\(.immutable) \([.assets[].name] | sort | join(","))"')" == "true $zip,$zip.sha256" ]]
else
  git archive --format=zip --prefix="surf-devkit-$VERSION/" -o "$zip" "$COMMIT"
  sha256sum "$zip" > "$zip.sha256"
  [[ -n "$existing" ]] || gh api "repos/$GITHUB_REPOSITORY/git/refs" -f ref="refs/tags/$tag" -f sha="$COMMIT"
  gh release create "$tag" "$zip" "$zip.sha256" --verify-tag --latest --generate-notes
fi
for attempt in {1..12}; do
  if signed=$(gh release verify "$tag" --repo "$GITHUB_REPOSITORY" --format json -q '.verificationResult.statement.subject[0].digest.sha1'); then
    [[ "$signed" == "$COMMIT" ]]
    exit 0
  fi
  sleep 10
done
echo "Release published but could not verify its attestation" >&2
exit 1
