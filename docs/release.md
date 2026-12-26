## What’s new

- Start typing in a blank window to create a note. Each window remembers its own editor mode.
- Open files in tabs and find them with fuzzy search in Quick open and the command palette. Folder trees start collapsed.
- Use Tab and Shift+Tab to indent and outdent Markdown lists. Editing a note keeps compact lists compact, and saving keeps the final newline visible in Markdown source.
- Group meetings, interviews and direct reports by folder without maintaining a separate registry.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.

The iPhone app is available as an [Xcode project](https://github.com/nkzw-tech/idee/tree/main/ios).
