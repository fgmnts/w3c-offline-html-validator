/** What a file's last check left: which text it was about, and when. */
interface Result {
  version: number;
  at: number;
  state: { kind: string };
}

/**
 * Whether a file has nothing better to show than that the server is starting.
 * Checks may run separately in the meantime, and what they found comes first.
 */
export function isWaitingForServer(
  startingSince: number | undefined,
  result: Result | undefined,
  version: number
): boolean {
  if (startingSince === undefined) {
    return false;
  }
  return !result || result.state.kind === "running" || (result.version !== version && result.at < startingSince);
}
