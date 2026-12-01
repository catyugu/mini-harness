// Heuristic accident prevention, not a parser or a security boundary.
const rules: readonly [RegExp, string][] = [
  [/\brm\s+[^;\n|&]*-{1,2}(?:[a-z]*r[a-z]*|recursive)\b/i, 'recursive removal'],
  [/\b(?:rmdir|rd|del|erase)\s+[^;\n|&]*\/s\b/i, 'recursive removal'],
  [/\b(?:remove-item|ri)\s+[^;\n|&]*-recurse\b/i, 'recursive removal'],
  [/\bgit\s+reset\s+[^;\n|&]*--hard\b/i, 'hard reset'],
  [/\bgit\s+clean\s+[^;\n|&]*(?:-[a-z]*f[a-z]*|--force)\b/i, 'forced clean'],
  [/\bgit\s+push\s+[^;\n|&]*(?:-[a-z]*f[a-z]*|--force(?:-with-lease)?)\b/i, 'forced push'],
  [/\b(?:mkfs(?:\.[a-z0-9]+)?|diskpart|shutdown|reboot|poweroff)\b/i, 'system or disk operation'],
  [/\bformat(?:\.com)?\s+[a-z]:/i, 'disk format'],
];

export function dangerousCommand(command: string) {
  return rules.find(([pattern]) => pattern.test(command))?.[1];
}
