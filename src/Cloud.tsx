import { Button, Popover } from '@nkzw/design';
import { CloudIcon } from '@phosphor-icons/react/Cloud';
import { CloudWarningIcon } from '@phosphor-icons/react/CloudWarning';
import { useCallback, useEffect, useRef, useState } from 'react';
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

function blocksEditing(state: CloudState) {
  return !!(state.conflict || state.readOnly || state.missing);
}

// A save changes the file hash while iCloud is still catching up. Check on
// open, on return and on a clock independent of the editor's autosave loop.
export function useCloud(path: string, placeholder: boolean) {
  const [snapshot, set] = useState<{
    checks?: number;
    path: string;
    quiet?: boolean;
    state: CloudState;
  }>();
  const inFlight = useRef<{ path: string; placeholder: boolean } | null>(null);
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
        state = { error: 'Could not check iCloud.' };
      }
      if (job !== inFlight.current) {
        return;
      }
      inFlight.current = null;
      set((previous) => {
        const prior = previous?.path === path ? previous.state : undefined;
        // A failed lookup cannot tell us that a pending conflict is resolved.
        if (state.error && !state.cloud && prior && blocksEditing(prior)) {
          return { path, state: { ...prior, ...state } };
        }
        if (background && !placeholder && !blocksEditing(state) && !state.kept) {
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
    void poll();
    document.addEventListener('visibilitychange', poll);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [check, path, request, placeholder]);
  const state = snapshot?.path === path && !snapshot.quiet ? snapshot.state : {};
  return { check, readOnly: blocksEditing(state), state };
}

export function CloudNotice({
  check,
  placeholder = false,
  state,
}: {
  check: (action: Action) => Promise<void>;
  placeholder?: boolean;
  state: CloudState;
}) {
  const missing = placeholder || state.missing;
  if (!missing && !blocksEditing(state) && !state.kept) {
    const warning =
      state.error ||
      (state.excluded
        ? 'This note is excluded from iCloud sync.'
        : state.stale
          ? 'Waiting for the latest version from iCloud.'
          : state.pending
            ? 'Waiting for iCloud to upload this note.'
            : '');
    if (!warning) {
      return null;
    }
    return (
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
    );
  }
  const message = state.kept
    ? 'Other versions saved beside this note.'
    : state.error ||
      (missing
        ? state.downloading
          ? 'Downloading from iCloud…'
          : 'Download this note from iCloud to use it offline.'
        : state.readOnly
          ? 'You have view-only access. Ask the owner for permission to edit.'
          : 'iCloud has other versions. Keep each as a separate note before saving.');
  return (
    <div className="ideeCloud" role={state.kept || state.downloading ? 'status' : 'alert'}>
      <CloudIcon size={20} />
      <span>{message}</span>
      {state.conflict && !missing && !state.readOnly ? (
        <Button action={() => check('keep')}>Keep all versions</Button>
      ) : missing && (!state.downloading || state.error) ? (
        <Button action={() => check('download')}>Download</Button>
      ) : state.error || state.readOnly ? (
        <Button action={() => check('status')}>Check again</Button>
      ) : null}
    </div>
  );
}

export function OfflineNotes({
  documents,
}: {
  documents: ReadonlyArray<{ hash: string; path: string }>;
}) {
  const [message, set] = useState('');
  const request = window.meetings?.cloud;
  if (!request) {
    return null;
  }
  const missing = documents.filter((doc) => doc.hash === 'cloud-only');
  if (!missing.length && !message) {
    return null;
  }
  return (
    <div className="col">
      {missing.length > 0 && (
        <Button
          action={async () => {
            let failures = 0;
            for (const doc of missing) {
              try {
                const result = await request(doc.path, 'download');
                if (result.error) {
                  failures++;
                }
              } catch {
                failures++;
              }
            }
            set(
              failures
                ? 'Some downloads could not start. Check iCloud and retry.'
                : 'Downloads requested. Use Keep Downloaded in Finder or Files to keep files offline.',
            );
          }}
        >
          Download remaining notes
        </Button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
