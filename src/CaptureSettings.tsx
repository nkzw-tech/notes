import { Button, SegmentedControl, Select, Switch } from '@nkzw/design';
import { CheckIcon } from '@phosphor-icons/react/Check';
import { useEffect, useState } from 'react';
import { ShortcutRecorder } from './ShortcutRecorder.tsx';
import { labelFor } from './Workspace.tsx';

type Request = NonNullable<NonNullable<Window['meetings']>['captureSettings']>;
const positions = [
  'Top left',
  'Top center',
  'Top right',
  'Middle left',
  'Center',
  'Middle right',
  'Bottom left',
  'Bottom center',
  'Bottom right',
];
export function CaptureSettings({ request }: { request: Request }) {
  const [state, set] = useState<Awaited<ReturnType<Request>>>();
  const [error, warn] = useState('');
  useEffect(() => {
    let live = true;
    const refresh = () =>
      void request().then(
        (next) => {
          if (live) {
            set(next);
            warn(next.error);
          }
        },
        () => {
          if (live) {
            warn('Couldn’t read capture settings.');
          }
        },
      );
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      window.removeEventListener('focus', refresh);
    };
  }, [request]);
  const update = async (change: Parameters<Request>[0]) => {
    try {
      const next = await request(change);
      set(next);
      warn(next.error);
    } catch (error) {
      warn(
        error instanceof Error
          ? error.message.replace(/^.*?Error: /, '')
          : 'Couldn’t update quick capture.',
      );
    }
  };
  const [listing, setListing] = useState<{ paths: Array<string>; root: string }>();
  const root = state?.root ?? state?.currentRoot;
  const files = listing && listing.root === root ? listing.paths : [];
  useEffect(() => {
    let live = true;
    if (root) {
      void window.meetings?.captureFiles?.(root).then(
        (paths) => {
          if (live) {
            setListing({ paths, root });
          }
        },
        () => {
          if (live) {
            warn('Couldn’t load the files in this workspace.');
          }
        },
      );
    }
    return () => {
      live = false;
    };
  }, [root]);
  const workspaces =
    state?.workspaces.map(({ name, root }) => ({
      label: window.meetings?.workspaceNames?.[root] ? labelFor(root) : name,
      root,
    })) ?? [];
  return (
    <div aria-label="Quick capture" className="col settingsGroup captureSettings" role="group">
      <div className="row between captureIntro">
        <p>Save text, links and images to a note without leaving the app you’re in.</p>
        <Button disabled={!state} onClick={() => void update({ type: 'try' })}>
          Try Quick Capture
        </Button>
      </div>
      <Switch
        checked={!!state?.enabled}
        disabled={!root || !state?.shortcut}
        label="Enable Quick Capture"
        onChange={(value) => void update({ type: 'enabled', value })}
      />
      {state && (
        <ShortcutRecorder
          label="Shortcut"
          onCommit={(value) => void update({ type: 'shortcut', value })}
          value={state.shortcut}
        />
      )}
      <label className="row between">
        Default workspace
        <Select
          aria-label="Default workspace"
          disabled={!state}
          onChange={(root) => void update({ root: root || null, type: 'workspace' })}
          value={state?.root ?? ''}
        >
          <option value="">Current workspace</option>
          {workspaces.map(({ label, root }) => (
            <option key={root} value={root}>
              {workspaces.some((other) => other.label === label && other.root !== root)
                ? root.split('/').slice(-2).join('/')
                : label}
            </option>
          ))}
        </Select>
      </label>
      <label className="row between">
        Default file
        <Select
          aria-label="Default file"
          disabled={!root}
          onChange={(path) => {
            if (root) {
              void update({ path: path || null, root, type: 'file' });
            }
          }}
          value={state?.path ?? ''}
        >
          <option value="">New note</option>
          {state?.path && !files.includes(state.path) && (
            <option value={state.path}>{state.path}</option>
          )}
          {files.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
        </Select>
      </label>
      <div className="row between editorSetting">
        <strong>Insert text</strong>
        <SegmentedControl
          label="Insert text"
          onChange={(value) => void update({ type: 'placement', value })}
          options={
            [
              { label: 'Append', value: 'append' },
              { label: 'Prepend', value: 'prepend' },
            ] as const
          }
          value={state?.placement ?? 'append'}
        />
      </div>
      <div className="row between">
        <strong>Window position</strong>
        <div aria-label="Window position" className="capturePosition" role="radiogroup">
          {positions.map((name, index) => (
            <label key={name} title={name}>
              <input
                aria-label={name}
                checked={(state?.position ?? 8) === index}
                name="capturePosition"
                onChange={() => void update({ type: 'position', value: index })}
                type="radio"
              />
              <span>
                {(state?.position ?? 8) === index && <CheckIcon size={14} weight="bold" />}
              </span>
            </label>
          ))}
        </div>
      </div>
      {error && (
        <p className="captureProblem" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
