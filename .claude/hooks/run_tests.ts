import { execSync } from 'node:child_process';
import { HookInput } from './types/common';


// Read JSON that Claude Code sends via stdin
const input: HookInput = JSON.parse(
  require('fs').readFileSync('/dev/stdin', 'utf8')
);

// If the file write itself failed, no point running tests
const exitCode = input?.tool_response?.exit_code ?? 0;
if (exitCode !== 0) process.exit(0);

try {
  console.log('HOOK: Running test suite...');
  execSync('npm test', { stdio: 'inherit' });
  // stdio: 'inherit' means test output prints directly to Claude's console

  console.log('HOOK: All tests passed.');
  process.exit(0);  // allow — Claude continues

} catch (err) {
  console.error('HOOK: Tests failed. Please review and fix.');
  process.exit(1);  // block — Claude sees this and tries to fix
}