import fs from "node:fs/promises";
import path from "node:path";

// =====================================================
// KBC IPTV AUTOMATION
// Developer: Kallyan Biswas
// Language: Node.js
// =====================================================

const CONFIG = {

    // MAIN API
    source: "http://rodobite.cc:80/get.php",

    // Replace with your API credentials.
    username: "8c0b992b1348",
    password: "f62389aabf",

    type: "m3u_plus",

    // OUTPUT
    output: "KBC/PALYLIST/newxyz.m3u8",

    // BRANDING
    developer: "Kallyan Biswas",

    facebook:
        "https://www.facebook.com/kallyan.biswas.28",

    logo:
        "https://raw.githubusercontent.com/Mrbotrx/Mrbotrx/refs/heads/main/IPTV_LINKS_LOGO.jpg",

    video:
        "https://github.com/Mrbotrx/Mrbotrx/raw/refs/heads/main/IPTV_LINKS_VIDEO.mp4",

    // CATEGORIES
    categories: [
        "ASIA| SPORTS",
        "ASIA| BANGLA",
        "ASIA| HINDI",
        "ASIA| BANGLADESH",
        "ASIA| 24/7 BANGAL/BANGAL"
    ],

    concurrency: 15
};

// =====================================================
// API URL
// =====================================================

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

    return url.toString();
}

// =====================================================
// HELPERS
// =====================================================

function normalize(value) {
    return String(value || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, " ");
}

function getAttribute(line, name) {

    const regex = new RegExp(
        `${name}=["']([^"']*)["']`,
        "i"
    );

    return line.match(regex)?.[1] || "";
}

// =====================================================
// FETCH SOURCE
// =====================================================

async function fetchSource() {

    console.log("Fetching Main API...");

    const response = await fetch(
        getSourceURL(),
        {
            headers: {
                "User-Agent": "Mozilla/5.0 KBC IPTV"
            },
            signal: AbortSignal.timeout(60000)
        }
    );

    if (!response.ok) {
        throw new Error(
            `API Error: ${response.status}`
        );
    }

    const content = await response.text();

    if (!content.includes("#EXTINF")) {
        throw new Error("Invalid M3U response");
    }

    return content;
}

// =====================================================
// PARSE M3U
// =====================================================

function parseM3U(content) {

    const lines = content.split(/\r?\n/);

    const channels = [];

    let current = null;

    for (const raw of lines) {

        const line = raw.trim();

        if (line.startsWith("#EXTINF:")) {

            if (current?.url) {
                channels.push(current);
            }

            current = {

                info: line,

                name: line
                    .substring(line.lastIndexOf(",") + 1)
                    .trim(),

                group: getAttribute(
                    line,
                    "group-title"
                ),

                url: ""
            };

        } else if (
            current &&
            line &&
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

    return channels;
}

// =====================================================
// FILTER CATEGORIES + REMOVE DUPLICATES
// =====================================================

function filterChannels(channels) {

    const allowed = CONFIG.categories.map(normalize);

    const seen = new Set();

    return channels.filter(channel => {

        if (!channel.name || !channel.url) {
            return false;
        }

        if (!allowed.includes(normalize(channel.group))) {
            return false;
        }

        if (!/^https?:\/\//i.test(channel.url)) {
            return false;
        }

        if (seen.has(channel.url)) {
            return false;
        }

        seen.add(channel.url);

        return true;
    });
}

// =====================================================
// DUPLICATE NAME NUMBERING
// =====================================================

function renameDuplicates(channels) {

    const counts = new Map();

    return channels.map(channel => {

        const base = channel.name;

        const count =
            (counts.get(base) || 0) + 1;

        counts.set(base, count);

        return {
            ...channel,

            finalName: count === 1
                ? base
                : `${base} ${String(count).padStart(2, "0")}`
        };
    });
}

// =====================================================
// GENERATE HEADER
// =====================================================

function createHeader(channels) {

    const counts = CONFIG.categories.map(group => {

        const total = channels.filter(
            channel =>
                normalize(channel.group) === normalize(group)
        ).length;

        return `# ${group}: ${total}`;
    });

    return [

        "#EXTM3U",

        "# =====================================",

        "# KBC IPTV PLAYLIST",

        "# Developer: Kallyan Biswas",

        `# Facebook: ${CONFIG.facebook}`,

        `# Total Channels: ${channels.length}`,

        ...counts,

        "# =====================================",

        `#EXTINF:-1 tvg-id="01" tvg-name="IPTV LINKS" tvg-logo="${CONFIG.logo}" group-title="IPTV LINKS",IPTV LINKS`,

        CONFIG.video

    ];
}

// =====================================================
// GENERATE PLAYLIST
// =====================================================

function generatePlaylist(channels) {

    const output = createHeader(channels);

    channels.forEach((channel, index) => {

        const id = String(index + 2).padStart(2, "0");

        let info = channel.info;

        info = info.replace(
            /tvg-id=["'][^"']*["']/i,
            `tvg-id="${id}"`
        );

        info = info.replace(
            /tvg-name=["'][^"']*["']/i,
            `tvg-name="${channel.finalName}"`
        );

        info = info.replace(
            /group-title=["'][^"']*["']/i,
            `group-title="${channel.group}"`
        );

        info = info.replace(
            /,(.*)$/,
            `,${channel.finalName}`
        );

        output.push(info);

        output.push(channel.url);
    });

    return output.join("\n") + "\n";
}

// =====================================================
// SAVE OUTPUT
// =====================================================

async function savePlaylist(content) {

    const destination = path.resolve(
        CONFIG.output
    );

    await fs.mkdir(
        path.dirname(destination),
        { recursive: true }
    );

    await fs.writeFile(
        destination,
        content,
        "utf8"
    );
}

// =====================================================
// MAIN
// =====================================================

async function main() {

    console.log("================================");
    console.log("KBC IPTV AUTOMATION");
    console.log("Developer: Kallyan Biswas");
    console.log("================================");

    const source = await fetchSource();

    const parsed = parseM3U(source);

    console.log("Source:", parsed.length);

    const filtered = filterChannels(parsed);

    console.log("Filtered:", filtered.length);

    const finalChannels = renameDuplicates(filtered);

    const playlist = generatePlaylist(
        finalChannels
    );

    await savePlaylist(playlist);

    console.log("================================");
    console.log("BUILD SUCCESSFUL");
    console.log("Total:", finalChannels.length);
    console.log("Output:", CONFIG.output);
    console.log("================================");
}

main().catch(error => {

    console.error(
        "BUILD FAILED:",
        error.message
    );

    process.exit(1);
});
