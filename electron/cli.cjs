// The installed shell helper runs this file with the Node runtime included in Idee.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { createServer } = require('node:net');
const { resolve } = require('node:path');
const { parseArgs } = require('node:util');
const { checkText, maxBytes } = require('./capture-service.cjs');

async function input(stdin) {
  if (stdin.isTTY) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > maxBytes) throw Error('Input exceeds the 2 MB limit.');
    chunks.push(chunk);
  }
  return new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks));
}

async function parseCommand([verb, ...args], cwd, stdin) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { workspace: { type: 'string' }, json: { type: 'boolean' }, id: { type: 'string' } },
  });
  if (values.workspace === '') throw Error('Choose a workspace folder.');
  if (values.id !== undefined && !/^[\w-]{1,128}$/.test(values.id))
    throw Error('Invalid capture ID.');
  const workspace = values.workspace && resolve(cwd, values.workspace);
  if (verb === 'search') {
    if (positionals.length !== 1 || !positionals[0].trim() || values.id)
      throw Error('Usage: idee search "terms" [--workspace folder] [--json]');
    return { verb, workspace: workspace ?? cwd, query: positionals[0] };
  }
  if (verb !== 'capture' && verb !== 'append') throw Error('Unknown command.');
  const path = verb === 'append' ? positionals.shift() : undefined;
  if (verb === 'append' && !path) throw Error('Choose a Markdown file for append.');
  if (positionals.length > 1) throw Error('Pass one text argument in quotes.');
  const pipe = await input(stdin);
  if (pipe && positionals.length) throw Error('Use a text argument or a pipe, not both.');
  if (pipe === null && !positionals.length && verb === 'capture')
    return { verb: 'panel', workspace };
  const text = positionals[0] ?? pipe;
  checkText(text);
  return {
    verb,
    text,
    workspace,
    id: values.id ?? randomUUID(),
    path: path && resolve(workspace ?? cwd, path),
  };
}

// The socket lives for exactly one command. No note text is written to a temp file
// or passed through Electron's second-instance command line.
function sendCommand(command, launch) {
  const directory = mkdtempSync('/tmp/idee-');
  const socket = directory + '/request';
  return new Promise((resolve, reject) => {
    let client;
    let finished = false;
    const server = createServer({ allowHalfOpen: true }, (connection) => {
      if (client) return connection.destroy();
      client = connection;
      let data = '';
      client.setEncoding('utf8');
      client.on('error', finish);
      client.on('data', (chunk) => {
        data += chunk;
      });
      client.on('end', () => {
        try {
          finish(null, JSON.parse(data));
        } catch {
          finish(Error('Lost the reply from Idee.'));
        }
      });
      client.end(JSON.stringify(command));
    });
    const timer = setTimeout(() => finish(Error('Idee did not reply.')), 30000);
    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      client?.destroy();
      server.close();
      rmSync(directory, { recursive: true, force: true });
      if (error) reject(error);
      else resolve(result);
    }
    server.on('error', finish);
    server.listen(socket, () => {
      try {
        launch(directory, finish);
      } catch (error) {
        finish(error);
      }
    });
  });
}

async function main(args) {
  const json =
    args.includes('--json') &&
    (args.indexOf('--') === -1 || args.indexOf('--json') < args.indexOf('--'));
  let command;
  try {
    command = await parseCommand(args, process.cwd(), process.stdin);
    const response = await sendCommand(command, (directory, failed) => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const app = spawn(process.execPath, ['--background', '--idee-command=' + directory], {
        env,
        detached: true,
        stdio: 'ignore',
      });
      app.once('error', failed);
      app.unref();
    });
    if (response.error) throw Error(response.error);
    if (json) console.log(JSON.stringify(response));
    else if (response.path) console.log(response.path);
    else if (response.matches) {
      for (const { path, line, excerpt } of response.matches)
        console.log(path + ':' + line + ': ' + excerpt);
    }
    if (response.matches?.length === 0) process.exitCode = 1;
  } catch (error) {
    const id = command?.id;
    console.error(
      json
        ? JSON.stringify({ error: error.message, id })
        : error.message + (id ? '\nTo retry this request, add --id ' + id : ''),
    );
    process.exitCode = 2;
  }
}

if (require.main === module) void main(process.argv.slice(2));
module.exports = { parseCommand, sendCommand };
