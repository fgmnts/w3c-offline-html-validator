export type ContentType = "text/html" | "application/xhtml+xml";

/** How the checker must read a file. */
export function contentTypeOf(fileName: string): ContentType {
  return /\.(xhtml|xht)$/i.test(fileName) ? "application/xhtml+xml" : "text/html";
}
