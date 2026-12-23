/** Severity names match the `severityOverrides` and `minimumSeverity` settings. */
export type Severity = "error" | "warning" | "information" | "hint";

/** A problem in a document. Positions are zero-based and the end is exclusive. */
export interface Issue {
  severity: Severity;
  message: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

interface VnuMessage {
  type: "error" | "info" | "non-document-error";
  subType?: string;
  message?: string;
  firstLine?: number;
  firstColumn?: number;
  lastLine?: number;
  lastColumn?: number;
}

export interface Report {
  issues: Issue[];
  /** The parser gave up, so problems further down are missing. */
  incomplete: boolean;
}

/** Remarks about how the checker works, not about the document. */
const CHATTER = /^(Using the (preset|schema) for|The Content-Type was) /;

export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/** Turns the checker's JSON output for `text` into issues. */
export function parseReport(output: string, text: string): Report {
  let messages: VnuMessage[];
  try {
    messages = JSON.parse(output).messages;
  } catch {
    throw new Error(`Unexpected output from the validator: ${output.slice(0, 200) || "(empty)"}`);
  }
  if (!Array.isArray(messages)) {
    throw new Error("Unexpected output from the validator: no messages");
  }
  const lines = splitLines(text);
  const issues: Issue[] = [];
  let incomplete = false;
  for (const message of messages) {
    if (CHATTER.test(message.message ?? "")) {
      continue;
    }
    if (message.type === "non-document-error") {
      throw new Error(message.message ?? "The validator failed");
    }
    if (message.subType === "fatal") {
      incomplete = true;
    }
    issues.push({
      severity: severityOf(message),
      message: message.message ?? "Unknown validation issue",
      ...rangeOf(message, lines),
    });
  }
  return { issues, incomplete };
}

function severityOf(message: VnuMessage): Severity {
  if (message.type === "error") {
    return "error";
  }
  return message.subType === "warning" ? "warning" : "information";
}

function rangeOf(message: VnuMessage, lines: string[]) {
  // The checker counts from one, and leaves out what equals the end position.
  const lastLine = message.lastLine ?? message.firstLine ?? 1;
  const lastColumn = message.lastColumn ?? message.firstColumn ?? 1;
  const endLine = clamp(lastLine - 1, lines.length - 1);
  const endColumn = clamp(lastColumn, lines[endLine].length);
  let startLine = clamp((message.firstLine ?? lastLine) - 1, endLine);
  let startColumn = Math.max(0, (message.firstColumn ?? lastColumn) - 1);

  // Ranges often begin with the whitespace before a tag, or even at the end of the line above.
  while (startLine < endLine || startColumn < endColumn) {
    if (startColumn >= lines[startLine].length) {
      if (startLine === endLine) {
        break;
      }
      startLine++;
      startColumn = 0;
    } else if (/\s/.test(lines[startLine][startColumn])) {
      startColumn++;
    } else {
      break;
    }
  }
  if (startLine === endLine && startColumn >= endColumn) {
    startColumn = Math.max(0, endColumn - 1);
  }
  return { startLine, startColumn, endLine, endColumn };
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(0, value), max);
}
