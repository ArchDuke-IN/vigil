/**
 * Gather the state the gateway does not push. Each source is fetched
 * independently: a bot missing Manage Webhooks should lose the webhook
 * check, not the whole posture. `skipped` records what could not be read
 * so the report can say "not checked" instead of implying "clean".
 */

async function settle(promise, label, skipped) {
  try {
    return await promise;
  } catch (err) {
    skipped.push(`${label} (${err.code ?? err.message ?? "error"})`);
    return null;
  }
}

export async function fetchSurface(guild) {
  const skipped = [];

  // Guild settings are local state, never a network call.
  const settings = {
    mfaLevel: guild.mfaLevel ?? 0,
    verificationLevel: guild.verificationLevel ?? 0,
    explicitContentFilter: guild.explicitContentFilter ?? 0,
    vanityCode: guild.vanityURLCode ?? null,
  };

  const [webhooks, integrations, invites] = await Promise.all([
    settle(guild.fetchWebhooks(), "webhooks", skipped),
    settle(guild.fetchIntegrations(), "integrations", skipped),
    settle(guild.invites.fetch(), "invites", skipped),
  ]);

  return {
    webhooks: webhooks ? [...webhooks.values()] : [],
    integrations: integrations ? [...integrations.values()] : [],
    invites: invites ? [...invites.values()] : [],
    settings,
    skipped,
  };
}
