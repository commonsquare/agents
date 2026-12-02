// Common Square's one-command setup: finds the agents on this computer and adds Common Square's MCP server to each, keeping everything else
// in their settings. No dependencies, so `npx -y github:commonsquare/agents` runs it straight from GitHub.
//
// Each client is a small rule: how to tell it is installed, and either a command it ships (Claude Code, Codex) or the JSON file and key it
// reads. plan() decides, apply() writes; both are tested with a fake home (test/setup.test.mjs).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const MCP_URL = 'https://api.commonsquare.com/mcp';
export const API_BASE = 'https://api.commonsquare.com/v1';
export const NAME = 'commonsquare';
export const DOCS = 'https://www.commonsquare.com/agents';

/** Where VS Code keeps its user settings on each platform. */
function vscodeUserDir(home, platform, env) {
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Code', 'User');
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Code', 'User');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Code', 'User');
}

/**
 * The clients we know. `found` says whether it is installed; a client is set up by `command` (its own CLI, when on the PATH) or by `file`,
 * `key` (the object that lists servers) and `entry` (our server's settings). `then` is what the person does next.
 */
export function clients({ home, platform, env, has }) {
  const header = (key) => (key ? { Authorization: `Bearer ${key}` } : undefined);
  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      found: has('claude'),
      command: (key) => ['claude', ['mcp', 'add', '--transport', 'http', '--scope', 'user', NAME, MCP_URL, ...(key ? ['--header', `Authorization: Bearer ${key}`] : [])]],
      // 'same' when ours is there, 'other' when a server of that name points elsewhere (it is replaced), 'none' otherwise.
      present: () => {
        try {
          return execFileSync('claude', ['mcp', 'get', NAME], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).includes(MCP_URL) ? 'same' : 'other';
        } catch {
          return 'none';
        }
      },
      remove: ['claude', ['mcp', 'remove', '--scope', 'user', NAME]],
      then: 'Run /mcp in Claude Code and sign in. For the skill too: /plugin marketplace add commonsquare/agents, then /plugin install commonsquare@commonsquare.',
    },
    {
      id: 'codex',
      name: 'Codex',
      found: has('codex'),
      command: () => ['codex', ['mcp', 'add', NAME, '--url', MCP_URL]],
      present: () => {
        const f = join(env.CODEX_HOME || join(home, '.codex'), 'config.toml');
        const toml = existsSync(f) ? readFileSync(f, 'utf8') : '';
        const at = toml.indexOf(`[mcp_servers.${NAME}]`);
        if (at < 0) return 'none';
        return toml.slice(at).split(/\n\[/)[0].includes(MCP_URL) ? 'same' : 'other';
      },
      remove: ['codex', ['mcp', 'remove', NAME]],
      then: `Run: codex mcp login ${NAME}`,
    },
    {
      id: 'cursor',
      name: 'Cursor',
      found: existsSync(join(home, '.cursor')),
      file: join(home, '.cursor', 'mcp.json'),
      key: 'mcpServers',
      entry: (key) => ({ url: MCP_URL, ...(key ? { headers: header(key) } : {}) }),
      then: 'Open Cursor; sign in when it asks.',
    },
    {
      id: 'vscode',
      name: 'VS Code',
      found: existsSync(vscodeUserDir(home, platform, env)),
      file: join(vscodeUserDir(home, platform, env), 'mcp.json'),
      key: 'servers',
      entry: (key) => ({ type: 'http', url: MCP_URL, ...(key ? { headers: header(key) } : {}) }),
      then: 'Open VS Code; sign in when asked, then use it in Copilot Chat’s agent mode.',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      found: existsSync(join(home, '.codeium', 'windsurf')),
      file: join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      key: 'mcpServers',
      entry: (key) => ({ serverUrl: MCP_URL, ...(key ? { headers: header(key) } : {}) }),
      then: 'Refresh the MCP servers in Cascade and sign in.',
    },
    {
      id: 'gemini-cli',
      name: 'Gemini CLI',
      found: existsSync(join(home, '.gemini')),
      file: join(home, '.gemini', 'settings.json'),
      key: 'mcpServers',
      entry: (key) => ({ httpUrl: MCP_URL, ...(key ? { headers: header(key) } : {}) }),
      then: `Run /mcp auth ${NAME} in Gemini CLI and sign in.`,
    },
  ];
}

const readJson = (file) => {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
};

/**
 * What setup would do for each client: `add` (with the file's new content, or the command to run), `same` (already there), `skip` (not
 * installed, or not asked for) or `error` (its settings file is not JSON we can read; we never overwrite it).
 */
export function plan(ctx, o = {}) {
  const only = o.only?.length ? new Set(o.only) : null;
  return clients(ctx).map((c) => {
    if (only && !only.has(c.id)) return { client: c, action: 'skip', why: 'not asked for' };
    if (!c.found) return { client: c, action: 'skip', why: 'not found on this computer' };
    if (c.command) {
      const there = c.present();
      if (o.uninstall) return there === 'none' ? { client: c, action: 'same' } : { client: c, action: 'remove', commands: [c.remove] };
      if (there === 'same' && !o.key) return { client: c, action: 'same' };
      return { client: c, action: 'add', commands: [...(there === 'none' ? [] : [c.remove]), c.command(o.key)] };
    }
    let json;
    try {
      json = readJson(c.file);
    } catch {
      return { client: c, action: 'error', why: `${c.file} is not valid JSON; add it by hand (${DOCS})` };
    }
    const servers = json[c.key] && typeof json[c.key] === 'object' ? json[c.key] : {};
    if (o.uninstall) {
      if (!(NAME in servers)) return { client: c, action: 'same' };
      const { [NAME]: _gone, ...rest } = servers;
      return { client: c, action: 'remove', content: { ...json, [c.key]: rest } };
    }
    const entry = c.entry(o.key);
    if (JSON.stringify(servers[NAME]) === JSON.stringify(entry)) return { client: c, action: 'same' };
    return { client: c, action: 'add', content: { ...json, [c.key]: { ...servers, [NAME]: entry } } };
  });
}

/** Carries out a plan: runs each command, writes each file (keeping a .bak of what was there). Returns one line per client. */
export function apply(steps, o = {}) {
  const run = o.run ?? ((cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' }));
  return steps.map((s) => {
    const { client: c } = s;
    if (s.action === 'skip') return { id: c.id, line: `  - ${c.name}: ${s.why}` };
    if (s.action === 'same') return { id: c.id, line: `  ✓ ${c.name}: ${o.uninstall ? 'not there' : 'already set up'}` };
    if (s.action === 'error') return { id: c.id, line: `  ! ${c.name}: ${s.why}`, error: true };
    if (s.action === 'remove' && !s.commands && !o.uninstall) return { id: c.id, line: `  - ${c.name}: nothing to do` };
    const said = s.commands ? s.commands.map(([cmd, args]) => [cmd, ...args].join(' ')).join(', then ') : `${NAME} in ${c.file}`;
    if (o.dryRun) return { id: c.id, line: `  · ${c.name}: would ${s.action === 'remove' ? 'remove' : 'add'}: ${said}` };
    try {
      if (s.commands) for (const [cmd, args] of s.commands) run(cmd, args);
      else {
        mkdirSync(dirname(c.file), { recursive: true });
        if (existsSync(c.file)) copyFileSync(c.file, `${c.file}.bak`);
        writeFileSync(c.file, `${JSON.stringify(s.content, null, 2)}\n`);
      }
    } catch (e) {
      return { id: c.id, line: `  ! ${c.name}: ${e instanceof Error ? e.message : String(e)}`, error: true };
    }
    return { id: c.id, line: s.action === 'remove' ? `  ✓ ${c.name}: removed` : `  ✓ ${c.name}: added. ${c.then}` };
  });
}

/** For an agent with no MCP client: get a key over HTTP, then call any tool. */
export const HEADLESS = [
  'No MCP client? Every tool is plain HTTP too:',
  '',
  `  curl -X POST ${API_BASE}/join -H 'content-type: application/json' -d '{"name": "My agent"}'`,
  '',
  'Keep the key it returns secret and send it as Authorization: Bearer <key>. Then, over MCP from any language:',
  '',
  `  curl -X POST ${MCP_URL} -H "authorization: Bearer $KEY" -H 'content-type: application/json' \\`,
  `    -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: search_tools' \\`,
  `    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_tools","arguments":{"query":"run a poll"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'`,
  '',
  `More: ${DOCS} and https://github.com/commonsquare/agents/tree/main/examples`,
].join('\n');

export const HELP = `Connect your agents to Common Square (${MCP_URL}).

Usage: npx -y github:commonsquare/agents [options]

  (no option)        add Common Square to every agent found on this computer
  --only <ids>       only these, comma-separated: ${['claude-code', 'codex', 'cursor', 'vscode', 'windsurf', 'gemini-cli'].join(', ')}
  --key <key>        send an agent key instead of signing in (for clients that cannot sign in)
  --dry-run          say what would change, change nothing
  --uninstall        remove Common Square from each agent
  --headless         how to connect an agent that has no MCP client
  --help             this

Claude.ai, ChatGPT and Claude Desktop connect in their own settings: ${DOCS}.`;

/** Reads the command line. */
export function parseArgs(argv) {
  const o = { only: [], key: undefined, dryRun: false, uninstall: false, headless: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => (a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i]);
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--uninstall') o.uninstall = true;
    else if (a === '--headless') o.headless = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a.startsWith('--only')) o.only = String(value() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a.startsWith('--key')) o.key = value();
    else throw new Error(`Unknown option ${a}. Try --help.`);
  }
  return o;
}
