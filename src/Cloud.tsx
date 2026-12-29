import { Button, Popover } from '@nkzw/design';
import { CircleNotchIcon } from '@phosphor-icons/react/CircleNotch';
import { CloudIcon } from '@phosphor-icons/react/Cloud';
import { CloudArrowDownIcon } from '@phosphor-icons/react/CloudArrowDown';
import { CloudWarningIcon } from '@phosphor-icons/react/CloudWarning';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorNotice, EditorOverlay, errorMessage } from '../editor/EditorNotice.tsx';
import './cloud.css';

export type CloudState = {
  cloud?: boolean;
  conflict?: boolean;
  downloading?: boolean;
  error?: string;
  excluded?: boolean;
  kept?: number;
  missing?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  stale?: boolean;
  uploading?: boolean;
};
type Action = 'status' | 'download' | 'keep' | 'refresh';
export type CloudRequest = (path: string, action: Action) => Promise<CloudState>;

const downloadTimeout = 30_000;
const stalled = 'iCloud is taking longer than usual.';

function blocksEditing(state: CloudState) {
  return !!(state.conflict || state.readOnly || state.missing);
}

// A delivered document supersedes the placeholder, but only a successful
// iCloud check can clear a conflict or a read-only share.
function currentState(
  snapshot: { placeholder?: boolean; state: CloudState },
  placeholder: boolean,
) {
  const { state } = snapshot;
  return snapshot.placeholder && !placeholder
    ? { conflict: state.conflict, readOnly: state.readOnly }
    : state;
}

// A save changes the file hash while iCloud is still catching up. Check on
// open, on return and on a clock independent of the editor's autosave loop.
export function useCloud(path: string, placeholder: boolean) {
  const [snapshot, set] = useState<{
    checks?: number;
    path: string;
    placeholder?: boolean;
    quiet?: boolean;
    requestedAt?: number;
    state: CloudState;
  }>();
  const inFlight = useRef<{ path: string; placeholder: boolean } | null>(null);
  useEffect(() => {
    if (path && !placeholder) {
      return window.meetings?.watchNote?.(path);
    }
  }, [path, placeholder]);
  const request = window.meetings?.cloud;
  const check = useCallback(
    async (action: Action, background = false) => {
      if (!request || !path) {
        return;
      }
      if (
        background &&
        inFlight.current?.path === path &&
        inFlight.current.placeholder === placeholder
      ) {
        return;
      }
      const job = { path, placeholder };
      inFlight.current = job;
      let state: CloudState;
      try {
        state = await request(path, action);
      } catch {
        state = {
          error:
            action === 'download' ? 'Could not start the download.' : 'Could not check iCloud.',
        };
      }
      if (job !== inFlight.current) {
        return;
      }
      inFlight.current = null;
      const now = Date.now();
      set((previous) => {
        const last = previous?.path === path ? previous : undefined;
        const prior = last && currentState(last, placeholder);
        // iCloud acknowledges the request before it starts transferring. Keep
        // the same action busy until the workspace actually delivers the note.
        if (placeholder || state.missing) {
          const requestedAt = action === 'download' ? now : last?.requestedAt;
          if (state.error) {
            return { path, placeholder, requestedAt, state: { ...prior, ...state } };
          }
          // A successful status lookup alone does not resolve a failed download.
          if (
            background &&
            state.missing &&
            !state.downloading &&
            last?.requestedAt !== undefined &&
            last.state.error
          ) {
            return last;
          }
          if (requestedAt !== undefined || state.downloading) {
            const since = requestedAt ?? now;
            return {
              path,
              placeholder,
              requestedAt: since,
              state:
                now - since >= downloadTimeout
                  ? { ...state, error: stalled }
                  : { ...state, downloading: true },
            };
          }
          return { path, placeholder, state };
        }
        // A failed lookup cannot tell us that a pending conflict is resolved.
        if (state.error && !state.cloud && prior && blocksEditing(prior)) {
          return { path, state: { ...prior, ...state } };
        }
        if (background && !blocksEditing(state) && !state.kept) {
          if (!state.error && !state.excluded && !state.stale && !state.pending) {
            return undefined;
          }
          // Confirm transient metadata errors on the next poll. Give uploads
          // and stale local copies a longer grace period before surfacing them.
          const warning = state.error || state.excluded;
          const same =
            prior &&
            !!warning === !!(prior.error || prior.excluded) &&
            !blocksEditing(prior) &&
            !prior.kept;
          const checks = same ? (previous?.checks ?? 1) + 1 : 1;
          const threshold = warning ? 2 : 6;
          return { checks, path, quiet: checks < threshold && !(same && !previous?.quiet), state };
        }
        return { path, state };
      });
    },
    [path, placeholder, request],
  );
  useEffect(() => {
    if (!request || !path) {
      return;
    }
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      window.clearTimeout(timer);
      if (document.hidden || stopped) {
        return;
      }
      await check(placeholder ? 'refresh' : 'status', true);
      if (!stopped) {
        timer = window.setTimeout(poll, placeholder ? 1600 : 6000);
      }
    };
    const resume = () => {
      if (!document.hidden && !window.meetings?.watchNote) {
        void check('refresh', true);
      }
    };
    void poll();
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', poll);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [check, path, request, placeholder]);
  const state =
    snapshot?.path === path && !snapshot.quiet ? currentState(snapshot, placeholder) : {};
  return { check, readOnly: blocksEditing(state), state };
}

function DownloadButton({
  action,
  busy,
  children = 'Download',
}: {
  action: () => Promise<void>;
  busy: boolean;
  children?: string;
}) {
  return (
    <Button
      action={action}
      aria-busy={busy}
      className="cloudDownload"
      disabled={busy}
      icon={
        <span>
          <CloudArrowDownIcon />
          <CircleNotchIcon />
        </span>
      }
    >
      {children}
    </Button>
  );
}

export function CloudNotice({
  check,
  filename,
  state,
}: {
  check: (action: Action) => Promise<void>;
  filename?: string;
  state: CloudState;
}) {
  const missing = !!filename || state.missing;
  const downloading = !!state.downloading && !state.error;
  const download = missing && (
    <DownloadButton action={() => check('download')} busy={downloading} />
  );
  if (filename) {
    return (
      <div className="app-state cloudPlaceholder">
        <CloudIcon size={36} />
        <strong>{filename}</strong>
        <span role="status">{downloading ? 'Downloading from iCloud…' : 'Stored in iCloud'}</span>
        {download}
        {state.error && <small role="alert">{errorMessage(state.error)}</small>}
      </div>
    );
  }
  if (!missing && !blocksEditing(state) && !state.kept) {
    const warning =
      state.error ||
      (state.excluded
        ? 'This note is excluded from iCloud sync.'
        : state.stale
          ? 'Waiting for the latest version from iCloud.'
          : state.pending
            ? 'Changes are saved on this device. Waiting for iCloud to upload them.'
            : '');
    if (!warning) {
      return null;
    }
    return (
      <EditorOverlay>
        <div className="cloudWarning">
          <Popover
            align="end"
            label="iCloud sync"
            side="top"
            trigger={
              <Button
                aria-label="Check iCloud sync"
                icon={<CloudWarningIcon />}
                iconOnly
                title={warning}
              />
            }
          >
            <div className="nkzw-stack cloudDetails">
              <span>{warning}</span>
              <Button action={() => check('status')}>Check again</Button>
            </div>
          </Popover>
        </div>
      </EditorOverlay>
    );
  }
  const title = state.kept
    ? 'Other versions saved beside this note.'
    : missing
      ? downloading
        ? 'Downloading from iCloud…'
        : 'This note is in iCloud'
      : state.readOnly
        ? 'View-only access'
        : 'iCloud has other versions';
  return (
    <EditorNotice
      actions={
        state.conflict && !missing && !state.readOnly ? (
          <Button action={() => check('keep')} shimmer>
            Keep all versions
          </Button>
        ) : missing ? (
          download
        ) : state.error || state.readOnly ? (
          <Button action={() => check('status')} shimmer>
            Check again
          </Button>
        ) : null
      }
      icon={state.error ? <CloudWarningIcon /> : <CloudIcon />}
      kind={state.kept || downloading ? 'info' : 'conflict'}
      title={title}
    >
      {(state.error && errorMessage(state.error)) ||
        (state.readOnly
          ? 'Ask the owner for permission to edit.'
          : state.conflict && !missing
            ? 'Keep each version as a separate note before saving.'
            : null)}
    </EditorNotice>
  );
}

export function OfflineNotes({
  documents,
}: {
  documents: ReadonlyArray<{ hash: string; path: string }>;
}) {
  const [batch, setBatch] = useState<{
    failed: Set<string>;
    paths: Set<string>;
    stalled?: boolean;
  }>();
  const request = window.meetings?.cloud;
  const missing = documents.filter((doc) => doc.hash === 'cloud-only');
  const remaining = missing.filter(({ path }) => batch?.paths.has(path));
  const failed = remaining.filter(({ path }) => batch?.failed.has(path)).length;
  const busy = !!batch && !batch.stalled && remaining.length > failed;

  // Reset the timeout on actual progress, even for large batches.
  useEffect(() => {
    if (!busy) {
      return;
    }
    const timer = window.setTimeout(() => {
      setBatch((current) => current && { ...current, stalled: true });
    }, downloadTimeout);
    return () => window.clearTimeout(timer);
  }, [busy, remaining.length]);

  if (!request || (!missing.length && !batch)) {
    return null;
  }
  const status = !batch
    ? ''
    : busy
      ? batch.paths.size - remaining.length + ' of ' + batch.paths.size + ' notes downloaded'
      : failed
        ? 'Some notes couldn’t be downloaded.'
        : remaining.length
          ? stalled
          : 'Notes available offline.';
  return (
    <div className="col cloudBatch">
      {missing.length > 0 && (
        <DownloadButton
          action={async () => {
            const paths = new Set(missing.map(({ path }) => path));
            const failures = new Set<string>();
            for (const path of paths) {
              try {
                const result = await request(path, 'download');
                if (result.error) {
                  failures.add(path);
                }
              } catch {
                failures.add(path);
              }
            }
            setBatch({ failed: failures, paths });
          }}
          busy={busy}
        >
          Download remaining notes
        </DownloadButton>
      )}
      <small role="status">{status}</small>
    </div>
  );
}
