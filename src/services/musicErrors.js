function sanitizeMusicError(error) {
    return String(error?.message || error || "Erreur inconnue")
        .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL]")
        .replace(/\s+/g, " ")
        .slice(0, 500);
}

function describeMusicError(error, song, diagnostics = []) {
    const detail = `${error?.errorCode || ""} ${error?.message || error || ""} ${diagnostics.join(" ")}`.toLowerCase();
    const trackName = song?.name ? ` (**${song.name}**)` : "";

    if (error?.errorCode === "MUSIC_QUEUE_CHANNEL") {
        return "❌ Une file musicale est déjà active dans un autre salon vocal.";
    }

    if (/\b403\b|forbidden/.test(detail)) {
        return `❌ La source a refusé le flux audio${trackName} (HTTP 403). La lecture peut être bloquée pour ce titre ou cette adresse réseau; essaie un autre lien public ou précise l'artiste.`;
    }

    if (/\b429\b|rate limit|too many requests/.test(detail)) {
        return `❌ La source limite temporairement les demandes${trackName}. Attends un peu avant de réessayer.`;
    }

    if (detail.includes("private") || detail.includes("unavailable") || detail.includes("members-only")) {
        return `❌ Ce contenu${trackName} est privé, supprimé ou indisponible dans la région du bot. Essaie une autre version publique.`;
    }

    if (detail.includes("sign in") || detail.includes("confirm you're not a bot")) {
        return `❌ La source demande une connexion ou refuse les accès automatisés${trackName}. Essaie un lien public pris en charge.`;
    }

    if (detail.includes("dépassé le délai") || detail.includes("timed out") || detail.includes("timeout")) {
        return `❌ La recherche ou l'ouverture du flux a dépassé le délai${trackName}. Réessaie, ou colle directement un lien public.`;
    }

    if (detail.includes("ffmpeg") || detail.includes("error opening input") || detail.includes("invalid data")) {
        return `❌ Le titre a été trouvé, mais le lecteur n'a pas réussi à ouvrir son flux${trackName}. Essaie une autre version publique.`;
    }

    return `❌ Impossible de récupérer un flux audio pour ce morceau${trackName}. Essaie un autre lien ou précise le titre et l'artiste.`;
}

module.exports = { describeMusicError, sanitizeMusicError };
