import process from 'node:process';
import { runCLI } from './cli.ts';

const controller = new AbortController();
const cancel = () => controller.abort(new Error('Assessment cancelled.'));
process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);
// A closed pipe (for example, piping into head) is a normal terminal interaction.
process.stdout.on('error', error => {
  if ((error as NodeJS.ErrnoException).code === 'EPIPE') process.exit(0);
  throw error;
});
try {
  await runCLI(process.argv.slice(2), {
    out: text => { process.stdout.write(text); },
    err: text => { process.stderr.write(text); },
  }, controller.signal);
} catch (error) {
  process.stderr.write(`Agentopia: ${error instanceof Error ? error.message : 'Assessment failed.'}\n`);
  process.exitCode = controller.signal.aborted ? 130 : 1;
} finally {
  process.removeListener('SIGINT', cancel);
  process.removeListener('SIGTERM', cancel);
}
