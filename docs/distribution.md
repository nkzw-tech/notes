# Distributing Idee

The desktop app uses Electron Forge. Keep the private package name `notes-app` and bundle ID `dev.nkzw-tech.notes` stable for existing preferences and recovery drafts. The Linux packages and Homebrew cask use `idee`.

One signed tag releases desktop builds, updates Homebrew and publishes [`@nkzw/idee-editor`](../editor/README.md) to npm. Start the [iOS App Store workflow](ios-release.md) separately when you want to send an update to Apple.

## Release a version

Set the same unused version in `package.json` and `editor/package.json`. Update [the release notes](release.md), run the checks in [AGENTS.md](../AGENTS.md) and run `pnpm exec vpr pack:editor`. This bundles a consumer of the actual archive in `.cache/idee-editor/idee-editor.tgz`. Local links continue to use the TypeScript source.

Push the release commit to main and check the test workflow. Before tagging, confirm the tag is unused, the exact version is available on npm and the [trusted publisher](#npm-publishing) is active. Use `idee-v` to avoid collisions with the original Notes tags.

```sh
tag="idee-v$(node -p "require('./package.json').version")"
git tag -s "$tag" -m "Idee ${tag#idee-v}"
git push origin "refs/tags/$tag"
gh run list --workflow build-app.yml --branch "$tag"
```

Tags accept `idee-vX.Y.Z` and `idee-vX.Y.Z-beta.N`. The release stays in draft until the editor package passes its smoke test and the Linux DEB and RPM, Windows ZIP and signed, notarized Apple Silicon ZIP are attached. Betas are prereleases. Stable versions become latest. Both update [the Idee cask](https://github.com/nkzw-tech/homebrew-tap) after publication. The cask rejects downgrades.

After GitHub publishes the desktop release, Homebrew and npm run independently. Every editor release goes to `latest`, including versions with a `-beta.N` suffix. Verify the exact version and channel.

```sh
npm view "@nkzw/idee-editor@${tag#idee-v}" version dist.integrity dist-tags
```

Check the four downloads on [GitHub](https://github.com/nkzw-tech/idee/releases). Verify the cask checksum against the public Mac ZIP and run `brew audit --cask nkzw-tech/tap/idee` and `brew style --cask nkzw-tech/tap/idee`.

## npm publishing

Only the `publish-npm` job receives an OIDC token. It downloads the tested archive by artifact ID, checks its name, version and repository, publishes with scripts disabled and compares the npm download byte for byte with the original archive. The private desktop package stays out of npm.

Set the GitHub `Release` environment to allow only `idee-v*` tags. Check `npm trust list @nkzw/idee-editor --json` and [npm settings](https://www.npmjs.com/package/@nkzw/idee-editor/access). For a missing connection, register the publisher just before releasing.

```sh
npm trust github @nkzw/idee-editor --repo nkzw-tech/idee --file build-app.yml --env Release --allow-publish --yes
```

The [first successful publish](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry) must happen within two days of registration. A successful branch build does not validate trust. Keep npm tokens out of GitHub.

## Retry a release

Rerun failed jobs on the original tag with `gh run rerun "$run" --failed` to reuse the archive. If the desktop release is public and the artifact expired, rebuild just the editor from that same tag.

```sh
gh workflow run build-app.yml --ref "$tag" -f release_tag="$tag" -f platform=npm
```

An existing version must match the archive checksum. Never move the tag or replace a published version.

To use a corrected workflow on main, run one of these commands with the original tag. Builds always check out the tagged source. Use a new version for application changes.

```sh
gh workflow run build-app.yml --ref main -f release_tag="$tag" -f platform=release
gh workflow run update-homebrew.yml --ref main -f release_tag="$tag"
```

The first command publishes a draft and updates Homebrew. Since main cannot publish to npm, follow it with the npm command above. For asset-only repairs choose `windows`, `linux` or `all` (Windows and Linux). The second command only updates Homebrew for an already public build. A manual `build-macos.yml` run verifies signing without publishing.

## GitHub environments

Limit the two desktop environments below to main and `idee-v*` tags. Keep private values in environment secrets.

| Environment      | Secrets                                                                                | Variables                                                                         |
| ---------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| macos-release    | `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` | `APPLE_TEAM_ID`, `APPLE_SIGNING_IDENTITY`, optional `APPLE_CERTIFICATE_CHAIN_PEM` |
| homebrew-release | `TAP_APP_PRIVATE_KEY`                                                                  | `TAP_APP_CLIENT_ID`                                                               |

The certificate is a base64-encoded Developer ID Application PKCS#12 export. Use an app-specific Apple password. The GitHub App needs contents write access to `nkzw-tech/homebrew-tap`. The signing job verifies the team, signature, stapled ticket and version before the upload job receives the archive.

## Local builds

Install with `pnpm install --frozen-lockfile`. Run `pnpm package:app` for the unpacked app or `pnpm make` for distributables. Linux needs fakeroot and rpm. On macOS, `pnpm make:mac` uses the local Developer ID certificate when signing variables are set. The native macOS bridge requires Node headers and Xcode command line tools.
