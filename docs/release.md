## What’s new

- Press ⌘N on Mac or Ctrl+N on Windows and Linux to create a note and edit its filename in the sidebar. Add Shift to open a new window.
- Save text, links or images from any app with Quick Capture. Choose a shortcut in Settings and send each capture to a new note or an existing file.
- Paste images into Markdown notes. Idee saves each image beside the note in an `assets` folder and inserts a relative link.
- Search inside downloaded notes with Quick open, jump to matching passages and undo file moves and renames.
- Follow links in both editors, pin and reorder tabs, and navigate headings with the table of contents.
- Capture, append and search from the terminal with [the Idee CLI](https://github.com/nkzw-tech/idee/tree/idee-v1.1.0#quick-capture).

Use [`@nkzw/idee-editor`](https://www.npmjs.com/package/@nkzw/idee-editor) to bring the Markdown editor and file tabs into a React app.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
