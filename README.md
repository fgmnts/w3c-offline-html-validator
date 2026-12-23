# **W3C Offline HTML Validator**

A Visual Studio Code extension that provides offline HTML validation using W3C standards. This extension integrates the W3C Nu HTML Checker directly into VSCode, allowing you to validate your HTML files without an internet connection. All necessary binaries are included in the package, ensuring seamless setup and operation.

![Icon](https://github.com/fgmnts/w3c-offline-html-validator/raw/main/icon.png)

---

## **Table of Contents**

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
  - [Automatic Validation on Save](#automatic-validation-on-save)
  - [Status Bar Integration](#status-bar-integration)
  - [Enabling/Disabling Validation](#enablingdisabling-validation)
  - [Ignoring Messages](#ignoring-messages)
  - [Memory Use and Multiple Windows](#memory-use-and-multiple-windows)
- [Extension Settings](#extension-settings)
- [Known Issues](#known-issues)
- [Release Notes](#release-notes)
- [Contributing](#contributing)
- [License](#license)

---

## **Features**

- **Offline HTML Validation**: Validate your HTML files using W3C standards without needing an internet connection.
- **Validation while you type**: results follow a moment after you pause, saved or not. Also on save and on open.
- **Real-time Validation State**: Status bar updates immediately when code changes, showing current validation state.
- **Status Bar Integration**:
  - **W3C Branded Status Bar**: Displays "W3C" with clickable functionality to toggle validation.
  - **Error and Warning Indicators**:
    - **Red background**: errors found. **Yellow background**: warnings found, or validation failed.
    - **`W3C`** not checked yet, **spinner** validating, **check mark** no problems, **crossed circle** turned off.
    - Otherwise the counts, such as `W3C: 2 errors, 1 warning`.
- **Error and Warning Diagnostics**:
  - Validation errors and warnings are displayed in the **Problems** pane.
  - Errors and warnings are highlighted directly in the editor for easy identification.
- **Cross-Platform Support**: Works on Windows, macOS, and Linux with included binaries.
- **Persistent Settings**:
  - Validation state (enabled/disabled) is saved between sessions.
  - Configuration options are available for advanced users to customize the extension behavior.

---

## **Requirements**

- **Visual Studio Code** version **1.93.0** or higher.
- **Operating System**: Windows, macOS, or Linux.
- **No additional installations required**: the packages for macOS (Apple Silicon and Intel), Linux (x64 and arm64) and Windows (x64) contain the validator and a native Java runtime.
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

### **Automatic Validation on Save**

- The extension automatically validates any HTML file when you save it.
- If there are validation errors or warnings, they will appear in the **Problems** pane and be highlighted in the editor.

### **Enabling/Disabling Validation**

- **Toggle Validation**:
  - Click the **"W3C"** status bar item to enable or disable validation.
- **Persistent Setting**:
  - The validation state is saved globally and persists across sessions.
- **Real-time Updates**:
  - Status bar updates immediately when you make changes to HTML files.
  - Validation state resets when code is modified, showing current status.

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

To share a list with a CI job, set `filterFile` to a file in the format of the checker's `--filterfile`.

### **Memory Use and Multiple Windows**

By default the validator keeps running in the background, so a check takes milliseconds instead of a second. All VS Code windows on a computer share one validator. It uses about 350 MB of memory and stops shortly after the last window closes, or after 10 minutes without a check. It only listens on your own computer and never fetches anything from the network.

On a computer with little memory, set `OfflineW3cHTMLValidator.validationMode` to `singleRun`. Then the validator starts for each check and stops right after. Checks run on open and on save, not while you type.

---

## **Extension Settings**

The extension contributes the following settings:

1. **`OfflineW3cHTMLValidator.autoOpenProblems`**:

   - **Type**: `boolean`
   - **Default**: `false`
   - **Description**: Automatically open the Problems pane when validation errors are detected. **Note**: This will take focus away from the editor.

2. **`OfflineW3cHTMLValidator.noStream`**:

   - **Type**: `boolean`
   - **Default**: `true`
   - **Description**: VNU option: Forces all documents to be parsed in buffered mode instead of streaming mode (causes some parse errors to be treated as non-fatal document errors instead of as fatal document errors).

3. **`OfflineW3cHTMLValidator.noLangDetect`**:
   - **Type**: `boolean`
   - **Default**: `true`
   - **Description**: VNU option: Disables language detection, so that documents are not checked for missing or mislabeled html[lang] attributes.

4. **`OfflineW3cHTMLValidator.enableDebugLogging`**:
   - **Type**: `boolean`
   - **Default**: `false`
   - **Description**: Write details of every validation to the "W3C HTML Validator" output channel.

5. **`OfflineW3cHTMLValidator.javaPath`**:
   - **Type**: `string`
   - **Default**: empty
   - **Description**: Path to a Java 17+ executable or `JAVA_HOME` folder, used instead of the bundled runtime.

6. **`OfflineW3cHTMLValidator.validateOnOpen`**:
   - **Type**: `boolean`
   - **Default**: `true`
   - **Description**: Validate HTML files when they are opened or when switching between documents.

7. **`OfflineW3cHTMLValidator.validationMode`**:
   - **Type**: `server` or `singleRun`
   - **Default**: `server`
   - **Description**: Keep the validator running and share it between windows, or start it for each check to save memory.

8. **`OfflineW3cHTMLValidator.validateOnType`**:
   - **Type**: `boolean`
   - **Default**: `true`
   - **Description**: Validate while you type. Only in `server` mode.

---

## **Known Issues**

- **Auto-Dismiss Pop-up Messages**:
  - The extension uses status bar messages instead of pop-up notifications to inform about validation results due to limitations in programmatically dismissing pop-ups.
- **Focus Management**:
  - The `autoOpenProblems` setting will take focus away from the editor when automatically opening the Problems pane. This is a VS Code limitation and cannot be avoided.
---

## **Release Notes**

See [CHANGELOG.md](CHANGELOG.md).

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
   - **`npm run cp`**: creates a `.vsix` package for your machine.

   CI builds and tests a package for every platform on each pull request; they are under **Artifacts** on the CI run.

5. **Submit a Pull Request**:
   - Push your changes to your fork and submit a pull request to the `develop` branch.

---

## **License**

TODO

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
