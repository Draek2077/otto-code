// COMPAT(otto09PromptProjection): added in v0.10.0, review after 2027-06-19.
// Otto 0.9 stored notifications as synthetic prompts and appended a passive
// task reminder to some user messages. Match only its reserved forms. New
// human input matching either is quoted by Paseo's user-message envelope.
const notificationStart = "<otto-system>\n";
const notificationEnd = "\n</otto-system>";
const nudgeStart = "<system-reminder>\nYou have ";
const nudgeEnd =
  " unfinished item(s) on your task list. As you work, keep it current: mark items completed the moment you finish them rather than in a batch at the end.\n</system-reminder>";

export function legacyUserText(text: string): string | null {
  if (text.startsWith(notificationStart) && text.endsWith(notificationEnd)) return null;
  const trimmed = text.trimEnd();
  if (!trimmed.endsWith(nudgeEnd)) return text;
  const start = trimmed.lastIndexOf(nudgeStart);
  if (start < 0) return text;
  const count = trimmed.slice(start + nudgeStart.length, trimmed.length - nudgeEnd.length);
  if (!/^[0-9]+$/.test(count)) return text;
  return trimmed.slice(0, start).trimEnd() || null;
}
