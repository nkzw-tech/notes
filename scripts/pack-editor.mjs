import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite-plus';
import editor from '../editor/package.json' with { type: 'json' };
import app from '../package.json' with { type: 'json' };

assert.equal(app.private, true);
assert.equal(editor.name, '@nkzw/idee-editor');
assert.equal(editor.version, app.version, 'Bump the editor and desktop versions together.');

// Keep local links pointing at the source. Pack only the clean build and public metadata.
const root = resolve('.cache/idee-editor');
const stage = resolve(root, 'package');
rmSync(root, { force: true, recursive: true });
execFileSync('tsc', ['-p', 'editor/tsconfig.build.json'], { stdio: 'inherit' });
copyFileSync('LICENSE', resolve(stage, 'LICENSE'));
copyFileSync('editor/README.md', resolve(stage, 'README.md'));
for (const file of ['editorNotice.css', 'fileTabs.css', 'markdownImages.css']) {
  copyFileSync('editor/' + file, resolve(stage, 'dist', file));
}
const manifest = {
  ...editor,
  exports: {
    '.': { types: './dist/index.d.ts', default: './dist/index.js' },
    './capture': { types: './dist/capture.d.cts', default: './dist/capture.cjs' },
  },
  files: ['dist'],
};
writeFileSync(resolve(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
const filename = execFileSync('npm', ['pack', '--ignore-scripts', '--silent'], {
  cwd: stage,
  encoding: 'utf8',
}).trim();
const archive = resolve(root, 'idee-editor.tgz');
renameSync(resolve(stage, filename), archive);

// Resolve the package by name from the actual tarball, including its CSS imports.
const consumer = resolve(root, 'consumer');
const installed = resolve(consumer, 'node_modules', editor.name);
mkdirSync(installed, { recursive: true });
execFileSync('tar', ['-xzf', archive, '-C', installed, '--strip-components=1']);
const entry = resolve(consumer, 'index.js');
writeFileSync(
  entry,
  "export { EditorFeedback, FileStrip, PersistentMarkdownEditor } from '@nkzw/idee-editor';\nexport { appendText, prependText } from '@nkzw/idee-editor/capture';",
);
await build({
  build: { lib: { entry, formats: ['es'] }, minify: false, write: false },
  configFile: false,
  root: consumer,
});
console.log(editor.name + '@' + editor.version, archive);
