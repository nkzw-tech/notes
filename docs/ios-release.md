# Releasing Idee for iPhone and iPad

Start [the iOS workflow](../.github/workflows/build-ios.yml) manually. Publishing a [desktop release](distribution.md) leaves App Store Connect untouched.

**You submit the first version yourself.** Until App Store Connect reports a live iOS version, CI stops after preparing the listing and running a submission preview. Version `1.0` always requires manual submission. After that, running the workflow in `release` mode on a published tag submits the update for App Review and requests automatic release upon approval.

## Set up Apple once

1. [Register an explicit App ID](https://developer.apple.com/account/resources/identifiers/bundleId/add/) for `tech.nakazawa.idee`. Register the share extension ID `tech.nakazawa.idee.share` and enable the App Group `group.tech.nakazawa.idee` on both identifiers before signing. For development, change `IDEE_BUNDLE_ID` at the project level so the extension ID and group follow the host. Idee opens folders through Files. It doesn’t need a dedicated iCloud container.
2. [Create an iOS app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/) in [App Store Connect](https://appstoreconnect.apple.com/apps). Use **Idee by Nakazawa Tech**, English (U.S.), the registered bundle ID, SKU `idee-ios` and version `1.0`. The Home Screen label stays **Idee**. If the listing name is unavailable, ask the owner before changing it.
3. Check [Business](https://appstoreconnect.apple.com/business) for the Paid Apps Agreement, tax forms and banking details. [Apple requires the current agreement](https://developer.apple.com/help/app-store-connect/manage-app-pricing/set-a-price/) for paid downloads. The first preparation sets Japan as the base storefront at ¥300 if pricing has never been configured. Apple sets equivalent prices elsewhere. Compare the reported U.S. price with Winter Cup ($1.99). CI leaves existing schedules intact and never reprices an update.
4. In [Users and Access → Integrations](https://appstoreconnect.apple.com/access/integrations/api), create two [team API keys](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/) with the same issuer. Use App Manager for uploads and store metadata. Xcode needs a separate Admin key for automatic provisioning and [cloud signing](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/) on this team. Both keys grant access across apps. Keep the downloads private. CI writes the Admin key to a temporary file only during export. Verification and retries of an existing build omit it.
5. Set the following in the GitHub environment `ios-release`, restricted to the `main` branch and `idee-v*` tags. Keep the team ID aligned with the Apple developer team that owns the bundle ID.

```sh
gh variable set ASC_APP_NAME --env ios-release --body 'Idee by Nakazawa Tech'
gh variable set APPLE_TEAM_ID --env ios-release --body 'TEAM_ID'
gh variable set ASC_ISSUER_ID --env ios-release --body 'ISSUER_ID'
gh variable set ASC_KEY_ID --env ios-release --body 'KEY_ID'
gh secret set ASC_PRIVATE_KEY --env ios-release < ~/Downloads/AuthKey_KEY_ID.p8
gh variable set ASC_SIGNING_KEY_ID --env ios-release --body 'SIGNING_KEY_ID'
gh secret set ASC_SIGNING_PRIVATE_KEY --env ios-release < ~/Downloads/AuthKey_SIGNING_KEY_ID.p8
gh secret set ASC_REVIEW_CONTACT --env ios-release
```

At the last prompt paste a single JSON object with the review contact’s actual details. Include the country code. Keep personal details out of the repository and shell history.

```json
{ "first-name": "FIRST", "last-name": "LAST", "email": "EMAIL", "phone": "+COUNTRYCODE_NUMBER" }
```

You can also enter the review contact directly for a version in App Store Connect. Set the secret for future unattended submissions.

## Build with the selected SDK

The iOS job uses the `xcode-27` runner and selects Xcode 27.3 explicitly. When upgrading, update `DEVELOPER_DIR` and the expected SDK version together in the workflow. The release script checks the SDK recorded in the archive and keeps the deployment target at iOS 17.0.

## Prepare the first build

Run these from the repository. The first command checks the screenshots and unsigned archive without Apple credentials. The second signs, uploads and prepares the version without submitting for review.

```sh
gh workflow run build-ios.yml --ref main -f mode=verify
gh workflow run build-ios.yml --ref main -f mode=prepare
```

The [workflow summary](https://github.com/nkzw-tech/idee/actions/workflows/build-ios.yml) links to the version and records the build number. CI attaches that exact build, sets the Productivity category, and applies the [description, review instructions and screenshots](../ios/store). It checks the signed app, metadata and public URLs. CI skips matching screenshots and leaves existing images in place. Review the ordering and remove obsolete images in App Store Connect.

Before choosing [Submit for Review](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app/), check the following in App Store Connect.

- Confirm agreements, price, territories and applicable trader details. Review availability on Apple silicon Macs given the separate desktop app.
- Complete the age rating and content rights questions for a local editor. The reviewer can use an empty local folder without an account.
- Review and publish the [app privacy answers](https://developer.apple.com/app-store/app-privacy-details/). The [privacy manifest](../ios/PrivacyInfo.xcprivacy) declares no tracking or developer data collection. Check that the [privacy policy](privacy.md) and [support address](support.md) are accurate.
- Confirm [export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/). The build declares no non-exempt encryption. It uses system APIs for file checksums.
- Check the review contact, build number, screenshots and automatic release setting. Submitting the first version authorizes publication after approval.

Run `ios/tests/run.sh` on macOS to test the queue and attachment handling. On a signed device, open a test workspace, share a link from Safari to an existing note, then reopen Idee. Confirm that the link appears once and that a queued image resolves after moving its note.

The development app with bundle ID `tech.nakazawa.Notes` stays installed separately. Finish saving any local drafts and reopen the same external folder in the new app. Bookmarks, settings and local app data don’t move between IDs.

## Updates and retries

When planning an iOS update, update [what’s new](../ios/store/changes.txt) before tagging. The selected tag supplies the numeric version, including when it has a beta suffix. For example, `idee-v1.0.0-beta.2` and `idee-v1.0.0` both map to `1.0`. Once it is live, use a new version such as `idee-v1.0.1`. CI won’t replace a version under review or already released.

For an iOS-only release, match the root package version and append `-ios` to the signed tag (for example, `idee-v1.3.0-ios`). Publish the GitHub release with `--latest=false` to keep desktop downloads on the last desktop release. This suffix skips the desktop and npm workflow.

To submit an update, choose the published tag you want to send to Apple.

```sh
gh workflow run build-ios.yml --ref idee-v1.0.1 -f mode=release
```

If validation fails after upload, fix the missing information and resume the same build. Substitute the build number from the run summary. For a later tagged release, select the original published tag containing the workflow.

```sh
gh workflow run build-ios.yml --ref main -f mode=prepare -f build_number=10
gh workflow run build-ios.yml --ref idee-v1.0.1 -f mode=release -f build_number=10
```

Omit `build_number` for a new binary. CI looks up the next number in App Store Connect. Download the crash symbols from the original run within the repository’s five-day retention window. A retry with a build number skips signing and upload.

## Replace a waiting update

Use **upload** on the intended commit to sign and upload a new version without changing the current submission. The summary shows existing version states and the processed build number.

Once the same commit has a published tag, choose **release** on that tag. Enter the processed build number in **build_number**. To replace an older version, enter the exact queued version and build in **replace_waiting**, such as `1.1.1:13`. Leave this field empty for ordinary releases. Withdrawing the old submission resets its queue position.

The workflow checks the replacement build and encryption declaration first. It only withdraws a single matching item still waiting for review and reuses the editable listing. If submission fails after the version has changed, resume the uploaded build without **replace_waiting**.

For an update already in review, use `prepare` on main with `replace_in_review` set to the exact active version and build, plus `build_number` for the validated replacement. This cancels the active review and loses its queue position. Only do this with explicit approval. Submit the prepared version using `release` on the matching published tag with the replacement build number and both replacement fields empty.
