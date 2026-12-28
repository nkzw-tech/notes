## What’s new

- In Markdown source, Enter adds the next bullet, checkbox or numbered item directly below the current one. Existing blank lines stay in place.
- Press Enter on an empty item to leave the list or move up one level in a nested list.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
