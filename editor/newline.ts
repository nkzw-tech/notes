export const withFinalNewline = (content: string) =>
  content.endsWith('\n') ? content : content + '\n';

// The final newline belongs on disk even while the cursor is still on the last line.
export const matchesStorage = (draft: string, stored: string) =>
  draft === stored || withFinalNewline(draft) === stored;
