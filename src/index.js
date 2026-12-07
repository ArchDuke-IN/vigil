import "dotenv/config";
import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
} from "discord.js";
import { commands, handleVigil, onAuditEntry, onCanaryWrite } from "./commands.js";
import { createStore } from "./store.js";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("vigil: DISCORD_TOKEN is not set. Copy .env.example to .env.");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message],
});

client.vigilWatched = new Set();
client.vigilStore = createStore(process.env.VIGIL_STATE_DIR
  ? `${process.env.VIGIL_STATE_DIR}/state.json`
  : ".vigil/state.json");

client.once(Events.ClientReady, (c) => {
  console.log(`vigil online as ${c.user.tag} \u2014 ${c.guilds.cache.size} guild(s)`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "vigil") return;
  try {
    await handleVigil(interaction);
  } catch (err) {
    console.error("vigil: command failed", err);
    const payload = { content: `vigil: ${err.message ?? "command failed"}`, ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => null);
    else await interaction.reply(payload).catch(() => null);
  }
});

client.on(Events.GuildAuditLogEntryCreate, (entry) => {
  onAuditEntry(entry, client).catch((err) => console.error("vigil: audit mirror failed", err));
});

client.on(Events.MessageCreate, (message) => {
  if (!message.guild || message.author?.id === client.user.id && !message.webhookId) return;
  onCanaryWrite(message).catch((err) => console.error("vigil: canary handler failed", err));
});

if (process.argv.includes("--register")) {
  const clientId = process.env.CLIENT_ID;
  if (!clientId) {
    console.error("vigil: CLIENT_ID is not set. Copy it from the Developer Portal (OAuth2).");
    process.exit(1);
  }
  const rest = new REST({ version: "10" }).setToken(token);
  await rest.put(Routes.applicationCommands(clientId), {
    body: commands.map((c) => c.toJSON()),
  });
  console.log(`vigil: registered ${commands.length} command(s)`);
  process.exitCode = 0;
} else {
  client.login(token);
}
