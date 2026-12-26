## What’s new

- Rename folders in the sidebar with Return, F2 or the context menu. Open tabs, pinned notes and folder colors follow the new name.
- Find and edit `.txt` files and extensionless `README` files alongside your notes. The sidebar respects `.gitignore` for these files and avoids duplicate entries.
- Use Tab and Shift+Tab to nest lists, indent code and move between table cells in the document editor. Press Escape first to move focus out of either editor.
- Choose your theme, document text size, workspace accent and format-on-save preference in **Settings → General**.
- Run `idee` to open the Mac app, or pass a file or folder to open it directly, even on first launch.

## Install Idee

**Mac with Apple Silicon** — Download the `Idee-darwin-arm64` ZIP, unzip it and drag Idee to Applications. Or use Homebrew.

```sh
brew install --cask nkzw-tech/tap/idee
```

To update an existing Homebrew installation, run `brew update && brew upgrade --cask nkzw-tech/tap/idee`.

**Moving from Notes** — Quit Notes first. Open the same folder in Idee and choose **Use files as they are**. Once you’ve checked your files, remove the old cask with `brew uninstall --cask nkzw-tech/tap/notes`. Avoid `--zap` because the apps share local settings.

**Windows** — Extract the entire x64 ZIP and run `Idee.exe`.

**Linux** — Install the x64 DEB or RPM for your distribution.
