import { Badge, Button, SearchField, SegmentedControl } from '@nkzw/design';
import type { ReactElement } from 'react';
import type { MeetingDocument as Doc } from './content.ts';
import { coverFor, CoverImage } from './Covers.tsx';
import type { CreateDocumentKind } from './documentApi.ts';
import { FilePath } from './FilePath.tsx';
import {
  CalendarBlank,
  ChatCircleText,
  UsersThree,
  Plus,
  CaretRight as IconCaretRight,
  ChatCircleText as IconChatCircleText,
  GearSix as IconGearSix,
  Note as IconNote,
  NotePencil as IconNotePencil,
  X as IconX,
} from './symbols.ts';
import type { Preferences } from './Workspace.tsx';

export function WorkspaceButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button className="workspaceButton" onClick={onClick} title={name} variant="quiet">
      <span>{name}</span>
      <IconCaretRight aria-hidden size={14} />
    </Button>
  );
}

export function Tool({
  className,
  icon,
  label,
  onClick,
  pressed,
}: {
  className?: string;
  icon: ReactElement;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <Button
      aria-label={label}
      aria-pressed={pressed}
      className={className}
      icon={icon}
      iconOnly
      onClick={onClick}
      title={label}
      variant="quiet"
    />
  );
}
export const stamp = (time: number) =>
  new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function excerpt(doc: Doc) {
  return (
    doc.content
      .replace(/^# .+$/m, '')
      .replaceAll(/^\*\*(?:When|With):\*\* .+$/gm, '')
      .replaceAll(/^- \[[x ]\] /gm, '')
      .replaceAll(/[#*_>[\]]/g, '')
      .trim()
      .slice(0, 110) || doc.cue
  );
}
function Preview({ doc }: { doc: Doc }) {
  const Icon = doc.group === 'Interviews' ? IconChatCircleText : IconNote;
  const snippet = excerpt(doc);
  return (
    <span className="preview">
      <strong>
        <Icon size={17} />
        {doc.title}
      </strong>
      {snippet ? <span>{snippet}</span> : <FilePath label path={doc.path} />}
      <small>{stamp(doc.mtimeMs)}</small>
    </span>
  );
}
export type Collection = 'Gallery' | 'Recent' | 'Schedule' | 'People';
const person = (d: Doc) =>
  d.content.match(/^\*\*With:\*\* (.+)$/m)?.[1] || d.title.split(/ · | — |: /)[0];
const kind = (d: Doc) =>
  d.group === 'Reports' ? 'Direct reports' : d.group === 'Interviews' ? 'Interviews' : 'Meetings';
const date = (d: Doc) =>
  d.content.match(/^\*\*When:\*\* (\d{4}-\d{2}-\d{2} \d\d:\d\d)/m)?.[1] ||
  d.path.match(/\d{4}-\d\d-\d\d/)?.[0] ||
  '';

export function Library({
  add,
  change,
  close,
  docs,
  go,
  inert,
  name,
  prefs,
  query,
  search,
  settings,
  spaces,
  view,
}: {
  add: (kind?: CreateDocumentKind) => void;
  change: (view: Collection) => void;
  close: () => void;
  docs: Array<Doc>;
  go: (path: string) => void;
  inert: boolean;
  name: string;
  prefs: Preferences;
  query: string;
  search: (query: string) => void;
  settings: () => void;
  spaces: () => void;
  view: Collection;
}) {
  const recent = docs.toSorted((a, b) => b.mtimeMs - a.mtimeMs);
  const pinned = recent.filter((d) => prefs.pins.includes(d.path));
  const options: Array<Collection> = window.meetings?.isIOS ? ['Recent'] : ['Gallery', 'Recent'];
  if (prefs.tools.length) {
    options.push('Schedule', 'People');
  }
  const agenda = view === 'Schedule' || view === 'People';
  const groupOf = (d: Doc) =>
    view === 'Schedule'
      ? date(d).slice(0, 10) || 'Unscheduled'
      : view === 'People'
        ? person(d)
        : '';
  const list = agenda
    ? docs
        .filter(
          (d) =>
            d.group !== 'Archive' &&
            ((d.group !== 'Docs' && prefs.tools.includes(kind(d))) || date(d)),
        )
        .toSorted((a, b) =>
          view === 'People'
            ? person(a).localeCompare(person(b))
            : (date(a) || 'z').localeCompare(date(b) || 'z'),
        )
    : recent;
  function card(d: Doc) {
    const cover = coverFor(d.path, prefs);
    return (
      <button className="coverCard" key={d.path} onClick={() => go(d.path)} type="button">
        {cover !== null && <CoverImage cover={cover} />}
        <strong>{d.title}</strong>
        {cover === null && <span className="cardExcerpt">{excerpt(d)}</span>}
        <small>{stamp(d.mtimeMs)}</small>
      </button>
    );
  }
  return (
    <section className="library" inert={inert}>
      <div className="row libraryHead">
        <WorkspaceButton name={name} onClick={spaces} />
        <div className="grow" />
        <Tool icon={<IconGearSix />} label="Settings" onClick={settings} />
        <Tool icon={<IconX />} label="Close library" onClick={close} />
      </div>
      <div className="shelf">
        <div className="row between">
          <h1>
            {window.meetings?.isIOS && view === 'Recent' ? 'Recent notes' : agenda ? view : 'Notes'}
          </h1>
          <Button icon={<IconNotePencil />} onClick={() => add()}>
            New
          </Button>
        </div>
        {options.length > 1 && (
          <SegmentedControl
            label="Library"
            onChange={change}
            options={options.map((value) => ({ label: value, value }))}
            value={view}
          />
        )}
        <SearchField
          label="Search notes"
          onChange={search}
          placeholder={window.meetings?.isIOS ? 'Search…' : 'Search ' + name}
          value={query}
        />
        {agenda && (
          <div className="toolCards">
            {prefs.tools.map((tool) => {
              const [Icon, k] =
                tool === 'Meetings'
                  ? ([CalendarBlank, 'meeting'] as const)
                  : tool === 'Interviews'
                    ? ([ChatCircleText, 'interview'] as const)
                    : ([UsersThree, 'report'] as const);
              return (
                <button className="spacecard row" key={tool} onClick={() => add(k)} type="button">
                  <Icon size={21} weight="duotone" />
                  {tool}
                  <span className="grow" />
                  <Plus />
                </button>
              );
            })}
          </div>
        )}
        {pinned.length > 0 && view === 'Gallery' && (
          <>
            <h3>Pinned</h3>
            <div className="cards">{pinned.map(card)}</div>
          </>
        )}
        {view === 'Gallery' && (
          <>
            <h3>Recent notes</h3>
            <div className="cards gallery">
              {recent.filter((d) => !pinned.includes(d)).map(card)}
            </div>
          </>
        )}
        <div className={view === 'Gallery' ? 'compactList' : ''}>
          {list
            .filter((d) => view !== 'Gallery' || !pinned.includes(d))
            .map((d, i) => {
              const group = groupOf(d);
              return (
                <div className={agenda ? 'agendaEntry' : ''} key={d.path}>
                  {group && (!i || groupOf(list[i - 1]) !== group) && <h3>{group}</h3>}
                  <button className="listItem row" onClick={() => go(d.path)} type="button">
                    {view === 'Schedule' && <time>{date(d).slice(11) || '—'}</time>}
                    <Preview doc={d} />
                    {agenda && <Badge>{kind(d)}</Badge>}
                    <IconCaretRight />
                  </button>
                </div>
              );
            })}
        </div>
        {!list.length && <p>{query ? 'No matching notes.' : 'Create a note to get started.'}</p>}
      </div>
    </section>
  );
}
