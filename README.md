# Idee

Idee is a local-first Markdown and text editor built with [Apollo](https://design.nakazawa.tech).

![A hiking checklist open in Idee beside the same ridge.md file in Finder](docs/idee.png)

[Download the 18-second launch video](https://github.com/nkzw-tech/idee/releases/download/idee-v1.0.0-beta.2/Idee-launch.mp4) (MP4, 17 MB)

Choose a folder on your device or in iCloud Drive and switch between a formatted document and Markdown source. The desktop app uses Electron. The [iPhone and iPad app](ios/Idee.xcodeproj) uses a native Swift sidebar and toolbar with the same editors in WebKit.

## Install Idee

[Download Idee for Mac, Windows or Linux](https://github.com/nkzw-tech/idee/releases/latest).

- **Mac with Apple Silicon** — On macOS 13 or newer, unzip the Mac download and drag `Idee.app` into Applications.
- **Windows x64** — Extract the ZIP and open `Idee.exe`.
- **Linux x64** — Install the DEB or RPM package for your distribution.

On a Mac you can also install the app and the `idee` terminal command with [Homebrew](https://brew.sh).

```sh
brew install --cask nkzw-tech/tap/idee
```

If you used Notes, quit it first. Open your folder in Idee and choose **Use files as they are**. Once you’ve checked your files, run `brew uninstall --cask nkzw-tech/tap/notes` to remove the old cask. Avoid `--zap` because the two apps share local settings.

## Using Idee

Start with just notes or add any combination of **Meetings**, **Interviews** and **Direct reports** when adding a workspace. You can change individual tools in Settings. Each workspace has its own accent color, tools, pin list, covers and editor preference on each device.

Notes start without a cover. Choose **Add cover** in the note menu to pick a local image. Idee keeps a resized copy on this device and leaves the Markdown file unchanged. On desktop, use the library icon to browse recent notes. Collapse the sidebar to focus on the current note. On wide screens, the columns icon opens the document and source side by side. Both panes write to the same Markdown file.

Open **Schedule** or **People** to group notes by time or person. New entries keep the optional person and scheduled time in the Markdown file.

Use <kbd>⌘</kbd><kbd>P</kbd> to search and switch between files. Use <kbd>⌘</kbd><kbd>K</kbd> to open the command palette. With text selected in either editor, it opens the link editor instead. Paste a URL over selected text to link it directly. With text selected, <kbd>⌘</kbd><kbd>Shift</kbd><kbd>B</kbd> toggles a blockquote. With no selection it toggles the sidebar. On Windows/Linux, use <kbd>Ctrl</kbd> instead of <kbd>⌘</kbd>.

In the document editor, use Tab and Shift+Tab to nest and lift list items, indent and outdent code, or move between table cells. In Markdown source, the same keys indent and outdent list items or selected lines. In either editor, press Escape followed by Tab or Shift+Tab to move focus out.

In Document, Markdown and Split views, ⌘-click a link (Ctrl-click on Windows and Linux) to follow it. In Markdown source you can click either the label or the destination. Text files open in Idee, web links open in your browser and files such as PDFs open in their default app. Idee asks before opening a file outside the folder.

In Markdown source, Option-click to add or remove a cursor, or press ⌥⌘↑ or ⌥⌘↓ to add one above or below. Press ⌘D to select a word and repeat to add the next match. Use ⌃⌘G to select all matches (Ctrl+Shift+L on Windows and Linux). Shift+Option-drag selects a column. Shift+Option+I puts a cursor at the end of each selected line. Escape returns to one cursor.

Use ⌘F to search the active editor and Enter or Shift+Enter to jump between matches. Press Escape to return to the editor. In Markdown source and code, ⌘⌥F opens find and replace. Use ⌘⇧F to focus the sidebar search.

In notes with at least two headings, hover over or tap the line at the top right to jump between sections. The table of contents works in Document, Markdown and Split views. Turn it off for all windows on this device in **Settings → General → Table of contents**.

On desktop, use ⌘+ and ⌘− to adjust editor text in the current window. Press ⌘0 to restore the 15px default in Document, Markdown and code editors. You can also change it in **Settings → General → Document text size**. Use Ctrl on Windows and Linux.

On desktop, ⌘S or Ctrl+S formats Markdown and supported source files with Oxfmt. **Settings → General → Format on save** changes this for all windows on this device. Idee reads the closest static Oxfmt configuration or Vite+ `fmt` block in the folder or its parents without running project code. The fallback uses single quotes, sorted imports without blank lines between groups and sorted package scripts.

**Settings → General → Theme** switches between light and dark or follows the system. It applies to all windows and workspaces on this device.

Idee autosaves after 100 ms of inactivity without formatting. Saves add a missing final newline, including when formatting is off. Simply opening a file leaves it untouched.

Use <kbd>⌘</kbd><kbd>Shift</kbd><kbd>C</kbd> to copy the entire active note as Markdown, including unsaved edits. Ordinary <kbd>⌘</kbd><kbd>C</kbd> still copies the selection.

Press <kbd>⌘</kbd><kbd>N</kbd> (<kbd>Ctrl</kbd><kbd>N</kbd> on Windows/Linux) to create a note in the current workspace. Type a filename and press Enter to finish renaming it.

Open another window with **File → New Window** or <kbd>⌘</kbd><kbd>Shift</kbd><kbd>N</kbd> (<kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>N</kbd> on Windows/Linux) to view notes side by side. New windows and the space left after closing the last tab start with a blank editor. Start typing to save a note as `untitled.md` in the workspace root. If that name is taken, Idee uses `untitled (1).md`, then `untitled (2).md` and so on. Open an existing file with <kbd>⌘</kbd><kbd>P</kbd> or <kbd>Ctrl</kbd><kbd>P</kbd>. Each window navigates independently, and saved edits update other windows on the same workspace. Idee can combine independent edits and asks you to review overlapping changes. Each window keeps its own crash recovery draft.

New windows inherit the focused window’s editor mode and sidebar layout. Switch between Document, Markdown and Split independently in each window. Quitting the app restores all open windows on the next launch, including their notes, editor mode, sidebar visibility and width, expanded sections, and window positions. Closing a window with <kbd>⌘</kbd><kbd>W</kbd> removes it from that session. If you close every window, the next window uses the last closed window’s editor mode and layout.

## Workspaces

Choose your tools, then pick a folder on your device or in iCloud Drive. Idee fills in the folder name. You can change the display name without renaming the folder.

- **Use files as they are** opens existing Markdown in place. New regular notes go in the top level of the folder.
- **Organize by tool** previews folders for your selected tools. Each file stays in place unless you select a destination and confirm the move. Check relative links before moving files.
- **Choose another folder** leaves the selection untouched.

Idee finds visible `.md` and `.markdown` files in the folder and its subfolders. It skips hidden paths, symbolic links, `node_modules`, template filenames starting with `_` and the root `AGENTS.md`. Opening a folder adds no templates or configuration. Creating a tool-specific note can create its corresponding folder on demand.

On desktop, the folder tree also shows `.txt` files and files named `README` without an extension. Search for them by name or path and edit them as plain text. The tree respects `.gitignore` for these files.

Use the pen beside a folder to create a note inside it. To rename a note or folder, right-click it and choose **Rename**, or focus its name and press Return or F2.

### Group notes by tool

In **Settings → Tools**, enable the tools you use and turn on **Group notes by tool**. This changes the sidebar without moving files. Turn it off to browse all files by folder. Folders for disabled tools stay in the tree.

| Folder             | Tool           | Sidebar section   |
| ------------------ | -------------- | ----------------- |
| `people/`          | Meetings       | People            |
| `people/upcoming/` | Meetings       | Upcoming Meetings |
| `people/archive/`  | Meetings       | Archive           |
| `meetings/`        | Meetings       | Meetings Overview |
| `interviews/`      | Interviews     | Interviews        |
| `reports/`         | Direct reports | Reports           |

Keep ordinary notes at the root, in `docs/` or in any other folder. Move an upcoming one-on-one into `people/` after meeting. A person note with an `**Archived:** YYYY-MM-DD` field also appears in Archive.

New notes use the title for the filename. No counter or registry is required. To customize the built-in templates, add an optional `_template.md` with a first-line heading in `people/`, `interviews/` or `reports/`. Put custom interview questions in `interviews/_behavioral.md`.

### Open files and folders

Use **File → Open File…** (⌘O or Ctrl+O) to edit individual Markdown, text or code files in their own windows. On iPhone, use **Settings → Workspaces → Open Markdown file** to choose a file in Files. Use **File → Open Workspace…** (⌘⇧O or Ctrl+Shift+O) to switch folders on desktop. Idee remembers folder paths in `~/.config/nkzw-notes/config.json`.

On macOS, run `pnpm package:app` and `pnpm install:cli` in this checkout once. The helper links into `~/.local/bin` and opens this build of Idee.

Run `idee` on its own to open the app. On first launch, Idee guides you through choosing a workspace. Pass a file or folder to skip setup and open it directly, even if you’ve never used Idee.

```sh
idee
idee .
idee ../project README.md
idee src/main.ts
idee "Project notes/Plan.markdown"
```

From the terminal, each folder opens in its own window. Opening it again brings that window forward. A new project starts with the root README when available and shows visible folders, including empty ones, alongside notes and plain text. Use ⌘P or Ctrl+P to open other text files. Idee leaves your workspace list and the folder contents alone. A single file opens without a sidebar.

### Quick capture

Open **Settings → Quick capture** and choose **Try Quick Capture** to save text, links or images while you work. Paste or drop links, text or an image into the editor. The composer follows the selected file’s open editor or the current window’s editing mode. Pick a workspace and an existing Markdown file like `todo.md`, or create a new note each time. **Append** adds entries at the end. **Prepend** adds them at the top, below any front matter and leading `#` title. If you delete the default file, Idee switches back to **New note**. If the file is temporarily unavailable, choose another destination for that capture. Press ⌘↵ to save or Escape to keep a draft.

Use **File → Quick capture…** in Idee. To capture from any app, turn on **Enable Quick Capture** in Settings and press ⌃⇧N on Mac or Ctrl+Shift+Space on Windows and Linux. Click the shortcut to record a different one. The window starts at the bottom right of the screen with your pointer. Pick another position in the grid.

`idee capture` opens the panel. With text it saves to your configured destination. Pass `--workspace` to capture a new note in another folder. `idee search` searches the current directory unless you specify a folder. Use `idee ./capture` or `idee -- capture` for a path named like a command.

```sh
idee capture "Take the coastal train" --workspace ./Trips
idee append Trips/Weekend.md "Stay for sunset."
git diff --stat | idee append release.md
idee search "sunset" --workspace ./Trips --json
```

When creating a new note, Idee uses the first line as the filename and adds a suffix if the name is taken. Append needs an existing Markdown file. Relative paths start in the current directory or in the folder passed to `--workspace`. Idee checks for unsaved edits in open windows, preserves the original text and skips formatting. Download cloud-only files before appending.

Both commands print the saved path after the local write succeeds. Search prints `path:line: excerpt` for each matching line and exits with code 1 for no matches. Errors go to standard error with exit code 2. Use `--json` for structured results. If a write loses its reply, repeat the same command and input with the `--id` shown in the error so Idee can check the previous write before retrying.

### Finding and organizing notes

Quick open also searches the contents of downloaded Markdown notes in your workspace. Choose a highlighted excerpt to jump to the passage. After a file move or rename, choose **Undo** in the notification or press ⌘Z outside a text field. If the file changed or another file now occupies its old path, Idee leaves both alone.

Paste an image into a workspace note or choose **Insert image…** in the note menu. Idee copies it into an adjacent `assets` folder and writes a relative Markdown link. Keep that folder with your notes when copying them elsewhere.

On iPhone, share text, a web link or a picture to Idee. The share sheet queues it privately on that device. Open the destination workspace in Idee to finish saving it.

To work in the same window, drag one or more folders into Idee or choose **File → Add Folder to Window…**. Each folder has its own sidebar tree. Use its menu to show only open files, change how Markdown opens, open a separate window or close the folder. Closing a folder saves pending edits and removes its tabs without deleting any files. These folders belong to the window and stay out of your workspace list. A Git repository can still be a regular notes workspace.

On desktop, use **Quick open** (⌘P or Ctrl+P) to find a file across the window by name, path or workspace note title. Opening a file from the sidebar or Quick open adds a tab to the toolbar. Reopening the same file selects its tab. Open files outside the folder tree appear separately in the sidebar. Switch tabs with Ctrl+Tab and close a tab with ⌘W or Ctrl+W. You can also keep the note beside the code.

Quick open skips ignored and hidden project files. Use the file picker to open one directly. Idee edits UTF-8 and BOM-marked UTF-16 text files up to 8 MiB. Code and plain text retain their original line-ending convention and encoding.

For development you can also select a workspace at startup:

```sh
NOTES_WORKSPACE=/absolute/path/to/workspace pnpm dev
pnpm electron -- --workspace=/absolute/path/to/workspace
```

## Sharing folders and files

Use **Settings → Workspaces → Add workspace** for each folder. Choose a name and accent color when adding the folder. Change its name in **Settings → Workspaces** and its accent color in **Settings → General**. Workspace names always stay on this device.

To use a folder shared from another Apple Account, accept the iCloud Drive invitation in Files or Finder and add the folder on each device. Idee uses the folders available to the device and has no Apple Account sign-in of its own.

Choose **Share → File** for one note or **Share → Folder** for the whole workspace. On Mac and iPhone, Idee opens the system sharing menu. Choose Collaborate where available and select permissions in the system UI. If you only see ways to send a copy, use **Open in Finder** or Files to manage the iCloud invitation. Sharing a folder includes every file in it.

## Sync and offline access

Idee edits Markdown files in place. Local folders stay local. iCloud Drive handles transfers for files in iCloud, including folders shared from another Apple Account. A successful save means the file was written to the device. Changes reach other devices when the file provider delivers them.

- Choose **Download** for a cloud-only note or **Settings → Workspaces → Download remaining notes** when there are more. To prevent eviction, use Keep Downloaded in Finder or Files where available.
- You can type while iCloud downloads a newer version of an open note. Idee keeps a local draft and retries the save when the file is current. It checks the version on disk and can combine edits to separate lines.
- Open **Note actions → Version history** to compare or restore recent edits to a workspace note. History stays on this device and follows the workspace and file path. Idee keeps up to 20 versions per note, subject to a shared limit of 300 versions or about 32 MB of text.
- If two edits overlap, choose **Compare changes** to merge them or keep both copies. If Apple reports unresolved iCloud versions, **Keep all versions** preserves the current note and saves each available alternate alongside it before resolving that version. Other people with access to the folder can see those copies.
- For optional preference sync, enable **Settings → Workspaces → Sync preferences** on each device and select the same separate, private iCloud Drive folder. Use a different folder for each set of preferences. Idee stores the accent, sidebar layout and enabled tools in `Idee settings.json`. Names, file paths, pins, covers and recovery drafts stay local. If both devices change settings, choose which version to use. Switching sync off leaves the file in place.

## reMarkable

Turn on **Settings → Tools → reMarkable and PDF tools** to show these tools in all workspaces on this device. They start hidden. Turning them off keeps your attachments.

Open a note and choose **reMarkable**. Pick a writing margin or an extra page and export the PDF through the reMarkable app or USB. In **Annotations**, attach a returned PDF or paste text converted on the tablet and review it before appending. Attached PDFs live in this device's app storage. Keep the originals when moving devices or clearing application data.

## iPhone and iPad

Idee reopens the last note you viewed in each workspace. If there’s no note to reopen, start typing in the empty editor to create one. On iPhone, swipe right from the left edge or tap the sidebar button to browse or search your files. On wider iPads the sidebar stays alongside the editor. Tap the clock for recent notes, or touch and hold a note or folder for file actions.

See the [App Store release guide](docs/ios-release.md), [support](docs/support.md) and [privacy policy](docs/privacy.md).

Run `pnpm install --frozen-lockfile` and `pnpm exec vpr build` before opening `ios/Idee.xcodeproj` in Xcode. Rebuild the web assets after editing React code. Choose the Idee scheme and an iPhone simulator, or select your signing team and a unique bundle identifier for a device. Choose a dedicated folder in Files. iCloud Drive requires a signed-in device. The native bridge keeps folder bookmarks and coordinates file access.

## Development

Idee requires Node.js 23 or newer and pnpm 12.

Vite+ runs development, builds, tests, linting, formatting, and type checks, using the same tooling setup as Codiff. Run `pnpm check` to validate the repository or `pnpm exec vp check --fix` to apply formatting and lint fixes. `pnpm install` configures the staged checks that run before commits.

```sh
pnpm install
pnpm test
NOTES_WORKSPACE=/absolute/path/to/workspace pnpm dev
```

In another terminal, launch Electron against the development renderer:

```sh
pnpm dev:app
```

Build the standalone application and distributable for your current platform with:

```sh
pnpm make
```

On Apple Silicon, the packaged app is written to `out/Idee-darwin-arm64/Idee.app`, and its ZIP is written under `out/make/`. Use `pnpm package:app` to create only the unpacked application. Signing and notarization are enabled when the corresponding Apple environment variables are provided.

On macOS, development and packaging also compile the optional Clear Liquid Glass bridge using the public AppKit API. Building it requires an Xcode or Command Line Tools SDK for macOS 26 or newer and Node.js development headers (`NOTES_NODE_HEADERS` can override their location). `pnpm native:build` builds the universal Node-API binary separately; `pnpm exec electron scripts/glass-smoke.cjs` checks native attachment, clipped corners, focus changes and typing, resizing, movement, visibility, toggling, and window isolation on macOS 26+. The glass lives in a non-activating child panel immediately behind the editor, so taking keyboard focus doesn't change its frosting. Its decorative edges extend beyond a clip matching the window corners; Transparency mode disables the foreground window shadow to avoid text-shaped shadows at high transparency. Other platforms skip this bridge. Cmd+K offers two independent toggles: Transparency mode (Clear Liquid Glass at 99% background transparency) and Keep window on top. Both start off when Idee opens; normal appearance remains the default.

Persistence changes must preserve the [save ownership rules and stress tests](docs/persistence.md). After building, `pnpm test:soak` exercises six real minutes of typing and a save-aware quit in a disposable Electron workspace.

Measure startup with `pnpm exec electron scripts/startup-benchmark.cjs 500 6` after building. It opens six real Electron windows against 500 fictional notes in a temporary workspace, reports time to editable content and whether a loading screen appeared, and quits through the save-aware lifecycle. See [Startup](docs/startup.md) for the startup path and measurement limits.

## Releases

GitHub Actions builds all three desktop platforms, updates Homebrew and publishes [the reusable Markdown editor](editor/README.md) to npm. See [Distribution](docs/distribution.md) for signing, publishing and retries.

## Privacy

Workspace Markdown and metadata are loaded at runtime and excluded from the application bundle. The repository contains only generic starter templates and fictional test data. Please do not include personal workspaces in issues or pull requests.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © Nakazawa Tech
