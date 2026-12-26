import { Button, Card } from '@nkzw/design';
import '@nkzw/design/layout.css';
import { ArrowClockwiseIcon } from '@phosphor-icons/react/ArrowClockwise';
import { InfoIcon } from '@phosphor-icons/react/Info';
import { WarningCircleIcon } from '@phosphor-icons/react/WarningCircle';
import { XIcon } from '@phosphor-icons/react/X';
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './editorNotice.css';

const NoticeHost = createContext<HTMLDivElement | null>(null);

// Stack feedback outside the scrollable editors. These can be mounted in
// different panes and must never displace the selection or cover one another.
export function EditorFeedback({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!host || !viewport) {
      return;
    }
    const position = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      host.style.setProperty('--keyboard-inset', inset + 'px');
    };
    position();
    viewport.addEventListener('resize', position);
    viewport.addEventListener('scroll', position);
    return () => {
      viewport.removeEventListener('resize', position);
      viewport.removeEventListener('scroll', position);
    };
  }, [host]);
  return (
    <NoticeHost value={host}>
      {children}
      <div className="editorMessages" ref={setHost} />
    </NoticeHost>
  );
}

export function EditorOverlay({ children }: { children: ReactNode }) {
  const host = useContext(NoticeHost);
  return host ? createPortal(children, host) : children;
}

export function errorMessage(error: string) {
  const message = error.replace(/^Error invoking remote method .*?: Error: /, '');
  return message.startsWith('Couldn’t access your iCloud account.')
    ? 'Check your internet connection and iCloud settings.'
    : message;
}

export function EditorNotice({
  actions,
  children,
  icon,
  kind = 'error',
  onDismiss,
  title,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  kind?: 'error' | 'conflict' | 'info';
  onDismiss?: () => void;
  title: string;
}) {
  return (
    <EditorOverlay>
      <Card className="editorNotice" data-kind={kind} role={kind === 'info' ? 'status' : 'alert'}>
        <div className="noticeText">
          <span aria-hidden="true">
            {icon ?? (kind === 'info' ? <InfoIcon /> : <WarningCircleIcon />)}
          </span>
          <div>
            <strong>{title}</strong>
            {children && <div className="noticeDetail">{children}</div>}
          </div>
          {onDismiss && (
            <Button
              aria-label="Dismiss"
              icon={<XIcon />}
              iconOnly
              onClick={onDismiss}
              variant="quiet"
            />
          )}
        </div>
        {actions && <div className="noticeActions">{actions}</div>}
      </Card>
    </EditorOverlay>
  );
}

export function RetryButton({ action }: { action: () => Promise<void> }) {
  return (
    <Button action={action} icon={<ArrowClockwiseIcon />} shimmer>
      Retry
    </Button>
  );
}
