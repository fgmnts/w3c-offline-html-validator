export type ContentType = "text/html" | "application/xhtml+xml" | "text/css" | "image/svg+xml";

export interface DocumentTypeSettings {
  languages: string[];
  checkCss: boolean;
  checkSvg: boolean;
}

/** What the checker must read a document as, or undefined when it should not be checked. */
export function contentTypeOf(
  { languageId, fileName }: { languageId: string; fileName: string },
  { languages, checkCss, checkSvg }: DocumentTypeSettings
): ContentType | undefined {
  // Editors open SVG files as XML, or with an extension as their own language.
  if (languageId === "svg" || /\.svg$/i.test(fileName)) {
    return checkSvg ? "image/svg+xml" : undefined;
  }
  if (languageId === "css") {
    return checkCss ? "text/css" : undefined;
  }
  if (languageId !== "html" && !languages.includes(languageId)) {
    return undefined;
  }
  return /\.(xhtml|xht)$/i.test(fileName) ? "application/xhtml+xml" : "text/html";
}

/** The file name patterns to look for when validating a whole workspace. */
export function filePatterns({ checkCss, checkSvg }: DocumentTypeSettings): string[] {
  return ["html", "htm", "xhtml", "xht", ...(checkCss ? ["css"] : []), ...(checkSvg ? ["svg"] : [])];
}
