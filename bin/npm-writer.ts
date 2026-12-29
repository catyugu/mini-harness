// Preloaded only into the external npm command. Its ordinary lifecycle scripts finish under this lease.
import { once } from 'node:events';
import { tryLease } from '@mini-harness/file-lease';

const path = process.env.MINI_HARNESS_NPM_WRITER;
if (path) {
  delete process.env.MINI_HARNESS_NPM_WRITER;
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
