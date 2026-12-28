## What’s new

- Follow links in Document, Markdown and Split views with ⌘-click on Mac or Ctrl-click on Windows and Linux. In Markdown source, you can click the label or the destination.
- Linked text files open in Idee. PDFs and other documents open in their default app. Idee asks before opening files outside the current folder.
- Right-click a tab to pin it, or drag tabs to reorder them without switching files. Idee remembers the order.

Build with the same Markdown editor and file tabs using [`@nkzw/idee-editor@beta`](https://github.com/nkzw-tech/idee/tree/idee-v1.0.1-beta.3/editor).

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
