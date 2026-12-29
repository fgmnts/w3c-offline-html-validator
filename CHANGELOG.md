# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Added

- The status bar shows `starting…` while the validator server starts, so it is clear why the first check takes a few seconds.

## [0.2.3]

### Security

- The extension no longer downloads newer versions of the checker by itself, so a hijacked one cannot reach you that way. It only uses the checker in its own package. A newer checker now comes with a new version of the extension, after it has been verified.
- The extension no longer connects to the internet at all.

### Removed

- The `autoUpdate` setting and the command **Update Validator Now**. You can delete the setting; when you leave it, it does nothing.
- Checkers that versions 0.2.0 to 0.2.2 downloaded are no longer used, and are deleted when the extension starts.

## [0.2.2]

### Fixed

- The first result comes sooner on a slow or busy computer. The first check used to wait until the validator server had started, sometimes for more than 30 seconds. When the server is not ready after 3 seconds, files are now checked separately, one at a time, until it is. On slow Intel Macs the first result went from 17.8 to 10.0 seconds (median). A fast computer has the server ready in time and shows no real difference.

## [0.2.1]

### Security

- The bundled checker goes from version 26.12.12 to 26.12.22, which fixes a critical vulnerability in its web server ([CVE-2026-161211](https://github.com/advisories/GHSA-h42g-x9f9-rgvr)). Version 0.2.0 runs that server by default. It only listens on your own computer, but another program there, and possibly a website open in your browser, could use it to run commands as you. Please update. Versions up to 0.1.2 do not have the server.
- The `server` mode refuses checkers older than 26.12.22. Each check then starts the checker separately, and the log says why.

## [0.2.0]

A new checker, an ignore list, more file types and much faster checks.

### When you update from 0.1.2

- The checker is six years newer, so it can report problems in files that were clean before, and drop old ones. Use the new ignore settings for messages you do not want; the README has an example that comes close to the rules of 0.1.2.
- The validator now stays in memory between checks (about 350 MB, shared by all windows). Set `validationMode` to `singleRun` if that is too much.
- If you had turned validation off, it stays off: that is now the `enabled` setting.

### Added

- The checker updates itself, 7 days after a new version is released (`autoUpdate`, and the command **Update Validator Now**).
- CSS and SVG files (`checkCss`, `checkSvg`) and templates (`languages`) can be validated too, when you switch them on.
- Commands: **Validate Current File**, **Validate Workspace** and **Show Log**.
- `enabled` setting. The status bar now switches validation for the current workspace only.
- Validation while you type, off by default (`validateOnType`).
- The validator keeps running in the background and is shared by all windows, which makes checks take milliseconds. Set `validationMode` to `singleRun` to save memory instead.
- Ignore messages with the `ignore`, `ignorePresets`, `severityOverrides`, `minimumSeverity` and `filterFile` settings, with quick fixes, or with `w3c-ignore-next-line`, `w3c-disable` and `w3c-enable` comments.
- `serverPort` setting for the port of the validator server.
- The validator starts when a window with files to validate opens, so the first check is fast too.
- `exclude` setting for files that should not be validated.
- Native packages for Apple Silicon, Linux arm64 and Windows arm64. Rosetta 2 is no longer needed.
- `javaPath` setting to use your own Java 17+. Platforms without their own package use it, `JAVA_HOME` or the PATH.
- Messages, timings and failures are written to the **W3C HTML Validator** output channel.

### Changed

- The extension now has a license: GPL-3.0.
- Clicking the status bar opens the Problems pane when there are problems. Hover for more actions.
- The status bar shows a green check when a file has no problems. Themes and settings can change the colour (`offlineW3C.passedForeground`).
- The status bar keeps its count until the next check, instead of clearing it at the first edit.
- The status bar item only shows for files that can be validated.
- The text in the editor is validated, so unsaved and untitled documents work too.
- The status bar shows errors, warnings and info messages together.
- The bundled validator goes from version 20.6.30 (2020) to 26.12.12.
- Each platform gets its own package with one Java runtime, so downloads are much smaller.
- The extension is listed under **Linters** in the Marketplace.
- Release notes moved from the README to this file.

### Removed

- The `rosetta` and `rosettaComplex` settings.

### Fixed

- A bundled runtime that lost its executable bit on macOS or Linux is repaired when the extension starts it.
- No more "Validator produced no output" popup when switching tabs, typing or saving during a validation.
- With `noLangDetect` off, the same text gets the same answer about its language every time.
- Problems underline the whole element instead of one position after it.
- Info messages are shown as info instead of as warnings, and problems are labelled "W3C".
- Changed settings apply right away, without a reload.
- A repeated failure shows one popup instead of one per validation.
- Status bar colours VS Code does not support are replaced by icons.
- Removed the invalid `onSave` activation event.
- The README now states the real default of `validateOnOpen` (`true`).

## [0.1.2]

- **Enhanced User Experience**:
  - **Animated Status Bar**: Added smooth animation during validation process with braille spinner
  - **Improved Path Handling**: Fixed path escaping in vnu command arguments instead of in script wrapper
  - **Better Error Handling**: Enhanced error messages and validation state management
- **New Configuration Options**:
  - **Debug Logging**: Added `OfflineW3cHTMLValidator.enableDebugLogging` setting for troubleshooting
  - **Rosetta Detection**: Added `OfflineW3cHTMLValidator.rosetta` and `OfflineW3cHTMLValidator.rosettaComplex` settings for macOS Apple Silicon compatibility
  - **Open Validation**: Added `OfflineW3cHTMLValidator.validateOnOpen` setting to validate HTML files when opened or switching documents
- **Settings Modernization**:
  - **Updated Configuration Namespace**: Changed from `offlineW3C` to `OfflineW3cHTMLValidator` to fix VS Code settings display formatting
  - **Fixed Settings Display**: Resolved the "Offline W3 C: " spacing issue in VS Code settings UI
- **Code Quality Improvements**:
  - Improved code formatting and whitespace consistency
  - Enhanced error handling and validation state management
  - Better separation of concerns in validation logic

## [0.1.0]

- **Major UI/UX Overhaul**:
  - **New Interface**: Complete redesign with improved W3C branding
  - **Renamed Extension**: Changed from "HTML Validator" to "W3C Offline HTML Validator"
  - **New Icon**: Updated extension icon for better visual identity
  - **Enhanced Status Bar**: Improved W3C branding with clearer status indicators and better error/warning count display
- **Cross-Platform Fixes**:
  - **macOS Executable Permissions**: Fixed vnu executable permissions on macOS
  - **Path Handling**: Improved handling of spaces in file paths for vnu, Java, and HTML documents across all platforms (Windows, macOS, Linux)
- **Settings Modernization**:
  - **Configuration Rename**: All settings now use `offlineW3C` prefix instead of `htmlValidator`
  - **Simplified Settings**: Removed unused settings and streamlined configuration options
  - **Updated Defaults**: More sensible default values for `noStream` and `noLangDetect`
- **Code Quality Improvements**:
  - Removed commented out code blocks and unused functions
  - Simplified argument building for vnu command using spread syntax
  - Improved error handling with cleaner error messages
  - Fixed linter issues and improved code organization

## [0.0.17]

- **Code Cleanup and Optimization**:
  - Removed commented out code blocks and unused functions
  - Simplified argument building for vnu command using spread syntax
  - Improved error handling with cleaner error messages
  - Fixed linter issues and improved code organization
  - Removed debug console.log statements
  - Streamlined status bar logic
- **Enhanced Status Bar**:
  - Improved W3C branding with clearer status indicators
  - Better error and warning count display
  - Cleaner status bar text and tooltips
- **Settings Simplification**:
  - Removed unused settings (`showErrorMessages`, `showWarningMessages`, `showOkMessages`, `vnuExecutable`)
  - Updated default values for `noStream` and `noLangDetect` to `true`
  - Simplified configuration options

## [0.0.14]

- **Notifications**:
  - Auto hide notifications

## [0.0.11 - 0.0.13]

- **UI/UX Improvements**:
  - Added color-coded backgrounds to the status bar item to indicate validation status:
    - **Green Background**: Validation passed.
    - **Red Background**: Validation errors detected.
    - **Gray Background**: Validation is disabled.
  - Status bar item now provides quick access to the Problems pane when errors are present.
- **Settings**:
  - Introduced new settings to control notifications and behavior:
    - **`htmlValidator.showErrorMessages`**
    - **`htmlValidator.showWarningMessages`**
    - **`htmlValidator.showOkMessages`**
    - **`htmlValidator.autoOpenProblems`**
    - **`htmlValidator.noStream`**
    - **`htmlValidator.noLangDetect`**
- **README.md**:
  - Updated documentation to reflect new features and settings.

## [0.0.10]

- **Refactor**

## [0.0.9]

- **Status Bar Item**:
  - Added status bar integration for toggling validation.
  - Displays validation status and errors.
- **Persistent Settings**:
  - Validation state is stored globally and persists between sessions.

## [0.0.2 - 0.0.8]

- **Improvements**

## [0.0.1]

- **Initial Release**:
  - Basic offline HTML validation on save.
  - Inclusion of all necessary binaries for cross-platform support.
