// Preloaded only into the external npm command. Its ordinary lifecycle scripts finish under this lease.
import { once } from 'node:events';
import { tryLease } from '@mini-harness/file-lease';
import koffi from 'koffi';

const path = process.env.MINI_HARNESS_NPM_WRITER;
if (path) {
  delete process.env.MINI_HARNESS_NPM_WRITER;
  if (process.platform === 'win32') {
    // Share the caller's console, not its kill-on-close job. Redirected handles stay redirected.
    const kernel = koffi.load('kernel32.dll');
    const lastError = kernel.func('__stdcall', 'GetLastError', 'uint32', []);
    const attach = kernel.func('__stdcall', 'AttachConsole', 'int', ['uint32']);
    if (attach(0xffffffff)) {
      // A detached Windows process group starts with Ctrl+C disabled. Restore its default handling.
      const ctrl = kernel.func('__stdcall', 'SetConsoleCtrlHandler', 'int', ['void *', 'int']);
      if (!ctrl(null, 0)) throw new Error('SetConsoleCtrlHandler failed (Win32 ' + lastError() + ')');
    } else {
      const code = lastError();
      // ERROR_INVALID_HANDLE: parent has no console. ERROR_ACCESS_DENIED: already attached.
      if (code !== 6 && code !== 5) throw new Error('AttachConsole failed (Win32 ' + code + ')');
    }
  }
  if (!tryLease(path)) throw new Error('Profile writer is busy');
  // The parent still owns admission when acknowledging this lease. Never start an unadmitted orphan.
  const abandoned = () => process.exit(1);
  process.once('disconnect', abandoned);
  const admitted = once(process, 'message');
  process.send!(true);
  await admitted;
  process.off('disconnect', abandoned);
  process.disconnect();
}
