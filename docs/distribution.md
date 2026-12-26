# Distributing Idee

The desktop app uses Electron Forge. Keep the private package name `notes-app` and bundle ID `dev.nkzw-tech.notes` stable for existing preferences and recovery drafts. The Linux packages and Homebrew cask use `idee`.

Desktop releases after 1.0.0 also start the [iOS App Store workflow](ios-release.md). The first iOS release was prepared separately. Update the [iOS release notes](../ios/store/changes.txt) and use a new numeric version for each App Store update.

## Release a version

Update `package.json` and [the download instructions](release.md), run the checks in [AGENTS.md](../AGENTS.md), then push the release commit to main. Check the test workflow before tagging. Use `idee-v` to avoid collisions with the original Notes tags.

```sh
tag="idee-v$(node -p "require('./package.json').version")"
git tag -s "$tag" -m "Idee ${tag#idee-v}"
git push origin "refs/tags/$tag"
gh run list --workflow build-app.yml --branch "$tag"
```

Tags accept `idee-vX.Y.Z` and `idee-vX.Y.Z-beta.N`. The release stays in draft until the Linux DEB and RPM, Windows ZIP and signed, notarized Apple Silicon ZIP are attached. Betas are prereleases. Stable versions become latest. Both update [the Idee cask](https://github.com/nkzw-tech/homebrew-tap) after publication. The cask rejects downgrades.

Check the four downloads on [GitHub](https://github.com/nkzw-tech/idee/releases). Verify the cask checksum against the public Mac ZIP and run `brew audit --cask nkzw-tech/tap/idee` and `brew style --cask nkzw-tech/tap/idee`.

## Retry a release

Rerun the failed jobs for a transient failure. To use a corrected workflow on main, run one of these commands with the original tag. Builds always check out the tagged source. Use a new version for application changes.

```sh
gh workflow run build-app.yml --ref main -f release_tag="$tag" -f platform=release
gh workflow run update-homebrew.yml --ref main -f release_tag="$tag"
```

The first command only publishes a draft. For asset-only repairs choose `windows`, `linux` or `all` (Windows and Linux). The second command only updates Homebrew for an already public build. A manual `build-macos.yml` run verifies signing without publishing.

## GitHub environments

Limit both environments to main and `idee-v*` tags. Keep private values in environment secrets.

| Environment      | Secrets                                                                                | Variables                                                                         |
| ---------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| macos-release    | `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` | `APPLE_TEAM_ID`, `APPLE_SIGNING_IDENTITY`, optional `APPLE_CERTIFICATE_CHAIN_PEM` |
| homebrew-release | `TAP_APP_PRIVATE_KEY`                                                                  | `TAP_APP_CLIENT_ID`                                                               |

The certificate is a base64-encoded Developer ID Application PKCS#12 export. Use an app-specific Apple password. The GitHub App needs contents write access to `nkzw-tech/homebrew-tap`. The signing job verifies the team, signature, stapled ticket and version before the upload job receives the archive.

## Local builds

Install with `pnpm install --frozen-lockfile`. Run `pnpm package:app` for the unpacked app or `pnpm make` for distributables. Linux needs fakeroot and rpm. On macOS, `pnpm make:mac` uses the local Developer ID certificate when signing variables are set. The native macOS bridge requires Node headers and Xcode command line tools.
