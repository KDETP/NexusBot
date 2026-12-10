const {
    ActionRowBuilder,
    ComponentType,
    MessageFlags,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder
} = require("discord.js");
const {
    getMusicArtist,
    hasAmbiguousArtists,
    isHttpUrl,
    normalizeMusicInput,
    rankMusicCandidates
} = require("../services/musicSearch");
const { describeMusicError, sanitizeMusicError } = require("../services/musicErrors");

function isSpotifyUrl(query) {
    try {
        const url = new URL(query);
        return /(^|\.)spotify\.com$/i.test(url.hostname) || url.hostname.toLowerCase() === "spotify.link";
    } catch {
        return false;
    }
}

function isSpotifyTrackUrl(query) {
    try {
        const url = new URL(query);
        return /(^|\.)spotify\.com$/i.test(url.hostname) && /\/track\/[^/]+/i.test(url.pathname);
    } catch {
        return false;
    }
}

async function getSpotifyFallbackSearch(query) {
    const response = await fetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(query)}`,
        { signal: AbortSignal.timeout(8000) }
    );

    if (!response.ok) return null;

    const data = await response.json();
    const title = typeof data.title === "string" ? data.title.trim() : "";
    const artist = typeof data.author_name === "string" ? data.author_name.trim() : "";

    if (!title) return null;
    return [artist, title].filter(Boolean).join(" - ");
}

function getQueueConflict(player, guildId, voiceChannelId) {
    const queue = player?.getQueue?.(guildId);
    return queue?.voiceChannel && queue.voiceChannel.id !== voiceChannelId;
}

async function enqueueSong(player, message, voiceChannel, song, playOptions, candidates = []) {
    if (getQueueConflict(player, message.guildId, voiceChannel.id)) {
        const error = new Error("Une lecture est déjà en cours dans un autre salon vocal.");
        error.errorCode = "MUSIC_QUEUE_CHANNEL";
        throw error;
    }

    if (candidates.length && typeof player.rememberMusicCandidates === "function") {
        player.rememberMusicCandidates(song, candidates);
    }

    return player.play(voiceChannel, song, playOptions);
}

function createChoiceRow(messageId, rankedCandidates) {
    const customId = `nplay:choose:${messageId}`;
    const songs = rankedCandidates.slice(0, 5).map(candidate => candidate.song);
    const menu = new StringSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder("Choisis le bon titre et le bon artiste")
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(songs.map((song, index) => {
            const artist = getMusicArtist(song) || "Artiste inconnu";
            const duration = song.formattedDuration || (song.isLive ? "Live" : "durée inconnue");
            return new StringSelectMenuOptionBuilder()
                .setLabel(String(song.name || "Sans titre").slice(0, 100))
                .setDescription(`${artist} • ${duration}`.slice(0, 100))
                .setValue(String(index));
        }));

    return {
        customId,
        songs,
        row: new ActionRowBuilder().addComponents(menu)
    };
}

async function promptForArtist(message, player, voiceChannel, playOptions, rankedCandidates) {
    const { customId, songs, row } = createChoiceRow(message.id, rankedCandidates);
    const prompt = await message.reply({
        content: "Plusieurs versions publiques correspondent. Choisis l’artiste voulu :",
        components: [row]
    });
    const collector = prompt.createMessageComponentCollector({
        componentType: ComponentType.StringSelect,
        time: 30000,
        filter: interaction => interaction.customId === customId
    });

    collector.on("collect", interaction => {
        void (async () => {
            if (interaction.user.id !== message.author.id) {
                await interaction.reply({
                    content: "Seule la personne ayant lancé la recherche peut choisir une version.",
                    flags: MessageFlags.Ephemeral
                });
                return;
            }

            const selectedSong = songs[Number(interaction.values?.[0])];
            if (!selectedSong) {
                await interaction.reply({
                    content: "Cette version n'est plus disponible. Relance la recherche.",
                    flags: MessageFlags.Ephemeral
                });
                return;
            }

            await interaction.deferUpdate();
            collector.stop("selected");

            try {
                await enqueueSong(player, message, voiceChannel, selectedSong, playOptions, [selectedSong]);
                await prompt.edit({
                    content: `✅ Version choisie : **${selectedSong.name}** — ${getMusicArtist(selectedSong) || "artiste inconnu"}.`,
                    components: []
                });
            } catch (error) {
                console.error(
                    "Impossible d'ajouter la version choisie :",
                    error?.errorCode || error?.name || "erreur inconnue",
                    sanitizeMusicError(error)
                );
                await prompt.edit({ content: describeMusicError(error, selectedSong), components: [] });
            }
        })().catch(error => {
            console.error("Erreur du choix musical :", sanitizeMusicError(error));
        });
    });

    collector.on("end", (_collected, reason) => {
        if (reason !== "selected") {
            void prompt.edit({
                content: "La recherche a expiré. Relance `nplay` pour afficher les choix à nouveau.",
                components: []
            }).catch(() => {});
        }
    });

    return prompt;
}

module.exports = {
    // With the existing `n` prefix, this is invoked as `nplay <titre ou lien>`.
    name: "play",
    createChoiceRow,

    async execute(message, args) {
        const query = normalizeMusicInput(args.join(" "));

        if (!query) {
            return message.reply(
                "🎵 Utilisation : `nplay <titre artiste ou lien public pris en charge>`"
            );
        }

        const voiceChannel = message.member?.voice?.channel;

        if (!voiceChannel) {
            return message.reply("🔊 Rejoins d'abord un salon vocal.");
        }

        const botMember = message.guild?.members?.me;
        const permissions = voiceChannel.permissionsFor(botMember);

        if (
            !permissions?.has(PermissionFlagsBits.Connect) ||
            !permissions.has(PermissionFlagsBits.Speak)
        ) {
            return message.reply(
                "❌ Je dois avoir les permissions **Se connecter** et **Parler** dans ce salon vocal."
            );
        }

        const player = message.client.music;

        if (!player) {
            return message.reply(
                "❌ Le lecteur n'est pas encore prêt. Réessaie dans quelques secondes."
            );
        }

        if (getQueueConflict(player, message.guildId, voiceChannel.id)) {
            return message.reply(
                "❌ Une lecture est déjà en cours dans un autre salon vocal."
            );
        }

        const playOptions = {
            member: message.member,
            textChannel: message.channel,
            metadata: { channel: message.channel }
        };

        if (!isHttpUrl(query)) {
            try {
                if (typeof player.searchMusicCandidates !== "function") {
                    throw new Error("La recherche musicale n'est pas prête.");
                }

                const rankedCandidates = await player.searchMusicCandidates(query, playOptions);

                if (!rankedCandidates.length) {
                    return message.reply("❌ Aucun résultat public trouvé. Essaie `nplay titre - artiste` ou colle un lien direct.");
                }

                if (hasAmbiguousArtists(rankedCandidates)) {
                    return promptForArtist(message, player, voiceChannel, playOptions, rankedCandidates);
                }

                const selected = rankedCandidates[0].song;
                const compatible = rankedCandidates
                    .map(candidate => candidate.song)
                    .filter(song =>
                        song.name === selected.name &&
                        getMusicArtist(song).toLowerCase() === getMusicArtist(selected).toLowerCase()
                    );
                await enqueueSong(player, message, voiceChannel, selected, playOptions, compatible);
            } catch (error) {
                console.error(
                    "Impossible d'ajouter le morceau :",
                    error?.errorCode || error?.name || "erreur inconnue",
                    sanitizeMusicError(error)
                );
                return message.reply(describeMusicError(error));
            }

            return;
        }

        try {
            await player.play(voiceChannel, query, playOptions);
        } catch (error) {
            // Spotify provides track metadata, not audio. If its extractor is
            // unavailable, search the public title and artist on the player source.
            if (isSpotifyUrl(query) && isSpotifyTrackUrl(query)) {
                try {
                    const fallbackQuery = await getSpotifyFallbackSearch(query);

                    if (fallbackQuery) {
                        await player.play(voiceChannel, fallbackQuery, playOptions);
                        await message.reply(
                            `ℹ️ Le lien Spotify ne répondait pas; j'ai recherché **${fallbackQuery}** sur une source publique.`
                        );
                        return;
                    }
                } catch (fallbackError) {
                    console.error(
                        "Échec de la solution de repli Spotify :",
                        fallbackError?.name || "erreur inconnue",
                        sanitizeMusicError(fallbackError)
                    );
                }
            }

            console.error(
                "Impossible d'ajouter le morceau :",
                error?.errorCode || error?.name || "erreur inconnue",
                sanitizeMusicError(error)
            );
            await message.reply(describeMusicError(error));
        }
    }
};
