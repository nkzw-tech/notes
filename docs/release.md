## What’s new

- Jump between sections in Document, Markdown and Split views. Hover over the line at the top right of a note with at least two headings to see the table of contents.
- The dot follows your place as you scroll. The list stays open after a jump so you can go straight to another section.
- To hide the table of contents in every window, turn it off in **Settings → General**.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
