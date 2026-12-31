import { runMetaCheck } from './check-test-meta-core.cjs';

const result = runMetaCheck(process.env);
if (result.stdout) console.log(result.stdout);
if (result.stderr) console.error(result.stderr);
process.exit(result.status);
