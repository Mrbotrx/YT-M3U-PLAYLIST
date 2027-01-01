import fs from "node:fs/promises";
import path from "node:path";

// ======================================================
// KBC IPTV AUTOMATION V3
// Developer: Kallyan Biswas
// Language: Node.js
// ======================================================

const CONFIG = {

    // MAIN API
    source: "http://rodobite.cc:80/get.php",

    // API credentials: replace with authorized credentials.
    username: "8c0b992b1348",
    password: "f62389aabf",

    type: "m3u_plus",

    // OUTPUT
    output: "KBC/PALYLIST/newxyz.m3u8",

    // DEVELOPER
    developer: "Kallyan Biswas",

    facebook:
        "https://www.facebook.com/kallyan.biswas.28",

    // BRANDING
    logo:
        "https://raw.githubusercontent.com/Mrbotrx/Mrbotrx/refs/heads/main/IPTV_LINKS_LOGO.jpg",

    video:
        "https://github.com/Mrbotrx/Mrbotrx/raw/refs/heads/main/IPTV_LINKS_VIDEO.mp4",

    // CATEGORY FILTER
    categories: [
        "ASIA| SPORTS",
        "ASIA| BANGLA",
        "ASIA| HINDI",
        "ASIA| BANGLADESH",
        "ASIA| 24/7 BANGAL/BANGAL"
    ],

    timeout: 60000
};

// ======================================================
// VALIDATE CONFIG
// ======================================================

function validateConfig() {

    if (
        !CONFIG.username ||
        CONFIG.username === "YOUR_USERNAME" ||
        !CONFIG.password ||
        CONFIG.password === "YOUR_PASSWORD"
    ) {
        throw new Error("API credentials are not configured.");
    }

    if (!CONFIG.source.startsWith("http")) {
        throw new Error("Invalid API source URL.");
    }
}

// ======================================================
// NORMALIZE
// ======================================================

function normalize(value) {

    return String(value || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, " ");
}

// ======================================================
// ATTRIBUTE READER
// ======================================================

function getAttribute(line, name) {

    const regex = new RegExp(
        `(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s]*))`,
        "i"
    );

    const match = line.match(regex);

    return match
        ? (match[1] ?? match[2] ?? match[3] ?? "")
        : "";
}

// ======================================================
// MAIN API URL
// ======================================================

function getSourceURL() {

    const url = new URL(CONFIG.source);

    url.searchParams.set(
        "username",
        CONFIG.username
    );

    url.searchParams.set(
        "password",
        CONFIG.password
    );

    url.searchParams.set(
        "type",
        CONFIG.type
    );

    return url;
}

// ======================================================
// FETCH MAIN API
// ======================================================

async function fetchSource() {

    console.log("Fetching Main API...");

    const response = await fetch(
        getSourceURL(),
        {
            method: "GET",

            headers: {
                "Accept": "application/x-mpegURL, */*"
            },

            redirect: "follow",

            signal: AbortSignal.timeout(
                CONFIG.timeout
            )
        }
    );

    console.log(
        "API HTTP Status:",
        response.status
    );

    if (!response.ok) {

        throw new Error(
            `API HTTP Error: ${response.status}`
        );
    }

    const content = await response.text();

    if (!content.includes("#EXTINF")) {

        throw new Error(
            "Invalid M3U playlist received."
        );
    }

    console.log("Main API Connected Successfully");

    return content;
}

// ======================================================
// PARSE M3U
// ======================================================

function parseM3U(content) {

    const lines = content.split(/\r?\n/);

    const channels = [];

    let current = null;

    for (const raw of lines) {

        const line = raw.trim();

        if (!line) {
            continue;
        }

        if (line.startsWith("#EXTINF:")) {

            if (current && current.url) {
                channels.push(current);
            }

            const commaIndex = line.lastIndexOf(",");

            const name = commaIndex >= 0
                ? line.substring(commaIndex + 1).trim()
                : "";

            current = {

                info: line,

                name,

                group: getAttribute(
                    line,
                    "group-title"
                ),

                logo: getAttribute(
                    line,
                    "tvg-logo"
                ),

                url: ""
            };

            continue;
        }

        if (
            current &&
            !line.startsWith("#")
        ) {

            current.url = line;

            channels.push(current);

            current = null;
        }
    }

    if (current?.url) {
        channels.push(current);
    }

    console.log(
        "Parsed Channels:",
        channels.length
    );

    return channels;
}

// ======================================================
// URL VALIDATION
// ======================================================

function isValidStreamURL(value) {

    try {

        const url = new URL(value);

        return (
            url.protocol === "http:" ||
            url.protocol === "https:"
        );

    } catch {

        return false;
    }
}

// ======================================================
// CATEGORY FILTER + DUPLICATE URL REMOVAL
// ======================================================

function filterChannels(channels) {

    const allowed = new Set(
        CONFIG.categories.map(normalize)
    );

    const seenURLs = new Set();

    const result = [];

    for (const channel of channels) {

        if (!channel.name || !channel.url) {
            continue;
        }

        if (!allowed.has(normalize(channel.group))) {
            continue;
        }

        if (!isValidStreamURL(channel.url)) {
            continue;
        }

        const urlKey = channel.url.trim();

        if (seenURLs.has(urlKey)) {
            continue;
        }

        seenURLs.add(urlKey);

        result.push(channel);
    }

    console.log(
        "Filtered Channels:",
        result.length
    );

    return result;
}

// ======================================================
// DUPLICATE CHANNEL NAME NUMBERING
// ======================================================

function renameDuplicates(channels) {

    const counts = new Map();

    return channels.map(channel => {

        const base = channel.name.trim();

        const key = normalize(base);

        const count =
            (counts.get(key) || 0) + 1;

        counts.set(key, count);

        const finalName = count === 1
            ? base
            : `${base} ${String(count).padStart(2, "0")}`;

        return {
            ...channel,
            finalName
        };
    });
}

// ======================================================
// CHANNEL CATEGORY COUNTS
// ======================================================

function getCategoryCounts(channels) {

    return CONFIG.categories.map(group => {

        const total = channels.filter(
            channel =>
                normalize(channel.group) === normalize(group)
        ).length;

        return {
            group,
            total
        };
    });
}

// ======================================================
// SAFE ATTRIBUTE UPDATE
// ======================================================

function escapeAttribute(value) {

    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/[\r\n]/g, " ");
}

function updateAttribute(line, name, value) {

    const escaped = escapeAttribute(value);

    const regex = new RegExp(
        `((?:^|\\s)${name}=)(?:"[^"]*"|'[^']*'|[^\\s]*)`,
        "i"
    );

    if (regex.test(line)) {

        return line.replace(
            regex,
            (_, prefix) => `${prefix}"${escaped}"`
        );
    }

    const commaIndex = line.indexOf(",");

    if (commaIndex < 0) {
        return line;
    }

    return (
        line.substring(0, commaIndex) +
        ` ${name}="${escaped}"` +
        line.substring(commaIndex)
    );
}

// ======================================================
// HEADER
// ======================================================

function createHeader(channels) {

    const counts = getCategoryCounts(channels);

    const output = [

        "#EXTM3U",

        "# ========================================",

        "# KBC IPTV PLAYLIST",

        "# Developer: Kallyan Biswas",

        `# Facebook: ${CONFIG.facebook}`,

        `# Total Channels: ${channels.length}`,

        "# ========================================"

    ];

    for (const item of counts) {

        output.push(
            `# ${item.group}: ${item.total}`
        );
    }

    output.push(
        "# ========================================"
    );

    output.push(
        `#EXTINF:-1 tvg-id="01" tvg-name="IPTV LINKS" tvg-logo="${CONFIG.logo}" group-title="IPTV LINKS",IPTV LINKS`
    );

    output.push(CONFIG.video);

    return output;
}

// ======================================================
// GENERATE PLAYLIST
// ======================================================

function generatePlaylist(channels) {

    const output = createHeader(channels);

    channels.forEach((channel, index) => {

        const id = String(index + 2).padStart(2, "0");

        let info = channel.info;

        info = updateAttribute(
            info,
            "tvg-id",
            id
        );

        info = updateAttribute(
            info,
            "tvg-name",
            channel.finalName
        );

        info = updateAttribute(
            info,
            "group-title",
            channel.group
        );

        const commaIndex = info.indexOf(",");

        if (commaIndex >= 0) {

            info =
                info.substring(0, commaIndex + 1) +
                channel.finalName;
        }

        output.push(info);

        output.push(channel.url);
    });

    return output.join("\n") + "\n";
}

// ======================================================
// SAVE PLAYLIST
// ======================================================

async function savePlaylist(content) {

    const outputPath = path.resolve(
        process.cwd(),
        CONFIG.output
    );

    await fs.mkdir(
        path.dirname(outputPath),
        {
            recursive: true
        }
    );

    await fs.writeFile(
        outputPath,
        content,
        "utf8"
    );

    const stat = await fs.stat(outputPath);

    if (stat.size === 0) {

        throw new Error(
            "Generated playlist is empty."
        );
    }

    console.log("========================================");

    console.log("OUTPUT CREATED:");

    console.log(outputPath);

    console.log(
        "File Size:",
        stat.size,
        "bytes"
    );

    console.log("========================================");
}

// ======================================================
// MAIN
// ======================================================

async function main() {

    console.log("========================================");

    console.log("KBC IPTV AUTOMATION V3");

    console.log("Developer: Kallyan Biswas");

    console.log("========================================");

    validateConfig();

    // 1. Fetch API
    const source = await fetchSource();

    // 2. Parse
    const parsed = parseM3U(source);

    // 3. Filter
    const filtered = filterChannels(parsed);

    // 4. Rename duplicates
    const renamed = renameDuplicates(filtered);

    // 5. Generate
    const playlist = generatePlaylist(renamed);

    // 6. Save
    await savePlaylist(playlist);

    console.log("BUILD SUCCESSFUL");

    console.log(
        "Total Channels:",
        renamed.length
    );

    console.log(
        "Output:",
        CONFIG.output
    );
}

// ======================================================
// ERROR HANDLER
// ======================================================

main().catch(error => {

    console.error("========================================");

    console.error(
        "BUILD FAILED:",
        error.message
    );

    console.error("========================================");

    process.exitCode = 1;
});
