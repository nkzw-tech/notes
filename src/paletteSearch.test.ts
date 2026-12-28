import { describe, expect, test } from 'vite-plus/test';
import type { MeetingDocument } from './content.ts';
import { excerptMatches, palettePaths, rankedPaths } from './paletteSearch.ts';

const document = (
  title: string,
  group: MeetingDocument['group'],
  path: string,
  cue: string | null = null,
): MeetingDocument => ({
  archived: false,
  content: '',
  cue,
  group,
  hash: path,
  id: path,
  mtimeMs: 0,
  path,
  title,
});

const documents = [
  document('ToDo', 'Docs', 'docs/todo.md'),
  document('31. Ada Example', 'People', 'people/31-ada-example.md', 'Developer tooling'),
  document('12. Adam Sample', 'Archive', 'people/12-adam-sample.md'),
  document('Jane Example', 'Reports', 'reports/jane-example.md', 'P5 · EM'),
  document('7. Applicant Example', 'Interviews', 'interviews/07-applicant-example.md'),
];

const byPath = new Map(documents.map((doc) => [doc.path, doc]));
const search = (query: string) =>
  rankedPaths(palettePaths(documents), query, byPath).map((path) => byPath.get(path)!);

describe('document palette', () => {
  test.each(['fate 3', 'FATE   3', 'ft3', 'fate 3 0', 'fate-3'])(
    'finds filenames across punctuation for %s',
    (query) => {
      const target = 'blog/fate-3.0.md';
      const paths = [
        ...Array.from({ length: 150 }, (_, i) => 'other/entry-' + i + '.md'),
        'fate/release-3.0.md',
        target,
      ];
      expect(rankedPaths(paths, query)[0]).toBe(target);
    },
  );
  test('uses the displayed folder name for attached files', () => {
    const path = ':example/docs/v3.md';
    expect(
      rankedPaths([path], 'Fate 3', undefined, [
        { id: 'example', mode: 'Document', name: 'Fate', view: 'tree' },
      ]),
    ).toEqual([path]);
  });
  test('groups documents in navigation order with archive last', () => {
    expect(search('').map(({ group }) => group)).toEqual([
      'Docs',
      'Reports',
      'Interviews',
      'People',
      'Archive',
    ]);
  });

  test('matches names as a fuzzy subsequence', () => {
    expect(search('adex').map(({ title }) => title)).toEqual(['31. Ada Example']);
  });

  test('ranks title matches before metadata matches', () => {
    expect(search('ada').map(({ title }) => title)).toEqual(['31. Ada Example', '12. Adam Sample']);
  });

  test('matches group, path, and cue metadata', () => {
    expect(search('reports')[0]?.title).toBe('Jane Example');
    expect(search('devtool')[0]?.title).toBe('31. Ada Example');
  });

  test('matches numbers in the original heading', () => {
    expect(search('31. Ada')[0]?.title).toBe('31. Ada Example');
  });
});

test('excerpt search is literal, bounded, case insensitive and skips cloud placeholders', () => {
  const note = {
    ...documents[0],
    content: 'Unrelated\n' + 'x'.repeat(200) + ' [first] test\nAnother line',
  };
  const pending = { ...documents[1], content: note.content, hash: 'cloud-only' };
  const notes = new Map([note, pending].map((d) => [d.path, d]));
  expect([...excerptMatches(notes, '[FIRST]')]).toEqual([
    [note.path, { after: ' test', before: '…' + 'x'.repeat(41) + ' ', match: '[first]' }],
  ]);
  expect(excerptMatches(notes, ' ').size).toBe(0);
});
