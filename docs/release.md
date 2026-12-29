## What’s new

- Open **Note actions → Version history** to compare and restore recent versions of a note on this device.
- Keep typing while iCloud Drive downloads an update. Idee combines independent edits and asks you to review overlapping changes.
- Choose exactly which files to organize when adding a workspace. You can also remove a workspace from Idee without deleting its files.
- Moving a folder to the Trash now includes its contents after confirmation.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
