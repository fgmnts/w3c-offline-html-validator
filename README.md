# **W3C Offline HTML Validator**

Validate **HTML, XHTML, CSS and SVG** in Visual Studio Code with the **W3C Nu Html Checker** (`vnu`), the engine behind [validator.w3.org/nu](https://validator.w3.org/nu/). It runs on your own computer: your files are never sent anywhere, and you do not need Java or an internet connection.

![Icon](https://github.com/fgmnts/w3c-offline-html-validator/raw/main/icon.png)

---

## **Table of Contents**

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
  - [Commands](#commands)
  - [CSS, SVG and Templates](#css-svg-and-templates)
  - [Ignoring Messages](#ignoring-messages)
    - [Keep the Rules of 0.1.2](#keep-the-rules-of-012)
  - [Memory Use and Multiple Windows](#memory-use-and-multiple-windows)
  - [Updates of the Checker](#updates-of-the-checker)
- [Extension Settings](#extension-settings)
- [Known Issues](#known-issues)
- [Release Notes](#release-notes)
- [Contributing](#contributing)
- [License](#license)

---

## **Features**

- **Checks on open and on save**, in milliseconds. Set `validateOnType` to check while you type as well.
- **Problems in the editor and the Problems pane**, underlining the whole element.
- **Ignore list**: hide messages by text, regular expression or preset, with a quick fix or with a comment in the document. Or change their severity.
- **Whole workspace**: validate every file with one command.
- **File types**:

  | Type | Validated |
  | --- | --- |
  | HTML (`.html`, `.htm`), including the CSS and SVG inside | always |
  | XHTML (`.xhtml`, `.xht`) | always |
  | CSS (`.css`) | with `checkCss` |
  | SVG (`.svg`) | with `checkSvg` |
  | PHP, Twig, Vue, Nunjucks and other templates | with `languages` |

- **Status bar**: shows the number of problems in the current file, or a green check when there are none. Click it to open the Problems pane; hover for more actions. It changes together with the problems, at the next check. To change the green, set `offlineW3C.passedForeground` in `workbench.colorCustomizations`.
- **Native on every platform**: Windows and Linux (x64 and arm64) and macOS (Apple Silicon and Intel).

---

## **Requirements**

- **Visual Studio Code** version **1.93.0** or higher.
- **Operating System**: Windows, macOS, or Linux.
- **No additional installations required**: the packages for macOS (Apple Silicon and Intel), Linux (x64 and arm64) and Windows (x64 and arm64) contain the validator and a native Java runtime.
- On any other platform you need **Java 17 or newer**, found through `OfflineW3cHTMLValidator.javaPath`, `JAVA_HOME` or the PATH.

---

## **Installation**

1. **Install the Extension**:

   - Search for **"W3C Offline HTML Validator"** in the VSCode Extensions Marketplace.
   - Click **Install**.

2. **Reload VSCode**:
   - After installation, reload VSCode to activate the extension.

---

## **Usage**

Open an HTML file; validation starts by itself.

### **Commands**

In the Command Palette, under **W3C**:

- **Validate Current File**: also works while validation is off, and for excluded files.
- **Validate Workspace**: every HTML and XHTML file, plus CSS and SVG when those are switched on. Skips what `exclude` matches.
- **Turn Validation On or Off in This Workspace**: also in the status bar. Use the `enabled` setting to do this for all workspaces.
- **Update Validator Now**
- **Show Log**

### **CSS, SVG and Templates**

```jsonc
"OfflineW3cHTMLValidator.checkCss": true,
"OfflineW3cHTMLValidator.checkSvg": true,
"OfflineW3cHTMLValidator.languages": ["php", "twig"]
```

The checker does not know template syntax. For partials and templates, the `fragments` and `frameworkAttributes` presets below remove most of the noise.

### **Ignoring Messages**

Put the cursor on a problem and open the quick fix menu (`Ctrl+.` / `Cmd+.`) to ignore it on that line, in the workspace or everywhere. You can also write the settings yourself:

```jsonc
"OfflineW3cHTMLValidator.ignore": [
  "Section lacks heading",                    // any message that contains this
  "/^Attribute “data[^”]*” not allowed/"      // a regular expression
],
"OfflineW3cHTMLValidator.ignorePresets": ["frameworkAttributes", "fragments"],
"OfflineW3cHTMLValidator.severityOverrides": {
  "Trailing slash on void elements": "hint"   // or error, warning, information, off
},
"OfflineW3cHTMLValidator.minimumSeverity": "warning",
"OfflineW3cHTMLValidator.exclude": ["**/node_modules/**", "**/dist/**"]
```

Or put a comment in the document. The text after the keyword is optional and limits the comment to matching messages:

```html
<!-- w3c-ignore-next-line -->
<!-- w3c-ignore-next-line Section lacks heading -->

<!-- w3c-disable -->
Nothing in here is reported.
<!-- w3c-enable -->
```

#### **Keep the Rules of 0.1.2**

Version 0.1.2 came with the checker of June 2020. To get close to what that one reported, add this to your settings:

```jsonc
"OfflineW3cHTMLValidator.ignore": [
  // Reported now, but not in 0.1.2
  "Trailing slash on void elements",
  "Consider adding a “lang” attribute",
  "none of them has a computed heading level of 1",
  "/^The heading .+ skipping \\d+ heading level/",
  "The “aria-labelledby” attribute must not be specified on",
  "/^The “role” attribute must not be used on (a “t[dr]”|any “summary”) element/",
  "/“hidden” must not have an “autocomplete” attribute/",
  "omit the “action” attribute"
],
"OfflineW3cHTMLValidator.severityOverrides": {
  // Warnings in 0.1.2, errors now
  "The “aria-label” attribute must not be specified on": "warning",
  "“hidden” must not have any “aria-*” attributes": "warning",
  // Errors in 0.1.2, warnings now
  "element is obsolete. Use CSS instead": "error"
}
```

Remove a line to get that rule back. This covers the differences you see most, not every rule. The checker still knows today's HTML and CSS, so it accepts things 0.1.2 did not know, such as `inert`, `popover` and `aspect-ratio`. "Section lacks heading" was already in 0.1.2; add it to `ignore` if you do not want it.

To share a list with a CI job, set `filterFile` to a file in the format of the checker's `--filterfile`.

### **Memory Use and Multiple Windows**

By default the validator keeps running in the background, so a check takes milliseconds instead of a second. All VS Code windows on a computer share one validator. It uses about 350 MB of memory and stops shortly after the last window closes, or after 10 minutes without a check or an edit.

It starts when you open a window with files to validate, and again when you edit such a file after a break, so the first check does not have to wait for it.

On a slow or busy computer that start can take longer. After 3 seconds, files are then checked separately, one at a time, until the validator is ready.

It only listens on your own computer, on a free port. Set `OfflineW3cHTMLValidator.serverPort` to choose the port; when that one is taken, it uses another. The log shows the address.

On a computer with little memory, set `OfflineW3cHTMLValidator.validationMode` to `singleRun`. Then the validator starts for each check and stops right after. `validateOnType` has no effect then.

### **Updates of the Checker**

The HTML standard keeps changing, and the checker with it. Once a week the extension looks for a newer version on the npm registry (package `vnu-jar`) and installs it, but only a version that has been out for at least 7 days. The download is checked against its checksum and tried out before it is used; when anything is wrong or you are offline, the current version stays. This is the only network traffic of the extension. Turn it off with `OfflineW3cHTMLValidator.autoUpdate`.

---

## **Extension Settings**

All names start with `OfflineW3cHTMLValidator.`

| Setting | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Validate files automatically. |
| `validateOnOpen` | `true` | Validate when a file is opened or switched to. |
| `validateOnType` | `false` | Also validate while you type. Only in `server` mode. |
| `validationMode` | `"server"` | `server` keeps the validator running and shares it between windows; `singleRun` starts it for each check. |
| `serverPort` | `0` | Port for the validator server; `0` picks a free one. |
| `languages` | `[]` | More language identifiers to validate as HTML. |
| `checkCss` | `false` | Validate CSS files. |
| `checkSvg` | `false` | Validate SVG files. |
| `exclude` | `["**/node_modules/**"]` | Glob patterns of files not to validate. |
| `ignore` | `[]` | Messages to ignore: text, or `/…/` for a regular expression. |
| `ignorePresets` | `[]` | `frameworkAttributes` (Alpine, Vue, Angular, htmx, Livewire) and `fragments` (partials). |
| `severityOverrides` | `{}` | Changes the severity of messages. |
| `minimumSeverity` | `"hint"` | Hides messages below this severity. |
| `filterFile` | `""` | File with messages to ignore, in the format of the checker's `--filterfile`. |
| `autoOpenProblems` | `false` | Open the Problems pane when a file has errors. This takes focus from the editor. |
| `noStream` | `true` | Keep reading after a parse error that would stop the streaming parser (`--no-stream`). |
| `noLangDetect` | `true` | Do not compare the `lang` attribute with the language of the text (`--no-langdetect`). |
| `autoUpdate` | `true` | Install newer versions of the checker, 7 days after their release. |
| `javaPath` | `""` | Java 17+ executable or `JAVA_HOME` folder to use instead of the bundled runtime. |
| `enableDebugLogging` | `false` | Write details of every check to the log. |

---

## **Known Issues**

- `autoOpenProblems` takes focus from the editor; VS Code offers no other way to open the Problems pane.
- **Validate Workspace** does not cover the extra `languages`, and always uses the server while it runs, also in `singleRun` mode.

---

## **Release Notes**

**0.2.1 was a security update.** If you still have 0.2.0, please update.

See [CHANGELOG.md](CHANGELOG.md) for all changes.

---

## **Contributing**

Contributions are welcome! Please follow these steps:

1. **Fork the Repository**:

   - Visit the [GitHub repository](https://github.com/fgmnts/w3c-offline-html-validator) and fork it.

2. **Clone Your Fork**:

   ```bash
   git clone https://github.com/your-username/w3c-offline-html-validator.git
   ```

3. **Install Dependencies**:

   ```bash
   cd w3c-offline-html-validator
   npm install
   ```

4. **Development Workflow**:

   - Use the Node.js version from `.nvmrc`, and a JDK (17 or newer) in `JAVA_HOME`.
   - **`npm run build:validator`**: puts `vnu.jar` and a Java runtime for your machine in `validator/`. Needed once, and after a `vnu-jar` update. Add `-- --jar-only` to use your own Java instead.
   - Press `F5` in VSCode to launch the extension in a new Extension Development Host window.
   - **`npm test`**: unit tests, then tests inside VS Code. **`npm run lint`** checks the code.
   - **`npm run cp`**: creates a `.vsix` package for your machine. **`node scripts/test-installed.mjs <file.vsix>`** installs it in a clean VS Code and runs the tests there.

   CI builds and tests a package for every platform on each pull request; they are under **Artifacts** on the CI run.

5. **Submit a Pull Request**:
   - Push your changes to your fork and submit a pull request to the `develop` branch.

6. **Release** (maintainers):

   - Every day the **Update checker** workflow looks for a `vnu-jar` release that is at least 7 days old. It opens a pull request to `develop` with the new version and a line in the changelog. It never merges. A version that fixes a known vulnerability also waits 7 days; until then the **Summary** of the run says which version is waiting and until when.
   - CI first verifies any new version, before it runs anything from it: whether it is 7 days old, whether the official project built it, and what changed. When the version number stays the same, its address and checksum must stay the same too. Open **Verify the checker** in the checks of the pull request and read its **Summary**. The 7 days and this check protect against a hijacked package, so read it before you merge. Then continue with the **Promote** step below.
   - For other changes, follow these steps:
   - Raise `version` in `package.json` and move the changes in `CHANGELOG.md` under that version, on `develop`.
   - Run the **Promote develop to main** workflow under **Actions**. It opens the pull request with a list of changes, or refreshes the open one. `main` is protected: it only accepts pull requests from `develop` with a green CI.
   - GitHub is often short of Apple Silicon machines, and cancels a job that waits 15 minutes for one. The **Retry lost jobs** workflow runs those again by itself; after five hours, choose **Re-run failed jobs**.
   - Merge that pull request with a merge commit. **This publishes the new version**: the **Release** workflow tests and builds everything again, publishes all packages to the Marketplace and tags the version. Without a new version it publishes nothing.
   - Once, beforehand: at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage), open the publisher, select **Trusted Publishing** and create a policy with repository owner `fgmnts`, repository `w3c-offline-html-validator`, workflow `release.yml` and environment `marketplace`.

---

## **License**

Copyright (C) 2024-2026 fgmnts

This extension is free software under the [GNU General Public License v3.0](https://github.com/fgmnts/w3c-offline-html-validator/blob/main/LICENSE). You may use, change and share it; if you distribute a changed version, you must share its source code under the same license. It comes without any warranty.

The packages also contain these programs, each under its own license:

- The [Nu Html Checker](https://github.com/validator/validator) (`vnu.jar`): MIT, see `validator/LICENSE-vnu.txt`.
- A Java runtime from [Eclipse Temurin](https://adoptium.net/): GPL-2.0 with the Classpath Exception, see `validator/runtime/legal`.

---

## **Contact**

For questions, suggestions, or issues, please open an issue on the [GitHub repository](https://github.com/fgmnts/w3c-offline-html-validator/issues).

---

## **Additional Information**

- **Repository**: [https://github.com/fgmnts/w3c-offline-html-validator](https://github.com/fgmnts/w3c-offline-html-validator)
- **Publisher**: `fgmnts`
- **Category**: Linters

---

## **Acknowledgements**

- **W3C Nu HTML Checker**: This extension utilizes the [W3C Nu HTML Checker](https://validator.github.io/validator/) for validation.
- **VSCode Extension API**: Built using the [Visual Studio Code Extension API](https://code.visualstudio.com/api).

---

**Enjoy a seamless, offline HTML validation experience right within Visual Studio Code!**
