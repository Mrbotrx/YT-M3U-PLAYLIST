import fs from "node:fs";
import path from "node:path";
import axios from "axios";

const CONFIG = {
    DEVELOPER: "Kallyan Biswas",

    OUTPUT_DIR: "KBC/PALYLIST",
    OUTPUT_FILE: "newxyz.m3u8",

    MAIN_API_URL: process.env.MAIN_API_URL || "",

    LOGO: "https://raw.githubusercontent.com/Mrbotrx/Mrbotrx/main/IPTV_LINKS_LOGO.jpg",

    TIMEOUT: 90000,

    GROUPS: [
        "ASIA| SPORTS",
        "ASIA| BANGLA",
        "ASIA| HINDI",
        "ASIA| BANGLADESH",
        "ASIA| 24/7 BANGAL",
        "BANGAL"
    ]
};

const log = (...args) => console.log("[KBC]", ...args);

function extractName(info) {
    return (info.match(/,(.*)$/)?.[1] || "UNKNOWN")
        .replace(/\s+/g, " ")
        .trim();
}

function extractAttribute(info, attribute) {
    const regex = new RegExp(
        `${attribute}="([^"]*)"`,
        "i"
    );

    return info.match(regex)?.[1] || "";
}

function parseM3U(content) {
    const lines = content.split(/\r?\n/);
    const channels = [];

    let info = null;

    for (const line of lines) {
        const value = line.trim();

        if (value.startsWith("#EXTINF:")) {
            info = value;
            continue;
        }

        if (value && !value.startsWith("#") && info) {
            channels.push({
                info,
                url: value
            });

            info = null;
        }
    }

    return channels;
}

function processChannels(input) {
    const seenURLs = new Set();
    const nameCounts = new Map();

    const result = [];

    for (const item of input) {
        const url = item.url.trim();

        if (!/^https?:\/\//i.test(url)) continue;
        if (seenURLs.has(url)) continue;

        seenURLs.add(url);

        const originalName = extractName(item.info);

        const count =
            (nameCounts.get(originalName) || 0) + 1;

        nameCounts.set(originalName, count);

        const name = count === 1
            ? originalName
            : `${originalName} ${String(count).padStart(2, "0")}`;

        result.push({
            name,
            logo:
                extractAttribute(item.info, "tvg-logo") ||
                CONFIG.LOGO,

            group:
                extractAttribute(item.info, "group-title") ||
                "BANGAL",

            url
        });
    }

    return result;
}

async function fetchPlaylist() {
    if (!CONFIG.MAIN_API_URL) {
        throw new Error("MAIN_API_URL secret is missing.");
    }

    log("Connecting to API...");

    const response = await axios.get(
        CONFIG.MAIN_API_URL,
        {
            timeout: CONFIG.TIMEOUT,
            responseType: "text",

            headers: {
                "User-Agent": "Mozilla/5.0",
                "Accept": "application/x-mpegURL, */*"
            },

            maxRedirects: 5,
            validateStatus: () => true
        }
    );

    log("HTTP Status:", response.status);

    if (response.status !== 200) {
        throw new Error(
            `API HTTP Error: ${response.status}`
        );
    }

    const content = response.data;

    if (
        typeof content !== "string" ||
        !content.trim().startsWith("#EXTM3U")
    ) {
        throw new Error(
            "Invalid M3U response from API."
        );
    }

    return content;
}

function generatePlaylist(channels) {
    const output = [
        "#EXTM3U",
        "# KBC IPTV AUTOMATION V3",
        "# Developer: Kallyan Biswas",
        `# Generated: ${new Date().toISOString()}`,
        ""
    ];

    channels.forEach((channel, index) => {
        const id = String(index + 1).padStart(2, "0");

        const safeName = channel.name
            .replace(/"/g, "'")
            .replace(/[\r\n]/g, " ");

        const safeGroup = channel.group
            .replace(/"/g, "'")
            .replace(/[\r\n]/g, " ");

        output.push(
            `#EXTINF:-1 tvg-id="${id}" tvg-name="${safeName}" tvg-logo="${channel.logo}" group-title="${safeGroup}",${safeName}`
        );

        output.push(channel.url);
    });

    return output.join("\n") + "\n";
}

async function main() {
    console.log("==================================");
    console.log("KBC IPTV AUTOMATION V3");
    console.log("Developer: Kallyan Biswas");
    console.log("==================================");

    const raw = await fetchPlaylist();

    log("Parsing playlist...");

    const parsed = parseM3U(raw);

    log("Source channels:", parsed.length);

    if (!parsed.length) {
        throw new Error("No channels found.");
    }

    const channels = processChannels(parsed);

    log("Final channels:", channels.length);

    if (!channels.length) {
        throw new Error("No valid channels.");
    }

    const playlist = generatePlaylist(channels);

    fs.mkdirSync(CONFIG.OUTPUT_DIR, {
        recursive: true
    });

    const outputPath = path.join(
        CONFIG.OUTPUT_DIR,
        CONFIG.OUTPUT_FILE
    );

    fs.writeFileSync(
        outputPath,
        playlist,
        "utf8"
    );

    log("Output:", outputPath);

    console.log("==================================");
    console.log("BUILD SUCCESSFUL");
    console.log("Total:", channels.length);
    console.log("==================================");
}

main().catch(error => {
    console.error("[KBC ERROR]", error.message);
    process.exit(1);
});
