import { displayPath, type AttachedFolder } from './attached.ts';
import type { MeetingDocument } from './content.ts';

const normalize = (value: string) => value.trim().toLowerCase();

const groupOrder: Record<MeetingDocument['group'], number> = {
  Archive: 6,
  Docs: 0,
  Interviews: 2,
  'Meetings Overview': 3,
  People: 5,
  Reports: 1,
  'Upcoming Meetings': 4,
};

export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

// Prefer literal matches, then words separated by filename punctuation, then
// an ordered subsequence. Spaces in a query never require spaces on disk.
export function fuzzyMatcher(query: string) {
  const literal = normalize(query);
  const words = literal.replaceAll(/\s+/g, ' ');
  const compact = words.replaceAll(' ', '');
  return (text: string) => {
    const value = normalize(text);
    const index = value.indexOf(literal);
    if (index !== -1) {
      return index * 2 + value.length - literal.length;
    }
    if (words !== compact) {
      const start = value.replaceAll(/[\s._/\\-]+/g, ' ').indexOf(words);
      if (start !== -1) {
        return 5 + start * 2 + value.length - words.length;
      }
    }

    let first = -1;
    let previous = -1;
    let gaps = 0;
    for (const char of compact) {
      const next = value.indexOf(char, previous + 1);
      if (next === -1) {
        return Infinity;
      }
      if (first === -1) {
        first = next;
      } else {
        gaps += next - previous - 1;
      }
      previous = next;
    }
    return 100 + first * 2 + gaps * 3 + value.length;
  };
}

export function rankedPaths(
  paths: Array<string>,
  query: string,
  documents?: ReadonlyMap<string, MeetingDocument>,
  folders: Array<AttachedFolder> = [],
) {
  if (!query.trim()) {
    return paths.slice(0, 100);
  }
  const score = fuzzyMatcher(query);
  const matches = [];
  for (const path of paths) {
    const document = documents?.get(path);
    const rank = Math.min(
      score(basename(path)),
      document ? score(document.title) : Infinity,
      score(displayPath(path, folders)) + 50,
      document ? score(document.group + ' ' + (document.cue ?? '')) + 250 : Infinity,
    );
    if (Number.isFinite(rank)) {
      matches.push({ path, rank });
    }
  }
  return matches
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 100)
    .map(({ path }) => path);
}

export function palettePaths(
  documents: ReadonlyArray<MeetingDocument>,
  tabs: Array<string> = [],
  files: Array<string> = [],
) {
  const notes = [...documents].sort((a, b) => groupOrder[a.group] - groupOrder[b.group]);
  return [...new Set([...tabs, ...notes.map(({ path }) => path), ...files])];
}

// Only search Markdown already loaded by this workspace. Never fetch a cloud
// placeholder or open a project file to populate the command palette.
export function excerptMatches(documents: ReadonlyMap<string, MeetingDocument>, query: string) {
  const needle = query.trim();
  const matches = new Map<string, { after: string; before: string; match: string }>();
  if (!needle) {
    return matches;
  }
  const pattern = new RegExp(needle.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`), 'iu');
  for (const { content, hash, path } of documents.values()) {
    if (hash === 'cloud-only') {
      continue;
    }
    const found = pattern.exec(content);
    if (!found) {
      continue;
    }
    const start = found.index;
    const end = start + found[0].length;
    const left = Math.max(0, start - 42, content.lastIndexOf('\n', start) + 1);
    const right = Math.min(end + 88, (content.indexOf('\n', end) + 1 || content.length + 1) - 1);
    matches.set(path, {
      after:
        content.slice(end, right) + (right < content.length && content[right] !== '\n' ? '…' : ''),
      before: (left > 0 && content[left - 1] !== '\n' ? '…' : '') + content.slice(left, start),
      match: found[0],
    });
    if (matches.size === 100) {
      break;
    }
  }
  return matches;
}
