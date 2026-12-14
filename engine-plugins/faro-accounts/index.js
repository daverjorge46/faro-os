// Faro accounts: connect a Claude Pro/Max subscription from Faro's own screen.
//
// The engine can store a Claude subscription token (made with `claude setup-token`), but only
// from its command line: its app sign-in cannot start that method. This plugin runs inside the
// engine, as the engine's own user, and hands the token to that same command on stdin, so the
// token is validated, stored and wired into the configuration exactly as the engine does it.
// The token never reaches a command line, a log or faro-core's disk.
import { spawn } from 'node:child_process';

const TOKEN_PREFIX = 'sk-ant-oat01-';
const TOKEN_MIN_LENGTH = 80;
const TIMEOUT_MS = 60_000;
// The engine's own command: the script this gateway was started from, or Faro's install path.
const ENGINE_CLI = /openclaw(\.mjs)?$/.test(process.argv[1] ?? '') ? process.argv[1] : '/opt/faro/engine/node_modules/.bin/openclaw';

function fail(respond, message, code = 'INVALID_REQUEST') {
  respond(false, undefined, { code, message });
}

/** Runs `openclaw models auth paste-token --provider anthropic` with the token on stdin. */
function pasteToken(token, agentId) {
  return new Promise((resolve, reject) => {
    const args = [ENGINE_CLI, 'models', 'auth', 'paste-token', '--provider', 'anthropic'];
    if (agentId) args.push('--agent', agentId);
    const child = spawn(process.execPath, args, { env: process.env, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      // The engine's own message (a bad or short token), without the token itself.
      const line = stderr
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.includes(token) && !/ExperimentalWarning|trace-warnings/.test(l))
        .pop();
      reject(new Error(line || 'The engine did not accept the token.'));
    });
    child.stdin.end(token);
  });
}

export default {
  id: 'faro-accounts',
  name: 'Faro accounts',
  description: 'Connect a Claude Pro/Max subscription from Faro.',
  register(api) {
    api.registerGatewayMethod(
      'faro.claudeToken.set',
      async ({ params, respond }) => {
        const token = typeof params?.token === 'string' ? params.token.replace(/\s+/g, '') : '';
        const agentId = typeof params?.agentId === 'string' && /^[\w.-]{1,64}$/.test(params.agentId) ? params.agentId : undefined;
        if (!token.startsWith(TOKEN_PREFIX)) return fail(respond, `The token starts with ${TOKEN_PREFIX}`);
        if (token.length < TOKEN_MIN_LENGTH) return fail(respond, 'The token looks cut off: copy all of it.');
        try {
          await pasteToken(token, agentId);
          respond(true, { provider: 'anthropic', profileId: 'anthropic:manual' });
        } catch (error) {
          fail(respond, error instanceof Error ? error.message : String(error), 'UNAVAILABLE');
        }
      },
      { scope: 'operator.admin' },
    );
  },
};
