import { inspectGuild, score } from "./analyze.js";
import { severityTone, TONE } from "./theme.js";

function grade(n) {
  if (n >= 90) return { word: "sealed", tone: TONE.clean };
  if (n >= 75) return { word: "guarded", tone: TONE.clean };
  if (n >= 55) return { word: "exposed", tone: TONE.warn };
  if (n >= 30) return { word: "compromisable", tone: TONE.alert };
  return { word: "one stolen token from gone", tone: TONE.critical };
}

const bar = (n) => {
  const filled = Math.round(n / 10);
  return "\u2588".repeat(filled) + "\u2591".repeat(10 - filled);
};

const SEV_ICON = { critical: "\u2716", high: "\u25B2", medium: "\u25CF", low: "\u00B7" };

/** The one embed the whole bot reports through. */
export function postureEmbed(guild, posture) {
  const n = score(posture);
  const g = grade(n);
  const top = posture.findings.slice(0, 5);

  const fields = top.map((f) => ({
    name: `${SEV_ICON[f.severity] ?? "\u00B7"} ${f.title}`,
    value: f.detail,
    inline: false,
  }));

  if (top.length === 0) {
    fields.push({ name: "no findings", value: "Nothing widened the blast radius tonight.", inline: false });
  }

  // A check that could not run must say so. Silence reads as "clean".
  if (!posture.stats.surfaceChecks) {
    fields.push({
      name: "not checked",
      value: "webhooks, integrations and invites were not read; this score covers permissions only.",
      inline: false,
    });
  } else if (posture.stats.skipped?.length) {
    fields.push({
      name: "not checked",
      value: posture.stats.skipped.join(", "),
      inline: false,
    });
  }

  return {
    color: g.tone,
    title: `posture ${n}/100 \u2014 ${g.word}`,
    description: `\`${bar(n)}\`\n\n${guild.name} \u00B7 ${posture.stats.roles} roles \u00B7 ${posture.stats.members} members \u00B7 ${posture.stats.bots} bots`,
    fields,
    footer: { text: "deductions trace to named findings \u2014 no score without a reason" },
    timestamp: new Date().toISOString(),
  };
}

/** One embed per finding class, used by /vigil audit. */
export function findingEmbeds(posture) {
  return posture.findings.slice(0, 8).map((f) => ({
    color: severityTone(f.severity),
    title: f.title,
    description: f.detail,
    footer: { text: `${f.code} \u00B7 weight ${f.weight}` },
  }));
}

/** A one-line report usable from a webhook: no embeds, no formatting games. */
export function plainLine(guild, posture) {
  const n = score(posture);
  const worst = posture.findings[0];
  return `[vigil] ${guild.name}: ${n}/100 ${grade(n).word}${
    worst ? ` \u2014 ${worst.title}` : ""
  }`;
}

/** audit log entry -> channel message content. */
export function auditLine(entry) {
  const actor = entry.executor ? `${entry.executor.tag} (${entry.executor.id})` : "unknown";
  const target = entry.target ? `${entry.target.name ?? entry.target.id ?? entry.target}` : "\u2014";
  return `\`${new Date(entry.createdTimestamp).toISOString()}\` **${entry.action}** by ${actor} \u2192 ${target}`;
}
