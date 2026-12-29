import {
  accents,
  type Accent,
  Button,
  Dialog,
  SegmentedControl,
  Select,
  Switch,
  TextField,
} from '@nkzw/design';
import { CloudIcon } from '@phosphor-icons/react/Cloud';
import { DeviceMobileIcon } from '@phosphor-icons/react/DeviceMobile';
import { DeviceTabletIcon } from '@phosphor-icons/react/DeviceTablet';
import { MinusCircleIcon } from '@phosphor-icons/react/MinusCircle';
import { useState } from 'react';
import './mobileSetup.css';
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
  Folder,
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
export function AccentPicker({
  prefs,
  swatches = false,
  update,
}: {
  prefs: Preferences;
  swatches?: boolean;
  update: Update;
}) {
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
              {prefs.accent === color && swatches && (
                <IconCheck aria-hidden size={16} weight="bold" />
              )}
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function WorkspaceName({ prefs, update }: { prefs: Preferences; update: Update }) {
  return (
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
  );
}
export function Folders({
  choose,
  current,
  flush,
  onAdd,
  openFile,
}: {
  choose: Choose;
  current?: { prefs: Preferences; root: string };
  flush?: () => Promise<boolean>;
  onAdd: () => void;
  openFile?: () => Promise<void>;
}) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const forget = window.meetings?.forgetWorkspace;
  const [roots, setRoots] = useState(() => [
    ...new Set([...(current ? [current.root] : []), ...(window.meetings?.workspaces ?? [])]),
  ]);
  return (
    <div className="col">
      {roots.map((root) => {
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
            {forget && (
              <Button
                aria-label={`Remove ${labelFor(root, prefs)} from Idee`}
                className="removeWorkspace"
                onClick={() => {
                  setError('');
                  setRemoving(root);
                }}
                variant="quiet"
              >
                <MinusCircleIcon />
              </Button>
            )}
          </div>
        );
      })}
      {forget && removing && (
        <Dialog
          action={async () => {
            try {
              if (current?.root === removing && flush && !(await flush())) {
                setError('Save your changes before removing this workspace.');
                return false;
              }
              await forget(removing);
              setRoots((items) => items.filter((id) => id !== removing));
              return true;
            } catch (error) {
              setError(error instanceof Error ? error.message : 'Couldn’t remove this workspace.');
              return false;
            }
          }}
          className="noteDialog"
          confirmLabel="Remove from Idee"
          description="The folder and its files will stay in Files. You can add it again at any time."
          onOpenChange={(open) => {
            if (!open) {
              setRemoving(null);
            }
          }}
          open
          title={`Remove “${labelFor(removing, current?.root === removing ? current.prefs : undefined)}” from Idee?`}
          tone="danger"
        >
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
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
  const mobile = !!window.meetings?.isIOS;
  const tablet = !!window.meetings?.isIPad;
  const local = tablet ? 'On My iPad' : 'On My iPhone';
  const [step, go] = useState<'gate' | 'tools' | 'folder' | 'change' | 'name' | 'organize'>(
    gate ? 'gate' : 'tools',
  );
  const [picking, setPicking] = useState(false);
  const [organize, setOrganize] = useState(false);
  const [prefs, set] = useState(initial);
  const [folder, selectFolder] = useState({ location: '', name: '', path: '' });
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
  const destination = (path: string) =>
    directories.includes(destinations[path]) ? destinations[path] : '';
  const moves = paths.flatMap((path) =>
    destination(path) ? [{ directory: destinations[path], path }] : [],
  );
  const submit = (organized: boolean) => {
    if (!pending) {
      return choose(
        { confirm: true, ...(organized ? { plan: { directories, moves } } : {}) },
        { ...prefs, name: prefs.name.trim() || folder.name, organized },
      );
    }
  };
  const pickFolder = async (cloud: boolean) => {
    if (picking || pending) {
      return;
    }
    setPicking(true);
    setProblem('');
    try {
      if (!window.meetings) {
        throw new Error('Open Idee on your device to choose a folder.');
      }
      const result = await window.meetings.chooseWorkspace({ cloud, pick: true });
      if (result.canceled) {
        if (step === 'change') {
          go('name');
        }
        return;
      }
      const root = result.workspacePath;
      const sameFolder = mobile && folder.path === root;
      const existing = sameFolder
        ? prefs
        : window.meetings.workspaces?.includes(root)
          ? readPreferences(root)
          : null;
      const name = result.displayName || labelFor(root, initial);
      set({
        ...(existing ?? { ...initial, accent: prefs.accent, tools: prefs.tools }),
        customName: existing?.customName ?? false,
        name: existing?.customName ? existing.name : name,
      });
      setPaths(result.paths ?? []);
      setPopulated(Boolean(result.populated));
      if (!sameFolder) {
        assign({});
        setOrganize(false);
      }
      selectFolder({
        location:
          result.storage === 'cloud'
            ? 'iCloud Drive'
            : result.storage === 'local'
              ? local
              : 'Files',
        name,
        path: root,
      });
      go('name');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not choose a folder.');
    } finally {
      setPicking(false);
    }
  };
  const [where, location] = useState(
    navigator.platform.includes('Mac') ? 'iCloud Drive' : 'Local folder',
  );
  const update: Update = (changes) => set({ ...prefs, ...changes });
  const allSelected = prefs.tools.length === modules.length;
  const samples = mobile
    ? ['Packing list', 'Design review', 'Product designer', 'Growth plan']
    : ['Weekend plans', 'Weekly design review', 'Product designer', 'Growth plan'];
  const cards = step === 'tools' && (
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
                  {!mobile && (
                    <span>{['', '10:00 · Studio', 'Craft & feedback', 'One-on-one'][i]}</span>
                  )}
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
                      mobile ? 'Agendas and notes' : 'Agendas and follow-ups',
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
    </>
  );
  const moveList = step === 'organize' && (
    <div className="moveList">
      {paths.map((path) => (
        <div key={path}>
          <FilePath path={path} />
          <Select
            aria-label={'Move ' + path}
            disabled={pending}
            onChange={(value) => assign({ ...destinations, [path]: value })}
            value={destination(path)}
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
  );
  if (mobile && step !== 'gate') {
    const busy = pending || picking;
    const back = () => {
      setProblem('');
      if (step === 'tools') {
        if (onCancel) {
          onCancel();
        } else {
          go('gate');
        }
      } else if (step === 'change' || step === 'organize') {
        go('name');
      } else {
        go(step === 'name' ? 'folder' : 'tools');
      }
    };
    const review = step === 'organize';
    const locations = [
      { cloud: true, hint: 'Access notes across devices', icon: CloudIcon, label: 'iCloud Drive' },
      {
        cloud: false,
        hint: 'Keep notes on this device',
        icon: tablet ? DeviceTabletIcon : DeviceMobileIcon,
        label: local,
      },
    ];
    return (
      <main className="notebook mobileSetup" data-nkzw-accent={prefs.accent}>
        <header className="brand">
          {(step !== 'tools' || onCancel || gate) && (
            <Button
              className="setupBack"
              disabled={busy}
              icon={<IconCaretLeft />}
              onClick={back}
              variant="quiet"
            >
              Back
            </Button>
          )}
          <Mark /> Idee
        </header>
        <div className="mobileSetupBody col" key={step}>
          {step === 'tools' ? (
            <>
              {cards}
              {openFile && (
                <Button action={openFile} variant="quiet">
                  Open Markdown file
                </Button>
              )}
              <AppleLinks />
            </>
          ) : step === 'folder' || step === 'change' ? (
            <>
              <h1>Where are your notes?</h1>
              <div className="setupGroup">
                {locations.map(({ cloud, hint, icon: Icon, label }) => (
                  <button
                    className="row"
                    disabled={busy}
                    key={label}
                    onClick={() => void pickFolder(cloud)}
                    type="button"
                  >
                    <Icon size={30} weight="duotone" />
                    <span className="grow">
                      <strong>{label}</strong>
                      <small>{hint}</small>
                    </span>
                    <IconCaretRight aria-hidden size={16} />
                  </button>
                ))}
              </div>
            </>
          ) : review ? (
            <>
              <h1>Organize by tool</h1>
              <div className="col">
                <strong>Folders to create</strong>
                <div className="planFolders">
                  {directories.map((directory) => (
                    <span className="row" key={directory}>
                      <Folder size={20} weight="duotone" />
                      {directory}
                    </span>
                  ))}
                </div>
              </div>
              {paths.length > 0 && (
                <>
                  <div className="col">
                    <strong>Existing files</strong>
                    <small>Moving a file can break links to it.</small>
                  </div>
                  {moveList}
                </>
              )}
            </>
          ) : (
            <>
              <h1>New workspace</h1>
              <div className="setupGroup">
                <div className="row">
                  <IconFolderOpen size={32} weight="duotone" />
                  <span className="grow">
                    <strong>{folder.name}</strong>
                    <small>{folder.location}</small>
                  </span>
                  <Button disabled={busy} onClick={() => go('change')} variant="quiet">
                    Change
                  </Button>
                </div>
              </div>
              <div className="col setupPreferences" inert={busy}>
                <WorkspaceName prefs={prefs} update={update} />
                <AccentPicker prefs={prefs} swatches update={update} />
                <div className="col">
                  <Switch checked={organize} label="Organize by tool" onChange={setOrganize} />
                  <small>
                    {organize
                      ? 'Review new folders and choose which files to move.'
                      : paths.length === 1
                        ? 'The Markdown file will stay where it is.'
                        : paths.length
                          ? 'All ' + paths.length + ' Markdown files will stay where they are.'
                          : 'New notes will go directly in this folder.'}
                  </small>
                </div>
              </div>
            </>
          )}
        </div>
        {(problem || error) && <p role="alert">{problem || error}</p>}
        {step === 'tools' ? (
          <footer>
            <Button
              onClick={() => {
                update({ tools: [...modules] });
                go('folder');
              }}
              variant="quiet"
            >
              Use all
            </Button>
            <Button onClick={() => go('folder')}>Continue</Button>
          </footer>
        ) : (
          (review || step === 'name') && (
            <footer>
              {organize && !review ? (
                <Button onClick={() => go('organize')}>Review folders</Button>
              ) : (
                <Button action={() => submit(review)} disabled={busy}>
                  {review && moves.length
                    ? 'Move ' +
                      moves.length +
                      (moves.length === 1 ? ' file' : ' files') +
                      ' and create'
                    : 'Create workspace'}
                </Button>
              )}
            </footer>
          )
        )}
      </main>
    );
  }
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
              {cards}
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
                  {moveList}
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
                <FilePath displayName={folder.name} path={folder.path} />
              </div>
              <WorkspaceName prefs={prefs} update={update} />
              <AccentPicker prefs={prefs} update={update} />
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
                <Button
                  action={() => pickFolder(where === 'iCloud Drive')}
                  disabled={pending}
                  variant="quiet"
                >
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
                <Button
                  action={() => pickFolder(where === 'iCloud Drive')}
                  disabled={pending}
                  icon={<IconFolderOpen />}
                >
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
