import { accents, Button, Switch } from '@nkzw/design';
import { useEffect, useRef, useState } from 'react';
import type { Preferences, Update } from './Workspace.tsx';

type Result = { canceled?: boolean; error?: string; value?: string };
export type SettingsRequest = (request: {
  expected?: string;
  pick?: boolean;
  value?: string;
}) => Promise<Result>;

// Explicit allowlist in both directions. Never sync paths, names, bookmarks,
// drafts, covers, pins, per-file metadata or another workspace's identity.
export function encodeSettings({
  accent,
  browseBy,
  fileDetails,
  tools,
}: Pick<Preferences, 'accent' | 'browseBy' | 'fileDetails' | 'tools'>) {
  return JSON.stringify({ accent, browseBy, fileDetails, tools, version: 1 });
}

export function decodeSettings(value: string) {
  const data = JSON.parse(value);
  if (
    data?.version !== 1 ||
    !accents.includes(data.accent) ||
    !['tree', 'recent'].includes(data.browseBy) ||
    !['title', 'compact'].includes(data.fileDetails) ||
    !Array.isArray(data.tools) ||
    data.tools.length > 3 ||
    new Set(data.tools).size !== data.tools.length ||
    !data.tools.every(
      (tool: unknown) =>
        typeof tool === 'string' && ['Meetings', 'Interviews', 'Direct reports'].includes(tool),
    )
  ) {
    throw Error('Invalid settings file.');
  }
  const { accent, browseBy, fileDetails, tools } = data as Preferences;
  return { accent, browseBy, fileDetails, tools };
}

export async function reconcileSettings(
  call: SettingsRequest,
  local: string,
  base?: string,
  choice?: 'cloud' | 'local',
  reviewed?: string,
) {
  const read = await call({ pick: base === undefined && !reviewed });
  if (read.canceled) {
    return {};
  }
  if (read.error) {
    throw Error(read.error);
  }
  const remote = read.value;
  if (remote === undefined && (base !== undefined || reviewed !== undefined)) {
    throw Error('Choose the settings folder again.');
  }
  if (remote !== undefined) {
    const incoming = decodeSettings(remote);
    // Older settings files also contain a workspace-wide editor mode. Ignore it
    // when comparing preferences and keep the original bytes for guarded writes.
    if (encodeSettings(incoming) === local) {
      return { changes: { cloudBase: remote } };
    }
    if (remote !== base) {
      if (
        (choice === 'cloud' && remote === reviewed) ||
        (!choice && base && encodeSettings(decodeSettings(base)) === local)
      ) {
        return { changes: { ...incoming, cloudBase: remote } };
      }
      if (choice !== 'local' || remote !== reviewed) {
        return { review: remote };
      }
    }
  }
  // Older clients require this field. Preserve their value on existing files
  // without ever sending the current window's mode.
  const previousMode = remote && JSON.parse(remote).mode;
  const value = ['Document', 'Markdown', 'Split'].includes(previousMode)
    ? JSON.stringify({ ...JSON.parse(local), mode: previousMode })
    : local;
  const written = await call({ expected: remote, value });
  if (written.error || written.value === undefined) {
    throw Error(written.error || 'The settings file moved.');
  }
  if (written.value !== value) {
    decodeSettings(written.value);
    return { review: written.value };
  }
  return { changes: { cloudBase: value } };
}

export function usePreferenceSync(root: string, prefs: Preferences, update: Update) {
  const call = window.meetings?.fileName ? undefined : window.meetings?.cloudSettings;
  const base = prefs.cloudBase;
  const local = encodeSettings(prefs);
  const [review, setReview] = useState<string>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState<{ choice?: 'cloud' | 'local' }>();
  const [pending, busy] = useState(false);
  const current = useRef(update);
  useEffect(() => {
    current.current = update;
  }, [update]);
  useEffect(() => {
    if (!call || !root || (!attempt && (!base || review))) {
      return;
    }
    let stopped = false;
    let timer: number;
    let active = false;
    const sync = async () => {
      if (stopped || active || document.hidden) {
        return;
      }
      active = true;
      if (attempt) {
        busy(true);
      }
      try {
        const result = await reconcileSettings(call, local, base, attempt?.choice, review);
        if (stopped) {
          return;
        }
        if (result.changes && result.changes.cloudBase !== base) {
          current.current(result.changes);
        }
        setReview(result.review);
        setError('');
      } catch {
        if (!stopped) {
          setError(
            'Check your private settings folder in iCloud Drive. Your local settings are unchanged.',
          );
        }
      } finally {
        active = false;
        if (!stopped) {
          if (attempt) {
            busy(false);
            retry(undefined);
          } else {
            timer = window.setTimeout(sync, 15_000);
          }
        }
      }
    };
    timer = window.setTimeout(sync, attempt ? 0 : 600);
    const resume = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void sync();
      }
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [root, call, local, base, attempt, review]);
  if (!call || !root) {
    return null;
  }
  return (
    <div className="nkzw-stack" data-nkzw-gap="8">
      <Switch
        checked={!!base || !!review}
        disabled={pending}
        label="Sync preferences"
        onChange={(enabled) => {
          setError('');
          setReview(undefined);
          if (enabled) {
            retry({});
          } else {
            retry(undefined);
            update({ cloudBase: undefined });
          }
        }}
      />
      <small>
        Choose the same private iCloud Drive folder on each device for Idee settings.json. Only the
        accent, sidebar layout and tools sync.
      </small>
      {error && (
        <div role="alert">
          {error}{' '}
          <Button disabled={pending} onClick={() => retry({})}>
            Retry
          </Button>
        </div>
      )}
      {review && (
        <>
          <strong>Settings differ on this device.</strong>
          <div className="row">
            <Button disabled={pending} onClick={() => retry({ choice: 'cloud' })}>
              Use iCloud settings
            </Button>
            <Button disabled={pending} onClick={() => retry({ choice: 'local' })}>
              Use this device
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
