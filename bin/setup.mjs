#!/usr/bin/env node
// npx -y github:commonsquare/agents: adds Common Square's MCP server to every agent on this computer (../lib/setup.mjs).
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { apply, HEADLESS, HELP, MCP_URL, parseArgs, plan } from '../lib/setup.mjs';

/** Whether a command is on the PATH. */
const has = (cmd) => {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

let o;
try {
  o = parseArgs(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(2);
}
if (o.help) {
  console.log(HELP);
  process.exit(0);
}
if (o.headless) {
  console.log(HEADLESS);
  process.exit(0);
}

console.log(`${o.uninstall ? 'Removing' : 'Adding'} Common Square (${MCP_URL})${o.dryRun ? ', dry run' : ''}:\n`);
const lines = apply(plan({ home: homedir(), platform: process.platform, env: process.env, has }, o), o);
for (const l of lines) console.log(l.line);
const touched = lines.filter((l) => /added|removed|would/.test(l.line)).length;
if (!o.uninstall && !o.dryRun) {
  console.log(touched || lines.some((l) => l.line.includes('already'))
    ? '\nThen ask your agent: "Give me an overview of what you can now do with Common Square."'
    : `\nNo agent found here. ${HELP.split('\n').at(-1)}\n\n${HEADLESS}`);
}
process.exit(lines.some((l) => l.error) ? 1 : 0);
