import { diff3Merge } from 'node-diff3';
import { withFinalNewline } from './draftRecovery.ts';

// Only run on divergent saves. Keep expensive cases and overlapping edits in
// explicit review. In particular, never reinsert a deleted section on a guess.
export function mergeNote(base: string, mine: string, disk: string) {
  if (!base || !mine || !disk || Math.max(base.length, mine.length, disk.length) > 128 * 1024) {
    return null;
  }
  const lines = [mine, base, disk].map((text) => withFinalNewline(text).split('\n'));
  if (lines.some((list) => list.length > 1000)) {
    return null;
  }
  const blocks = diff3Merge(lines[0], lines[1], lines[2]);
  if (blocks.some((block) => block.conflict)) {
    return null;
  }
  return blocks.flatMap((block) => block.ok ?? []).join('\n');
}
