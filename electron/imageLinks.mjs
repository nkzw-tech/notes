import { parser } from '@lezer/markdown';

// Preserve the exact Markdown around a relative asset, including title, line
// endings, and any identical-looking examples inside code fences.
export function rebaseImageLinks(content, path, next) {
  const before = path.split('/').slice(0, -1);
  const after = next.split('/').slice(0, -1);
  if (!content.includes('![') || before.join('/') === after.join('/')) return content;
  let output = '';
  let offset = 0;
  parser.parse(content).iterate({
    enter({ name, node }) {
      if (name !== 'Image') return;
      const url = node.getChild('URL');
      if (!url) return;
      const value = content.slice(url.from, url.to);
      const href = value.replace(/^<(.*)>$/, '$1');
      if (/^\/|[:\\]/.test(href) || !/\.(?:png|jpe?g|gif|webp)(?:[?#]|$)/i.test(href)) return;
      let decoded;
      try {
        decoded = decodeURIComponent(href.split(/[?#]/, 1)[0]);
      } catch {
        return;
      }
      const target = [...before];
      for (const part of decoded.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
          if (target.pop() == null) return;
        } else target.push(part);
      }
      let shared = 0;
      while (shared < after.length && after[shared] === target[shared]) shared++;
      const relative =
        '../'.repeat(after.length - shared) +
        target
          .slice(shared)
          .map((part) => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29'))
          .join('/') +
        href.slice(href.split(/[?#]/, 1)[0].length);
      output +=
        content.slice(offset, url.from) + (value.startsWith('<') ? '<' + relative + '>' : relative);
      offset = url.to;
    },
  });
  return offset ? output + content.slice(offset) : content;
}
