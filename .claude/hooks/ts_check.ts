import { execSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HookInput } from './types/common';


const input: HookInput = JSON.parse(
  require('fs').readFileSync('/dev/stdin', 'utf8')
);

const filePath = input?.tool_input?.path ?? '';
const content  = input?.tool_input?.content ?? '';

// Only check .ts / .tsx files — skip everything else
if (!/\.tsx?$/.test(filePath)) process.exit(0);

// Write content to a temp file so tsc can check it
const tmp = join(tmpdir(), `ts_check_${Date.now()}.ts`);
writeFileSync(tmp, content);

try {
  execSync(`npx tsc --noEmit --strict "${tmp}"`, { stdio: 'pipe' });
  // stdio: 'pipe' captures errors quietly; we handle output ourselves

  unlinkSync(tmp);
  console.log('HOOK: TypeScript check passed.');
  process.exit(0);  // allow the file write

} catch (err: any) {
  unlinkSync(tmp);
  // Print TS errors so Claude can read and fix them
  console.error(err.stdout?.toString() ?? err.message);
  console.error('HOOK: TypeScript errors found. Fix before writing.');
  process.exit(1);  // block the file write
}