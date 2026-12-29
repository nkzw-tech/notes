// Invoked from build-ios.yml. The archive can be verified without Apple credentials.
const { execFileSync } = require('node:child_process');
const {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const bundle = 'tech.nakazawa.idee';
const displays = ['IPHONE_61', 'IPHONE_69', 'IPAD_PRO_3GEN_129'];
const locale = 'en-US';
const store = 'ios/store';
const listing = (name) => readFileSync(join(store, name + '.txt'), 'utf8').trim();
const docs = 'https://github.com/nkzw-tech/idee/blob/main/docs/';
const versionOf = (version, tag) => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.\d+)?$/.exec(version);
  if (!match || (tag && tag !== 'idee-v' + version))
    throw Error('Expected an Idee tag matching package.json.');
  return match.slice(1, match[3] === '0' ? 3 : 4).join('.');
};
function plan(versions, version, mode) {
  const ios = versions.filter((v) => v.attributes.platform === 'IOS');
  const state = (v) => v.attributes.appVersionState || v.attributes.appStoreState;
  const existing = ios.find((v) => v.attributes.versionString === version);
  const live = ios.some((v) => ['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'].includes(state(v)));
  if (
    existing &&
    !['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'].includes(
      state(existing),
    )
  ) {
    throw Error(
      'Version ' +
        version +
        ' is already ' +
        state(existing) +
        '. Do not replace a live or pending submission.',
    );
  }
  // Never submit the first version, even on a tagged retry or a beta tag.
  return {
    existing: existing?.id,
    first: !live,
    submit: mode === 'release' && live && version !== '1.0',
  };
}
function report(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n\n');
}
function run(tool, ...args) {
  execFileSync(tool, args, { stdio: 'inherit' });
}
function read(tool, ...args) {
  return execFileSync(tool, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}
function asc(...args) {
  return JSON.parse(read('asc', ...args, '--output', 'json'));
}
function archive(work, version, build) {
  const path = join(work, 'Idee.xcarchive');
  const log = join(work, 'archive.log');
  const fd = require('node:fs').openSync(log, 'w');
  try {
    execFileSync(
      'xcodebuild',
      [
        '-project',
        'ios/Idee.xcodeproj',
        '-scheme',
        'Idee',
        '-configuration',
        'Release',
        '-destination',
        'generic/platform=iOS',
        '-archivePath',
        path,
        '-derivedDataPath',
        join(work, 'ios-build'),
        'CODE_SIGNING_ALLOWED=NO',
        'MARKETING_VERSION=' + version,
        'CURRENT_PROJECT_VERSION=' + build,
        'archive',
      ],
      { stdio: ['ignore', fd, 'inherit'] },
    );
  } catch (error) {
    run('tail', '-n', '50', log);
    throw error;
  } finally {
    require('node:fs').closeSync(fd);
  }
  const app = join(path, 'Products/Applications/Idee.app');
  const info = JSON.parse(read('plutil', '-convert', 'json', '-o', '-', join(app, 'Info.plist')));
  const extension = join(app, 'PlugIns/Share.appex/Info.plist');
  const share = JSON.parse(read('plutil', '-convert', 'json', '-o', '-', extension));
  if (
    share.CFBundleIdentifier !== bundle + '.share' ||
    share.CFBundleVersion !== build ||
    share.CFBundleShortVersionString !== version ||
    share.NSExtension?.NSExtensionPointIdentifier !== 'com.apple.share-services'
  ) {
    throw Error('Unexpected share extension identity, version or extension point.');
  }
  const sdk = read('xcrun', '--sdk', 'iphoneos', '--show-sdk-version');
  if (!(parseInt(sdk, 10) >= 27) || info.DTSDKName !== 'iphoneos' + sdk) {
    throw Error('Expected the selected iOS 27 or newer SDK (' + sdk + '), got ' + info.DTSDKName);
  }
  if (
    info.CFBundleIdentifier !== bundle ||
    info.CFBundleVersion !== build ||
    info.CFBundleShortVersionString !== version ||
    info.ITSAppUsesNonExemptEncryption !== false ||
    !info.UIDeviceFamily.includes(1) ||
    !info.UIDeviceFamily.includes(2) ||
    info.MinimumOSVersion !== '17.0'
  )
    throw Error('Unexpected app identity, version, device family or deployment target.');
  for (const file of [
    'dist/index.html',
    'Assets.car',
    'workspace-starter/interviews/_template.md',
  ]) {
    if (!existsSync(join(app, file))) throw Error('Missing ' + file);
  }
  run('plutil', '-lint', join(app, 'PrivacyInfo.xcprivacy'));
  // Xcode omits entitlements when archiving without a provisioning profile.
  // Carry the shared container through export with temporary ad hoc signatures.
  const groups = join(work, 'Idee.entitlements');
  writeFileSync(
    groups,
    readFileSync('ios/Idee.entitlements', 'utf8').replaceAll('$(IDEE_BUNDLE_ID)', bundle),
  );
  for (const target of [join(app, 'PlugIns/Share.appex'), app]) {
    run('codesign', '--force', '--sign', '-', '--entitlements', groups, target);
  }
  run('codesign', '--verify', '--strict', '--deep', app);
  report('Verified ' + bundle + ' ' + version + ' (' + build + ') using ' + info.DTSDKName + '.');
  return path;
}
function sign(work, path, signingKey) {
  const { APPLE_TEAM_ID: team, ASC_SIGNING_KEY_ID: key, ASC_ISSUER_ID: issuer } = process.env;
  const options = join(work, 'ExportOptions.plist');
  const output = join(work, 'export');
  writeFileSync(
    options,
    JSON.stringify({
      method: 'app-store-connect',
      destination: 'export',
      teamID: team,
      signingStyle: 'automatic',
      manageAppVersionAndBuildNumber: false,
      uploadSymbols: true,
    }),
  );
  run('plutil', '-convert', 'xml1', options);
  // Only expose the cloud signing key to Xcode during export.
  const signingDirectory = mkdtempSync(join(work, 'cloud-sign-'));
  try {
    const auth = join(signingDirectory, 'AuthKey.p8');
    writeFileSync(auth, signingKey.trim() + '\n', { mode: 0o600 });
    run(
      'xcodebuild',
      '-exportArchive',
      '-archivePath',
      path,
      '-exportPath',
      output,
      '-exportOptionsPlist',
      options,
      '-allowProvisioningUpdates',
      '-authenticationKeyPath',
      auth,
      '-authenticationKeyID',
      key,
      '-authenticationKeyIssuerID',
      issuer,
    );
  } finally {
    rmSync(signingDirectory, { recursive: true, force: true });
  }
  const ipa = join(output, 'Idee.ipa');
  const unpacked = join(work, 'check');
  run('ditto', '-x', '-k', ipa, unpacked);
  const signed = join(unpacked, 'Payload/Idee.app');
  run('codesign', '--verify', '--strict', '--deep', signed);
  for (const [target, identifier] of [
    [signed, bundle],
    [join(signed, 'PlugIns/Share.appex'), bundle + '.share'],
  ]) {
    const entitlements = JSON.parse(
      execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], {
        input: execFileSync('codesign', ['-d', '--entitlements', '-', '--xml', target]),
      }),
    );
    if (
      entitlements['com.apple.developer.team-identifier'] !== team ||
      !entitlements['application-identifier']?.endsWith('.' + identifier) ||
      !entitlements['com.apple.security.application-groups']?.includes('group.' + bundle) ||
      entitlements['get-task-allow']
    ) {
      throw Error('Unexpected signing identity or App Group entitlements for ' + identifier);
    }
  }
  return ipa;
}
// Creating a price schedule replaces every existing territory and future price.
// Only the CLI's explicit "never configured" response permits creation.
function preparePricing(id, request = asc) {
  const app = ['--app', id];
  const current = ['pricing', 'current', ...app];
  let price;
  try {
    price = request(...current);
  } catch (error) {
    // The CLI can return its structured negative result with a nonzero exit.
    if (error.status !== 1 || !error.stdout) throw error;
    price = JSON.parse(error.stdout);
    if (price.configured !== false) throw error;
  }
  if (price.appId === id && price.configured === false && Object.keys(price).length === 2) {
    request('pricing', 'schedule', 'create', ...app, '--base-territory', 'JPN', '--price', '300');
    price = request(...current);
  }
  if (
    price.appId !== id ||
    price.baseTerritory !== 'JPN' ||
    price.currency !== 'JPY' ||
    Number(price.customerPrice) !== 300 ||
    price.isFree !== false
  ) {
    throw Error(
      'Check pricing in App Store Connect. Expected Japan at ¥300. CI will not replace an existing schedule.',
    );
  }
  const { territories } = request(...current, '--territory', 'USA');
  const us = territories?.find((entry) => entry.territory === 'USA' && entry.currency === 'USD');
  report(
    'Japan · ¥300. ' +
      (us
        ? 'United States · $' + us.customerPrice + '.'
        : 'Check the U.S. price in App Store Connect.'),
  );
}
function deliver(work, mode, version, resume, contact, signingKey) {
  const matches = asc('apps', 'list', '--bundle-id', bundle).data.filter(
    (item) => item.attributes.bundleId === bundle,
  );
  if (matches.length !== 1)
    throw Error('Create the app record for ' + bundle + ' in App Store Connect first.');
  const id = matches[0].id;
  const app = ['--app', id];
  const ios = [...app, '--platform', 'IOS'];
  const selector = [...ios, '--version', version];
  const { existing, first, submit } = plan(
    asc('versions', 'list', ...ios, '--paginate').data,
    version,
    mode,
  );
  if (first && matches[0].attributes.name !== (process.env.ASC_APP_NAME || 'Idee')) {
    throw Error(
      'Check the listing name. Set ASC_APP_NAME only after choosing a different store name.',
    );
  }
  const build =
    resume ||
    String(
      asc('builds', 'next-build-number', ...selector, '--initial-build-number', '10')
        .nextBuildNumber,
    );
  if (!/^[1-9]\d*$/.test(build)) throw Error('Invalid build number.');
  report(
    'Preparing [Idee ' +
      version +
      '](https://appstoreconnect.apple.com/apps/' +
      id +
      '/distribution/ios/version/inflight) build ' +
      build +
      '.',
  );
  if (!resume) {
    const ipa = sign(work, archive(work, version, build), signingKey);
    run('asc', 'builds', 'upload', ...app, '--ipa', ipa, '--wait');
  }
  const buildInfo = asc(
    'builds',
    'info',
    ...selector,
    '--build-number',
    build,
    '--wait',
    '--timeout',
    '15m',
  ).data;
  if (!buildInfo.id || buildInfo.attributes.version !== build || buildInfo.attributes.expired)
    throw Error('Apple returned the wrong build or it expired.');
  const fields = [
    '--release-type',
    'AFTER_APPROVAL',
    '--copyright',
    new Date().getUTCFullYear() + ' Nakazawa Tech',
  ];
  if (existing) {
    run('asc', 'versions', 'update', '--version-id', existing, ...fields);
  } else {
    run('asc', 'versions', 'create', ...selector, ...fields);
  }
  const versionID =
    existing ||
    asc('versions', 'list', ...selector).data.find((v) => v.attributes.versionString === version)
      ?.id;
  if (!versionID) throw Error('The App Store version was not found.');
  const target = ['--version-id', versionID, '--build-id', buildInfo.id];
  run('asc', 'versions', 'attach-build', ...target, '--wait', '--timeout', '20m');
  if (first) {
    preparePricing(id);
    run('asc', 'categories', 'set', ...app, '--primary', 'PRODUCTIVITY');
    run(
      'asc',
      'localizations',
      'update',
      ...app,
      '--type',
      'app-info',
      '--locale',
      locale,
      '--subtitle',
      'Write in your own files',
      '--privacy-policy-url',
      docs + 'privacy.md',
    );
  }
  run(
    'asc',
    'localizations',
    'update',
    ...selector,
    '--locale',
    locale,
    '--description',
    listing('description'),
    '--keywords',
    'markdown,editor,writing,checklist,offline,folders,journal,meeting,notebook,icloud',
    '--support-url',
    docs + 'support.md',
    ...(first ? [] : ['--whats-new', listing('changes')]),
  );
  for (const display of displays) {
    run(
      'asc',
      'screenshots',
      'upload',
      ...app,
      '--version-id',
      versionID,
      '--locale',
      locale,
      '--device-type',
      display,
      '--path',
      join(store, display),
      '--skip-existing',
    );
  }
  const contactArgs = [];
  const contactEnv = { ...process.env };
  if (contact) {
    let details;
    try {
      details = JSON.parse(contact);
    } catch {
      throw Error('ASC_REVIEW_CONTACT must be a JSON object.');
    }
    for (const field of ['first-name', 'last-name', 'email', 'phone']) {
      const value = details?.[field];
      if (typeof value !== 'string' || !value.trim())
        throw Error('Missing review contact field ' + field);
      const name = 'ASC_CONTACT_' + field.replace('-', '_').toUpperCase();
      contactEnv[name] = value;
      contactArgs.push('--contact-' + field, '@env:' + name);
    }
  }
  // Review contacts are private. Never print the returned record to a public Actions log.
  try {
    execFileSync(
      'asc',
      [
        'review',
        'details-create',
        '--version-id',
        versionID,
        '--if-exists',
        'update',
        '--demo-account-required=false',
        '--notes',
        listing('review'),
        ...contactArgs,
      ],
      { stdio: 'ignore', env: contactEnv },
    );
  } catch {
    throw Error(
      'Check App Review contact details in App Store Connect or set ASC_REVIEW_CONTACT and resume build ' +
        build +
        '.',
    );
  }
  run('asc', 'validate', ...ios, '--version-id', versionID, '--check-urls', '--output', 'table');
  if (submit) {
    run('asc', 'review', 'submit', ...ios, ...target, '--confirm');
    report('Submitted build ' + build + ' for review with automatic release after approval.');
  } else {
    run('asc', 'review', 'submit', ...ios, ...target, '--dry-run');
    report('Prepared for manual submission. No review request was sent.');
  }
}

function updateIOS(version, resume) {
  if (
    resume !== '13' ||
    version !== '1.1.1' ||
    process.env.GITHUB_REF !== 'refs/heads/main' ||
    process.env.RELEASE_TAG
  ) {
    throw Error('Only the main branch can replace Idee 1.1.1.');
  }
  const app = ['--app', '6852452002'];
  const ios = [...app, '--platform', 'IOS'];
  const selector = [...ios, '--version', version];
  const lookup = () => {
    const response = asc('versions', 'list', ...selector, '--include', 'build');
    const current = response.data.find(
      (v) => v.attributes.versionString === version && v.attributes.platform === 'IOS',
    );
    if (!current) throw Error('Missing Idee 1.1.1.');
    if (current.attributes.releaseType !== 'AFTER_APPROVAL')
      throw Error('Unexpected release type.');
    const state = current.attributes.appVersionState || current.attributes.appStoreState;
    const attached = current.relationships?.build?.data?.id;
    const build = response.included?.find(
      (b) => b.type === 'builds' && (!attached || attached === b.id),
    );
    const number = build?.attributes.version;
    report('Idee 1.1.1 (' + number + '): ' + state + ', ' + current.attributes.releaseType + '.');
    return { id: current.id, number, state };
  };
  const waiting = (state) => state === 'WAITING_FOR_REVIEW';
  const editable = (state) =>
    ['DEVELOPER_REJECTED', 'PREPARE_FOR_SUBMISSION', 'READY_FOR_REVIEW'].includes(state);
  const original = lookup();
  const id = original.id;
  const next = resume;
  const build = asc(
    'builds',
    'info',
    ...selector,
    '--build-number',
    next,
    '--wait',
    '--timeout',
    '15m',
  ).data;
  if (
    !build.id ||
    build.attributes.version !== next ||
    build.attributes.processingState !== 'VALID' ||
    build.attributes.expired ||
    build.attributes.usesNonExemptEncryption !== false
  ) {
    throw Error(
      'Check processed build and encryption declaration: ' +
        build.attributes.processingState +
        ' ' +
        build.attributes.usesNonExemptEncryption,
    );
  }
  report('Apple processed build 13. Non-exempt encryption: false.');
  let current = lookup();
  if (current.id !== id) throw Error('App version changed.');
  if (waiting(current.state) && current.number === next) return;
  const pause = () => execFileSync('sleep', ['8']);
  if (waiting(current.state) && current.number === '12') {
    const submissions = asc(
      'review',
      'submissions-list',
      ...ios,
      '--include',
      'appStoreVersionForReview',
    );
    const pending = submissions.data.filter((s) => waiting(s.attributes.state));
    if (pending.length !== 1)
      throw Error(
        'Expected one iOS review submission. States: ' +
          submissions.data.map((s) => s.attributes.state),
      );
    const submission = pending[0].id;
    const items = asc(
      'review',
      'items-list',
      '--submission',
      submission,
      '--include',
      'appStoreVersion',
      '--paginate',
    );
    if (
      items.data.length !== 1 ||
      (items.data[0].relationships?.appStoreVersion?.data?.id ??
        items.included?.find((i) => i.type === 'appStoreVersions')?.id) !== id
    ) {
      throw Error('Expected only Idee 1.1.1 in the submission.');
    }
    const latest = lookup();
    if (latest.id !== id || latest.number !== '12' || !waiting(latest.state))
      throw Error('Submission changed.');
    report('Confirmed build 12 is the only item. Withdrawing for replacement.');
    asc('review', 'submissions-cancel', '--id', submission, '--confirm');
    for (let count = 0; count < 75; count++) {
      pause();
      current = lookup();
      if (editable(current.state)) break;
    }
  }
  if (
    current.id !== id ||
    !editable(current.state) ||
    (current.number && !['12', next].includes(current.number))
  ) {
    throw Error('Unexpected App Store state, stopping.');
  }
  const target = ['--version-id', id, '--build-id', build.id];
  run('asc', 'versions', 'attach-build', ...target, '--wait', '--timeout', '20m');
  asc(
    'localizations',
    'update',
    ...selector,
    '--locale',
    locale,
    '--whats-new',
    listing('changes'),
  );
  asc('review', 'details-update', ...app, '--version-id', id, '--notes', listing('review'));
  run('asc', 'validate', ...ios, '--version-id', id, '--check-urls', '--output', 'table');
  run('asc', 'review', 'submit', ...ios, ...target, '--confirm');
  for (let count = 0; count < 30; count++) {
    current = lookup();
    if (
      current.id === id &&
      current.number === next &&
      (waiting(current.state) || current.state === 'IN_REVIEW')
    ) {
      report('Confirmed Idee 1.1.1 (13) in the App Review queue.');
      return;
    }
    pause();
  }
  throw Error('Could not confirm the new review state.');
}

function main() {
  const {
    MODE: mode = 'verify',
    RELEASE_TAG: tag,
    RESUME_BUILD: resume,
    RUNNER_TEMP,
  } = process.env;
  const version = versionOf(require('../package.json').version, tag);
  if (
    !['verify', 'prepare', 'release', 'replace-12'].includes(mode) ||
    (mode === 'release' && !tag) ||
    (resume && mode === 'verify')
  ) {
    throw Error('Invalid mode, tag or build selection.');
  }
  const work = RUNNER_TEMP || mkdtempSync(join(tmpdir(), 'idee-ios-'));
  const signingKey = process.env.ASC_SIGNING_PRIVATE_KEY;
  delete process.env.ASC_SIGNING_PRIVATE_KEY;
  const key = process.env.ASC_PRIVATE_KEY;
  const contact = process.env.ASC_REVIEW_CONTACT;
  delete process.env.ASC_PRIVATE_KEY;
  delete process.env.ASC_REVIEW_CONTACT;
  for (const display of displays) {
    run(
      'asc',
      'screenshots',
      'validate',
      '--device-type',
      display,
      '--path',
      join(store, display),
      '--expect',
      '2',
      '--output',
      'table',
    );
  }
  if (mode === 'verify') {
    archive(work, version, '10');
    return;
  }
  if (!process.env.APPLE_TEAM_ID || !key || !process.env.ASC_KEY_ID || !process.env.ASC_ISSUER_ID) {
    throw Error(
      'Configure App Store Connect in the ios-release environment. See docs/ios-release.md.',
    );
  }
  if (!resume && (!process.env.ASC_SIGNING_KEY_ID || !signingKey)) {
    throw Error('Configure the separate cloud signing key in the ios-release environment.');
  }
  const directory = mkdtempSync(join(work, 'private-'));
  try {
    const path = join(directory, 'AuthKey.p8');
    writeFileSync(path, key.trim() + '\n', { mode: 0o600 });
    process.env.ASC_PRIVATE_KEY_PATH = path;
    process.env.ASC_BYPASS_KEYCHAIN = '1';
    if (mode === 'replace-12') {
      updateIOS(version, resume);
    } else {
      deliver(work, mode, version, resume, contact, signingKey);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
module.exports = { plan, preparePricing, versionOf };
if (require.main === module) main();
