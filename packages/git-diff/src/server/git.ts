import type { ProcessPort } from '@mini-harness/process';
import { DomainError } from '@mini-harness/platform/errors';
import { relative } from 'node:path';
import type { FileView } from '@mini-harness/file-access';

const diffLimit = 1024 * 1024;
const statusLimit = 8 * 1024 * 1024;

export class GitInspection {
  constructor(
    private readonly cwd: string,
    readonly files: FileView,
    private readonly process: ProcessPort,
    private readonly signal?: AbortSignal,
  ) {}
  private async git(args: string[], limit: number) {
    const timeout = AbortSignal.timeout(10000);
    const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout;
    const bounded = new AbortController();
    const child = this.process.start(
      {
        file: 'git',
        args: ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', ...args],
        cwd: this.cwd,
        env: { ...process.env, GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' },
      },
      AbortSignal.any([signal, bounded.signal]),
    );
    child.stdin.end();
    const chunks: Buffer[] = [];
    let remaining = limit;
    let truncated = false;
    const collect = async () => {
      for await (const chunk of child.stdout) {
        if (truncated) continue;
        const bytes = Buffer.from(chunk);
        const piece = bytes.subarray(0, remaining);
        chunks.push(piece);
        remaining -= piece.length;
        if (piece.length < bytes.length) {
          truncated = true;
          bounded.abort();
        }
      }
    };
    const discard = async () => {
      for await (const _chunk of child.stderr) {
        /* Drain without retaining stderr. */
      }
    };
    const direct = child.finished.then((status) => {
      bounded.abort();
      return status;
    });
    const pending = [direct, collect(), discard(), child.waitForExit(), child.outputComplete] as const;
    try {
      const [{ code }, , , , outputComplete] = await Promise.all(pending);
      truncated ||= !outputComplete;
      signal.throwIfAborted();
      if (!truncated && code !== 0) throw new Error('Git command failed: ' + args[0]);
      return { content: Buffer.concat(chunks).toString('utf8'), truncated };
    } catch (error) {
      bounded.abort();
      await Promise.allSettled(pending);
      throw error;
    }
  }

  private async repository() {
    try {
      const [workspaceRoot, repositoryRoot] = await Promise.all([
        this.files.resolvePath(this.cwd),
        this.git(['rev-parse', '--show-toplevel'], 8192).then(({ content }) =>
          this.files.resolvePath(content.trim()),
        ),
      ]);
      if (relative(workspaceRoot, repositoryRoot)) return 'Open the repository root to inspect Git changes.';
    } catch (error) {
      if (this.signal?.aborted) throw error;
      return 'Git is unavailable or this workspace is not a repository.';
    }
  }

  async changes() {
    const reason = await this.repository();
    if (reason) return { available: false, files: [], reason };
    try {
      const { content, truncated } = await this.git(
        ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
        statusLimit,
      );
      const records = content.split('\0');
      records.pop();
      const files: { path: string; status: string }[] = [];
      for (let index = 0, entry; (entry = records[index]) !== undefined; index++) {
        const status = entry.slice(0, 2);
        if (/[RC]/.test(status) && ++index >= records.length) break;
        files.push({ status, path: entry.slice(3) });
      }
      return { available: true, files, truncated };
    } catch (error) {
      if (this.signal?.aborted) throw error;
      throw new DomainError('unavailable', 'Git could not read the status for this workspace.', {
        cause: error,
      });
    }
  }

  async diff(path: string) {
    await this.files.resolvePath(path);
    const reason = await this.repository();
    if (reason) return { path, content: reason };
    try {
      const { content: status } = await this.git(
        ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', path],
        8192,
      );
      if (!status) return { path, content: 'No Git changes for this file.' };
      const state = status.slice(0, 2);
      // Deleted files have no live target to validate.
      if (!state.includes('D')) await this.files.access(path);
      if (state === '??') {
        const chunks: Buffer[] = [];
        let remaining = diffLimit;
        let truncated = false;
        for await (const chunk of this.files.chunks(path, this.signal)) {
          const bytes = Buffer.from(chunk);
          const piece = bytes.subarray(0, remaining);
          if (piece.includes(0)) return { path, content: 'Binary file.' };
          chunks.push(piece);
          remaining -= piece.length;
          if (piece.length < bytes.length) {
            truncated = true;
            break;
          }
        }
        return { path, content: Buffer.concat(chunks).toString('utf8'), truncated };
      }
      const args = ['--no-ext-diff', '--no-textconv', '--no-color', '--', path];
      const [staged, unstaged] = await Promise.all([
        this.git(['diff', '--cached', ...args], diffLimit),
        this.git(['diff', ...args], diffLimit),
      ]);
      return {
        path,
        truncated: staged.truncated || unstaged.truncated,
        content:
          [
            staged.content && 'Staged\n' + staged.content,
            unstaged.content && 'Working tree\n' + unstaged.content,
          ]
            .filter(Boolean)
            .join('\n') || 'Binary or metadata-only change.',
      };
    } catch (error) {
      if (this.signal?.aborted || error instanceof DomainError) throw error;
      throw new DomainError('unavailable', 'Git could not read the diff for this file.', { cause: error });
    }
  }
}
