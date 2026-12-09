import fs from 'node:fs';

/**
 * Updates, started by the owner from the interface.
 *
 * faro-core cannot update the system itself: that needs root. It only compares
 * the installed commit with the newest signed release on GitHub and, when the
 * owner asks, drops a flag file that a root-owned systemd path unit is watching.
 * The unit checks the release's signature, pulls that commit and re-runs the installer.
 */

export interface InstalledVersion {
  commit: string;
  date: string;
  /** GitHub "owner/name" the installation tracks. */
  repo: string;
}

export interface LatestVersion {
  commit: string;
  date: string;
  summary: string;
}

export type FetchLatest = (repo: string) => Promise<LatestVersion>;

const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;

/**
 * The newest version a server may install: the signed release CI publishes after every check
 * passed (`latest-release`), not the newest commit, so nothing that failed or was not signed is
 * offered. The installer checks the signature itself before installing.
 * `apiBase` exists for GitHub mirrors and for tests; the default is github.com's API.
 */
export const fetchLatestFromGitHub = (apiBase = 'https://api.github.com'): FetchLatest => async (repo) => {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'faro-os-update-check' };
  const release = await fetch(`${apiBase}/repos/${repo}/releases/tags/latest-release`, { headers, signal: AbortSignal.timeout(10_000) });
  if (release.status === 404) throw new Error('No signed release yet: the newest changes are still being checked');
  if (!release.ok) throw new Error(`GitHub answered ${release.status}`);
  const target = ((await release.json()) as { target_commitish?: string }).target_commitish ?? '';
  if (!/^[0-9a-f]{40}$/.test(target)) throw new Error('Unexpected answer from GitHub');
  const response = await fetch(`${apiBase}/repos/${repo}/commits/${target}`, { headers, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const body = (await response.json()) as { sha?: string; commit?: { message?: string; committer?: { date?: string } } };
  if (!body.sha) throw new Error('Unexpected answer from GitHub');
  return {
    commit: body.sha,
    date: body.commit?.committer?.date ?? '',
    summary: (body.commit?.message ?? '').split('\n')[0]!.slice(0, 200),
  };
};

export class Updater {
  private readonly versionFile: string | null;
  private readonly flagFile: string | null;
  private readonly fetchLatest: FetchLatest;
  private latest: LatestVersion | null = null;
  private checkedAt = 0;
  private lastError = '';
  /** Set in a hosted container: its updates arrive as a new image, installed by the host, never from here. */
  private readonly managedBy: string | null;

  constructor(options: { versionFile: string | null; flagFile: string | null; fetchLatest?: FetchLatest; managedBy?: string | null }) {
    this.versionFile = options.versionFile;
    this.flagFile = options.flagFile;
    this.managedBy = options.managedBy ?? null;
    this.fetchLatest = options.fetchLatest ?? fetchLatestFromGitHub();
  }

  /** Read on every call: the file changes underneath us when an update lands. */
  installed(): InstalledVersion | null {
    if (!this.versionFile) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.versionFile, 'utf8')) as Partial<InstalledVersion>;
      if (typeof parsed.commit !== 'string' || typeof parsed.repo !== 'string' || !REPO_PATTERN.test(parsed.repo)) return null;
      return { commit: parsed.commit, repo: parsed.repo, date: typeof parsed.date === 'string' ? parsed.date : '' };
    } catch {
      return null;
    }
  }

  updating(): boolean {
    return !!this.flagFile && fs.existsSync(this.flagFile);
  }

  async status(force = false, now = Date.now()) {
    const installed = this.installed();
    if (this.managedBy) {
      return { installed, latest: null, available: false, updating: false, canUpdate: false, managedBy: this.managedBy, checkedAt: null, error: null };
    }
    if (installed && (force || now - this.checkedAt > CHECK_INTERVAL_MS)) {
      this.checkedAt = now;
      try {
        this.latest = await this.fetchLatest(installed.repo);
        this.lastError = '';
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return {
      installed,
      latest: this.latest,
      available: !!installed && !!this.latest && this.latest.commit !== installed.commit,
      updating: this.updating(),
      /** False on installs without the update unit (development, or installed before it existed). */
      canUpdate: !!installed && !!this.flagFile,
      managedBy: null,
      checkedAt: this.checkedAt || null,
      error: this.lastError || null,
    };
  }

  /** Asks the root-owned update unit to run. Returns false when this install cannot update itself. */
  request(): boolean {
    if (this.managedBy || !this.flagFile || !this.installed()) return false;
    fs.writeFileSync(this.flagFile, `${new Date().toISOString()}\n`, { mode: 0o600 });
    return true;
  }
}
