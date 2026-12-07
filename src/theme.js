/** Every embed colour in vigil comes from here, so a severity means one thing. */
export const TONE = {
  clean: 0x6fe3c4,
  note: 0x5865f2,
  warn: 0xe0a43a,
  alert: 0xc8342a,
  critical: 0x8b1f18,
};

/** Severity -> colour. One lookup, so a finding's colour cannot drift from its weight. */
export function severityTone(severity) {
  if (severity === "critical") return TONE.critical;
  if (severity === "high") return TONE.alert;
  return TONE.warn;
}
