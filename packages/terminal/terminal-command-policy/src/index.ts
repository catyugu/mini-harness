import type { Context } from '@mini-harness/cordis';
import type { ShellDialect, TerminalApprovalPolicy } from '@mini-harness/terminal/shared';

// Recognize simple literal commands for accident prevention, not containment.
// Unsupported shell grammar is deliberately left to the shell.
type Command = [string, ...string[]];

const riskLabels = {
  'recursive removal': '递归删除',
  'hard reset': '硬重置',
  'forced clean': '强制清理',
  'forced or deleting push': '强制推送或删除远程引用',
  'disk format': '磁盘格式化',
  'disk operation': '磁盘操作',
  'system operation': '系统操作',
} as const;
type CommandRisk = keyof typeof riskLabels;

function riskTitle(risk: CommandRisk) {
  return { en: 'Dangerous command: ' + risk, zh: '危险命令：' + riskLabels[risk] };
}
function* simpleCommands(source: string, dialect: ShellDialect): Generator<Command> {
  const cmd = dialect === 'cmd';
  const powershell = dialect === 'pwsh' || dialect === 'powershell';
  let words: string[] = [];
  let word: string | undefined;
  let quote = '';
  const append = (character: string) => {
    word = (word ?? '') + character;
  };
  const flush = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source.charAt(i);
    const next = source[i + 1];
    if (!cmd && quote !== "'" && ((c === '`' && !powershell) || (c === '$' && next === '('))) return;
    const escape = powershell ? '`' : '\\';
    const escaped = cmd ? !quote && c === '^' : quote !== "'" && c === escape;
    if (escaped) {
      if (!next) return;
      if (!powershell && !cmd && quote === '"' && !['$', '"', '\\', '\n', '`'].includes(next)) {
        append(c);
        continue;
      }
      i++;
      if (next !== '\n' || cmd) append(next);
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
      else append(c);
      continue;
    }
    if (c === '"' || (!cmd && c === "'")) {
      quote = c;
      word ??= '';
    } else if (!cmd && c === '#' && word === undefined) {
      while (i + 1 < source.length && source[i + 1] !== '\n') i++;
    } else if (c === '(' || c === ')' || (c === '<' && next === '<')) {
      return;
    } else if (c === '<' || c === '>') {
      // Do not mistake a redirection target for a command argument.
      flush();
      if (words[0] !== undefined) yield [words[0], ...words.slice(1)];
      return;
    } else if (c === '\n' || c === '|' || c === '&' || (!cmd && c === ';')) {
      flush();
      if (words[0] !== undefined) yield [words[0], ...words.slice(1)];
      words = [];
    } else if (/\s/.test(c)) {
      flush();
    } else {
      append(c);
    }
  }
  if (quote) return;
  flush();
  if (words[0] !== undefined) yield [words[0], ...words.slice(1)];
}

function commandName(word: string, windows: boolean) {
  if (windows)
    return word
      .replace(/^@/, '')
      .split(/[\\/]/)
      .at(-1)!
      .toLowerCase()
      .replace(/\.(exe|com|cmd|bat)$/, '');
  return word.split('/').at(-1)!;
}

// Only interpret clusters of switches with known flag-only short options.
function shortOption(args: string[], name: string, flags: string) {
  return args.some(
    (arg) =>
      arg === '-' + name ||
      (arg.startsWith('-') &&
        !arg.startsWith('--') &&
        arg.slice(1).includes(name) &&
        [...arg.slice(1)].every((flag) => flags.includes(flag))),
  );
}

function options(args: string[], valueOptions: string[] = []) {
  const result: string[] = [];
  for (let i = 0, arg; (arg = args[i]) !== undefined && arg !== '--'; i++) {
    if (valueOptions.includes(arg)) i++;
    else result.push(arg);
  }
  return result;
}

function detectGit(args: string[]): CommandRisk | undefined {
  let i = 0;
  for (let arg; (arg = args[i]) !== undefined; ) {
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'].includes(arg)) i += 2;
    else if (
      /^--(?:git-dir|work-tree|namespace|config-env)=/.test(arg) ||
      ['--no-pager', '--paginate', '--bare', '--no-optional-locks'].includes(arg)
    )
      i++;
    else break;
  }
  const subcommand = args[i];
  const rest = args.slice(i + 1);
  let valueOptions = ['--pathspec-from-file'];
  if (subcommand === 'clean') valueOptions = ['-e', '--exclude'];
  else if (subcommand === 'push')
    valueOptions = ['-o', '--push-option', '--receive-pack', '--exec', '--repo'];
  const flags = options(rest, valueOptions);
  if (flags.includes('--help') || flags.includes('-h')) return;
  if (subcommand === 'reset' && flags.includes('--hard')) return 'hard reset';
  if (
    subcommand === 'clean' &&
    !flags.includes('--dry-run') &&
    !shortOption(flags, 'n', 'dfinqxX') &&
    (flags.includes('--force') || shortOption(flags, 'f', 'dfinqxX'))
  )
    return 'forced clean';
  if (
    subcommand === 'push' &&
    !flags.includes('--dry-run') &&
    !shortOption(flags, 'n', 'dfnuqv') &&
    (flags.some(
      (arg) =>
        arg === '--force' ||
        arg === '--delete' ||
        /^--force-with-lease(?:=|$)/.test(arg) ||
        /^\+[^+]/.test(arg) ||
        /^:[^:]/.test(arg),
    ) ||
      shortOption(flags, 'f', 'dfnuqv') ||
      shortOption(flags, 'd', 'dfnuqv'))
  )
    return 'forced or deleting push';
}

function detectPowerShell(args: string[]): CommandRisk | undefined {
  const index = args.findIndex((arg) => /^(?:-command|-c)$/i.test(arg));
  if (
    index < 0 ||
    args.length !== index + 2 ||
    !args.slice(0, index).every((arg) => /^-(?:noprofile|nologo|noninteractive)$/i.test(arg))
  )
    return;
  const source = args[index + 1];
  if (source === undefined || /[;&|<>()`$]/.test(source)) return;
  for (const [name, ...parameters] of simpleCommands(source, 'pwsh'))
    if (/^(?:remove-item|ri|rm|del|erase)$/i.test(name) && parameters.some((arg) => /^-recurse$/i.test(arg)))
      return 'recursive removal';
}

function detect([word, ...args]: Command, dialect: ShellDialect): CommandRisk | undefined {
  const powershell = dialect === 'pwsh' || dialect === 'powershell';
  const windows = dialect === 'cmd' || process.platform === 'win32';
  if (
    powershell &&
    /^(?:remove-item|ri|rm|del|erase|rd|rmdir)$/i.test(word) &&
    args.some((arg) => /^-recurse$/i.test(arg))
  )
    return 'recursive removal';
  const name = commandName(word, windows);
  const flags = options(args);
  if (flags.includes('--help') || flags.includes('--version') || (windows && flags.includes('/?'))) return;
  switch (name) {
    case 'rm':
      if (
        flags.includes('--recursive') ||
        shortOption(flags, 'r', 'dfiIrRv') ||
        shortOption(flags, 'R', 'dfiIrRv')
      )
        return 'recursive removal';
      break;
    case 'rd':
    case 'rmdir':
    case 'del':
    case 'erase':
      if (windows && flags.some((arg) => /^\/s$/i.test(arg))) return 'recursive removal';
      break;
    case 'git':
      return detectGit(args);
    case 'pwsh':
    case 'powershell':
      return detectPowerShell(args);
    case 'format':
      if (windows && /^[a-z]:$/i.test(args[0] ?? '')) return 'disk format';
      break;
    case 'diskpart':
      if (windows) return 'disk operation';
      break;
    case 'shutdown':
      if (!flags.some((arg) => (windows ? /^\/(?:a|\?)$/i.test(arg) : arg === '-c' || arg === '-k')))
        return 'system operation';
      break;
    case 'reboot':
    case 'poweroff':
      if (!flags.includes('-w') && !flags.includes('--wtmp-only') && !flags.includes('--dry-run'))
        return 'system operation';
      break;
    default:
      if (/^mkfs(?:\.[a-z0-9]+)?$/.test(name)) return 'disk operation';
  }
}

export function dangerousCommand(command: string, dialect: ShellDialect): CommandRisk | undefined {
  for (const words of simpleCommands(command, dialect)) {
    const risk = detect(words, dialect);
    if (risk) return risk;
  }
}

const policy: TerminalApprovalPolicy = (operation) => {
  const { dialect, executable, cwd } = operation;
  const source = executable + ' · ' + cwd;
  if (operation.type === 'terminal/open')
    return {
      key: 'terminal/open',
      title: { en: 'Interactive terminal', zh: '交互式终端' },
      source,
      message:
        'Allow interactive programs? A session grant covers pending and future terminals here and in later forks.',
    };
  const risk = dangerousCommand(operation.command, dialect);
  if (risk)
    return {
      key: JSON.stringify(['shell', dialect, executable, cwd, operation.command]),
      title: riskTitle(risk),
      source,
      message: operation.command,
    };
};

export default {
  provide: ['harnessTerminalApprovalPolicy'],
  apply(ctx: Context) {
    ctx.provide('harnessTerminalApprovalPolicy', policy);
  },
};
