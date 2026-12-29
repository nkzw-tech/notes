import {
  Button,
  Dialog,
  Disclosure,
  SegmentedControl,
  type SegmentedControlProps,
  Select,
  Settings,
  Switch,
  TextField,
} from '@nkzw/design';
import { useState } from 'react';
import { Annotations } from './Attachments.tsx';
import { CaptureSettings } from './CaptureSettings.tsx';
import type { MeetingDocument as Doc } from './content.ts';
import { coverFor, CoverPicker } from './Covers.tsx';
import type { CreateDocumentKind, CreateDocumentRequest } from './documentApi.ts';
import { fileManagerLabel, FilePath } from './FilePath.tsx';
import { Paper } from './Paper.tsx';
import type { EditorMode } from './PersistentMarkdownEditor.tsx';
import {
  FolderOpen as IconFolderOpen,
  GearSix as IconGearSix,
  NotePencil as IconCapture,
  SquaresFour as IconTools,
} from './symbols.ts';
import { TextSize } from './TextSize.tsx';
import type { Theme } from './theme.ts';
import {
  AccentPicker,
  AppleLinks,
  creationKinds,
  Folders,
  WorkspaceName,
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

function SettingsChoice<T extends string>(props: SegmentedControlProps<T>) {
  return (
    <div className="row between editorSetting">
      <strong>{props.label}</strong>
      <SegmentedControl {...props} />
    </div>
  );
}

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
  onTableOfContentsChange,
  onTextSizeChange,
  onThemeChange,
  openFile,
  panel,
  paperTools,
  preferenceSync,
  prefs,
  root,
  show,
  tableOfContents,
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
  onTableOfContentsChange: (enabled: boolean) => void;
  onTextSizeChange: (offset: number) => void;
  onThemeChange: (theme: Theme) => void;
  openFile?: () => Promise<void>;
  panel: Panel;
  paperTools: boolean;
  preferenceSync?: React.ReactNode;
  prefs: Preferences;
  root: string;
  show: (panel: Panel | null) => void;
  tableOfContents: boolean;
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
  const [section, selectSection] = useState<'capture' | 'general' | 'tools' | 'workspaces'>(
    panel === 'Workspaces' ? 'workspaces' : 'general',
  );
  const singleFile = !!window.meetings?.fileName;
  const generalSettings = (
    <>
      <div aria-label="Appearance" className="col settingsGroup" role="group">
        <SettingsChoice
          label="Theme"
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
        <AccentPicker prefs={prefs} update={update} />
      </div>
      <div aria-label="Editing" className="col settingsGroup" role="group">
        <SettingsChoice
          label="Editor"
          onChange={onEditorModeChange}
          options={(['Document', 'Markdown', 'Split'] as const).map((value) => ({
            label: value,
            value,
          }))}
          value={editorMode}
        />
        {window.meetings?.onEditorTextSize && (
          <TextSize offset={textSizeOffset} onChange={onTextSizeChange} />
        )}
        <Switch
          checked={tableOfContents}
          label="Table of contents"
          onChange={onTableOfContentsChange}
        />
        {!window.meetings?.isIOS && (
          <Switch checked={formatOnSave} label="Format on save" onChange={onFormatChange} />
        )}
      </div>
      {!singleFile && (
        <div aria-label="File list" className="col settingsGroup" role="group">
          <SettingsChoice
            label="Sidebar"
            onChange={(browseBy) => update({ browseBy })}
            options={
              [
                { label: 'Folder tree', value: 'tree' },
                { label: 'Recent', value: 'recent' },
              ] as const
            }
            value={prefs.browseBy}
          />
          <SettingsChoice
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
      )}
      <AppleLinks />
    </>
  );
  if (panel === 'Settings' || panel === 'Workspaces') {
    return (
      <Dialog
        className={singleFile ? 'notebook noteDialog' : 'notebook noteDialog noteSettings'}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
        open
        size={singleFile ? 'default' : 'wide'}
        title="Settings"
      >
        {singleFile ? (
          <div className="col">{generalSettings}</div>
        ) : (
          <Settings
            label="Note settings"
            onChange={selectSection}
            sections={[
              { icon: <IconGearSix />, label: 'General', value: 'general' },
              ...(window.meetings?.captureSettings
                ? [{ icon: <IconCapture />, label: 'Quick capture', value: 'capture' } as const]
                : []),
              { icon: <IconTools />, label: 'Tools', value: 'tools' },
              { icon: <IconFolderOpen />, label: 'Workspaces', value: 'workspaces' },
            ]}
            value={section}
          >
            {section === 'general' && generalSettings}
            {section === 'capture' && window.meetings?.captureSettings && (
              <CaptureSettings request={window.meetings.captureSettings} />
            )}
            {section === 'tools' && (
              <>
                <div className="col settingsGroup">
                  <strong>Show in {workspaceName}</strong>
                  <Tools prefs={prefs} update={update} />
                  <Switch
                    checked={prefs.organized}
                    label="Group notes by tool"
                    onChange={(organized) => update({ organized })}
                  />
                </div>
                <div className="col settingsGroup">
                  <Switch
                    checked={paperTools}
                    label="reMarkable and PDF tools"
                    onChange={onPaperToolsChange}
                  />
                </div>
              </>
            )}
            {section === 'workspaces' && (
              <>
                <WorkspaceName prefs={prefs} update={update} />
                {window.meetings ? (
                  <Folders
                    choose={choose}
                    current={{ prefs, root }}
                    flush={flush}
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
                    Accept an iCloud Drive invitation in Files or Finder, then add that folder as
                    its own workspace.
                  </p>
                </Disclosure>
              </>
            )}
          </Settings>
        )}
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
