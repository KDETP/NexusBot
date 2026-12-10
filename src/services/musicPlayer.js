const { DisTube } = require("distube");
const { SpotifyPlugin } = require("@distube/spotify");
const { NexusYtDlpPlugin } = require("./nexusYtDlpPlugin");
const { describeMusicError, sanitizeMusicError } = require("./musicErrors");
const { getMusicArtist } = require("./musicSearch");

const ffmpegDiagnostics = new Map();

// Allow the bot's existing FFmpeg install to take priority, then use the
// bundled binary so a separate system-wide installation is not required.
const ffmpegPath = process.env.FFMPEG_PATH || require("ffmpeg-static");

if (ffmpegPath) {
    process.env.FFMPEG_PATH = ffmpegPath;
}

function buildSpotifyOptions() {
    const clientId = process.env.SPOTIFY_CLIENT_ID;
    const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
        return {};
    }

    return {
        api: {
            clientId,
            clientSecret,
            topTracksCountry: process.env.SPOTIFY_MARKET || "FR"
        }
    };
}

async function sendToQueue(queue, content) {
    const channel = queue?.textChannel || queue?.metadata?.channel;

    if (!channel?.isTextBased?.()) {
        return;
    }

    try {
        await channel.send(content);
    } catch (error) {
        console.error("Impossible d'envoyer le message du lecteur :", error.message);
    }
}

function rememberFfmpegDiagnostic(message) {
    const line = String(message || "");
    const queueId = /^\[([^\]]+)\]/.exec(line)?.[1];

    if (!queueId || !/(\[ffmpeg\] log:|\[process\] error:)/i.test(line)) return;

    const diagnostics = ffmpegDiagnostics.get(queueId) || [];
    diagnostics.push(sanitizeMusicError(line));
    ffmpegDiagnostics.set(queueId, diagnostics.slice(-12));
}

function formatArtistCredit(song) {
    const artist = getMusicArtist(song);
    return artist ? ` — ${artist}` : "";
}

function createMusicPlayer(client) {
    const ytDlp = new NexusYtDlpPlugin();

    const distube = new DisTube(client, {
        emitNewSongOnly: true,
        ...(ffmpegPath ? { ffmpeg: { path: ffmpegPath } } : {}),
        plugins: [
            new SpotifyPlugin(buildSpotifyOptions()),
            // This resolves titles and public URLs from the supported services,
            // and is also Spotify's streaming fallback.
            ytDlp
        ]
    });

    distube.searchMusicCandidates = (query, options) => ytDlp.getSearchCandidates(query, options);
    distube.rememberMusicCandidates = (song, candidates) => ytDlp.rememberMusicCandidates(song, candidates);

    distube
        .on("ffmpegDebug", rememberFfmpegDiagnostic)
        .on("playSong", (queue, song) =>
            sendToQueue(
                queue,
                `▶️ Lecture : **${song.name}**${formatArtistCredit(song)} — demandée par ${song.user}`
            )
        )
        .on("addSong", (queue, song) =>
            sendToQueue(
                queue,
                `➕ Ajouté à la file : **${song.name}**${formatArtistCredit(song)} — demandé par ${song.user}`
            )
        )
        .on("addList", (queue, playlist) =>
            sendToQueue(
                queue,
                `➕ Playlist ajoutée : **${playlist.name}** (${playlist.songs.length} morceaux).`
            )
        )
        .on("error", (error, queue, song) => {
            const diagnostics = ffmpegDiagnostics.get(queue?.id) || [];
            const safeDetails = diagnostics.filter(line => /403|forbidden|error|failed/i.test(line));

            console.error("Erreur du lecteur audio :", {
                code: error?.errorCode || error?.name || "erreur inconnue",
                source: error?.source || error?.plugin?.constructor?.name || "inconnue",
                message: sanitizeMusicError(error),
                ffmpeg: safeDetails.slice(-4)
            });
            ffmpegDiagnostics.delete(queue?.id);

            return sendToQueue(queue, describeMusicError(error, song, diagnostics));
        })
        .on("deleteQueue", queue => ffmpegDiagnostics.delete(queue?.id));

    return distube;
}

module.exports = { createMusicPlayer };
