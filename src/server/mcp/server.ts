/** Model Context Protocol over stdin and stdout: line-delimited JSON-RPC, written out by hand. */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { nodeEngineInstalled } from '../render/node-engine';
import { ToolHost, type AgentPart, type AgentTool } from '../../scene/agent/tools';
import { builtinCommands } from '../../scene/commands';
import { createSceneCommands } from '../../scene/command-context';
import { CreativeEngine } from '../../engine/creative-engine';

interface Backend {
  tools(): AgentTool[];
  guide(): string;
  call(name: string, input: Record<string, unknown>): Promise<AgentPart[]>;
}

/** Work on a scene file directly. Every successful edit is saved at once. */
async function fileBackend(path: string, size: { width: number; height: number }): Promise<Backend> {
  // With the packages for it installed, an agent can look at pictures of its work and texts have their real size.
  const draws = nodeEngineInstalled();
  if (draws) {
    (await import('../../node')).installNode();
  }
  const engine = await CreativeEngine.init(
    draws ? { baseURL: pathToFileURL(`${dirname(resolve(path))}/`).href } : {},
  );
  const commands = createSceneCommands(engine);
  commands.register(builtinCommands());
  if (existsSync(path)) {
    await engine.scene.loadFromString(readFileSync(path, 'utf8'));
  } else {
    engine.scene.create('Free', { styled: true, page: { size } });
  }
  const host = new ToolHost(engine, commands, null, null, draws);
  let saved = engine.store.committed;
  const save = async (): Promise<void> => {
    engine.editor.addUndoStep();
    if (engine.store.committed === saved && existsSync(path)) {
      return;
    }
    const text = await engine.scene.saveToString();
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, text);
    renameSync(temporary, path);
    saved = engine.store.committed;
  };
  return {
    tools: () => host.tools,
    guide: () =>
      draws
        ? host.guide
        : `${host.guide}\n\nThis is a file without a screen: pictures can't be drawn, and text sizes are estimates. Give media its length, width and height.`,
    call: async (name, input) => {
      try {
        return await host.call(name, input, { signal: new AbortController().signal });
      } finally {
        await save();
      }
    },
  };
}
/** Pass calls to an editor open in a browser on this computer. */
function liveBackend(port: number, changed: () => void): Backend {
  const token = randomBytes(24).toString('base64url');
  const waiting = new Map<string, { ok: (p: AgentPart[]) => void; no: (e: Error) => void }>();
  let page: ServerResponse | null = null;
  let tools: AgentTool[] = [];
  let guide = '';
  let serial = 0;
  const known = (given: string | null | undefined): boolean => {
    const a = Buffer.from(given ?? '');
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const body = async (req: IncomingMessage): Promise<any> => {
    let s = '';
    for await (const c of req) {
      s += c;
      if (s.length > 40e6) {
        throw new Error('Too large');
      }
    }
    return JSON.parse(s);
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    // The token is the lock; the page's own origin is echoed because it can be anything the developer runs.
    res.setHeader('access-control-allow-origin', req.headers.origin ?? '*');
    res.setHeader('access-control-allow-headers', 'authorization, content-type');
    res.setHeader('access-control-allow-private-network', 'true');
    res.setHeader('vary', 'origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    // Refusing other host names stops a web page from reaching this through a name that points here.
    if (
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') ||
      !known(url.searchParams.get('token') ?? req.headers.authorization?.replace(/^Bearer /, ''))
    ) {
      res.writeHead(401).end();
      return;
    }
    try {
      if (url.pathname === '/events') {
        page?.end();
        page = res;
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(': ready\n\n');
        res.on('close', () => {
          if (page !== res) {
            return;
          }
          page = null;
          tools = [];
          for (const w of waiting.values()) {
            w.no(new Error('The editor was closed'));
          }
          waiting.clear();
          changed();
        });
        return;
      }
      const data = await body(req);
      if (url.pathname === '/tools') {
        ({ tools, guide } = data);
        changed();
      }
      if (url.pathname === '/result') {
        const w = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) {
          w?.no(new Error(data.error));
        } else {
          w?.ok(data.content);
        }
      }
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(port, '127.0.0.1', () => {
    const { port: p } = server.address() as { port: number };
    process.stderr.write(
      `Waiting for an editor. Add this to the page:\n  editor.addPlugin(agentBridge({ url: 'http://127.0.0.1:${p}', token: '${token}' }))\n`,
    );
  });
  server.on('error', (e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  });
  return {
    tools: () => tools,
    guide: () => guide,
    call: (name, input) =>
      new Promise((ok, no) => {
        if (!page) {
          no(new Error('No editor is connected. Open the page and add the bridge.'));
          return;
        }
        const id = String(++serial);
        waiting.set(id, { ok, no });
        page.write(`event: call\ndata: ${JSON.stringify({ id, name, input })}\n\n`);
      }),
  };
}

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export async function serveMcp(args: string[]): Promise<void> {
  const value = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i < 0 ? undefined : args[i + 1];
  };
  const live = args.includes('--live');
  const file = args.find((a, i) => !a.startsWith('--') && !['--port', '--size'].includes(args[i - 1] ?? ''));
  if (!live && !file) {
    process.stderr.write(
      'Usage:\n  mixframe mcp <scene.json> [--size 1920x1080]   work on a scene file\n  mixframe mcp --live [--port 7420]              work in an editor open in a browser\n',
    );
    process.exit(1);
  }
  const send = (m: object): void => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  };
  const [width = 1920, height = 1080] = (value('--size') ?? '').split('x').map(Number).filter(Boolean);
  let ready = false;
  let queue = Promise.resolve();
  const backend = live
    ? liveBackend(Number(value('--port') ?? 7420), () => {
        if (ready) {
          send({ method: 'notifications/tools/list_changed' });
        }
      })
    : await fileBackend(file!, { width, height });
  const answer = async (method: string, params: any): Promise<unknown> => {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
          capabilities: { tools: { listChanged: live } },
          serverInfo: { name: '@mixframe/sdk', version: __VERSION__ },
          instructions:
            backend.guide() ||
            'Edits a video in an editor that is open in a browser. If no tools are listed, the editor is not connected yet.',
        };
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: backend.tools().map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.parameters,
            annotations: {
              readOnlyHint: ['read_scene', 'describe_types', 'look', 'find_assets'].includes(t.name),
            },
          })),
        };
      case 'tools/call':
        try {
          return { content: await backend.call(params.name, params.arguments ?? {}) };
        } catch (e) {
          return { content: [{ type: 'text', text: (e as Error).message }], isError: true };
        }
      default:
        throw Object.assign(new Error(`Unknown method ${method}`), { rpc: -32601 });
    }
  };
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (!line.trim()) {
      return;
    }
    let m: { id?: string | number; method?: string; params?: unknown };
    try {
      m = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Not JSON' } });
      return;
    }
    if (m.method === 'notifications/initialized') {
      ready = true;
    }
    if (m.id === undefined || !m.method) {
      return;
    }
    // One at a time, so edits land in the order they were asked for.
    queue = queue.then(async () => {
      try {
        send({ id: m.id, result: await answer(m.method!, m.params) });
      } catch (e) {
        send({
          id: m.id,
          error: { code: (e as { rpc?: number }).rpc ?? -32603, message: (e as Error).message },
        });
      }
    });
  });
  lines.on('close', () => void queue.then(() => process.exit(0)));
}
