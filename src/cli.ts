import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const [command, ...args] = process.argv.slice(2);
if (command === 'render') {
  process.exit(await (await import('./server/render/cli')).renderCommand(args));
} else if (command === 'render-server') {
  await (await import('./server/render/cli')).renderServer(args);
} else if (command === 'mcp') {
  await (await import('./server/mcp/server')).serveMcp(args);
} else if (command === 'check-provider' && args.length >= 2) {
  // The module's default export is a provider, or a map of them by type.
  const { checkProvider } = await import('./testing');
  const [type, file] = args as [string, string];
  const loaded = (await import(pathToFileURL(resolve(file)).href)).default ?? {};
  const list = [loaded[type] ?? loaded].flat();
  if (!list.some((p) => p?.id)) {
    console.error(`${file} has no default export that is a provider`);
    process.exit(1);
  }
  let ok = true;
  for (const p of list) {
    const r = await checkProvider(type, p, { cancel: args.includes('--cancel') });
    ok &&= r.ok;
    console.log(`\n${p.id}`);
    for (const c of r.checks) {
      console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}${c.detail ? `: ${c.detail}` : ''}`);
    }
  }
  process.exit(ok ? 0 : 1);
} else {
  console.log(`mixframe ${__VERSION__}

  mixframe mcp <scene.json>              let an agent edit a scene file
  mixframe mcp --live [--port 7420]      let an agent work in an editor open in a browser
  mixframe check-provider <type> <file>  run a provider once and check its answers (--cancel tests cancelling too)
${(await import('./server/render/cli')).RENDER_HELP}`);
  process.exit(command && command !== '--help' ? 1 : 0);
}
