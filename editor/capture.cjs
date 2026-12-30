/** @param {string} before @param {string} text */
function appendText(before, text) {
  const eol = before.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const body = text.replaceAll(/\r\n|\r|\n/g, eol);
  const left = before.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const right = body.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const missing =
    (left.endsWith('\n\n') ? 0 : left.endsWith('\n') ? 1 : 2) -
    (right.startsWith('\n\n') ? 2 : right.startsWith('\n') ? 1 : 0);
  const separator = before && before !== '\ufeff' ? eol.repeat(Math.max(0, missing)) : '';
  return before + separator + body + (body.endsWith(eol) ? '' : eol);
}

// Keep the file's preamble and leading ATX title above new entries.
/** @param {string} content */
function prependParts(content) {
  const bom = content.startsWith('\ufeff') ? 1 : 0;
  const front = content
    .slice(bom)
    .match(/^---[ \t]*\r?\n[\s\S]*?^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m);
  const offset = bom + (front?.index === 0 ? front[0].length : 0);
  const heading =
    content
      .slice(offset)
      .match(/^(?:[ \t]*(?:\r\n|\r|\n))* {0,3}#(?:[ \t]+[^\r\n]*)?(?:\r\n|\r|\n|$)/)?.[0] ?? '';
  return {
    heading: heading.trim().slice(1).trim(),
    prefix: content.slice(0, offset) + heading,
    rest: content.slice(offset + heading.length),
  };
}

/** @param {string} before @param {string} text */
function prependText(before, text) {
  const { prefix, rest } = prependParts(before);
  const eol = before.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const body = text.replaceAll(/\r\n|\n|\r/g, eol);
  const top = prefix === '' || prefix === '\ufeff' ? prefix + body : appendText(prefix, body);
  if (!rest) {
    return /[\r\n]$/.test(top) ? top : top + eol;
  }
  const missing =
    2 -
    (top.replaceAll(/\r\n|\r/g, '\n').match(/\n{1,2}$/)?.[0].length ?? 0) -
    (rest.replaceAll(/\r\n|\r/g, '\n').match(/^\n{1,2}/)?.[0].length ?? 0);
  return top + eol.repeat(Math.max(0, missing)) + rest;
}

module.exports = { appendText, prependParts, prependText };
