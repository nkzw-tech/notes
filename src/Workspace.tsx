import {
  accents,
  type Accent,
  Button,
  SegmentedControl,
  Select,
  Switch,
  TextField,
} from '@nkzw/design';
import { useState } from 'react';
import { Landscape, Mark } from './Art.tsx';
import type { Cover } from './Covers.tsx';
import type { CreateDocumentKind } from './documentApi.ts';
import { FilePath } from './FilePath.tsx';
import {
  CalendarBlank as IconCalendarBlank,
  CaretLeft as IconCaretLeft,
  CaretRight as IconCaretRight,
  ChatCircleText as IconChatCircleText,
  Check as IconCheck,
  FolderOpen as IconFolderOpen,
  Note as IconNote,
  Plus as IconPlus,
  UsersThree as IconUsersThree,
} from './symbols.ts';

const modules = ['Meetings', 'Interviews', 'Direct reports'] as const;
type Tool = (typeof modules)[number];
export type Preferences = {
  accent: Accent;
  browseBy: 'tree' | 'recent';
  cloudBase?: string;
  covers: Record<string, Cover>;
  customName?: boolean;
  fileDetails: 'title' | 'compact';
  folderColors: Record<string, Accent>;
  name: string;
  organized: boolean;
  pins: Array<string>;
  tools: Array<Tool>;
};
const initial: Preferences = {
  accent: 'blue',
  browseBy: 'tree',
  covers: {},
  fileDetails: 'title',
  folderColors: {},
  name: '',
  organized: false,
  pins: [],
  tools: [],
};
const folderName = (path: string) =>
  path === 'preview' ? 'Idee' : path.split(/[/\\]/).at(-1) || 'Idee';

export function AppleLinks() {
  return window.meetings?.isIOS ? (
    <div className="appleLinks">
      <a href="https://github.com/nkzw-tech/idee/blob/main/docs/privacy.md">Privacy policy</a>
      <a href="https://github.com/nkzw-tech/idee/blob/main/docs/support.md">Support</a>
    </div>
  ) : null;
}

export function readPreferences(root: string) {
  const displayName = window.meetings?.workspaceNames?.[root];
  try {
    const stored = localStorage.getItem('notes.settings:' + root);
    if (stored) {
      const {
        dates: _dates,
        mode: _mode,
        reminders: _reminders,
        room: _room,
        titles: _titles,
        work: _work,
        ...settings
      } = JSON.parse(stored) as Partial<Preferences> & Record<string, unknown>;
      // Older versions stored the last path component even when the user never edited the name.
      const customName =
        settings.customName ?? (!!settings.name && settings.name !== folderName(root));
      const saved = settings.accent ?? localStorage.getItem('notes.accent');
      return {
        ...initial,
        ...settings,
        accent: accents.find((color) => color === saved) ?? initial.accent,
        customName,
        name: (!customName && displayName) || settings.name || '',
        organized: settings.organized === true,
      } satisfies Preferences;
    }
  } catch {
    /* Retain access to existing folders when preference storage is unavailable. */
  }
  return initial;
}
export function writePreferences(root: string, next: Preferences) {
  localStorage.setItem('notes.settings:' + root, JSON.stringify(next));
}
export const labelFor = (path: string, prefs = readPreferences(path)) =>
  prefs.name || window.meetings?.workspaceNames?.[path] || folderName(path);
export function creationKinds(tools: Array<Tool>) {
  const kinds: Array<CreateDocumentKind> = ['doc'];
  if (tools.includes('Meetings')) {
    kinds.push('meeting', 'person');
  }
  if (tools.includes('Interviews')) {
    kinds.push('interview');
  }
  if (tools.includes('Direct reports')) {
    kinds.push('report');
  }
  return kinds;
}
export type FolderPlan = {
  directories: Array<string>;
  moves: Array<{ directory: string; path: string }>;
};
export type Choose = (
  options?: { confirm?: boolean; path?: string; plan?: FolderPlan },
  prefs?: Preferences,
) => Promise<void>;
export type Update = (changes: Partial<Preferences>) => void;
function toggleTool(tools: Array<Tool>, tool: Tool) {
  return modules.filter((item) => (item === tool ? !tools.includes(tool) : tools.includes(item)));
}

export function Tools({ prefs, update }: { prefs: Preferences; update: Update }) {
  return (
    <div className="col">
      {modules.map((tool) => (
        <Switch
          checked={prefs.tools.includes(tool)}
          key={tool}
          label={tool}
          onChange={() => update({ tools: toggleTool(prefs.tools, tool) })}
        />
      ))}
    </div>
  );
}
export function AccentPicker({ prefs, update }: { prefs: Preferences; update: Update }) {
  return (
    <div className="row between editorSetting">
      <strong>Accent color</strong>
      <div aria-label="Accent color" className="accentColors" role="radiogroup">
        {accents.map((color) => {
          const label = color[0].toUpperCase() + color.slice(1);
          return (
            <label data-nkzw-accent={color} key={color} title={label}>
              <input
                aria-label={label}
                checked={prefs.accent === color}
                name="accent"
                onChange={() => update({ accent: color })}
                type="radio"
                value={color}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function Identity({ prefs, update }: { prefs: Preferences; update: Update }) {
  return (
    <>
      <label className="workspaceName">
        Workspace name
        <TextField
          aria-label="Workspace name"
          onChange={(event) =>
            update({ customName: !!event.target.value.trim(), name: event.target.value })
          }
          placeholder="Use the folder name"
          value={prefs.name}
        />
      </label>
      <AccentPicker prefs={prefs} update={update} />
    </>
  );
}
export function Folders({
  choose,
  current,
  onAdd,
  openFile,
}: {
  choose: Choose;
  current?: { prefs: Preferences; root: string };
  onAdd: () => void;
  openFile?: () => Promise<void>;
}) {
  return (
    <div className="col">
      {[
        ...new Set([...(current ? [current.root] : []), ...(window.meetings?.workspaces ?? [])]),
      ].map((root) => {
        const active = current?.root === root;
        const prefs = active ? current.prefs : readPreferences(root);
        return (
          <div className="spacecard workspaceCard row" data-nkzw-accent={prefs.accent} key={root}>
            <Mark />
            <div className="grow">
              {active ? (
                <strong className="currentWorkspace">{labelFor(root, prefs)}</strong>
              ) : (
                <button
                  className="workspaceChoice"
                  onClick={() => void choose({ path: root })}
                  type="button"
                >
                  <strong>{labelFor(root, prefs)}</strong>
                </button>
              )}
              {!window.meetings?.isIOS && (
                <small className="workspaceLocation">
                  <FilePath path={root} />
                </small>
              )}
            </div>
            {active ? <IconCheck aria-label="Current workspace" /> : <IconCaretRight />}
          </div>
        );
      })}
      <div className="nkzw-row workspaceActions">
        <Button icon={<IconPlus />} onClick={onAdd}>
          Add workspace
        </Button>
        {openFile && (
          <Button action={openFile}>
            {window.meetings?.readText ? 'Open file' : 'Open Markdown file'}
          </Button>
        )}
      </div>
    </div>
  );
}
export function Setup({
  choose,
  error,
  gate = false,
  onCancel,
  openFile,
  pending,
}: {
  choose: Choose;
  error: string | null;
  gate?: boolean;
  onCancel?: () => void;
  openFile?: () => Promise<void>;
  pending: boolean;
}) {
  const [step, go] = useState(gate ? 'gate' : 'tools');
  const [prefs, set] = useState(initial);
  const [folder, selectFolder] = useState({ name: '', path: '' });
  const [problem, setProblem] = useState('');
  const [paths, setPaths] = useState<Array<string>>([]);
  const [populated, setPopulated] = useState(false);
  const [destinations, assign] = useState<Record<string, string>>({});
  const directories = [
    'docs',
    ...(prefs.tools.includes('Meetings') ? ['meetings', 'people'] : []),
    ...(prefs.tools.includes('Interviews') ? ['interviews'] : []),
    ...(prefs.tools.includes('Direct reports') ? ['reports'] : []),
  ];
  const moves = paths.flatMap((path) =>
    destinations[path] ? [{ directory: destinations[path], path }] : [],
  );
  const submit = (organized: boolean) => {
    if (!pending) {
      void choose(
        { confirm: true, ...(organized ? { plan: { directories, moves } } : {}) },
        { ...prefs, name: prefs.name.trim() || folder.name, organized },
      );
    }
  };
  const pickFolder = async () => {
    setProblem('');
    try {
      if (!window.meetings) {
        throw new Error('Open Idee on your device to choose a folder.');
      }
      const result = await window.meetings.chooseWorkspace({
        cloud: where === 'iCloud Drive',
        pick: true,
      });
      if (result.canceled) {
        return;
      }
      const root = result.workspacePath;
      const existing = window.meetings.workspaces?.includes(root) ? readPreferences(root) : null;
      const name = result.displayName || labelFor(root, initial);
      set({
        ...(existing ?? prefs),
        customName: existing?.customName ?? false,
        name: existing?.customName ? existing.name : name,
      });
      setPaths(result.paths ?? []);
      setPopulated(Boolean(result.populated));
      assign({});
      selectFolder({ name, path: root });
      go('name');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not choose a folder.');
    }
  };
  const [where, location] = useState(
    navigator.platform.includes('Mac') || window.meetings?.isIOS ? 'iCloud Drive' : 'Local folder',
  );
  const update: Update = (changes) => set({ ...prefs, ...changes });
  const allSelected = prefs.tools.length === modules.length;
  const samples = ['Weekend plans', 'Weekly design review', 'Product designer', 'Growth plan'];
  return (
    <main className="notebook" data-nkzw-accent={prefs.accent}>
      <div className="intro">
        <div className="introbox">
          <div className="brand">
            {step === 'tools' && (onCancel || gate) && (
              <Button
                className="setupBack"
                icon={<IconCaretLeft />}
                onClick={() => (onCancel ? onCancel() : go('gate'))}
                variant="quiet"
              >
                Back
              </Button>
            )}
            <Mark />
            Idee
          </div>
          {step === 'gate' ? (
            <div className="folder-box col">
              <h1>Choose a workspace</h1>
              <Folders choose={choose} onAdd={() => go('tools')} />
            </div>
          ) : step === 'tools' ? (
            <>
              <h1>How would you like to use Idee?</h1>
              <div className="setups">
                {[null, ...modules].map((tool, i) => {
                  const name = tool ?? 'Notes';
                  const Icon = [IconNote, IconCalendarBlank, IconChatCircleText, IconUsersThree][i];
                  const active = !tool || prefs.tools.includes(tool);
                  return (
                    <button
                      aria-pressed={active}
                      className="setup"
                      disabled={!tool}
                      key={name}
                      onClick={() => tool && update({ tools: toggleTool(prefs.tools, tool) })}
                      type="button"
                    >
                      <div className="sample">
                        <div className="littlepage">
                          {!i ? <Landscape /> : <Icon size={24} weight="duotone" />}
                          <strong>{samples[i]}</strong>
                          <div className="fauxline" />
                          <div className="fauxline short" />
                          <span>{['', '10:00 · Studio', 'Craft & feedback', 'One-on-one'][i]}</span>
                        </div>
                      </div>
                      <div className="kit">
                        <div className="row between">
                          <strong>{name}</strong>
                          <span className="tick">{active && <IconCheck weight="bold" />}</span>
                        </div>
                        <p>
                          {
                            [
                              'Trips, ideas and lists',
                              'Agendas and follow-ups',
                              'Questions and scorecards',
                              'One-on-ones and growth',
                            ][i]
                          }
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="setupend">
                <Button onClick={() => go('folder')}>
                  {allSelected
                    ? 'Continue with all'
                    : prefs.tools.length === 0
                      ? 'Continue with just notes'
                      : prefs.tools.length === 1
                        ? 'Continue with notes and ' + prefs.tools[0].toLowerCase()
                        : 'Continue with 3 tools'}
                </Button>
                {!allSelected && (
                  <Button
                    onClick={() => {
                      update({ tools: [...modules] });
                      go('folder');
                    }}
                    variant="quiet"
                  >
                    Continue with all
                  </Button>
                )}
              </div>
            </>
          ) : step === 'organize' ? (
            <div className="folder-box col folderReview">
              <h1>Organize by tool</h1>
              <div>Idee will create any missing folders and move only the files you select.</div>
              <div className="planFolders">
                {directories.map((directory) => (
                  <code key={directory}>{directory}/</code>
                ))}
              </div>
              {paths.length > 0 && (
                <>
                  <small>Moving a file can break links to it in other notes.</small>
                  <div className="moveList">
                    {paths.map((path) => (
                      <div key={path}>
                        <FilePath path={path} />
                        <Select
                          aria-label={'Move ' + path}
                          onChange={(value) => assign({ ...destinations, [path]: value })}
                          value={destinations[path] ?? ''}
                        >
                          <option value="">Keep in place</option>
                          {directories
                            .filter((dir) => dir + '/' + path.split('/').at(-1) !== path)
                            .map((dir) => (
                              <option key={dir} value={dir}>
                                {dir}/
                              </option>
                            ))}
                        </Select>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <div className="row between">
                <Button disabled={pending} onClick={() => go('name')} variant="quiet">
                  Back
                </Button>
                <Button disabled={pending} onClick={() => submit(true)}>
                  {moves.length
                    ? 'Move ' +
                      moves.length +
                      (moves.length === 1 ? ' file' : ' files') +
                      ' and open'
                    : 'Set up folders'}
                </Button>
              </div>
            </div>
          ) : step === 'name' ? (
            <div className="folder-box col folderReview">
              <div className="col folderTitle">
                <h1>{populated ? 'How should Idee use this folder?' : 'Open an empty folder'}</h1>
                {window.meetings?.isIOS ? (
                  <small>{folder.name}</small>
                ) : (
                  <FilePath displayName={folder.name} path={folder.path} />
                )}
              </div>
              <Identity prefs={prefs} update={update} />
              <div className="col folderOptions">
                <button
                  className="spacecard row"
                  disabled={pending}
                  onClick={() => submit(false)}
                  type="button"
                >
                  <IconNote />
                  <span className="grow">
                    <strong>
                      {populated ? 'Use files as they are' : 'Open as a Markdown folder'}
                    </strong>
                    <small>
                      {paths.length
                        ? 'Open ' +
                          paths.length +
                          (paths.length === 1 ? ' Markdown file' : ' Markdown files') +
                          ' without changing this folder.'
                        : 'Save new notes here without adding extra folders.'}
                    </small>
                  </span>
                  <IconCaretRight />
                </button>
                <button
                  className="spacecard row"
                  disabled={pending}
                  onClick={() => go('organize')}
                  type="button"
                >
                  <IconFolderOpen />
                  <span className="grow">
                    <strong>Organize by tool</strong>
                    <small>
                      {paths.length
                        ? 'Review folders and choose which files to move.'
                        : 'Review the folders for your selected tools.'}
                    </small>
                  </span>
                  <IconCaretRight />
                </button>
              </div>
              <div className="row between">
                <Button disabled={pending} onClick={() => go('folder')} variant="quiet">
                  Back
                </Button>
                <Button action={pickFolder} disabled={pending} variant="quiet">
                  Choose another folder
                </Button>
              </div>
            </div>
          ) : (
            <div className="folder-box col">
              <h1>Where should these notes live?</h1>
              <SegmentedControl
                label="Storage"
                onChange={location}
                options={['iCloud Drive', 'Local folder'].map((value) => ({ label: value, value }))}
                value={where}
              />
              <p>
                {where === 'iCloud Drive'
                  ? 'Choose an iCloud Drive folder or a shared folder you’ve accepted in Files.'
                  : 'Choose a folder on this device for your Markdown files.'}
              </p>

              <div className="row between">
                <Button onClick={() => go('tools')} variant="quiet">
                  Back
                </Button>
                <Button action={pickFolder} disabled={pending} icon={<IconFolderOpen />}>
                  Choose folder
                </Button>
              </div>
            </div>
          )}
          {openFile && (step === 'gate' || step === 'tools') && (
            <Button action={openFile} variant="quiet">
              {window.meetings?.readText ? 'Open file' : 'Open Markdown file'}
            </Button>
          )}
          {(step === 'folder' || step === 'name') && problem && <p role="alert">{problem}</p>}
          {error && <p role="alert">{error}</p>}
          {(step === 'gate' || step === 'tools') && <AppleLinks />}
        </div>
      </div>
    </main>
  );
}
