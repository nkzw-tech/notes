## What’s new

- Open large code files without a blank flash. Idee keeps the current editor visible until the next file is ready.
- Idee preloads local files when you highlight a search result or hover over a tab or file in an attached folder. Hovering won’t start an iCloud download.
- Open large projects faster. Windows share a file index that refreshes when files or ignore rules change.
- Track iCloud downloads and retry failed transfers without shifting the text you’re editing.
- The iPhone project includes a new app icon, a fix for the blank screen at launch and a swipe gesture to open the sidebar.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.

The iPhone app is available as an [Xcode project](https://github.com/nkzw-tech/idee/tree/idee-v1.0.0-beta.2/ios).
