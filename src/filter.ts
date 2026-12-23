import { Issue, Severity, splitLines } from "./vnu";

export interface FilterSettings {
  /** Text to look for in a message, or a regular expression written as `/…/`. */
  ignore: string[];
  ignorePresets: string[];
  severityOverrides: Record<string, string>;
  minimumSeverity: Severity;
}

type Matcher = (message: string) => boolean;

const RANK: Record<Severity, number> = { hint: 0, information: 1, warning: 2, error: 3 };

export const PRESETS: Record<string, RegExp> = {
  // Alpine, Vue, Angular, htmx and Livewire: @click, :class, #slot, *ngIf, (click), [value], x-data, v-if, …
  frameworkAttributes: /^Attribute “(?:[@:#*([]|(?:x|v|ng|hx)-|wire:)[^”]*” not allowed on element/,
  // Partials and includes: whatever is only wrong because the rest of the page is elsewhere.
  fragments:
    /without seeing a doctype first|^Element “head” is missing a required instance of child element “title”|^Consider adding a “lang” attribute|not allowed as child of element “body” in this context/,
};

/**
 * Removes what the settings, the filter file and the comments in the document
 * ignore, and applies severity overrides.
 */
export function applyFilters(
  issues: Issue[],
  text: string,
  settings: FilterSettings,
  filterFile = ""
): { issues: Issue[]; ignored: number; invalidPatterns: string[] } {
  const invalidPatterns: string[] = [];
  const compile = (pattern: string): Matcher => {
    try {
      return toMatcher(pattern);
    } catch {
      invalidPatterns.push(pattern);
      return () => false;
    }
  };

  const ignored: Matcher[] = [
    ...settings.ignore.map(compile),
    ...settings.ignorePresets.flatMap((name) => (PRESETS[name] ? [testWith(PRESETS[name])] : [])),
    ...parseFilterFile(filterFile).map((line) => {
      try {
        // Like the checker's --filterfile: the expression must match the whole message.
        return testWith(new RegExp(`^(?:${line})$`));
      } catch {
        invalidPatterns.push(line);
        return () => false;
      }
    }),
  ];
  const overrides = Object.entries(settings.severityOverrides).map(
    ([pattern, severity]) => [compile(pattern), severity] as const
  );
  const isIgnoredByComment = readComments(text, compile);

  const kept: Issue[] = [];
  for (const issue of issues) {
    if (ignored.some((matches) => matches(issue.message)) || isIgnoredByComment(issue)) {
      continue;
    }
    const override = overrides.find(([matches]) => matches(issue.message))?.[1];
    if (override === "off") {
      continue;
    }
    const severity = override && override in RANK ? (override as Severity) : issue.severity;
    if (RANK[severity] >= RANK[settings.minimumSeverity]) {
      kept.push({ ...issue, severity });
    }
  }
  return { issues: kept, ignored: issues.length - kept.length, invalidPatterns };
}

/** Throws when a `/…/` pattern is not a valid regular expression. */
function toMatcher(pattern: string): Matcher {
  const regex = /^\/(.+)\/([imsu]*)$/s.exec(pattern);
  if (regex) {
    return testWith(new RegExp(regex[1], regex[2]));
  }
  const wanted = simplify(pattern);
  return wanted ? (message) => simplify(message).includes(wanted) : () => false;
}

function testWith(regex: RegExp): Matcher {
  return (message) => regex.test(message);
}

/** So that typing "img" finds “img”. */
function simplify(text: string): string {
  return text.trim().toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
}

function parseFilterFile(content: string): string[] {
  return splitLines(content).filter((line) => line.trim() && !line.startsWith("#"));
}

const COMMENT = /(?:<!--|\/\*)\s*w3c-(ignore-next-line|disable|enable)(?:\s+(.*?))?\s*(?:-->|\*\/)/g;

/**
 * Understands `w3c-ignore-next-line`, `w3c-disable` and `w3c-enable` comments,
 * each optionally followed by a pattern to limit it to certain messages.
 */
function readComments(text: string, compile: (pattern: string) => Matcher): (issue: Issue) => boolean {
  const blocks: { pattern: string; matches: Matcher; from: number; to: number }[] = [];
  if (text.includes("w3c-")) {
    splitLines(text).forEach((line, number) => {
      for (const [, action, pattern = ""] of line.matchAll(COMMENT)) {
        if (action === "enable") {
          blocks
            .filter((block) => block.to === Infinity && (!pattern || block.pattern === pattern))
            .forEach((block) => (block.to = number));
        } else {
          const matches = pattern ? compile(pattern) : () => true;
          const nextLine = action === "ignore-next-line";
          blocks.push({ pattern, matches, from: nextLine ? number + 1 : number, to: nextLine ? number + 1 : Infinity });
        }
      }
    });
  }
  return (issue) =>
    blocks.some(({ matches, from, to }) => issue.startLine >= from && issue.startLine <= to && matches(issue.message));
}

/** The first sentence: enough to recognise a message, and readable in the settings. */
export function patternFor(message: string): string {
  return /^.+?\.(?=\s|$)/s.exec(message)?.[0] ?? message;
}

/** A pattern for the same message about other elements, attributes or values; undefined when it names none. */
export function similarPatternFor(message: string): string | undefined {
  const sentence = patternFor(message);
  if (!/“[^”]*”/.test(sentence)) {
    return undefined;
  }
  const parts = sentence.split(/“[^”]*”/).map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
  return `/^${parts.join("“[^”]*”")}/`;
}
