// Runs inside VS Code, started by test-installed.mjs.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Mocha = require('mocha');
const vscode = require('vscode');

exports.run = async () => {
	const extension = vscode.extensions.getExtension('fgmnts.w3c-offline-html-validator');
	assert.ok(extension, 'The extension is not installed');
	const real = (file) => fs.realpathSync.native(file).toLowerCase();
	assert.ok(real(extension.extensionPath).startsWith(real(process.env.INSTALLED_IN)), extension.extensionPath);
	await extension.activate();
	console.log(`Testing ${extension.id} ${extension.packageJSON.version} in VS Code ${vscode.version}, ${process.platform} ${process.arch}`);

	const mocha = new Mocha({ ui: 'tdd', timeout: 60000 });
	const folder = path.join(__dirname, '..', 'out', 'test', 'vscode');
	fs.readdirSync(folder).filter((name) => name.endsWith('.test.js')).forEach((name) => mocha.addFile(path.join(folder, name)));
	await new Promise((resolve, reject) =>
		mocha.run((failures) => (failures ? reject(new Error(`${failures} tests failed`)) : resolve()))
	);
};
