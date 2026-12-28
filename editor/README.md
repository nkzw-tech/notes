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

Use `FileStrip` for horizontal tabs. Pass the ordered paths in `nav.tabs` with pinned paths first, along with `active`, `pinnedCount`, `open`, `close`, `reorder` and `togglePin`. Right-click or press Shift+F10 to pin or close a tab. Drag tabs or press Alt+Shift+Left or Right to reorder within a group. Persist the array received by `reorder` in the host.
