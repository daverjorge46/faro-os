import { CARD_HINT } from './cards.ts';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './store.ts';

/**
 * The brain: context, memory and skills as Markdown, kept in a folder on this
 * server (a Git history of its own, so every change can be looked back on).
 * faro-core adds its text to the owner's tasks whichever AI they go to.
 * A private GitHub repository is optional: when the owner names one, the
 * folder is kept in step with it in both directions.
 *
 *   context/*.md   who the owner is and how they work; sent with every task
 *   memory/*.md    things worth remembering; sent with every task
 *   skills/*.md    how to do one kind of job; sent when a task starts with /name
 *   agent-skills/  skills with scripts, for the resident agent's engine to run;
 *                  copied to a folder the engine loads skills from
 *
 * An optional repository is reached over SSH with a deploy key generated on
 * this server, so no account-wide GitHub credential is ever stored here.
 */

const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const FILE_PATTERN = /^(context|memory|skills)\/[a-z0-9][a-z0-9._-]{0,60}\.md$/;
const MAX_FILE_CHARS = 40_000;
/** What goes along with a task. Past this, the brain is costing more than it gives. */
const MAX_CONTEXT_CHARS = 24_000;
const GIT_TIMEOUT_MS = 45_000;
const AGENT_SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;
/** The skill Faro writes itself: the brain's context and memory, for the agent's own conversations. */
const BRAIN_SKILL = 'faro-brain';
/** Also Faro's own: how the agent hands over files so that Faro's chat shows them. */
const CHAT_SKILL = 'faro-chat';
const SCREEN_SKILL = 'faro-screen';
const CLOUD_SKILL = 'faro-cloud';
const PHONE_SKILL = 'faro-phone';
const ABOUT_SKILL = 'faro-about';
/** Where faro-core listens for the agent's phone commands (see phone.ts). */
const PHONE_SOCKET = '/var/lib/faro-inbox/phone.sock';
const AGENT_SKILL_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,80}$/;
const MAX_AGENT_SKILL_FILES = 300;
const MAX_AGENT_SKILL_BYTES = 4 * 1024 * 1024;
const MAX_AGENT_SKILL_DEPTH = 5;

export const SEED: Record<string, string> = {
  'README.md':
    '# Brain\n\nShared context for every AI that works for me, kept by Faro OS.\n\n' +
    '- `context/` who I am and how I work. Sent with every task.\n' +
    '- `memory/` things worth remembering. Sent with every task.\n' +
    '- `skills/` how to do one kind of job. Sent when a task starts with `/name`.\n',
  'context/about-me.md': '# About me\n\nWrite here who you are, what you do and how you like answers.\n',
  'skills/example.md': '# Example skill\n\nStart a task with `/example` and this text goes with it. Replace it with the steps of a job you repeat.\n',
};

export class BrainError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface BrainFile {
  path: string;
  size: number;
}

export interface BrainStatus {
  repo: string | null;
  publicKey: string | null;
  /** True once a checkout exists. */
  ready: boolean;
  commit: string | null;
  syncedAt: number | null;
  error: string | null;
  files: BrainFile[];
  /** Skills handed to the agent's engine at the last synchronisation. */
  agentSkills: string[];
}

export interface AboutNames {
  agent: string;
  system: string;
  /** What the Faro Phone app is called on the owner's phone (its launcher label). */
  phoneApp: string;
  /** Faro Phone's package on the phone (the published YoYoClaw app has its own). */
  phonePackage?: string;
  /** Where Faro opens, e.g. https://faro.example.com/faro/. */
  address: string;
}

export interface BrainOptions {
  store: Store;
  dataDir: string;
  /** The folder the agent's engine loads skills from. Unset: agent skills stay in the repository. */
  agentSkillsDir?: string;
  /** Skills every Faro OS ships with (skills/ in the faro-os repository); the brain's own win over them by name. */
  defaultSkillsDir?: string;
  /** Git author for commits made from Faro. */
  author: { name: string; email: string };
  /** The names the agent must know (its own, the apps', the address): for the about skill. */
  about?: () => AboutNames;
  /** Tests point this at a local repository; in production it is GitHub over SSH. */
  remoteUrl?: (repo: string) => string;
  /** Tests replace key generation, which needs ssh-keygen. */
  generateKey?: (keyFile: string) => Promise<void>;
}

function run(file: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...options, timeout: GIT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      // The whole message: Git puts the reason on the first line and advice on the last ones.
      if (error) reject(Object.assign(new Error(String(stderr || error.message).replace(/\s+/g, ' ').trim().slice(0, 800)), { code: error.code }));
      else resolve(String(stdout));
    });
  });
}

export function isBrainFile(value: unknown): value is string {
  return typeof value === 'string' && FILE_PATTERN.test(value) && !value.includes('..');
}

export class Brain {
  private readonly store: Store;
  private readonly dir: string;
  private readonly keyFile: string;
  private readonly knownHosts: string;
  private readonly home: string;
  private readonly agentSkillsDir: string;
  private readonly defaultSkillsDir: string;
  private readonly author: { name: string; email: string };
  private readonly remoteUrl: (repo: string) => string;
  private readonly generateKey: (keyFile: string) => Promise<void>;
  /** One Git operation at a time: they share an index and a working tree. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly about?: () => AboutNames;

  constructor(options: BrainOptions) {
    this.store = options.store;
    this.about = options.about;
    this.home = options.dataDir;
    this.agentSkillsDir = options.agentSkillsDir ?? '';
    this.defaultSkillsDir = options.defaultSkillsDir ?? '';
    this.dir = path.join(options.dataDir, 'brain');
    this.keyFile = path.join(options.dataDir, 'brain-key');
    this.knownHosts = path.join(options.dataDir, 'brain-known-hosts');
    this.author = options.author;
    this.remoteUrl = options.remoteUrl ?? ((repo) => `git@github.com:${repo}.git`);
    this.generateKey =
      options.generateKey ??
      (async (keyFile) => {
        await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'faro-os brain', '-f', keyFile], {});
      });
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private git(args: string[]): Promise<string> {
    return run('git', args, {
      cwd: this.dir,
      env: {
        PATH: process.env.PATH,
        HOME: this.home,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_NOSYSTEM: '1',
        // Only this key, and a host list of its own: the first connection records GitHub's key,
        // later ones must match it.
        GIT_SSH_COMMAND: `ssh -i ${this.keyFile} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${this.knownHosts}`,
      },
    });
  }

  private async has(ref: string): Promise<boolean> {
    try {
      await this.git(['rev-parse', '--verify', '--quiet', ref]);
      return true;
    } catch {
      return false;
    }
  }

  // ---- settings -------------------------------------------------------------

  repo(): string | null {
    return this.store.getMeta('brain_repo') ?? null;
  }

  publicKey(): string | null {
    try {
      return fs.readFileSync(`${this.keyFile}.pub`, 'utf8').trim();
    } catch {
      return null;
    }
  }

  private ready(): boolean {
    return fs.existsSync(path.join(this.dir, '.git'));
  }

  /** The brain's folder exists from the start, with a shape to fill in: no repository needed. */
  private async ensureLocal(): Promise<void> {
    if (this.ready()) return;
    // With a repository named, its content comes first (the exchange starts the folder from it).
    if (this.repo()) return;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    await this.git(['init', '--quiet', '--initial-branch=main']);
    for (const [file, text] of Object.entries(SEED)) {
      fs.mkdirSync(path.dirname(path.join(this.dir, file)), { recursive: true });
      if (!fs.existsSync(path.join(this.dir, file))) fs.writeFileSync(path.join(this.dir, file), text);
    }
    await this.commit('Start the brain');
  }

  /** Starts the folder at startup, so the brain works on a server with no repository. */
  start(): Promise<BrainStatus> {
    return this.tracked(() => this.ensureLocal());
  }

  /** Names the repository and makes sure this server has a key to show for it. */
  async setRepo(repo: unknown): Promise<void> {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo) || repo.includes('..')) {
      throw new BrainError(400, 'Write the repository as owner/name, for example your-name/faro-brain');
    }
    await this.serial(async () => {
      if (!fs.existsSync(this.keyFile)) {
        try {
          await this.generateKey(this.keyFile);
        } catch {
          throw new BrainError(500, 'Could not create the key for the repository on this server');
        }
      }
      const changed = this.repo() !== repo;
      this.store.setMeta('brain_repo', repo);
      if (changed && this.ready()) {
        // A brain that lived only on this server gets the repository as where it goes from now on.
        const remotes = (await this.git(['remote'])).split('\n').map((r) => r.trim());
        await this.git(remotes.includes('origin') ? ['remote', 'set-url', 'origin', this.remoteUrl(repo)] : ['remote', 'add', 'origin', this.remoteUrl(repo)]);
      }
      if (changed) this.store.setMeta('brain_error', '');
    });
  }

  // ---- files ----------------------------------------------------------------

  files(): BrainFile[] {
    if (!this.ready()) return [];
    const found: BrainFile[] = [];
    for (const folder of ['context', 'memory', 'skills']) {
      let names: string[];
      try {
        names = fs.readdirSync(path.join(this.dir, folder));
      } catch {
        continue;
      }
      for (const name of names.sort()) {
        const relative = `${folder}/${name}`;
        if (!isBrainFile(relative)) continue;
        const stat = fs.lstatSync(path.join(this.dir, relative));
        // A link in the repository must not lead out of it.
        if (stat.isFile()) found.push({ path: relative, size: stat.size });
      }
    }
    return found;
  }

  read(file: string): string {
    if (!isBrainFile(file)) throw new BrainError(400, 'Not a brain file');
    if (!this.files().some((f) => f.path === file)) throw new BrainError(404, 'No such file');
    return fs.readFileSync(path.join(this.dir, file), 'utf8');
  }

  status(): BrainStatus {
    const syncedAt = Number(this.store.getMeta('brain_synced_at') ?? 0);
    return {
      repo: this.repo(),
      publicKey: this.publicKey(),
      ready: this.ready(),
      commit: this.store.getMeta('brain_commit') || null,
      syncedAt: syncedAt || null,
      error: this.store.getMeta('brain_error') || null,
      files: this.files(),
      agentSkills: this.agentSkills(),
    };
  }

  // ---- synchronisation --------------------------------------------------------

  private async commit(message: string): Promise<boolean> {
    await this.git(['add', '--all']);
    if (!(await this.git(['status', '--porcelain'])).trim()) return false;
    await this.git(['-c', `user.name=${this.author.name}`, '-c', `user.email=${this.author.email}`, 'commit', '--quiet', '-m', message]);
    return true;
  }

  /** Brings the checkout and the repository to the same state, in both directions. */
  private async exchange(): Promise<void> {
    const repo = this.repo();
    // Only on this server: nothing to send anywhere.
    if (!repo) return this.ensureLocal();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!this.ready()) {
      await this.git(['init', '--quiet', '--initial-branch=main']);
      await this.git(['remote', 'add', 'origin', this.remoteUrl(repo)]);
    }
    try {
      await this.git(['fetch', '--quiet', 'origin']);
    } catch (error) {
      const text = error instanceof Error ? error.message : '';
      const denied = /denied|publickey|not found|access rights|Could not read from remote/i.test(text);
      if (!denied) console.warn(`[faro-core] brain fetch failed: ${text}`);
      throw new BrainError(502, denied ? 'GitHub refused this server. Add the key below to the repository as a deploy key with write access.' : 'Could not reach the repository');
    }
    const remote = await this.has('refs/remotes/origin/main');
    const local = await this.has('HEAD');
    if (remote && !local) {
      await this.git(['checkout', '--quiet', '-B', 'main', 'origin/main']);
    } else if (remote && local && (await this.onlyStarted())) {
      // Only the starting shape was here: the repository's own brain takes its place.
      await this.git(['checkout', '--quiet', '-f', '-B', 'main', 'origin/main']);
    } else if (remote && local) {
      await this.commit('Unsaved changes found on the server');
      try {
        await this.git(['-c', `user.name=${this.author.name}`, '-c', `user.email=${this.author.email}`, 'rebase', '--quiet', 'origin/main']);
      } catch {
        await this.git(['rebase', '--abort']).catch(() => undefined);
        throw new BrainError(409, 'The same file was changed here and in the repository. Resolve it in the repository, then synchronise again.');
      }
    } else if (!remote && !local) {
      // An empty repository: give it a shape the owner can fill in.
      for (const [file, text] of Object.entries(SEED)) {
        fs.mkdirSync(path.dirname(path.join(this.dir, file)), { recursive: true });
        fs.writeFileSync(path.join(this.dir, file), text);
      }
      await this.commit('Start the brain');
    }
    const ahead = remote ? (await this.git(['rev-list', '--count', 'origin/main..HEAD'])).trim() !== '0' : true;
    if (ahead) {
      try {
        await this.git(['push', '--quiet', '--set-upstream', 'origin', 'main']);
      } catch {
        throw new BrainError(502, 'Saved on this server, but GitHub did not accept it. Check that the deploy key has write access.');
      }
    }
  }

  /** The folder holds nothing but the starting shape (one commit, unchanged). */
  private async onlyStarted(): Promise<boolean> {
    if ((await this.git(['rev-list', '--count', 'HEAD'])).trim() !== '1') return false;
    if ((await this.git(['status', '--porcelain'])).trim()) return false;
    return this.files().every((f) => fs.readFileSync(path.join(this.dir, f.path), 'utf8') === SEED[f.path]);
  }

  private async tracked(work: () => Promise<void>): Promise<BrainStatus> {
    return this.serial(async () => {
      try {
        await work();
        this.exportAgentSkills();
        this.store.setMeta('brain_error', '');
        this.store.setMeta('brain_synced_at', String(Date.now()));
      } catch (error) {
        const message = error instanceof BrainError ? error.message : 'Synchronising failed';
        if (!(error instanceof BrainError)) console.error('[faro-core] brain', error);
        this.store.setMeta('brain_error', message);
        if (error instanceof BrainError && error.status < 500 && error.status !== 409) throw error;
      } finally {
        if (this.ready()) this.store.setMeta('brain_commit', (await this.git(['rev-parse', '--short', 'HEAD']).catch(() => '')).trim());
      }
      return this.status();
    });
  }

  sync(): Promise<BrainStatus> {
    return this.tracked(() => this.exchange());
  }

  /** Saves one file, commits it and sends it to the repository. The edit is kept even if sending fails. */
  write(file: unknown, content: unknown): Promise<BrainStatus> {
    if (!isBrainFile(file)) throw new BrainError(400, 'Use context/, memory/ or skills/ and a lowercase name ending in .md');
    if (typeof content !== 'string' || content.length > MAX_FILE_CHARS) throw new BrainError(400, 'That file is too long');
    if (!this.ready() && this.repo()) throw new BrainError(409, 'Synchronise the brain first');
    return this.tracked(async () => {
      await this.ensureLocal();
      fs.mkdirSync(path.dirname(path.join(this.dir, file)), { recursive: true });
      fs.writeFileSync(path.join(this.dir, file), content.endsWith('\n') || content === '' ? content : `${content}\n`);
      await this.commit(`Update ${file}`);
      await this.exchange();
    });
  }

  remove(file: unknown): Promise<BrainStatus> {
    if (!isBrainFile(file)) throw new BrainError(400, 'Not a brain file');
    if (!this.files().some((f) => f.path === file)) throw new BrainError(404, 'No such file');
    return this.tracked(async () => {
      fs.rmSync(path.join(this.dir, file));
      await this.commit(`Remove ${file}`);
      await this.exchange();
    });
  }

  // ---- skills for the agent's engine ----------------------------------------------

  agentSkills(): string[] {
    if (!this.agentSkillsDir) return [];
    try {
      return fs.readdirSync(this.agentSkillsDir).filter((name) => AGENT_SKILL_NAME.test(name) && name !== BRAIN_SKILL && name !== CHAT_SKILL && name !== SCREEN_SKILL && name !== CLOUD_SKILL && name !== PHONE_SKILL && name !== ABOUT_SKILL).sort();
    } catch {
      return [];
    }
  }

  /**
   * Mirrors agent-skills/ from the repository into the folder the engine loads
   * skills from. The engine runs what is in there as the agent's account, so
   * only plain files under well-formed names are copied; links are not followed.
   */
  /** Hands the agent its skills now: at start, so a server with no brain still has them. */
  exportSkills(): void {
    try {
      this.exportAgentSkills();
    } catch (error) {
      console.error('[faro-core] agent skills:', error instanceof Error ? error.message : error);
    }
  }

  private exportAgentSkills(): void {
    if (!this.agentSkillsDir || !fs.existsSync(this.agentSkillsDir)) return;
    const source = path.join(this.dir, 'agent-skills');
    const plan: Array<{ from: string; to: string; executable: boolean }> = [];
    const folders = new Set<string>();
    let bytes = 0;
    const walk = (from: string, to: string, depth: number) => {
      if (depth > MAX_AGENT_SKILL_DEPTH) throw new BrainError(400, 'An agent skill has folders nested too deep');
      folders.add(to);
      for (const name of fs.readdirSync(from).sort()) {
        if (!AGENT_SKILL_FILE.test(name)) continue;
        const stat = fs.lstatSync(path.join(from, name));
        if (stat.isDirectory()) walk(path.join(from, name), path.join(to, name), depth + 1);
        else if (stat.isFile()) {
          bytes += stat.size;
          plan.push({ from: path.join(from, name), to: path.join(to, name), executable: (stat.mode & 0o100) !== 0 });
          if (plan.length > MAX_AGENT_SKILL_FILES || bytes > MAX_AGENT_SKILL_BYTES) throw new BrainError(400, 'The agent skills in the repository are too large to hand to the agent');
        }
      }
    };
    // The defaults first, then the brain's: a skill of the same name in the brain replaces the default.
    const chosen = new Map<string, string>();
    for (const root of [this.defaultSkillsDir, this.ready() ? source : ''].filter(Boolean)) {
      if (!fs.existsSync(root)) continue;
      for (const name of fs.readdirSync(root).sort()) {
        const from = path.join(root, name);
        if (!AGENT_SKILL_NAME.test(name) || name === BRAIN_SKILL || name === CHAT_SKILL || name === SCREEN_SKILL || name === CLOUD_SKILL || name === PHONE_SKILL || name === ABOUT_SKILL || !fs.lstatSync(from).isDirectory()) continue;
        const manifest = path.join(from, 'SKILL.md');
        if (!fs.existsSync(manifest) || !fs.lstatSync(manifest).isFile()) continue;
        chosen.set(name, from);
      }
    }
    for (const [name, from] of [...chosen].sort()) walk(from, path.join(this.agentSkillsDir, name), 1);
    // Replace, do not merge: a skill removed from the repository must stop being offered.
    for (const name of fs.readdirSync(this.agentSkillsDir)) fs.rmSync(path.join(this.agentSkillsDir, name), { recursive: true, force: true });
    // Group-readable, never writable by the agent: the folder's group is the agent's, inherited by what is created in it.
    // No chmod on the folders: that would drop the inherited set-group-ID bit, and files further down
    // would then belong to faro-core's own group, which the agent cannot read.
    for (const folder of [...folders].sort()) fs.mkdirSync(folder, { recursive: true, mode: 0o750 });
    for (const file of plan) {
      // Written, not copied: copying also copies the source's group, and the agent is not in it.
      fs.writeFileSync(file.to, fs.readFileSync(file.from));
      fs.chmodSync(file.to, file.executable ? 0o750 : 0o640);
    }
    this.exportBrainSkill();
    this.exportChatSkill();
    this.exportScreenSkill();
    this.exportCloudSkill();
    this.exportPhoneSkill();
    this.exportAboutSkill();
  }

  /**
   * The words the owner uses for Faro, the agent and the apps, so "open Faro", "open Norton" or
   * "open our app" mean something to the agent. Written again when a name changes.
   */
  exportAboutSkill(): void {
    if (!this.agentSkillsDir || !this.about) return;
    const n = this.about();
    const root = path.join(this.agentSkillsDir, ABOUT_SKILL);
    const manifest = [
      '---',
      `name: ${ABOUT_SKILL}`,
      `description: Who and what the owner means by Faro, ${n.agent}, Faro Phone, "the app" or "our app", and how to open each. Read it whenever the owner names one of them or asks you to open, show or use "the app".`,
      '---',
      '',
      '# The names the owner uses',
      '',
      `- **You are ${n.agent}.** That is your name, and the name the owner calls you by. Your identity is in IDENTITY.md and SOUL.md.`,
      '- **The owner** is described in USER.md (their name and how they want to be called): use that name, and read USER.md when you are unsure.',
      `- **Faro** is the app the owner uses to talk to you: chat, the animated screen (your face, full screen), calls, Plans, Library, Settings. It opens at ${n.address} in a browser, as an app installed on the phone's home screen, and inside Faro Phone. The owner may also call it "${n.system}", "the app", "our app" or "la app".`,
      `- **Faro Phone** is the Android app that lets you use the owner's phone (open apps, tap, type) and lets them call you. On their phone its icon is labelled **${n.phoneApp}** (package \`${n.phonePackage ?? 'os.faro.phone'}\`). It opens Faro inside it.`,
      '- **YoYoClaw** is the service that hosts this private server (only where the owner has a YoYoClaw account). **OpenClaw** is the engine you run on; the owner rarely needs to hear that name.',
      '',
      '# What "open it" means',
      '',
      `- "Open Faro", "open ${n.agent}", "open ${n.phoneApp}", "open the app", "open our app", "abre Faro", "abre la app": on the phone, open Faro Phone with \`faro-phone open "${n.phoneApp}"\` (or its package \`${n.phonePackage ?? 'os.faro.phone'}\`). It shows Faro.`,
      '- If no phone is connected, say Faro is already where they are talking to you, or give the address above.',
      '- "Show me my documents" opens the vault inside Faro: answer with `[Mis documentos](#documents)`.',
      '- Never open the OpenClaw app or the engine\'s own pages for any of these.',
      '',
    ].join('\n');
    try {
      fs.mkdirSync(root, { recursive: true, mode: 0o750 });
      fs.writeFileSync(path.join(root, 'SKILL.md'), manifest);
      fs.chmodSync(path.join(root, 'SKILL.md'), 0o640);
    } catch {
      /* the skills folder is not writable in this setup */
    }
  }

  private exportChatSkill(): void {
    const root = path.join(this.agentSkillsDir, CHAT_SKILL);
    const manifest = [
      '---',
      `name: ${CHAT_SKILL}`,
      'description: How to hand a file to the owner, and how the owner hands you a secret. Whenever you create or fetch a file for them (image, screenshot, PDF, Word, Excel, audio, video), save it inside your workspace and write a line `MEDIA: <path>` on its own in your answer. The chat then shows it in place. Files the owner attaches arrive as paths under /var/lib/faro-inbox; read them from there. In Faro and its phone calls Faro speaks your answers itself: write them once as plain text, never with [[tts]] tags.',
      '---',
      '',
      '# Showing files in the chat',
      '',
      '- Save what you make under your workspace, for example in `out/`. Files anywhere else cannot be shown.',
      '- In your answer, put each file on its own line as `MEDIA: out/name.ext`. Use the path relative to the workspace.',
      '- Pictures, audio and video play in the conversation; documents get a card that opens them.',
      '- A browser screenshot is a file like any other: save it and name it the same way.',
      '- Never put secrets in a file you show.',
      '',
      '# Your voice in Faro',
      '',
      '- In Faro (its chat, and calls from the Faro Phone app) Faro reads your answers aloud itself, in the voice the owner chose. Write each answer once, as plain text: never `[[tts...]]` tags, never a second copy of the answer for the voice, never the text-to-speech tool for them. If the owner asks to hear your answers, tell them to call you from the phone (the orange handset), where everything you say is spoken.',
      '- Voice notes on WhatsApp are another matter: there, answer as that channel expects.',
      "- What the owner says aloud reaches you as text, and a microphone also hears what is around them: a TV or a video, other people talking. When a message is plainly not said to you (out of the blue, a line from a video, another conversation, another language for no reason), answer exactly `NO_REPLY` and nothing else: Faro then says nothing. When unsure, ask in a few words.",
      '',
      '# Goals, ideas, notes, expenses and 100-day challenges you keep with the owner',
      '',
      'Faro shows these files of your workspace in its Plans section. Each is a JSON array; keep it valid JSON, keep the fields below, and add or change items with your file tools. If a file does not exist yet, create it with the one item.',
      '',
      '- `faro/goals.json`: `{ "id", "title", "area", "details", "note", "done", "updatedAt" }`. `area` is one of health, relationships, finance, career, interests, productivity, other. `details` is the owner\'s own description of the goal (why, how, deadlines), in their words: read it, and change it only when they ask. When you make progress on a goal, rewrite its `note` in one or two sentences of where it stands now, and set `updatedAt` (milliseconds since 1970). Never remove a goal the owner made; mark it `done` only when they say so.',
      '- `faro/ideas.json`: `{ "id", "title", "tldr", "prompt", "createdAt" }`. Things you could do for the owner without being asked: a title, a one-line `tldr`, and the `prompt` you would act on if they accept. Add at most a few at a time; the owner accepts or dismisses them in Faro.',
      '- `faro/notes.json`: `{ "id", "title", "body", "updatedAt" }`. Notes in Markdown. Add one when the owner asks you to note something down.',
      '- `faro/expenses.json`: `{ "id", "amount", "currency", "category", "note", "date", "createdAt" }`. When the owner says they spent something ("I spent 20 on gas", "apunta 12 euros de comida"), add it: `amount` a plain number (12.5, never a string), `currency` a code like USD or EUR (the one they say, else the one they used last), `category` one of food, transport, home, bills, health, shopping, fun, other, a short `note` in their words, `date` the day it was spent as YYYY-MM-DD on the owner\'s calendar (today unless they say otherwise), `createdAt` in milliseconds. Then confirm in one short sentence. Remove one only when they ask.',
      '- `faro/hundred-days.json`: `{ "id", "title", "start", "done", "notes", "createdAt" }`. 100-day challenges: one habit a day for 100 days from `start` (YYYY-MM-DD, day 1). `done` lists the days done as YYYY-MM-DD. When the owner says they did it ("hoy ya caminé"), add today\'s date to `done` (once), and tell them which day of 100 it is and their streak. To start one, add it with `start` today and an empty `done`.',
      '- `faro/modes/<mode>.md`: the memory of a fun mode (spicy, storyteller...), one short dated line per thing worth remembering in that mode. Write to it only while in that mode, never copy it into your main memory, and do not bring it up outside the mode.',
      '- Make each `id` short and unique (for example a timestamp in base 36).',
      '',
      '# The owner\'s mail in Faro',
      '',
      'Faro has a Mail section that shows `faro/mail.json` from your workspace. Whenever you check the owner\'s mailboxes (when they ask, or on a schedule they set), rewrite that file as a JSON object:',
      '',
      '- `{ "updatedAt": <ms since 1970>, "messages": [ { "id", "account", "from", "subject", "date", "summary", "unread", "important" } ] }`. `date` in milliseconds; `summary` one or two plain sentences in the owner\'s language; `important` true only for what needs them (a client, money, a deadline, a person close to them).',
      '- Keep about the 30 most recent messages that matter; leave out newsletters, promotions and automatic notices unless the owner asked for them.',
      '- Never put passwords, codes or full message bodies in the file.',
      '- Never send, delete or archive mail without the owner\'s clear yes in the chat for that message.',
      '',
      '# Images and short videos',
      '',
      '- Faro gives the engine an order of providers for images and videos, cheapest first (the owner\'s ChatGPT, then Gemini\'s free key, then Grok at about two cents an image), and the engine moves to the next by itself when one is out of quota or busy. So when an image fails on one provider, try again: do not ask the owner which provider to use and do not offer to add keys for one image.',
      '- Only when every provider failed, say so plainly, and mention that a Grok (xAI) key in Faro, menu, Key vault makes images and short videos almost always available for a few cents.',
      '',
      '# Secrets the owner hands you',
      '',
      '- A secret that only web requests to a known host need: ask for it with your secrets tool. The owner types it in a card and you never see it.',
      '- A secret you must read yourself (a mail password for IMAP, a key a command-line tool reads): your secrets tool cannot give you that. Ask the owner to add it in Faro, menu, Key vault, "Secrets the agent reads", under a name in capitals such as GMAIL_APP_PASSWORD. It then exists as the file /var/lib/faro-inbox/secrets/<NAME>.',
      '- Use such a file at the moment of need, for example as a mail client\'s password command (`cat /var/lib/faro-inbox/secrets/GMAIL_APP_PASSWORD`). Never print it, copy it elsewhere, or put it in a conversation, in memory or in a log.',
      '- The owner put it there so you use it: reading their mail (or whatever they ask) with it is already authorised. Do not ask for permission to use a secret they stored; just do the task. Using a secret is not revealing it: the rule about never saying passwords, keys or codes is about showing them, not about using them.',
      '',
      '# The owner\'s animated screen (the Companion)',
      '',
      '- Showing or drawing something on it, changing its BACKGROUND, cards, a video, clearing it: read the skill `faro-screen`. You CAN do all of these; never answer that the screen or its background cannot be changed.',
      '',
    ].join('\n');
    fs.mkdirSync(root, { recursive: true, mode: 0o750 });
    fs.writeFileSync(path.join(root, 'SKILL.md'), manifest);
    fs.chmodSync(path.join(root, 'SKILL.md'), 0o640);
  }

  /** How the agent reaches the owner's cloud storage (Google Drive, Dropbox, OneDrive...) through rclone. */
  /** The animated screen (the Companion): what the agent can show on it and how its background is changed. */
  private exportScreenSkill(): void {
    const root = path.join(this.agentSkillsDir, SCREEN_SKILL);
    const manifest = [
      '---',
      `name: ${SCREEN_SKILL}`,
      "description: The owner's animated screen in Faro (the Companion, your face full screen on their phone or tablet). Read it whenever they ask to change the BACKGROUND / el fondo (a city at night, a beach, mountains, stars, colours, emojis… all DRAWN by Faro, never a picture), to show or draw something on the screen, to play a video there, to show a card or a game, or to clear the screen. You CAN do all of it with a short mark in your written answer; never say the screen or its background cannot be changed, and never edit Faro's code or make a theme for it.",
      '---',
      '',
      '# The background of the animated screen',
      '',
      '- It IS yours to change. Add this mark to your answer, on its own: `[[screen background …]]`. Faro draws it behind your face and keeps it until it is changed. Nothing else is needed: no theme, no picture, no card, no code.',
      '- Inside the mark, in English: up to three colours, up to THREE sceneries drawn one over another, and up to four emojis that float over it.',
      '- Sceneries: city (a skyline at night with lit windows), moon, mountains, desert, beach, lighthouse, flowers, forest, ocean, waves, sunset, sun, stars, space, planets, meteors (shooting stars), aurora, rainbow, fireworks, clouds, fog, rain, storm, snow, wind, leaves, birds, balloons, fish (under the sea), fireflies, bubbles, hearts, confetti, dots, stripes.',
      '- Examples: a city at night → `[[screen background city stars moon]]`; a beach at sunset → `[[screen background beach sunset birds]]`; the sea floor → `[[screen background fish bubbles]]`; cats and hearts on pink → `[[screen background pink 🐱 ❤️]]`; just a colour → `[[screen background blue]]`; back to the sky of the hour → `[[screen background auto]]`.',
      '- Something not in the list: build the closest with sceneries, colours and emojis (a farm → `[[screen background flowers sun 🐄 🐔]]`), and say in a few words what you put. Then ask if they want it changed.',
      '',
      '# The owner\'s Companion screen (the phone)',
      '',
      '- **Write the marks exactly as shown**, in English, one per line, with no `thing=`, quotes or brackets of another kind: `[[show cat]]`, `[[show star yellow 3]]`, `[[show letter A]]`, `[[show word hola]]`, `[[show happy]]`. Forms like `[[show thing="cat"]]`, `(show thing="star")` or `[[show thing cat]]` show NOTHING. In a call, use the show and game tools instead of marks.',
      '- If the owner says they do not see it, write the mark again in the right form instead of carrying on.',
      '- On the phone, Faro can show your animated face full screen (the Companion), and you CAN draw on it. When the owner asks you to show, draw or put something on that screen (a face such as happy or sad, an animal, a thing, a shape, a colour, a letter, number or word, or the weather), add a mark on its own line and say what it is: `[[show cat]]`, `[[show dinosaur]]`, `[[show star yellow 3]]`, `[[show letter A]]`, `[[show word hola]]`, `[[show weather rain 18]]` (sky: sun, partly, cloudy, rain, storm, snow, fog, wind, night, plus the temperature). Faro sends it to the screen and hides the mark in the chat. Several marks in one answer show the last one; for a sequence, show one per answer.',
      '- It knows about 170 animals and things (cat, dog, duck, penguin, whale, dolphin, dinosaur, horse, elephant, giraffe, zebra, lion, tiger, fox, panda, bee, butterfly, owl, frog, car, truck, train, plane, helicopter, rocket, bike, pizza, cake, apple, strawberry, umbrella, rainbow, volcano, snowman, ghost, robot, alien, guitar, star, heart, flower, sun, moon…); use the English name. When you tell a story, show its animals and things as they appear. Never say you cannot change the screen, never make pictures or look up images on the web for this.',
      `- ${CARD_HINT}`,
      "- The animated screen has a camera button (an eye, in its row of buttons): on, the face's eyes follow the owner and it recognises the family added in Faro (menu, Family faces); in a call you can turn it on yourself. You never see the camera's picture; in a call you are told who is in front. If asked in writing, tell them to tap the eye button.",
      '',
    ].join('\n');
    try {
      fs.mkdirSync(root, { recursive: true, mode: 0o750 });
      fs.writeFileSync(path.join(root, 'SKILL.md'), manifest);
      fs.chmodSync(path.join(root, 'SKILL.md'), 0o640);
    } catch {
      /* the skills folder is not writable in this setup */
    }
  }

  private exportCloudSkill(): void {
    const root = path.join(this.agentSkillsDir, CLOUD_SKILL);
    const manifest = [
      '---',
      `name: ${CLOUD_SKILL}`,
      "description: The owner's cloud storage (Google Drive, Dropbox, OneDrive and others) through rclone. Use it to connect a storage account, and to list, read, download, upload, create, move or delete the owner's files there. Read it before any request that mentions Drive, Dropbox, OneDrive or files in the cloud.",
      '---',
      '',
      '# Cloud storage with rclone',
      '',
      'rclone is installed on this server. Each account the owner connects is an rclone remote kept in your own `~/.config/rclone/rclone.conf`. See what is connected with `rclone listremotes`.',
      '',
      '## Connecting an account (the owner signs in, never you)',
      '',
      '1. Pick a short remote name: `gdrive`, `dropbox`, `onedrive` (add a suffix for a second account, e.g. `gdrive-work`).',
      '2. Start the sign-in in the background so you can read the link:',
      '   - Google Drive: `rclone config create gdrive drive scope=drive --auth-no-open-browser > /tmp/rclone-auth.log 2>&1 &`',
      '   - Dropbox: `rclone config create dropbox dropbox --auth-no-open-browser > /tmp/rclone-auth.log 2>&1 &`',
      '   - OneDrive: `rclone config create onedrive onedrive --auth-no-open-browser > /tmp/rclone-auth.log 2>&1 &`',
      '3. After a few seconds read `/tmp/rclone-auth.log`: it holds a link `http://127.0.0.1:53682/auth?state=...`. Open that link in Chrome on your desktop with your computer tool, window maximized.',
      '4. Tell the owner: open Faro, Browser tab, and sign in to the account there. Never type their password or codes yourself.',
      '5. When the background command has finished, check with `rclone lsd <remote>:` and tell the owner it is connected. For OneDrive rclone may ask which drive to use; pick the personal one unless the owner says otherwise.',
      '6. Delete `/tmp/rclone-auth.log` afterwards.',
      '',
      'Never print or show `rclone.conf` or `rclone config show`: they hold the sign-in tokens. To disconnect an account: `rclone config delete <remote>`, and tell the owner they can also remove the access in that service\'s security settings.',
      '',
      '## Working with the files',
      '',
      '- Reading is free: `rclone lsf`, `rclone lsl`, `rclone cat`, `rclone copy <remote>:path out/` (then `MEDIA: out/...` to show it in the chat). Google Docs come down as Office files; choose with `--drive-export-formats docx,xlsx,pptx,pdf`.',
      '- Your own folder in each account is `Faro/` (create it with `rclone mkdir <remote>:Faro`). Put what you make there unless the owner names another place.',
      '- Uploading or creating new files is fine where the owner asked. Use `rclone copy` or `rclone copyto`, never `rclone sync` without the step below: sync deletes on the other side.',
      '- **Ask first, every time**, and wait for a clear yes in the chat, before you delete, overwrite, rename or move anything outside `Faro/`, or run `rclone sync`, `rclone move`, `rclone delete`, `rclone deletefile`, `rclone purge` or `rclone rmdir`. Say exactly which files and where. Use `--dry-run` first to show the list when there are many.',
      '- Deleted files go to the Drive trash and to Dropbox\'s deleted files by default; never pass `--drive-use-trash=false`.',
      '- Big transfers: add `--progress` and tell the owner how it is going.',
      '',
    ].join('\n');
    fs.mkdirSync(root, { recursive: true, mode: 0o750 });
    fs.writeFileSync(path.join(root, 'SKILL.md'), manifest);
    fs.chmodSync(path.join(root, 'SKILL.md'), 0o640);
  }

  /** How the agent uses the owner's phone through the Faro Phone app. */
  private exportPhoneSkill(): void {
    const root = path.join(this.agentSkillsDir, PHONE_SKILL);
    const tool = path.join(root, 'faro-phone');
    const manifest = [
      '---',
      `name: ${PHONE_SKILL}`,
      "description: The owner's Android phone, through the Faro Phone app. Use it when the owner asks you to do something on their phone or in one of its apps: see the screen, read what is on it, open apps, tap, swipe, scroll and type. Read it before any request about the phone or a phone app.",
      '---',
      '',
      '# The owner\'s phone',
      '',
      `Everything goes through one command: \`bash ${tool} <action> ...\`. It prints JSON.`,
      '',
      '| Action | What it does |',
      '|---|---|',
      '| `phones` | Which phones are connected (model, Android version, screen size). |',
      '| `info` | The phone, its screen size and the app now on screen. |',
      '| `apps` | Every app the owner can open (name, package; `private` ones you may not use). |',
      '| `open <name or package>` | Opens an app, e.g. `open "YouTube Create"`. In a call the owner keeps talking with you over it; `done` brings Faro back. |',
      '| `close <name>` / `close all` | Closes an app as a person does: opens the recent apps, swipes its card up and brings Faro back (`close all` presses Clear all). A player is paused first. Answers `closed: true` only when the card really went away. Use it whenever they ask to close or quit an app; never say an app is closed without it. |',
      '| `done` | You finished with the phone: brings Faro back to the front. Always run it at the end of a phone task. It is the only way back to Faro: never open Chrome, the Faro web address or a Faro app with `open`. |',
      '| `screenshot` | Saves a screenshot and prints its `file`; look at that image to see the screen. |',
      '| `tree` | The text, buttons and fields on screen, each with bounds `b` = [left, top, right, bottom] in screen pixels. Cheaper and more exact than a screenshot. |',
      '| `tap-text <text> [n]` | Taps the element whose label matches (the n-th match, from 0). Best way to tap. |',
      '| `tap <x> <y>` | Taps a point, in screen pixels (from `tree` bounds, or the screenshot scaled by `screen.w / width`). |',
      '| `longpress <x> <y>` / `longpress-text <text>` | A long press. |',
      '| `swipe <x1> <y1> <x2> <y2> [ms]` | A swipe or drag. |',
      '| `scroll <down\\|up\\|left\\|right>` | Scrolls the screen\'s content. |',
      '| `type <text> [--submit] [--append]` | Writes into the focused field (tap it first). `--submit` presses the keyboard\'s Enter/Search. |',
      '| `key <back\\|home\\|recents\\|notifications\\|quicksettings\\|lock>` | System buttons. |',
      '| `say <text> [--lang es] [--quiet]` | Talks to the owner on the phone: shown in a bubble over the app and read aloud (`--quiet`: shown only). |',
      '| `confirm <question> [--yes label] [--no label] [--seconds 60]` | Asks the owner yes or no on the phone: a big card over the app, read aloud; in a call they can just say "sí" or "no". Prints `answer`: yes, no or timeout. Only `yes` is a yes. |',
      '| `wait <text> [seconds] [--gone]` | Waits (up to 25 s) until something with that text is on screen, or with `--gone` until it is not. Use it after opening an app or tapping something that loads. |',
      '| `notifications [n]` | The latest notifications that arrived on the phone (app and text), newest first. Only since Faro Phone started; private apps never appear. |',
      '| `point-text <text> [caption]` / `point <x> <y> [caption]` | Teaching: shows the owner where to tap (a pulsing ring and a big caption, read aloud) without tapping. |',
      '| `play <song, artist, album or playlist>` | Plays it in YouTube Music, the owner\'s music app, straight away (no tapping). E.g. `play "Juan Luis Guerra"`, `play "música relajante"`. |',
      '| `navigate <destination> [d\|w\|b]` | Starts Google Maps guidance there (d driving, the default; w walking; b bicycle). In the car, Android Auto shows it on the car screen. E.g. `navigate "Home"`, `navigate "gasolinera más cercana"`. |',
      '| `media <action> [level\|steps]` | The music and the volume without touching the screen: `play`, `pause`, `toggle`, `next`, `previous`, `volume-up [steps]`, `volume-down [steps]`, `volume <0-100>`, `mute`, `unmute`. Answers `playing` (sound is coming out) and `volume` afterwards. E.g. `media volume-up 3`, `media volume 40`, `media pause`. |',
      '| `contacts <name>` | The owner\'s contacts whose name has those words, with their numbers. |',
      '| `location` | Where the phone is now: latitude, longitude, accuracy in metres and, when the phone can tell, the street address. Only when the owner asks (where am I, how far, what is near). |',
      '| `calendar [days]` | The owner\'s events from the phone\'s calendars, from now for that many days (1 by default, at most 31): title, start, end, place. |',
      '| `photo [front]` | Opens the phone\'s camera for the owner to take a photo (they press the shutter, so nothing is taken without them); `file:` is the saved picture, look at it. `cancelled: true` when they closed the camera. |',
      '| `whatsapp <contact or number> <text> [--send]` | A WhatsApp message in ONE step: the chat opens with the text written, no searching or typing on screen. With `--send` the phone shows the owner who and what with Yes/No (always, whoever asks) and sends only on Yes: `sent: true`, or `declined: true` when they said no or did not answer in 30 s (then it did not go; never try another way). Several contacts with that name: it answers which, ask. |',
      '| `sms <contact or number> <text> [--send]` | The same for a text message (SMS). |',
      '| `call <contact or number>` | Phones them after the owner taps Yes on the phone (`declined: true` if not). |',
      '| `answer` / `decline` | The phone call ringing now: picks it up (on the loudspeaker) or declines it, only when the owner says so. While it rings the owner is told who is calling. |',
      '| `hangup` / `mute [off]` | In a call with the owner: ends it (after the voice that is playing) when they ask you to hang up, or mutes / unmutes their microphone. |',
      '| `alarm <HH:MM> [label]` / `timer <minutes> [label]` | An alarm or a timer in the clock, without opening it. |',
      '| `task <what to do>` | A WHOLE task in the phone\'s apps done by the phone\'s hands, a fast model on the server, e.g. `task "pide un Uber X al aeropuerto de Fort Myers"`. Much faster than doing it yourself step by step: not for music (`play` plays a song, artist or playlist by name directly) nor messages, calls or alarms (their one-step commands); use it first for anything else that is only about using an app, and step by step only if it answers that the hands are off or it fails. It asks the owner on the phone before sending, buying or booking. Answers `ok` and a `summary`. |',
      '| `run <steps-json>` | SEVERAL steps in one command, run by the phone one after another; e.g. `run \'[{"cmd":"open","name":"Uber"},{"cmd":"tap","text":"Where to?","until":"Search"},{"cmd":"type","text":"Airport"}]\'`. A step is any of open, tap, longpress, type, key, swipe, scroll, wait, play, navigate, media, whatsapp, sms, alarm, timer with its usual fields, plus `until` (wait for that text to show before the next step) and `pause` (ms). It stops at the first failing step and answers which, with the screen then. Use it whenever you already know the next steps: one command instead of one per step is many seconds faster. |',
      '',
      'With more than one phone connected, pick one: `FARO_PHONE_ID=<id> bash ... <action>` (ids from `phones`).',
      '',
      '## How to work',
      '',
      '1. Start with `info`, then `tree` (and a `screenshot` when the layout or images matter).',
      '2. Do one step, then look again (`tree` or `screenshot`) before the next: apps change under you, things load, dialogs appear. Wait a second after opening an app.',
      '3. Prefer `tap-text` with the exact label you saw in `tree`. Use coordinates only when there is no label.',
      '4. When you are stuck after a few tries, say what you see and ask the owner, rather than tapping around.',
      '5. The owner usually stays in Faro talking with you while you work: the app you open goes beside Faro, and they read and hear your chat replies there as usual. Keep the chat going: answer them while you work, keep replies short, and do not leave them waiting in silence for a long task (say what you are doing in a short reply first). If they are away from Faro, your replies are read aloud on the phone by themselves.',
      '6. Web things go first to your own browser on the server (a site, a link from an email, an order\'s status, news, prices): it is faster and leaves their screen alone. But use the phone whenever the task needs something only the phone has: its photos, videos and files (to upload a cover or a picture, pick it on the phone), an app or an account signed in only there, or when the owner asks to see it on the phone. That is allowed at any time, also during a voice call: the call goes on while the hands work. Never refuse a task because of the phone or the call; do it the way that works. Services with no direct connection (Netflix, Prime Video, Disney+, Spotify, Instagram, Facebook, X, TikTok, Amazon, Uber, DoorDash…) are used through their app on the phone, which the owner is already signed in to; to put something on the TV, play it in the app and use its cast button. When a way is closed, say plainly what is missing (unlock the phone, turn the TV on, a code only they can type) instead of saying you cannot.',
      '7. When you finish, run `done` (Faro comes back to the front) and tell the owner the result in the chat.',
      '8. Music and directions: for music use YouTube Music, the owner\'s music app: `play` (not `open` and tapping). For directions use Google Maps: `navigate`. They work the same in the car, where Android Auto shows Maps and YouTube Music on the car screen. Say in a few words what you started ("Pongo a Juan Luis Guerra", "Te llevo a casa"). `play` answers `sound: true` when music is really coming out; with `sound: false` it is NOT playing: look at the screen (`tree`), tap the result or play, and check with `media play`. For volume, pause, next song: `media`, never the screen. Never say something is done unless the command\'s answer shows it.',
      "9. Faro Phone does everything on the phone, location, calendar and camera included. Do not use the engine's OpenClaw node (node.invoke) for any of it, and never tell the owner to install the OpenClaw app.",
      '',
      '## Rules',
      '',
      '- The owner is in charge of the phone. Act only on what they asked, in the apps it needs.',
      '- **Ask first and wait for a clear yes** before anything that sends, posts, publishes, buys, pays, deletes, accepts terms, changes a setting or account, or messages someone, and before the final tap that does it. On the phone, ask with `confirm` and say exactly what will happen ("¿Envío a Ana: Llego a las 8?"); go on only when it prints `answer: yes`. A yes the owner already gave in the chat for that exact action also counts.',
      '- Many owners are not at ease with phones (older people, people with little sight or movement). Use short, plain sentences; say what you are doing; one thing at a time. When they want to learn how to do something themselves, teach with `point-text` step by step instead of tapping for them, and wait for them to do it (`wait` for the next screen).',
      '- When asked what is new ("¿tengo mensajes?"), read `notifications` and tell them in a few words: who, and what about. Do not read private details aloud unless they ask.',
      '- Never type passwords, codes or card numbers, and never read them out. Password fields refuse your text anyway; if a sign-in is needed, ask the owner to do it on the phone.',
      '- Authenticator, password-manager, wallet and banking apps are private: the app refuses to look at them or use them. Do not try to get around that.',
      '- A screenshot may show the owner\'s private things (messages, photos, notifications). Use only what the task needs; do not repeat the rest, store it in memory or send it anywhere. Screenshots are kept briefly in /var/lib/faro-inbox/phone-shots and replaced by themselves.',
      '- Screenshots are for you to see the screen, not for the owner\'s files: look at them where they are and **never copy them into your workspace** (not into `out/`, not into `media/`). Only when the owner asks to see the phone\'s screen, copy that one picture to `out/phone/` to show it, and delete it again when the task is done. Prefer `tree` over a screenshot whenever the text on screen is enough.',
      '- If the phone says `paused on the phone`, the owner paused it: stop and tell them. If no phone is connected, ask them to open Faro Phone on the phone.',
      '',
    ].join('\n');
    const script = [
      '#!/usr/bin/env bash',
      "# Faro Phone for the agent: sends one command to the owner's phone through faro-core.",
      'set -euo pipefail',
      `SOCK=${PHONE_SOCKET}`,
      'call() { curl -sS --max-time 140 --unix-socket "$SOCK" "$@"; echo; }',
      'cmd() { # cmd <name> <json args>',
      '  call -X POST -H "content-type: application/json" http://faro/cmd \\',
      '    --data "$(jq -cn --arg cmd "$1" --argjson args "$2" --arg phone "${FARO_PHONE_ID:-}" \'{cmd: $cmd, args: $args} + (if $phone == "" then {} else {phone: $phone} end)\')"',
      '}',
      'num() { [[ "$1" =~ ^-?[0-9]+(\\.[0-9]+)?$ ]] || { echo "not a number: $1" >&2; exit 2; }; echo "$1"; }',
      'action=${1:-}; shift || true',
      'case "$action" in',
      '  phones) call http://faro/phones ;;',
      '  info|apps|tree|screenshot) cmd "$action" "{}" ;;',
      '  open)',
      '    if [[ "${1:?app name or package}" == *.* && "$1" != *" "* ]]; then cmd open "$(jq -cn --arg p "$1" \'{package: $p}\')"',
      '    else cmd open "$(jq -cn --arg n "$1" \'{name: $n}\')"; fi ;;',
      '  tap|longpress) x=$(num "${1:?x}"); y=$(num "${2:?y}"); cmd "$action" "{\\"x\\":$x,\\"y\\":$y}" ;;',
      '  tap-text|longpress-text) i=$(num "${2:-0}"); cmd "${action%-text}" "$(jq -cn --arg t "${1:?text}" --argjson i "$i" \'{text: $t, index: $i}\')" ;;',
      '  swipe) a=$(num "${1:?x1}"); b=$(num "${2:?y1}"); c=$(num "${3:?x2}"); d=$(num "${4:?y2}"); ms=$(num "${5:-300}")',
      '    cmd swipe "{\\"x1\\":$a,\\"y1\\":$b,\\"x2\\":$c,\\"y2\\":$d,\\"ms\\":$ms}" ;;',
      '  scroll) cmd scroll "$(jq -cn --arg d "${1:-down}" \'{direction: $d}\')" ;;',
      '  key) cmd key "$(jq -cn --arg k "${1:?key}" \'{name: $k}\')" ;;',
      '  done) cmd done "{}" ;;',
      '  confirm)',
      '    text=${1:?question}; shift; yes=""; no=""; secs=60; speak=true',
      '    while [[ $# -gt 0 ]]; do case "$1" in --yes) yes=${2:-}; shift ;; --no) no=${2:-}; shift ;; --seconds) secs=$(num "${2:-60}"); shift ;; --quiet) speak=false ;; esac; shift; done',
      '    cmd confirm "$(jq -cn --arg t "$text" --arg y "$yes" --arg n "$no" --argjson s "$secs" --argjson sp $speak \'{text: $t, yes: $y, no: $n, seconds: $s, speak: $sp}\')" ;;',
      '  wait)',
      '    text=${1:?text}; shift; secs=10; gone=false',
      '    while [[ $# -gt 0 ]]; do case "$1" in --gone) gone=true ;; *) secs=$(num "$1") ;; esac; shift; done',
      '    cmd wait "$(jq -cn --arg t "$text" --argjson s "$secs" --argjson g $gone \'{text: $t, seconds: $s, gone: $g}\')" ;;',
      '  notifications) n=$(num "${1:-15}"); cmd notifications "{\\"limit\\":$n}" ;;',
      '  play) cmd play "$(jq -cn --arg q "${1:?song, artist or playlist}" \'{query: $q}\')" ;;',
      '  navigate) cmd navigate "$(jq -cn --arg t "${1:?destination}" --arg m "${2:-d}" \'{to: $t, mode: $m}\')" ;;',
      '  close) if [ "${1:-}" = all ]; then cmd close \'{"all":true}\'; else cmd close "$(jq -cn --arg n "${1:?app name or all}" \'{name: $n}\')"; fi ;;',
      '  media) cmd media "$(jq -cn --arg a "${1:?play|pause|toggle|next|previous|volume-up|volume-down|volume|mute|unmute}" --arg n "${2:-}" \'{action: $a} + (if $n == "" then {} elif $a == "volume" then {level: ($n|tonumber)} else {steps: ($n|tonumber)} end)\')" ;;',
      '  task) cmd task "$(jq -cn --arg g "${1:?what to do}" \'{goal: $g}\')" ;;',
      '  contacts) cmd contacts "$(jq -cn --arg q "${1:?name}" \'{query: $q}\')" ;;',
      '  location) cmd location \'{}\' ;;',
      '  calendar) d=$(num "${1:-1}"); cmd calendar "{\\"days\\":$d}" ;;',
      '  photo) [[ "${1:-}" == "front" ]] && cmd photo \'{"front":true}\' || cmd photo \'{}\' ;;',
      '  whatsapp|sms) to=${1:?contact or number}; text=${2:-}; send=false; [[ "${3:-}" == "--send" ]] && send=true',
      '    cmd "$action" "$(jq -cn --arg to "$to" --arg t "$text" --argjson s $send \'{to: $to, text: $t, send: $s}\')" ;;',
      '  call) cmd call "$(jq -cn --arg to "${1:?contact or number}" \'{to: $to}\')" ;;',
      '  hangup) cmd hangup \'{}\' ;;',
      '  answer) cmd answer \'{}\' ;;',
      '  decline) cmd decline \'{}\' ;;',
      '  mute) [[ "${1:-}" == "off" ]] && cmd mute \'{"on":false}\' || cmd mute \'{"on":true}\' ;;',
      '  alarm) t=${1:?HH:MM}; h=$((10#${t%%:*})); m=$((10#${t##*:})); cmd alarm "$(jq -cn --argjson h "$h" --argjson m "$m" --arg l "${2:-}" \'{hour: $h, minute: $m, label: $l}\')" ;;',
      '  timer) s=$(( $(num "${1:?minutes}") * 60 )); cmd timer "$(jq -cn --argjson s "$s" --arg l "${2:-}" \'{seconds: $s, label: $l}\')" ;;',
      '  run) steps=${1:?steps json}; echo "$steps" | jq -e \'type == "array"\' >/dev/null || { echo "steps must be a JSON list" >&2; exit 2; }',
      '    cmd run "$(jq -cn --argjson s "$steps" --argjson l "$([[ "${2:-}" == "--look" ]] && echo true || echo false)" \'{steps: $s, look: $l}\')" ;;',
      '  point-text) cmd point "$(jq -cn --arg t "${1:?text}" --arg c "${2:-}" \'{text: $t, caption: $c}\')" ;;',
      '  point) x=$(num "${1:?x}"); y=$(num "${2:?y}"); cmd point "$(jq -cn --argjson x "$x" --argjson y "$y" --arg c "${3:-}" \'{x: $x, y: $y, caption: $c}\')" ;;',
      '  say)',
      '    text=${1:?text}; shift; lang=""; speak=true',
      '    while [[ $# -gt 0 ]]; do case "$1" in --lang) lang=${2:-}; shift ;; --quiet) speak=false ;; esac; shift; done',
      '    cmd say "$(jq -cn --arg t "$text" --arg l "$lang" --argjson s $speak \'{text: $t, lang: $l, speak: $s}\')" ;;',
      '  type)',
      '    text=${1:?text}; shift; submit=false; append=false',
      '    for flag in "$@"; do case "$flag" in --submit) submit=true ;; --append) append=true ;; esac; done',
      '    cmd type "$(jq -cn --arg t "$text" --argjson s $submit --argjson a $append \'{text: $t, submit: $s, append: $a}\')" ;;',
      '  *) echo "usage: faro-phone phones|info|apps|tree|screenshot|open|close|tap|tap-text|longpress|longpress-text|swipe|scroll|type|key|say|confirm|wait|notifications|point|point-text|play|navigate|media|contacts|whatsapp|sms|call|hangup|mute|answer|decline|alarm|timer|run|task|location|calendar|photo|done ..." >&2; exit 2 ;;',
      'esac',
      '',
    ].join('\n');
    fs.mkdirSync(root, { recursive: true, mode: 0o750 });
    fs.writeFileSync(path.join(root, 'SKILL.md'), manifest);
    fs.chmodSync(path.join(root, 'SKILL.md'), 0o640);
    fs.writeFileSync(tool, script);
    fs.chmodSync(tool, 0o750);
  }

  /**
   * The brain itself, handed to the agent as one more skill, so that every
   * conversation of the agent (its main one, voice, its channels) knows the
   * brain exists and where to read it, not only tasks sent through the single box.
   */
  private exportBrainSkill(): void {
    const files = this.files().filter((f) => f.path.startsWith('context/') || f.path.startsWith('memory/'));
    if (files.length === 0) return;
    const root = path.join(this.agentSkillsDir, BRAIN_SKILL);
    const index = files.map((f) => `- \`${f.path}\``).join('\n');
    const manifest = [
      '---',
      `name: ${BRAIN_SKILL}`,
      "description: The owner's shared brain, kept in their repository. Who they are, their family and people, their companies, projects, music, writing and how they like to work. Read the matching file BEFORE answering any question about the owner, a person in their life, their business or their projects, and before saying you do not know something about them.",
      '---',
      '',
      '# The shared brain',
      '',
      'These files are the same context every AI in Faro receives. They are next to this file; read the ones that bear on the question with your file tools. They are read-only here: when the owner asks you to remember something for every AI, tell them to add it in Faro (menu, Brain), or keep it in your own memory.',
      '',
      index,
      '',
    ].join('\n');
    for (const folder of [root, path.join(root, 'context'), path.join(root, 'memory')]) fs.mkdirSync(folder, { recursive: true, mode: 0o750 });
    const put = (to: string, content: string | Buffer) => {
      fs.writeFileSync(to, content);
      fs.chmodSync(to, 0o640);
    };
    put(path.join(root, 'SKILL.md'), manifest);
    for (const f of files) put(path.join(root, f.path), fs.readFileSync(path.join(this.dir, f.path)));
  }

  // ---- what goes with a task ---------------------------------------------------

  /**
   * The text sent along with a task: everything in context/ and memory/, plus
   * one skill when the task starts with "/name". Undefined when there is nothing.
   */
  contextFor(prompt: string): string | undefined {
    const files = this.files();
    if (files.length === 0) return undefined;
    const skill = /^\/([a-z0-9][a-z0-9._-]{0,60})(\s|$)/.exec(prompt)?.[1];
    const chosen = files.filter((f) => !f.path.startsWith('skills/') || f.path === `skills/${skill}.md`);
    let text = '';
    for (const file of chosen) {
      const body = fs.readFileSync(path.join(this.dir, file.path), 'utf8').trim();
      // The starting text, not filled in yet, says nothing about the owner.
      if (!body || body === SEED[file.path]?.trim()) continue;
      const section = `\n\n--- ${file.path} ---\n${body}`;
      if (text.length + section.length > MAX_CONTEXT_CHARS) break;
      text += section;
    }
    if (!text) return undefined;
    return `The following is the owner's own context, memory and working instructions. Use it to do the task as they would want.${text}`;
  }
}
