const TRACKING_PARAMETERS = new Set(["si", "feature", "pp"]);

function normalizeMusicInput(value) {
    let input = String(value || "").trim();

    if (input.startsWith("<") && input.endsWith(">")) {
        input = input.slice(1, -1).trim();
    }

    if (
        !/^[a-z][a-z\d+.-]*:\/\//i.test(input) &&
        /^(?:www\.)?(?:[a-z0-9-]+\.)*(?:youtube\.com|youtu\.be|spotify\.com|spotify\.link|soundcloud\.com)\//i.test(input)
    ) {
        input = `https://${input}`;
    }

    try {
        const url = new URL(input);

        if (url.protocol !== "http:" && url.protocol !== "https:") {
            return input;
        }

        for (const key of [...url.searchParams.keys()]) {
            if (key.toLowerCase().startsWith("utm_") || TRACKING_PARAMETERS.has(key.toLowerCase())) {
                url.searchParams.delete(key);
            }
        }

        return url.toString();
    } catch {
        return input;
    }
}

function isHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

function normalizeMusicText(value) {
    return String(value || "")
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

function normalizeMusicTitle(value) {
    return normalizeMusicText(value)
        .replace(/\b(official|audio|video|music video|lyrics?|visuali[sz]er|topic|hd|4k)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function getMusicArtist(song) {
    const rawArtist = song?.artist || song?.uploader?.name || "";
    const artist = Array.isArray(rawArtist) ? rawArtist.join(", ") : String(rawArtist);
    return artist.replace(/\s+-\s+topic$/i, "").trim();
}

function tokenCoverage(queryTokens, candidateText) {
    if (!queryTokens.length) return 0;

    const candidateTokens = new Set(normalizeMusicText(candidateText).split(/\s+/).filter(Boolean));
    const matched = queryTokens.reduce((total, token) => total + Number(candidateTokens.has(token)), 0);
    return matched / queryTokens.length;
}

function scoreMusicCandidate(query, song) {
    const queryTokens = [...new Set(normalizeMusicText(query).split(/\s+/).filter(Boolean))];
    if (!queryTokens.length) return 0;

    const title = normalizeMusicText(song?.name || "");
    const artist = normalizeMusicText(getMusicArtist(song));
    const combined = `${title} ${artist}`.trim();

    return (
        tokenCoverage(queryTokens, combined) * 0.6 +
        tokenCoverage(queryTokens, title) * 0.25 +
        tokenCoverage(queryTokens, artist) * 0.15
    );
}

function rankMusicCandidates(query, candidates) {
    return (Array.isArray(candidates) ? candidates : [])
        .filter(song => song && typeof song.name === "string")
        .map((song, index) => ({ song, score: scoreMusicCandidate(query, song), index }))
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            const viewDifference = (Number(b.song.views) || 0) - (Number(a.song.views) || 0);
            return viewDifference || a.index - b.index;
        });
}

function hasAmbiguousArtists(rankedCandidates) {
    if (!Array.isArray(rankedCandidates) || rankedCandidates.length < 2) return false;

    const first = rankedCandidates[0];
    const firstTitle = normalizeMusicTitle(first.song.name);
    const firstArtist = normalizeMusicText(getMusicArtist(first.song));

    const sameTitle = rankedCandidates.filter(candidate =>
        normalizeMusicTitle(candidate.song.name) === firstTitle &&
        normalizeMusicText(getMusicArtist(candidate.song)) !== firstArtist
    );

    if (!sameTitle.length) return false;
    return first.score - sameTitle[0].score < 0.18;
}

module.exports = {
    getMusicArtist,
    hasAmbiguousArtists,
    isHttpUrl,
    normalizeMusicInput,
    normalizeMusicText,
    normalizeMusicTitle,
    rankMusicCandidates,
    scoreMusicCandidate
};
