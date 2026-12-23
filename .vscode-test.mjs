import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@vscode/test-cli';

// VS Code puts a socket in here, and macOS allows only 103 characters for its path.
const userData = mkdtempSync(path.join(tmpdir(), 'vscode-'));

export default defineConfig({
	files: 'out/test/vscode/**/*.test.js',
	workspaceFolder: 'test/fixtures',
	launchArgs: ['--disable-extensions', `--user-data-dir=${userData}`],
	mocha: { ui: 'tdd', timeout: 60000 },
});
