module.exports = {
    // With the existing `n` prefix, this is invoked as `nloop [queue|song|off]`.
    name: "loop",

    async execute(message, args) {
        const voiceChannel = message.member?.voice?.channel;

        if (!voiceChannel) {
            return message.reply("🔊 Rejoins le salon vocal où la musique est en cours pour utiliser `nloop`.");
        }

        const queue = message.client.music?.getQueue(message.guildId);

        if (!queue?.songs?.length) {
            return message.reply("ℹ️ Il n'y a aucune musique en cours à répéter.");
        }

        if (queue.voiceChannel?.id !== voiceChannel.id) {
            return message.reply("❌ Tu dois être dans le même salon vocal que le bot pour changer la répétition.");
        }

        const requestedMode = args[0]?.toLowerCase();
        const modes = new Map([
            ["off", 0],
            ["0", 0],
            ["song", 1],
            ["1", 1],
            ["queue", 2],
            ["2", 2]
        ]);

        if (requestedMode && !modes.has(requestedMode)) {
            return message.reply("🎵 Utilisation : `nloop [queue|song|off]`. Sans option, la répétition de la file est activée ou désactivée.");
        }

        const nextMode = requestedMode
            ? modes.get(requestedMode)
            : queue.repeatMode === 2 ? 0 : 2;

        queue.setRepeatMode(nextMode);

        const labels = ["désactivée", "du morceau activée", "de la file activée"];
        return message.reply(`🔁 Répétition ${labels[nextMode]}.`);
    }
};
