// The one-command setup against a fake home: it finds only the clients that are there, adds Common Square beside what is already set, keeps
// a backup, never overwrites a file it cannot read, says when nothing changes, and removes only its own entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, MCP_URL, parseArgs, plan } from '../lib/setup.mjs';

const fakeHome = () => {
  const home = mkdtempSync(join(tmpdir(), 'cs-agents-'));
  mkdirSync(join(home, '.cursor'));
  writeFileSync(join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { url: 'https://other.example/mcp' } }, keep: 1 }));
  mkdirSync(join(home, '.gemini'));
  mkdirSync(join(home, '.config', 'Code', 'User'), { recursive: true });
  mkdirSync(join(home, '.codeium', 'windsurf'), { recursive: true });
  writeFileSync(join(home, '.codeium', 'windsurf', 'mcp_config.json'), '{ not json');
  return home;
};
const ctx = (home, has = () => false) => ({ home, platform: 'linux', env: {}, has });
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

test('adds Common Square to each client found, keeping what was there', () => {
  const home = fakeHome();
  const steps = plan(ctx(home));
  assert.deepEqual(Object.fromEntries(steps.map((s) => [s.client.id, s.action])), { 'claude-code': 'skip', codex: 'skip', cursor: 'add', vscode: 'add', windsurf: 'error', 'gemini-cli': 'add' });
  const lines = apply(steps);
  assert.ok(lines.find((l) => l.id === 'windsurf').error);
  const cursor = read(join(home, '.cursor', 'mcp.json'));
  assert.deepEqual(cursor, { mcpServers: { other: { url: 'https://other.example/mcp' }, commonsquare: { url: MCP_URL } }, keep: 1 });
  assert.ok(existsSync(join(home, '.cursor', 'mcp.json.bak')));
  assert.deepEqual(read(join(home, '.config', 'Code', 'User', 'mcp.json')), { servers: { commonsquare: { type: 'http', url: MCP_URL } } });
  assert.deepEqual(read(join(home, '.gemini', 'settings.json')), { mcpServers: { commonsquare: { httpUrl: MCP_URL } } });
  assert.equal(readFileSync(join(home, '.codeium', 'windsurf', 'mcp_config.json'), 'utf8'), '{ not json');
  // A second run changes nothing.
  assert.deepEqual(plan(ctx(home)).filter((s) => s.action === 'add'), []);
});

test('sends a key when asked, only to the clients named, and dry runs write nothing', () => {
  const home = fakeHome();
  const steps = plan(ctx(home), parseArgs(['--only', 'cursor', '--key=cs_live_test', '--dry-run']));
  assert.deepEqual(steps.filter((s) => s.action !== 'skip').map((s) => s.client.id), ['cursor']);
  assert.match(apply(steps, { dryRun: true })[2].line, /would add/);
  assert.equal(read(join(home, '.cursor', 'mcp.json')).mcpServers.commonsquare, undefined);
  apply(plan(ctx(home), { only: ['cursor'], key: 'cs_live_test' }));
  assert.deepEqual(read(join(home, '.cursor', 'mcp.json')).mcpServers.commonsquare, { url: MCP_URL, headers: { Authorization: 'Bearer cs_live_test' } });
});

test('runs Claude Code’s and Codex’s own commands when they are installed', () => {
  const home = fakeHome();
  const ran = [];
  const steps = plan(ctx(home, (cmd) => cmd === 'codex'), { only: ['codex', 'claude-code'] });
  apply(steps, { run: (cmd, args) => ran.push([cmd, ...args].join(' ')) });
  assert.deepEqual(ran, [`codex mcp add commonsquare --url ${MCP_URL}`]);
  // An entry of that name pointing elsewhere is replaced; ours is left alone.
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex', 'config.toml'), '[mcp_servers.commonsquare]\nurl = "https://old.example/mcp"\n\n[other]\nx = 1\n');
  ran.length = 0;
  apply(plan(ctx(home, (cmd) => cmd === 'codex'), { only: ['codex'] }), { run: (cmd, args) => ran.push([cmd, ...args].join(' ')) });
  assert.deepEqual(ran, ['codex mcp remove commonsquare', `codex mcp add commonsquare --url ${MCP_URL}`]);
  writeFileSync(join(home, '.codex', 'config.toml'), `[mcp_servers.commonsquare]\nurl = "${MCP_URL}"\n`);
  assert.equal(plan(ctx(home, (cmd) => cmd === 'codex'), { only: ['codex'] }).find((s) => s.client.id === 'codex').action, 'same');
});

test('removes only its own entry', () => {
  const home = fakeHome();
  apply(plan(ctx(home), { only: ['cursor'] }));
  apply(plan(ctx(home), { only: ['cursor'], uninstall: true }), { uninstall: true });
  assert.deepEqual(read(join(home, '.cursor', 'mcp.json')).mcpServers, { other: { url: 'https://other.example/mcp' } });
});

test('refuses an unknown option', () => {
  assert.throws(() => parseArgs(['--nope']), /Unknown option/);
});
