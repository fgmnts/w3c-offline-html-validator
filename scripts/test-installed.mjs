// Installs a .vsix in a clean VS Code, as a user would, and runs the VS Code
// tests against that copy: node scripts/test-installed.mjs <file.vsix>
// Needs the compiled tests in out/, which packaging leaves there.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';

const root = path.join(import.meta.dirname, '..');
const vsix = path.resolve(process.argv[2]);
const windows = process.platform === 'win32';
// Short, because macOS allows only 103 characters for the socket VS Code puts in here.
const temp = mkdtempSync(path.join(tmpdir(), 'vsix-'));
const [extensions, userData, empty] = ['e', 'u', 'd'].map((name) => path.join(temp, name));

const vscodeExecutablePath = await downloadAndUnzipVSCode('stable');
const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
const quote = (text) => (windows ? `"${text}"` : text);
const install = spawnSync(
	quote(cli),
	[...cliArgs.filter((arg) => !/^--(extensions|user-data)-dir/.test(arg)), `--extensions-dir=${extensions}`, `--user-data-dir=${userData}`, '--install-extension', vsix].map(quote),
	{ encoding: 'utf8', shell: windows }
);
console.log(install.stdout, install.stderr);
const folder = readdirSync(extensions).find((name) => name.startsWith('fgmnts.'));
if (install.status !== 0 || !folder) {
	throw new Error('The package could not be installed');
}

// Before the extension starts, because it repairs this itself.
const java = path.join(extensions, folder, 'validator', 'runtime', 'bin', windows ? 'java.exe' : 'java');
const bundled = existsSync(java);
if (bundled !== !path.basename(vsix).includes('universal')) {
	throw new Error(`Bundled Java runtime: ${bundled}`);
}
if (bundled) {
	accessSync(java, constants.X_OK);
}
console.log(bundled ? 'Bundled Java is there and executable' : `No bundled Java, using ${process.env.JAVA_HOME}`);

// VS Code only runs tests for an extension in development, so give it an empty one.
mkdirSync(empty);
writeFileSync(path.join(empty, 'package.json'), JSON.stringify({ name: 'empty', publisher: 'test', version: '0.0.1', engines: { vscode: '*' } }));
// Adds how long each check took to the extension's log.
mkdirSync(path.join(userData, 'User'), { recursive: true });
const settings = { enableDebugLogging: true, autoUpdate: true };
writeFileSync(
	path.join(userData, 'User', 'settings.json'),
	JSON.stringify(Object.fromEntries(Object.entries(settings).map(([name, value]) => [`OfflineW3cHTMLValidator.${name}`, value])))
);
// What 0.2.x left behind: the setting above, and a newer checker. Every check would fail if this one were used.
const downloads = path.join(userData, 'User', 'globalStorage', 'fgmnts.w3c-offline-html-validator', 'vnu');
mkdirSync(path.join(downloads, '99.1.1'), { recursive: true });
writeFileSync(path.join(downloads, '99.1.1', 'vnu.jar'), 'not a jar');
const env = { INSTALLED_IN: extensions };
if (bundled) {
	// Proves that it does not need Java on the computer.
	env.JAVA_HOME = '';
}
try {
	await runTests({
		vscodeExecutablePath,
		extensionDevelopmentPath: empty,
		extensionTestsPath: path.join(root, 'scripts', 'installed-tests.cjs'),
		extensionTestsEnv: env,
		launchArgs: [path.join(root, 'test', 'fixtures'), `--extensions-dir=${extensions}`, `--user-data-dir=${userData}`],
	});
	if (existsSync(downloads)) {
		throw new Error('The checker that an older version downloaded is still there');
	}
} catch (error) {
	printExtensionLog();
	throw error;
}

/** Shows which step was slow or went wrong: starting, reaching the server or a check. */
function printExtensionLog() {
	const logs = path.join(userData, 'logs');
	const files = existsSync(logs)
		? readdirSync(logs, { recursive: true }).filter((file) => path.basename(file).endsWith('W3C HTML Validator.log'))
		: [];
	console.log(files.length ? '\nThe log of the extension:' : '\nThe extension wrote no log');
	files.forEach((file) => console.log(readFileSync(path.join(logs, file), 'utf8')));
}
