import os
import re
import json
import time
import logging
import requests

from concurrent.futures import ThreadPoolExecutor, as_completed

# ==================================================
# PRO-KB ADVANCED IPTV PLAYLIST GENERATOR
# ==================================================

PROJECT_NAME = "PRO-KB"

OUTPUT_DIR = "IPTVLINKS"
OUTPUT_FILE = os.path.join(
    OUTPUT_DIR,
    "Pro-kb.m3u"
)

DEFAULT_LOGO = (
    "https://raw.githubusercontent.com/Mrbotrx/Mrbotrx/"
    "refs/heads/main/IPTV_LINKS_LOGO.jpg"
)

MAIN_TV_URL = (
    "https://github.com/Mrbotrx/Mrbotrx/raw/refs/"
    "heads/main/IPTV_LINKS_VIDEO.mp4"
)

TELEGRAM = "https://t.me/iptvlinksm3u8"

FACEBOOK = "https://www.facebook.com/kallyan.biswas.29"

CHANNEL_SUFFIX = " (◑KB◑)"

MAX_WORKERS = 40
TIMEOUT = 15

HEADERS = {
    "User-Agent": "Mozilla/5.0 PRO-KB IPTV Generator"
}

session = requests.Session()
session.headers.update(HEADERS)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s"
)


# ==================================================
# RELIGIOUS CHANNEL FILTER
# ==================================================

RELIGIOUS_KEYWORDS = [

    "religious",
    "religion",
    "islamic",
    "islam",
    "muslim",
    "quran",
    "qur'an",
    "koran",
    "hadith",
    "hajj",
    "mecca",
    "makkah",
    "madina",
    "medina",
    "nasheed",
    "azan",
    "adhan",
    "allah tv",
    "islamic tv",
    "peace tv",
    "madani",
    "makka",
    "makkah tv",
    "church",
    "christian",
    "gospel",
    "bible",
    "jesus",
    "catholic",
    "hindu devotional",
    "devotional",
    "bhajan",
    "worship",
    "temple tv"
]


# ==================================================
# GEO BLOCK FILTER
# ==================================================

GEO_BLOCK_KEYWORDS = [

    "geo blocked",
    "geo-blocked",
    "geoblocked",
    "geo restricted",
    "not available in your region",
    "not available in your country",
    "country restriction",
    "regional restriction",
    "territory restriction",
    "access denied due to region",
    "content unavailable in your location"
]


def is_religious(name, group):

    text = (
        str(name) + " " + str(group)
    ).lower()

    return any(
        keyword in text
        for keyword in RELIGIOUS_KEYWORDS
    )


# ==================================================
# HIDDEN API SOURCES
# ==================================================

def load_sources():

    raw = os.getenv("PLAYLIST_SOURCES")

    if not raw:
        raise RuntimeError(
            "PLAYLIST_SOURCES Secret Missing"
        )

    sources = json.loads(raw)

    for key in ["ben", "hin", "nep", "urd"]:

        if key not in sources:
            raise RuntimeError(
                f"Missing source: {key}"
            )

    return sources


# ==================================================
# DOWNLOAD PLAYLIST
# ==================================================

def download_playlist(url):

    try:

        response = session.get(
            url,
            timeout=45
        )

        response.raise_for_status()

        return response.text

    except Exception as error:

        logging.error(
            "Playlist download failed: %s",
            error
        )

        return ""


# ==================================================
# PARSE M3U
# ==================================================

def parse_playlist(content, language):

    channels = []

    current_info = None

    for line in content.splitlines():

        line = line.strip()

        if not line:
            continue

        if line.startswith("#EXTINF:"):

            current_info = line

        elif not line.startswith("#") and current_info:

            url = line

            if not url.startswith(
                ("http://", "https://")
            ):
                current_info = None
                continue

            name_match = re.search(
                r",\s*(.*)$",
                current_info
            )

            name = (
                name_match.group(1).strip()
                if name_match
                else "Unknown Channel"
            )

            logo_match = re.search(
                r'tvg-logo="([^"]*)"',
                current_info
            )

            logo = (
                logo_match.group(1)
                if logo_match and logo_match.group(1)
                else DEFAULT_LOGO
            )

            group_match = re.search(
                r'group-title="([^"]*)"',
                current_info
            )

            group = (
                group_match.group(1)
                if group_match
                else language.upper()
            )

            # Religious channel filtering
            if is_religious(name, group):

                logging.info(
                    "Religious channel skipped: %s",
                    name
                )

                current_info = None
                continue

            channels.append({

                "name": name,
                "url": url,
                "logo": logo,
                "group": group,
                "language": language

            })

            current_info = None

    return channels


# ==================================================
# STREAM CHECK
# ==================================================

def check_channel(channel):

    try:

        start = time.time()

        response = session.get(
            channel["url"],
            headers={
                "Range": "bytes=0-4095"
            },
            stream=True,
            timeout=TIMEOUT,
            allow_redirects=True
        )

        elapsed = time.time() - start

        status = response.status_code

        content_type = response.headers.get(
            "Content-Type", ""
        ).lower()

        chunk = next(
            response.iter_content(4096),
            b""
        )

        response.close()

        # HTTP geo restrictions
        if status in (403, 451):

            logging.info(
                "Restricted channel skipped: %s",
                channel["name"]
            )

            return None

        if status not in (200, 206):
            return None

        if not chunk:
            return None

        # HTML error detection
        lower_chunk = chunk[:2000].lower()

        if (
            b"<html" in lower_chunk
            or b"<!doctype html" in lower_chunk
        ):
            return None

        # Explicit geo-block messages
        text = lower_chunk.decode(
            "utf-8",
            errors="ignore"
        )

        if any(
            word in text
            for word in GEO_BLOCK_KEYWORDS
        ):
            return None

        valid_extensions = (
            ".m3u8",
            ".m3u",
            ".ts",
            ".mp4",
            ".mpd"
        )

        if (
            not any(
                channel["url"].lower().split("?")[0].endswith(ext)
                for ext in valid_extensions
            )
            and not any(
                item in content_type
                for item in [
                    "mpegurl",
                    "video",
                    "octet-stream",
                    "mp2t",
                    "application"
                ]
            )
        ):
            return None

        channel["speed"] = elapsed

        channel["quality"] = (
            "fast" if elapsed <= 3 else "slow"
        )

        return channel

    except Exception:

        return None


# ==================================================
# DUPLICATE FILTER
# ==================================================

def remove_duplicates(channels):

    result = []
    seen = set()

    for channel in channels:

        key = channel["url"].strip().lower()

        if key in seen:
            continue

        seen.add(key)

        result.append(channel)

    return result


# ==================================================
# AUTO CATEGORY
# ==================================================

def detect_category(name, old_group):

    text = (
        name + " " + old_group
    ).lower()

    categories = {

        "Sports": [
            "sport",
            "cricket",
            "football",
            "tennis",
            "t sports",
            "gazi tv",
            "star sports",
            "sony sports",
            "espn"
        ],

        "News": [
            "news",
            "bbc",
            "cnn",
            "al jazeera",
            "ndtv",
            "zee news"
        ],

        "Movies": [
            "movie",
            "cinema",
            "film",
            "hbo",
            "star gold",
            "zee cinema"
        ],

        "Music": [
            "music",
            "mtv",
            "9xm",
            "zoom"
        ],

        "Kids": [
            "cartoon",
            "kids",
            "nick",
            "disney",
            "pogo"
        ],

        "Entertainment": [
            "entertainment",
            "jalsha",
            "zee bangla",
            "colors",
            "sony",
            "star plus"
        ]

    }

    for category, keywords in categories.items():

        if any(
            keyword in text
            for keyword in keywords
        ):
            return category

    return "Other"


# ==================================================
# CHANNEL NAME
# ==================================================

def format_name(name):

    name = name.strip()

    # Avoid duplicate suffix
    if name.endswith(CHANNEL_SUFFIX):
        return name

    return name + CHANNEL_SUFFIX


# ==================================================
# CHANNEL ID
# ==================================================

def assign_ids(channels):

    for index, channel in enumerate(
        channels,
        start=1
    ):

        channel["id"] = f"{index:02d}"

    return channels


# ==================================================
# HEADER DESIGN
# ==================================================

def create_header(total_channels):

    header = [

        "#EXTM3U",

        "# ============================================",

        "#              PRO-KB IPTV",

        "#          ADVANCED LIVE TV PLAYLIST",

        "# ============================================",

        "# PROJECT: PRO-KB",

        "# CREATOR: KALLYAN BISWAS",

        "# BRAND: IPTV LINKS",

        f"# TOTAL WORKING CHANNELS: {total_channels}",

        "# CHANNEL TYPE: FAST & WORKING",

        "# DUPLICATE POLICY: BANGLA SOURCE PRESERVED",

        "# RELIGIOUS CHANNELS: FILTERED",

        "# GEO-RESTRICTED HTTP RESPONSES: FILTERED",

        f"# TELEGRAM: {TELEGRAM}",

        f"# FACEBOOK: {FACEBOOK}",

        "# ============================================",

        ""

    ]

    return header


# ==================================================
# FORMAT M3U CHANNEL
# ==================================================

def format_channel(channel):

    name = format_name(
        channel["name"]
    )

    logo = (
        channel["logo"]
        or DEFAULT_LOGO
    )

    if channel["language"] == "ben":

        category = "Bangla-VIP-KB"

    else:

        category = detect_category(
            channel["name"],
            channel["group"]
        )

    channel_id = channel["id"]

    return (
        f'#EXTINF:-1 '
        f'tvg-id="{channel_id}" '
        f'tvg-name="{name}" '
        f'tvg-logo="{logo}" '
        f'group-title="{category}",'
        f'{name}\n'
        f'{channel["url"]}'
    )


# ==================================================
# MAIN GENERATOR
# ==================================================

def main():

    os.makedirs(
        OUTPUT_DIR,
        exist_ok=True
    )

    logging.info(
        "Starting PRO-KB Generator"
    )

    sources = load_sources()

    all_channels = []

    # Download sources
    for language, url in sources.items():

        logging.info(
            "Importing %s",
            language
        )

        content = download_playlist(url)

        channels = parse_playlist(
            content,
            language
        )

        logging.info(
            "%s imported: %s",
            language,
            len(channels)
        )

        all_channels.extend(channels)

    logging.info(
        "Total imported: %s",
        len(all_channels)
    )

    # Working stream validation
    working = []

    logging.info(
        "Checking channels..."
    )

    with ThreadPoolExecutor(
        max_workers=MAX_WORKERS
    ) as executor:

        futures = [
            executor.submit(
                check_channel,
                channel
            )
            for channel in all_channels
        ]

        for future in as_completed(futures):

            try:

                result = future.result()

                if result:
                    working.append(result)

            except Exception:
                continue

    # Bengali and other sources separated
    bengali = [
        c for c in working
        if c["language"] == "ben"
    ]

    others = [
        c for c in working
        if c["language"] != "ben"
    ]

    # Preserve Bengali duplicates
    # Remove duplicate URLs from other languages
    bengali_urls = {
        c["url"].lower()
        for c in bengali
    }

    others = remove_duplicates(others)

    others = [
        c for c in others
        if c["url"].lower() not in bengali_urls
    ]

    # Fast channels first
    def sort_channels(channel):

        return (
            0 if channel["quality"] == "fast" else 1,
            channel["speed"]
        )

    bengali.sort(
        key=sort_channels
    )

    others.sort(
        key=sort_channels
    )

    final_channels = (
        bengali + others
    )

    # Assign sequential IDs
    assign_ids(final_channels)

    # Automatic count
    total_channels = (
        len(final_channels) + 1
    )

    # Create header
    output = create_header(
        total_channels
    )

    # Permanent channel
    output.extend([

        '#EXTINF:-1 tvg-id="MAIN-TV" '
        'tvg-name="IPTV LINKS kb (◑KB◑)" '
        f'tvg-logo="{DEFAULT_LOGO}" '
        'group-title="IPTV",'
        'Main Tv (◑KB◑)',

        MAIN_TV_URL,

        ""

    ])

    # Add all channels
    for channel in final_channels:

        output.append(
            format_channel(channel)
        )

        output.append("")

    # Save playlist
    with open(
        OUTPUT_FILE,
        "w",
        encoding="utf-8"
    ) as file:

        file.write(
            "\n".join(output)
        )

    # Final report
    logging.info(
        "================================"
    )

    logging.info(
        "PRO-KB GENERATION COMPLETED"
    )

    logging.info(
        "Bangla Working: %s",
        len(bengali)
    )

    logging.info(
        "Other Working: %s",
        len(others)
    )

    logging.info(
        "TOTAL CHANNELS: %s",
        total_channels
    )

    logging.info(
        "OUTPUT: %s",
        OUTPUT_FILE
    )

    logging.info(
        "================================"
    )


if __name__ == "__main__":

    main()
