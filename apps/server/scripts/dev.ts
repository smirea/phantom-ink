#!/usr/bin/env bun
import { mkdirSync } from 'node:fs';
import { env } from 'node:process';

// The Worker under `wrangler dev`, with a local database: the user API and the signaling the rooms meet through.
const port = Number(env.PORT);
if (!Number.isInteger(port)) throw new Error('PORT is not set');
const cwd = new URL('..', import.meta.url).pathname;
// Wrangler checks the assets directory even when Vite serves the UI before the first build.
mkdirSync(new URL('../../ui/build/', import.meta.url), { recursive: true });

const migrate = Bun.spawnSync(['bun', 'x', 'wrangler', 'd1', 'migrations', 'apply', 'phantom-ink', '--local'], {
	cwd,
	stdio: ['inherit', 'inherit', 'inherit'],
});
if (migrate.exitCode !== 0) process.exit(migrate.exitCode ?? 1);

const wrangler = Bun.spawn(
	[
		'bun',
		'x',
		'wrangler',
		'dev',
		'--ip',
		'127.0.0.1',
		'--port',
		String(port),
		'--inspector-port',
		String(port + 1000),
		'--show-interactive-dev-session=false',
	],
	{ cwd, stdio: ['inherit', 'inherit', 'inherit'] },
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => wrangler.kill(signal));
process.exit(await wrangler.exited);
