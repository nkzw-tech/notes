import { Path } from '@nkzw/design/path';

export function fileManagerLabel() {
  const platform = document.documentElement.dataset.meetingsPlatform;
  if (platform === 'darwin') {
    return 'Open in Finder';
  }
  return platform === 'win32' ? 'Open in File Explorer' : 'Open in file manager';
}

export function FilePath({
  path,
  displayName = window.meetings?.workspaceNames?.[path],
  label,
}: {
  displayName?: string;
  label?: boolean;
  path: string;
}) {
  const display =
    displayName &&
    displayName !== 'Documents' &&
    /^\/Users\/[^/]+\/Library\/Mobile Documents\/(?!com~apple~CloudDocs\/)[^/]+\/Documents$/.test(
      path,
    )
      ? 'iCloud Drive/' + displayName
      : path.replace(
          /^\/Users\/[^/]+\/Library\/Mobile Documents\/com~apple~CloudDocs(?=\/|$)/,
          'iCloud Drive',
        );
  const location = <Path copyValue={path} path={display} shortening="middle-ellipsis" />;
  if (label) {
    // The surrounding button owns focus and handles taps anywhere on the row.
    return (
      <span className="pathLabel" title={path}>
        <span className="pathText">{path}</span>
        <span inert>{location}</span>
      </span>
    );
  }
  return location;
}
