const test = require("node:test");
const assert = require("node:assert/strict");
const {
    hasAmbiguousArtists,
    isHttpUrl,
    normalizeMusicInput,
    normalizeMusicText,
    rankMusicCandidates
} = require("../../src/services/musicSearch");
const { applyFfmpegHeaders, formatFfmpegHeaders } = require("../../src/services/musicStreamUtils");
const { describeMusicError, sanitizeMusicError } = require("../../src/services/musicErrors");
const loopCommand = require("../../src/commands/loop");
const playCommand = require("../../src/commands/play");
process.env.YTDLP_DISABLE_DOWNLOAD = "1";
const {
    getInputOptions,
    shouldRejectUnavailableProbe,
    toSong
} = require("../../src/services/nexusYtDlpPlugin");

function song(name, artist, views = 0) {
    return { name, artist, uploader: { name }, views };
}

test("normalizes pasted music links without dropping playlist or track identifiers", () => {
    assert.equal(
        normalizeMusicInput("<https://youtu.be/abc123?list=PL42&si=tracking#t=12>"),
        "https://youtu.be/abc123?list=PL42#t=12"
    );
    assert.equal(
        normalizeMusicInput("www.open.spotify.com/track/abc123?si=tracking"),
        "https://www.open.spotify.com/track/abc123"
    );
});

test("leaves search text readable and recognizes only HTTP(S) links", () => {
    assert.equal(normalizeMusicInput("  Beyoncé — Halo  "), "Beyoncé — Halo");
    assert.equal(normalizeMusicText("Beyoncé — Halo!"), "beyonce halo");
    assert.equal(isHttpUrl("https://example.com/song"), true);
    assert.equal(isHttpUrl("javascript:alert(1)"), false);
});

test("ranks the requested artist ahead of another upload with the same title", () => {
    const beyonce = song("Halo", "Beyoncé");
    const cover = song("Halo", "Rihanna");
    const ranked = rankMusicCandidates("Halo Beyoncé", [cover, beyonce]);

    assert.equal(ranked[0].song, beyonce);
    assert.equal(hasAmbiguousArtists(ranked), false);
});

test("asks for a choice when identical titles have equally relevant artists", () => {
    const ranked = rankMusicCandidates("Halo", [song("Halo", "Rihanna"), song("Halo", "Beyoncé")]);
    assert.equal(hasAmbiguousArtists(ranked), true);
});

test("recognizes duplicate titles with upload labels as the same song", () => {
    const ranked = rankMusicCandidates("Halo", [
        song("Halo (Official Video)", "Rihanna"),
        song("Halo - Lyrics", "Beyoncé")
    ]);
    assert.equal(hasAmbiguousArtists(ranked), true);
});

test("prevents a shared youtu.be watch link from expanding its playlist", () => {
    assert.deepEqual(
        getInputOptions("https://youtu.be/abc123?list=PL42"),
        ["--playlist-end", "50", "--no-playlist"]
    );
});

test("lets FFmpeg make the final decision when the Node stream probe gets HTTP 403", () => {
    assert.equal(shouldRejectUnavailableProbe(403), false);
    assert.equal(shouldRejectUnavailableProbe(206), false);
    assert.equal(shouldRejectUnavailableProbe(404), true);
});

test("keeps music title and artist metadata from yt-dlp", () => {
    const result = toSong({}, {
        webpage_url: "https://youtube.com/watch?v=abc123",
        track: "Halo",
        artist: "Beyoncé",
        uploader: "Beyoncé - Topic",
        duration: 215
    }, {});

    assert.equal(result.name, "Halo");
    assert.equal(result.artist, "Beyoncé");
    assert.equal(result.duration, 215);
});

test("passes only safe HTTP headers to FFmpeg and rejects header injection", () => {
    const formatted = formatFfmpegHeaders({
        "user-agent": "NexusBot test",
        Referer: "https://music.example/",
        Cookie: "session=secret",
        Origin: "https://music.example",
        "X-Injected": "ok\r\nAuthorization: secret"
    });

    assert.equal(
        formatted,
        "User-Agent: NexusBot test\r\nReferer: https://music.example/\r\nOrigin: https://music.example\r\n"
    );
    assert.equal(formatted.includes("session=secret"), false);
    assert.equal(formatted.includes("Authorization"), false);
});

test("sets and clears per-queue FFmpeg input headers", () => {
    const queue = { ffmpegArgs: { input: {} } };

    assert.equal(applyFfmpegHeaders(queue, { Referer: "https://music.example/" }), true);
    assert.equal(queue.ffmpegArgs.input.headers, "Referer: https://music.example/\r\n");
    assert.equal(applyFfmpegHeaders(queue, {}), true);
    assert.equal(Object.hasOwn(queue.ffmpegArgs.input, "headers"), false);
});

test("reports HTTP 403 clearly and redacts signed stream URLs", () => {
    assert.match(describeMusicError(new Error("HTTP 403 Forbidden")), /HTTP 403/);
    assert.equal(
        sanitizeMusicError(new Error("Failed https://cdn.example/audio?token=private")),
        "Failed [URL]"
    );
});

test("nloop toggles queue repeat only from the bot's voice channel", async () => {
    const queue = {
        songs: [song("Halo", "Beyoncé")],
        voiceChannel: { id: "voice-1" },
        repeatMode: 0,
        setRepeatMode(mode) { this.repeatMode = mode; }
    };
    const replies = [];
    const message = {
        guildId: "guild-1",
        member: { voice: { channel: { id: "voice-1" } } },
        client: { music: { getQueue: () => queue } },
        reply: async content => replies.push(content)
    };

    await loopCommand.execute(message, []);
    assert.equal(queue.repeatMode, 2);
    assert.match(replies[0], /file activée/);

    await loopCommand.execute(message, ["off"]);
    assert.equal(queue.repeatMode, 0);
    assert.match(replies[1], /désactivée/);
});

test("nplay gives usage help when its query is empty", async () => {
    let response;
    await playCommand.execute({ reply: async content => { response = content; } }, []);
    assert.match(response, /nplay/);
});

test("nplay suggestions show the artist on each select option", () => {
    const ranked = rankMusicCandidates("Halo", [song("Halo", "Rihanna"), song("Halo", "Beyoncé")]);
    const { row } = playCommand.createChoiceRow("message-1", ranked);
    const serialized = row.toJSON();
    const options = serialized.components[0].options;

    assert.equal(options.length, 2);
    assert.match(options[0].description, /Rihanna/);
    assert.match(options[1].description, /Beyoncé/);
});
