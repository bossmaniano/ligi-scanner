import { spawn } from 'node:child_process';
import { exec } from 'node:child_process';

const BIN = process.platform === 'win32' ? '.cmd' : '';

function stream(name: string, proc: ReturnType<typeof spawn>) {
  proc.stdout.on('data', (d) => {
    const text = d.toString('utf8').trimEnd();
    if (text) process.stdout.write(`[${name}] ${text}\n`);
  });
  proc.stderr.on('data', (d) => {
    const text = d.toString('utf8').trimEnd();
    if (text) process.stderr.write(`[${name}] ${text}\n`);
  });
}

const lab = spawn(`npx tsx lab/dev.ts`, [], { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
stream('lab', lab);

const vite = spawn(`npx vite --config ui/vite.config.ts`, [], {
  shell: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
stream('vite', vite);

let opened = false;
const openOnce = () => {
  if (opened) return;
  opened = true;
  exec('start http://localhost:5179', () => {});
};

// Give both servers a moment to start before opening the browser.
setTimeout(openOnce, 4000);

function shutdown() {
  lab.kill();
  vite.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
