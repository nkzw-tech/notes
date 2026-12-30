# Idee editor

```sh
npm install @nkzw/idee-editor
```

Use the editor in a React app with Apollo and a bundler that handles CSS imports. The npm package includes JavaScript, type declarations and styles. Load `@nkzw/design/apollo.css` in the app and set `data-nkzw="auto"` on an ancestor.

```tsx
import { EditorFeedback, PersistentMarkdownEditor } from '@nkzw/idee-editor';

<EditorFeedback>
  <PersistentMarkdownEditor
    key={note.id}
    document={note}
    adapter={adapter}
    mode="Document"
    ref={editor}
  />
</EditorFeedback>;
```

A note has an `id`, Markdown `content` and a `version`. The adapter’s `save` method receives the last document and the new content. Compare the version before replacing a file and return `{ status: 'saved', document }` or `{ status: 'conflict', document }` with the current disk version. Call `editor.current.applyExternalChange(note)` for external updates. Await `editor.current.flush()` before switching notes or closing. Keep the editor open if the flush returns false.

Use `FileStrip` for horizontal tabs. Pass the ordered paths in `nav.tabs` along with `active`, `open`, `close`, `reorder` and `togglePin`. Use `nav.pins` to mark pinned paths in place. For a separate leading group, pass the `tabs` and `pinnedCount` returned by `groupFileTabs(paths, pins)`. Right-click or press Shift+F10 to pin or close a tab. Drag tabs or press Alt+Shift+Left or Right to reorder within a group. Persist the array received by `reorder` in the host.

To support pasted, dropped and selected images, pass `onUploadAsset(file)` and `resolveImage(href)`. Store the file first and return a Markdown-safe relative path from the upload callback. Resolve that path to a local data or blob URL for the rich preview. Use `editor.current.chooseImage()` for a file picker. Set a restrictive `img-src` policy in the host document to block remote images during initial rendering. Idee uses `img-src data: blob:`.

### Quick capture

Import `appendText` or `prependText` from `@nkzw/idee-editor/capture` and pass the current Markdown and the new entry. Both return Markdown with the existing line endings. Prepending keeps front matter and a leading level-one heading above the entry. The caller handles saving.
