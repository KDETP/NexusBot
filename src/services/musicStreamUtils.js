const FFMPEG_HEADER_NAMES = new Map([
    ["accept", "Accept"],
    ["accept-language", "Accept-Language"],
    ["origin", "Origin"],
    ["referer", "Referer"],
    ["user-agent", "User-Agent"]
]);

function formatFfmpegHeaders(headers) {
    if (!headers || typeof headers !== "object" || Array.isArray(headers)) return "";

    const lines = [];

    for (const [name, value] of Object.entries(headers)) {
        const displayName = FFMPEG_HEADER_NAMES.get(name.toLowerCase());

        if (
            !displayName ||
            typeof value !== "string" ||
            !value.trim() ||
            /[\r\n]/.test(value) ||
            value.length > 2048
        ) {
            continue;
        }

        lines.push(`${displayName}: ${value.trim()}`);
    }

    return lines.length ? `${lines.join("\r\n")}\r\n` : "";
}

function applyFfmpegHeaders(queue, headers) {
    const inputArgs = queue?.ffmpegArgs?.input;
    if (!inputArgs || typeof inputArgs !== "object") return false;

    const formattedHeaders = formatFfmpegHeaders(headers);

    if (formattedHeaders) {
        inputArgs.headers = formattedHeaders;
    } else {
        delete inputArgs.headers;
    }

    return true;
}

module.exports = { applyFfmpegHeaders, formatFfmpegHeaders };
