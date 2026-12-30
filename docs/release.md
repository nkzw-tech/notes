## What’s new

- On Mac, run `idee .` to open the current folder even when Idee is already running.
- [Idee 1.3 for iPhone and iPad](https://github.com/nkzw-tech/idee/releases/tag/idee-v1.3.0-ios) brings a native sidebar and toolbar.
- Apps using `@nkzw/idee-editor` can now append or prepend Markdown with [quick capture](https://github.com/nkzw-tech/idee/tree/idee-v1.3.0/editor#quick-capture). New entries keep the note’s line endings, front matter and title intact.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
