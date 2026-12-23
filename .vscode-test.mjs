import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
	files: 'out/test/vscode/**/*.test.js',
	workspaceFolder: 'test/fixtures',
	launchArgs: ['--disable-extensions'],
	mocha: { ui: 'tdd', timeout: 60000 },
});
