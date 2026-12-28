export type StoredDocument = {
  content: string;
  hash: string;
  mtimeMs: number;
  path: string;
};

export type StoredDocumentChange =
  | { deleted: true; path: string }
  | { deleted: false; document: StoredDocument; path: string };

export const applyStoredDocumentChanges = (
  documents: ReadonlyArray<StoredDocument>,
  changes: Iterable<StoredDocumentChange>,
) => {
  const byPath = new Map(documents.map((document) => [document.path, document]));
  for (const change of changes) {
    if (change.deleted) {
      byPath.delete(change.path);
    } else {
      byPath.set(change.path, change.document);
    }
  }
  return [...byPath.values()];
};

export type MeetingDocument = StoredDocument & {
  archived: boolean;
  cue: string | null;
  group:
    | 'Docs'
    | 'Archive'
    | 'Interviews'
    | 'People'
    | 'Reports'
    | 'Meetings Overview'
    | 'Upcoming Meetings';
  heading?: string;
  id: string;
  title: string;
};

const decodeCharacterReferences = (value: string) =>
  value.replaceAll(
    /&(?:#(\d+)|#x([\da-f]+)|amp|apos|gt|lt|quot);/gi,
    (reference, decimal: string | undefined, hexadecimal: string | undefined) => {
      if (decimal || hexadecimal) {
        const codePoint = Number.parseInt(decimal ?? hexadecimal!, decimal ? 10 : 16);
        return Number.isSafeInteger(codePoint) && codePoint <= 0x10_ff_ff
          ? String.fromCodePoint(codePoint)
          : reference;
      }

      return (
        {
          '&amp;': '&',
          '&apos;': "'",
          '&gt;': '>',
          '&lt;': '<',
          '&quot;': '"',
        }[reference.toLocaleLowerCase()] ?? reference
      );
    },
  );

const decodeMarkdownEscapes = (value: string) =>
  value.replaceAll(/\\(.)/g, (match, character: string) =>
    /[!-/:-@[-`{-~]/.test(character) ? character : match,
  );

const decodeSidebarText = (value: string) =>
  decodeMarkdownEscapes(decodeCharacterReferences(value));

const decodeSidebarLine = (value: string) =>
  decodeSidebarText(value)
    .replace(/\\\s*$/, '')
    .trim();

export const openingTitle = (content: string) => {
  const first = content.replace(/^\uFEFF?(?:[ \t]*\r?\n)*/, '');
  const heading =
    first.match(/^ {0,3}#[ \t]+([^\r\n]+)/)?.[1]?.replace(/[ \t]+#+[ \t]*$/, '') ??
    first.match(
      /^ {0,3}(?![ #>\t]|[-+*]\s|\d+[.)]\s|\u0060\u0060\u0060|~~~)([^\r\n]+)\r?\n {0,3}=+[ \t]*(?:\r?\n|$)/,
    )?.[1];
  return heading ? decodeSidebarText(heading).trim() || null : null;
};

const fileTitle = (path: string) =>
  path
    .replace(/\.(md|markdown)$/i, '')
    .split('/')
    .at(-1) ?? path;

const getCue = (content: string) => {
  const cue = content.match(/^\*\*(?:Retrieval cue|Cue):\*\*\s*(.+)$/m)?.[1];
  return cue ? decodeSidebarLine(cue) : null;
};

const getUpcomingCue = (cue: string | null) => {
  if (!cue) {
    return null;
  }

  const separatorIndex = cue.indexOf(' = ');
  return separatorIndex === -1 ? cue : cue.slice(separatorIndex + 3).trim();
};

const getReportCue = (content: string) => {
  const rawLevel = content.match(/^\*\*Level:\*\*\s*(.+)$/m)?.[1];
  const rawTitle = content.match(/^\*\*Title:\*\*\s*(.+)$/m)?.[1];
  const level = rawLevel ? decodeSidebarLine(rawLevel) : null;
  const title = rawTitle ? decodeSidebarLine(rawTitle) : null;
  return (
    [level, title].filter((value) => value && !value.startsWith('Not yet available')).join(' · ') ||
    null
  );
};

const getReportLevel = (content: string) => {
  const match = content.match(/^\*\*Level:\*\*\s*P(\d+)\s*$/m);
  return match ? Number(match[1]) : -1;
};

const isArchived = (content: string) => /^\*\*Archived:\*\*\s*.+$/m.test(content);

const getMeetingDate = (path: string) => path.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? '';

export const getGroup = (path: string, archived = false): MeetingDocument['group'] => {
  if (path.startsWith('docs/')) {
    return 'Docs';
  }
  if (path.startsWith('reports/')) {
    return 'Reports';
  }
  if (path.startsWith('interviews/')) {
    return 'Interviews';
  }
  if (path.startsWith('meetings/')) {
    return 'Meetings Overview';
  }
  if (path.startsWith('people/')) {
    if (archived) {
      return 'Archive';
    }
    return path.startsWith('people/upcoming/') ? 'Upcoming Meetings' : 'People';
  }
  return 'Docs';
};

export const createMeetingDocument = (document: StoredDocument): MeetingDocument => {
  const archived = document.path.startsWith('people/archive/') || isArchived(document.content);
  const heading = openingTitle(document.content) ?? undefined;
  const group = getGroup(document.path, archived);
  const cue = document.path.startsWith('reports/')
    ? getReportCue(document.content)
    : getCue(document.content);

  return {
    ...document,
    archived,
    cue: group === 'Upcoming Meetings' ? getUpcomingCue(cue) : cue,
    group,
    heading,
    id: document.path.replace(/\.(md|markdown)$/i, ''),
    title: heading ?? fileTitle(document.path),
  };
};

export const sortDocuments = (documents: ReadonlyArray<MeetingDocument>) =>
  [...documents].sort((a, b) => {
    if (a.group === 'Docs' || b.group === 'Docs') {
      if (a.group !== b.group) {
        return a.group === 'Docs' ? -1 : 1;
      }
    }
    if (a.group === 'Meetings Overview' && b.group === 'Meetings Overview') {
      return getMeetingDate(a.path).localeCompare(getMeetingDate(b.path));
    }
    if (a.group === 'Reports' && b.group === 'Reports') {
      const levelDifference = getReportLevel(b.content) - getReportLevel(a.content);
      return levelDifference || a.title.localeCompare(b.title);
    }
    return a.path.localeCompare(b.path);
  });

export const createMeetingDocuments = (documents: ReadonlyArray<StoredDocument>) =>
  sortDocuments(documents.map(createMeetingDocument));

export const replaceDocument = (
  documents: ReadonlyArray<MeetingDocument>,
  storedDocument: StoredDocument,
) => {
  const nextDocument = createMeetingDocument(storedDocument);
  const existingIndex = documents.findIndex((document) => document.path === storedDocument.path);

  if (existingIndex === -1) {
    return sortDocuments([...documents, nextDocument]);
  }

  const nextDocuments = [...documents];
  nextDocuments[existingIndex] = nextDocument;
  return sortDocuments(nextDocuments);
};

export const resolveMarkdownPath = (currentPath: string, href: string) => {
  let path: string;
  try {
    path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  } catch {
    return null;
  }
  if (!/\.(md|markdown)$/i.test(path) || /^(?:\/|~\/)|[:\\\0]/.test(path)) {
    return null;
  }

  const currentSegments = currentPath.split('/');
  currentSegments.pop();

  for (const segment of path.split('/')) {
    if (segment === '..') {
      if (!currentSegments.length) {
        return null;
      }
      currentSegments.pop();
    } else if (segment && segment !== '.') {
      currentSegments.push(segment);
    }
  }

  return currentSegments.join('/');
};
