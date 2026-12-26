import {
  Button,
  Dialog,
  Disclosure,
  SegmentedControl,
  Select,
  Settings,
  Switch,
  TextField,
} from '@nkzw/design';
import { useState } from 'react';
import { Annotations } from './Attachments.tsx';
import type { MeetingDocument as Doc } from './content.ts';
import { coverFor, CoverPicker } from './Covers.tsx';
import type { CreateDocumentKind, CreateDocumentRequest } from './documentApi.ts';
import { fileManagerLabel, FilePath } from './FilePath.tsx';
import { Paper } from './Paper.tsx';
import type { EditorMode } from './PersistentMarkdownEditor.tsx';
import {
  CircleHalf as IconCircleHalf,
  FolderOpen as IconFolderOpen,
  GearSix as IconGearSix,
  Minus as IconMinus,
  Plus as IconPlus,
  SidebarSimple as IconSidebar,
} from './symbols.ts';
import type { Theme } from './theme.ts';
import { textSizeRange } from './windowLayout.ts';
import {
  AccentPicker,
  AppleLinks,
  creationKinds,
  Folders,
  Identity,
  labelFor,
  Tools,
  type Choose,
  type Preferences,
  type Update,
} from './Workspace.tsx';
export type Panel =
  | 'Settings'
  | 'Workspaces'
  | 'New note'
  | 'Cover'
  | 'Share'
  | 'reMarkable'
  | 'Annotations';
const labels = {
  doc: 'Note',
  interview: 'Interview',
  meeting: 'Meeting',
  person: 'One-on-one',
  report: 'Direct report',
};
export function Actions({
  add,
  append,
  choose,
  create,
  doc,
  editorMode,
  flush,
  formatOnSave,
  initialKind,
  offline,
  onEditorModeChange,
  onFormatChange,
  onPaperToolsChange,
  onTextSizeChange,
  onThemeChange,
  openFile,
  panel,
  paperTools,
  preferenceSync,
  prefs,
  root,
  show,
  textSizeOffset,
  theme,
  update,
}: {
  add: () => void;
  append: (text: string) => Promise<boolean>;
  choose: Choose;
  create: (req: CreateDocumentRequest) => Promise<void>;
  doc?: Doc;
  editorMode: EditorMode;
  flush: () => Promise<boolean>;
  formatOnSave: boolean;
  initialKind: CreateDocumentKind;
  offline?: React.ReactNode;
  onEditorModeChange: (mode: EditorMode) => void;
  onFormatChange: (enabled: boolean) => void;
  onPaperToolsChange: (enabled: boolean) => void;
  onTextSizeChange: (step: -1 | 0 | 1) => void;
  onThemeChange: (theme: Theme) => void;
  openFile?: () => Promise<void>;
  panel: Panel;
  paperTools: boolean;
  preferenceSync?: React.ReactNode;
  prefs: Preferences;
  root: string;
  show: (panel: Panel | null) => void;
  textSizeOffset: number;
  theme: Theme;
  update: Update;
}) {
  const [title, set] = useState('');
  const [kind, pick] = useState<CreateDocumentKind>(initialKind);
  const [person, identify] = useState('');
  const [when, plan] = useState('');
  const [error, fail] = useState('');
  const path = doc?.path ?? '';
  const [storage, where] = useState('File');
  const close = () => show(null);
  const nativeShare = !!window.meetings?.cloud;
  const workspaceName = labelFor(root, prefs);
  const run = async (action: () => Promise<void>) => {
    fail('');
    try {
      await action();
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not complete this action.');
    }
  };
  const [section, selectSection] = useState<'tools' | 'sidebar' | 'theme' | 'workspaces'>(
    panel === 'Workspaces' ? 'workspaces' : 'tools',
  );
  const themeSettings = (
    <>
      <div className="row between editorSetting">
        <strong>Appearance</strong>
        <SegmentedControl
          label="Appearance"
          onChange={onThemeChange}
          options={
            [
              { label: 'System', value: 'system' },
              { label: 'Light', value: 'light' },
              { label: 'Dark', value: 'dark' },
            ] as const
          }
          value={theme}
        />
      </div>
      {window.meetings?.onEditorTextSize && (
        <div className="row between editorSetting">
          <strong>Text size</strong>
          <div aria-label="Text size" className="row textSize" role="group">
            <Button
              aria-label="Decrease text size"
              disabled={textSizeOffset <= textSizeRange.min}
              onClick={() => onTextSizeChange(-1)}
              variant="quiet"
            >
              <IconMinus />
            </Button>
            <output>
              {textSizeOffset
                ? `${textSizeOffset > 0 ? '+' : '−'}${Math.abs(textSizeOffset)} px`
                : 'Default'}
            </output>
            <Button
              aria-label="Increase text size"
              disabled={textSizeOffset >= textSizeRange.max}
              onClick={() => onTextSizeChange(1)}
              variant="quiet"
            >
              <IconPlus />
            </Button>
            <Button disabled={!textSizeOffset} onClick={() => onTextSizeChange(0)} variant="quiet">
              Reset
            </Button>
          </div>
        </div>
      )}
    </>
  );
  const editorSettings = (
    <>
      {window.meetings?.fileName && <AccentPicker prefs={prefs} update={update} />}
      <div className="row between editorSetting">
        <strong>Editor</strong>
        <SegmentedControl
          label="Editor"
          onChange={onEditorModeChange}
          options={(['Document', 'Markdown', 'Split'] as const).map((value) => ({
            label: value,
            value,
          }))}
          value={editorMode}
        />
      </div>

      {!window.meetings?.isIOS && (
        <Switch checked={formatOnSave} label="Format on save" onChange={onFormatChange} />
      )}
    </>
  );
  if (panel === 'Settings' && window.meetings?.fileName) {
    return (
      <Dialog
        className="notebook noteDialog"
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
        open
        title="Settings"
      >
        <div className="col">
          {themeSettings}
          {editorSettings}
          <AppleLinks />
        </div>
      </Dialog>
    );
  }
  if (panel === 'Settings' || panel === 'Workspaces') {
    return (
      <Dialog
        className="notebook noteDialog noteSettings"
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
        open
        size="wide"
        title="Settings"
      >
        <Settings
          label="Note settings"
          onChange={selectSection}
          sections={[
            { icon: <IconGearSix />, label: 'Tools', value: 'tools' },
            { icon: <IconSidebar />, label: 'Sidebar', value: 'sidebar' },
            { icon: <IconCircleHalf />, label: 'Theme', value: 'theme' },
            { icon: <IconFolderOpen />, label: 'Workspaces', value: 'workspaces' },
          ]}
          value={section}
        >
          {section === 'tools' && (
            <>
              <strong>Show in {workspaceName}</strong>
              <Tools prefs={prefs} update={update} />
              <Switch
                checked={prefs.organized}
                label="Group notes by tool"
                onChange={(organized) => update({ organized })}
              />
              {editorSettings}
              <Switch
                checked={paperTools}
                label="reMarkable and PDF tools"
                onChange={onPaperToolsChange}
              />
              <AppleLinks />
            </>
          )}
          {section === 'sidebar' && (
            <>
              <div className="row between editorSetting">
                <strong>Browse by</strong>
                <SegmentedControl
                  label="Browse by"
                  onChange={(browseBy) => update({ browseBy })}
                  options={
                    [
                      { label: 'Folder tree', value: 'tree' },
                      { label: 'Recent', value: 'recent' },
                    ] as const
                  }
                  value={prefs.browseBy}
                />
              </div>
              <div className="row between editorSetting">
                <strong>File details</strong>
                <SegmentedControl
                  label="File details"
                  onChange={(fileDetails) => update({ fileDetails })}
                  options={
                    [
                      { label: 'Filename and title', value: 'title' },
                      { label: 'Compact', value: 'compact' },
                    ] as const
                  }
                  value={prefs.fileDetails}
                />
              </div>
            </>
          )}
          {section === 'theme' && themeSettings}
          {section === 'workspaces' && (
            <>
              <Identity prefs={prefs} update={update} />
              {window.meetings ? (
                <Folders
                  choose={choose}
                  current={{ prefs, root }}
                  onAdd={add}
                  openFile={openFile}
                />
              ) : (
                <p>Open the desktop or iPhone app to add folders to your library.</p>
              )}
              {offline}
              {preferenceSync}
              <Disclosure title="Open a shared folder">
                <p>
                  Accept an iCloud Drive invitation in Files or Finder, then add that folder as its
                  own workspace.
                </p>
              </Disclosure>
            </>
          )}
        </Settings>
      </Dialog>
    );
  }
  return (
    <Dialog
      className="notebook noteDialog"
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open
      size={panel === 'reMarkable' ? 'wide' : 'default'}
      title={panel}
    >
      <div className="col">
        {panel === 'New note' && (
          <form
            className="col"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim()) {
                void run(async () => {
                  await create({
                    kind,
                    title: title.trim(),
                    ...(kind !== 'doc' ? { person: person.trim(), when } : {}),
                  });
                  close();
                });
              }
            }}
          >
            {creationKinds(prefs.tools).length > 1 && (
              <Select
                aria-label="Kind"
                onChange={(x) => pick(x as CreateDocumentKind)}
                value={kind}
              >
                {creationKinds(prefs.tools).map((k) => (
                  <option key={k} value={k}>
                    {labels[k]}
                  </option>
                ))}
              </Select>
            )}
            <TextField
              aria-label="Title"
              autoFocus
              onChange={(e) => set(e.target.value)}
              placeholder="Title"
              value={title}
            />
            {kind !== 'doc' && (
              <>
                <TextField
                  aria-label="Person or team"
                  onChange={(event) => identify(event.target.value)}
                  placeholder="Person or team"
                  value={person}
                />
                <TextField
                  aria-label="Scheduled time"
                  onChange={(event) => plan(event.target.value)}
                  type="datetime-local"
                  value={when}
                />
              </>
            )}
            <Button disabled={!title.trim()} type="submit">
              Create
            </Button>
          </form>
        )}
        {doc && (
          <>
            {panel === 'Cover' && (
              <CoverPicker
                cover={coverFor(path, prefs)}
                key={path}
                onChange={(id) => {
                  const covers = { ...prefs.covers };
                  if (id) {
                    covers[path] = id;
                  } else {
                    delete covers[path];
                  }
                  update({ covers });
                  close();
                }}
              />
            )}
            {panel === 'Share' && (
              <>
                {!window.meetings?.fileName && (
                  <SegmentedControl
                    label="Share via"
                    onChange={where}
                    options={['File', 'Folder'].map((value) => ({ label: value, value }))}
                    value={storage}
                  />
                )}
                {storage === 'Folder' ? (
                  <>
                    <strong>{workspaceName}</strong>
                    <p>Sharing this folder gives collaborators access to every file in it.</p>
                    {window.meetings?.share && (
                      <Button
                        action={() =>
                          run(async () => {
                            if (!(await flush())) {
                              throw new Error('Resolve changes before sharing.');
                            }
                            await window.meetings?.share?.('');
                          })
                        }
                      >
                        {nativeShare ? 'Share folder' : fileManagerLabel()}
                      </Button>
                    )}
                    {nativeShare && (
                      <small>In iCloud Drive, choose Collaborate to set who can edit.</small>
                    )}
                  </>
                ) : (
                  <>
                    <p>
                      Choose Collaborate to invite someone to this iCloud file or send a copy for a
                      separate version.
                    </p>
                    {window.meetings?.share ? (
                      <Button
                        action={() =>
                          run(async () => {
                            if (await flush()) {
                              await window.meetings?.share?.(path);
                            } else {
                              throw new Error('Resolve changes before sharing.');
                            }
                          })
                        }
                      >
                        {nativeShare ? 'Share file' : fileManagerLabel()}
                      </Button>
                    ) : (
                      <FilePath path={path} />
                    )}
                  </>
                )}
                {window.meetings?.cloud && !window.meetings.isIOS && (
                  <Button
                    action={() =>
                      run(async () => {
                        await window.meetings?.share?.(storage === 'Folder' ? '' : path, true);
                      })
                    }
                    variant="quiet"
                  >
                    Open in Finder
                  </Button>
                )}
              </>
            )}
            {panel === 'reMarkable' && (
              <Paper
                note={{
                  body: doc.content.replace(/^# .+\n*/, '').trim(),
                  folder: workspaceName,
                  title: doc.title,
                }}
                onReturn={() => show('Annotations')}
                top={null}
                variant="margin"
              />
            )}
            {panel === 'Annotations' && (
              <Annotations append={append} close={close} id={JSON.stringify([root, path])} />
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
