import * as vscode from "vscode";
import { patternFor, similarPatternFor } from "./filter";
import { SECTION } from "./settings";
import { DIAGNOSTIC_SOURCE } from "./validator";

const IGNORE_COMMAND = "offlineW3C.ignoreMessage";

/** Offers quick fixes that ignore a message on one line, in the workspace or everywhere. */
export function registerIgnoreActions(isSupported: (document: vscode.TextDocument) => boolean): vscode.Disposable {
  const provider: vscode.CodeActionProvider = {
    provideCodeActions(document, _range, { diagnostics }) {
      return isSupported(document)
        ? diagnostics
            .filter(({ source }) => source === DIAGNOSTIC_SOURCE)
            .flatMap((diagnostic) => actionsFor(document, diagnostic))
        : [];
    },
  };
  return vscode.Disposable.from(
    vscode.commands.registerCommand(IGNORE_COMMAND, addToIgnoreList),
    vscode.languages.registerCodeActionsProvider("*", provider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    })
  );
}

function actionsFor(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction[] {
  const pattern = patternFor(diagnostic.message);
  const similar = similarPatternFor(diagnostic.message);
  const short = pattern.length > 60 ? `${pattern.slice(0, 59)}…` : pattern;

  const create = (title: string) => {
    const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
    action.diagnostics = [diagnostic];
    return action;
  };
  const inSettings = (title: string, value: string, target: vscode.ConfigurationTarget) => {
    const action = create(title);
    action.command = { command: IGNORE_COMMAND, title, arguments: [value, target] };
    return action;
  };

  const onThisLine = create(`W3C: Ignore on this line: ${short}`);
  const line = document.lineAt(diagnostic.range.start.line);
  const indent = line.text.slice(0, line.firstNonWhitespaceCharacterIndex);
  const isCss = document.languageId === "css";
  // Two dashes or a comment end inside the message would break the comment.
  const comment = `w3c-ignore-next-line${/--|\*\//.test(pattern) ? "" : ` ${pattern}`}`;
  onThisLine.edit = new vscode.WorkspaceEdit();
  onThisLine.edit.insert(
    document.uri,
    line.range.start,
    `${indent}${isCss ? `/* ${comment} */` : `<!-- ${comment} -->`}${document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n"}`
  );

  const { Workspace, Global } = vscode.ConfigurationTarget;
  const hasWorkspace = Boolean(vscode.workspace.workspaceFolders?.length);
  return [
    onThisLine,
    ...(hasWorkspace ? [inSettings(`W3C: Ignore in this workspace: ${short}`, pattern, Workspace)] : []),
    ...(hasWorkspace && similar
      ? [inSettings("W3C: Ignore all messages like this in this workspace", similar, Workspace)]
      : []),
    inSettings(`W3C: Ignore everywhere: ${short}`, pattern, Global),
  ];
}

async function addToIgnoreList(pattern: string, target: vscode.ConfigurationTarget): Promise<void> {
  const config = vscode.workspace.getConfiguration(SECTION);
  const inspected = config.inspect<string[]>("ignore");
  const current =
    (target === vscode.ConfigurationTarget.Global ? inspected?.globalValue : inspected?.workspaceValue) ?? [];
  if (!current.includes(pattern)) {
    await config.update("ignore", [...current, pattern], target);
  }
}
