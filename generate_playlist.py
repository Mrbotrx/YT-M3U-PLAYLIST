import os
import re
import json
import time
import logging
import requests
import hashlib

from concurrent.futures import ThreadPoolExecutor, as_completed

# ==========================================
# PRO-KB ADVANCED IPTV PLAYLIST GENERATOR
# ==========================================

PROJECT_NAME = "PRO-KB"

OUTPUT_DIR = "IPTVLINKS"
OUTPUT_FILE = os.path.join(OUTPUT_DIR, "Pro-kb.m3u")

DEFAULT_LOGO = (
    "https://raw.githubusercontent.com/Mrbotrx/Mrbotrx/"
    "refs/heads/main/IPTV_LINKS_LOGO.jpg"
)

PERMANENT_CHANNEL = {
    "name": "Main Tv",
    "url": (
        "https://github.com/Mrbotrx/Mrbotrx/raw/refs/"
        "heads/main/IPTV_LINKS_VIDEO.mp4"
    ),
    "logo": DEFAULT_LOGO,
}

TIMEOUT = 12
MAX_WORKERS = 40

HEADERS = {
    "User-Agent": "Mozilla/5.0 PRO-KB IPTV Generator"
}

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s"
)

session = requests.Session()
session.headers.update(HEADERS)


# ==========================================
# LOAD HIDDEN SOURCES
# ==========================================

def load_sources():

    raw = os.getenv("PLAYLIST_SOURCES")

    if not raw:
        raise RuntimeError("PLAYLIST_SOURCES secret missing")

    sources = json.loads(raw)

    required = ["ben", "hin", "nep", "urd"]

    for key in required:
        if key not in sources:
            raise RuntimeError(f"Missing source: {key}")

    return sources


# ==========================================
# DOWNLOAD PLAYLIST
# ==========================================

def download_playlist(url):

    try:

        response = session.get(
            url,
            timeout=40
        )

        response.raise_for_status()

        return response.text

    except Exception as error:

        logging.error("Source download failed: %s", error)

        return ""


# ==========================================
# PARSE M3U
# ==========================================

def parse_playlist(content, language):

    channels = []

    if not content:
        return channels

    lines = content.splitlines()

    current_info = None

    for line in lines:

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
                r',\s*(.*)$',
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

            tvg_id_match = re.search(
                r'tvg-id="([^"]*)"',
                current_info
            )

            tvg_id = (
                tvg_id_match.group(1)
                if tvg_id_match
                else ""
            )

            tvg_name_match = re.search(
                r'tvg-name="([^"]*)"',
                current_info
            )

            tvg_name = (
                tvg_name_match.group(1)
                if tvg_name_match
                else name
            )

            channels.append({

                "name": name,
                "url": url,
                "logo": logo,
                "group": group,
                "language": language,
                "tvg_id": tvg_id,
                "tvg_name": tvg_name,
                "original_info": current_info

            })

            current_info = None

    return channels


# ==========================================
# STREAM VALIDATION
# ==========================================

def check_channel(channel):

    url = channel["url"]

    try:

        start = time.time()

        response = session.get(
            url,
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

        valid_status = status in (200, 206)

        valid_type = any(
            item in content_type
            for item in [
                "mpegurl",
                "video",
                "octet-stream",
                "mp2t",
                "application"
            ]
        )

        chunk = next(
            response.iter_content(4096),
            b""
        )

        response.close()

        # Reject empty responses
        if not chunk:
            return None

        # Reject obvious HTML error pages
        if (
            b"<html" in chunk[:1000].lower()
            or b"<!doctype html" in chunk[:1000].lower()
        ):
            return None

        # Reject failed HTTP responses
        if not valid_status:
            return None

        # Reject obvious non-stream responses
        if not valid_type and not url.lower().endswith(
            (".m3u8", ".m3u", ".ts", ".mp4", ".mpd")
        ):
            return None

        channel["speed"] = elapsed

        if elapsed <= 3:
            channel["quality"] = "fast"

        else:
            channel["quality"] = "slow"

        return channel

    except Exception:
        return None


# ==========================================
# REMOVE DUPLICATES
# ==========================================

def remove_duplicates(channels):

    result = []
    seen = set()

    for channel in channels:

        url = channel["url"].strip()

        # URL-based duplicate detection
        key = url.lower()

        if key in seen:
            continue

        seen.add(key)

        result.append(channel)

    return result


# ==========================================
# CATEGORY DETECTION
# ==========================================

def detect_category(name, old_group):

    text = (
        name + " " + old_group
    ).lower()

    categories = {

        "Sports": [
            "sport", "cricket", "football",
            "tennis", "live sports", "t sports",
            "gazi tv", "star sports",
            "sony sports", "espn"
        ],

        "News": [
            "news", "bbc", "cnn",
            "al jazeera", "republic",
            "ndtv", "zee news"
        ],

        "Movies": [
            "movie", "cinema", "film",
            "hbo", "star gold", "zee cinema"
        ],

        "Music": [
            "music", "mtv", "9xm",
            "zoom", "songs"
        ],

        "Kids": [
            "cartoon", "kids", "nick",
            "disney", "pogo"
        ],

        "Entertainment": [
            "entertainment", "jalsha",
            "zee bangla", "colors",
            "sony", "star plus"
        ]

    }

    for category, keywords in categories.items():

        if any(word in text for word in keywords):

            return category

    return old_group or "Other"


# ==========================================
# GENERATE CHANNEL IDs
# ==========================================

def assign_ids(channels):

    for index, channel in enumerate(
        channels,
        start=1
    ):

        channel["id"] = f"{index:02d}"

    return channels


# ==========================================
# WRITE CHANNEL
# ==========================================

def format_channel(channel):

    name = channel["name"]

    logo = channel["logo"] or DEFAULT_LOGO

    category = detect_category(
        name,
        channel.get("group", "")
    )

    channel_id = channel["id"]

    info = (
        f'#EXTINF:-1 '
        f'tvg-id="{channel_id}" '
        f'tvg-name="{name}" '
        f'tvg-logo="{logo}" '
        f'group-title="{category}",'
        f'{name}\n'
        f'{channel["url"]}'
    )

    return info


# ==========================================
# MAIN GENERATOR
# ==========================================

def main():

    os.makedirs(
        OUTPUT_DIR,
        exist_ok=True
    )

    sources = load_sources()

    all_channels = []

    logging.info("PRO-KB Generator Started")

    # ======================================
    # DOWNLOAD ALL SOURCES
    # ======================================

    for language, url in sources.items():

        logging.info(
            "Downloading %s playlist",
            language
        )

        content = download_playlist(url)

        channels = parse_playlist(
            content,
            language
        )

        logging.info(
            "%s channels found: %s",
            language,
            len(channels)
        )

        if language == "ben":

            # Bengali rule:
            # Keep every working channel,
            # including duplicate channels.

            for channel in channels:

                channel["keep_duplicate"] = True

            all_channels.extend(channels)

        else:

            for channel in channels:

                channel["keep_duplicate"] = False

            all_channels.extend(channels)

    logging.info(
        "Total imported channels: %s",
        len(all_channels)
    )

    # ======================================
    # CHECK WORKING CHANNELS
    # ======================================

    logging.info("Checking working streams")

    working = []

    with ThreadPoolExecutor(
        max_workers=MAX_WORKERS
    ) as executor:

        futures = {
            executor.submit(
                check_channel,
                channel
            ): channel
            for channel in all_channels
        }

        for future in as_completed(futures):

            try:

                result = future.result()

                if result:
                    working.append(result)

            except Exception:
                continue

    logging.info(
        "Working channels: %s",
        len(working)
    )

    # ======================================
    # KEEP BENGALI DUPLICATES
    # ======================================

    bengali = [
        channel
        for channel in working
        if channel["language"] == "ben"
    ]

    other = [
        channel
        for channel in working
        if channel["language"] != "ben"
    ]

    # Other languages: remove URL duplicates
    other = remove_duplicates(other)

    # Remove URLs already present in Bengali
    bengali_urls = {
        channel["url"].lower()
        for channel in bengali
    }

    other = [
        channel
        for channel in other
        if channel["url"].lower() not in bengali_urls
    ]

    # ======================================
    # SORT FAST FIRST
    # ======================================

    def sort_priority(channel):

        speed = channel.get("speed", 999)

        return (
            0 if channel["quality"] == "fast" else 1,
            speed
        )

    bengali.sort(key=sort_priority)

    other.sort(key=sort_priority)

    # Bengali first
    final_channels = bengali + other

    # ======================================
    # PERMANENT CHANNEL
    # ======================================

    permanent = {

        "name": "IPTV LINKS kb",
        "url": PERMANENT_CHANNEL["url"],
        "logo": DEFAULT_LOGO,
        "group": "IPTV",
        "language": "permanent",
        "tvg_id": "MAIN-TV",
        "tvg_name": "IPTV LINKS kb",
        "id": "00"

    }

    # ======================================
    # ASSIGN IDS
    # ======================================

    final_channels = assign_ids(
        final_channels
    )

    # ======================================
    # BUILD PLAYLIST
    # ======================================

    output = [
        "#EXTM3U",
        "# PRO-KB ADVANCED IPTV PLAYLIST",
        "# Created by KALLYAN BISWAS",
        "# IPTV LINKS",
        ""
    ]

    # Permanent Main TV first
    output.append(
        '#EXTINF:-1 tvg-id="MAIN-TV" '
        'tvg-name="IPTV LINKS kb" '
        f'tvg-logo="{DEFAULT_LOGO}" '
        'group-title="IPTV",Main Tv'
    )

    output.append(
        PERMANENT_CHANNEL["url"]
    )

    # All working channels
    for channel in final_channels:

        output.append(
            format_channel(channel)
        )

    # ======================================
    # SAVE FILE
    # ======================================

    with open(
        OUTPUT_FILE,
        "w",
        encoding="utf-8"
    ) as file:

        file.write(
            "\n".join(output) + "\n"
        )

    logging.info("==============================")

    logging.info("PROJECT: %s", PROJECT_NAME)

    logging.info(
        "Bengali working channels: %s",
        len(bengali)
    )

    logging.info(
        "Other working channels: %s",
        len(other)
    )

    logging.info(
        "TOTAL WORKING: %s",
        len(final_channels)
    )

    logging.info(
        "OUTPUT: %s",
        OUTPUT_FILE
    )

    logging.info("GENERATION COMPLETED")

    logging.info("==============================")


if __name__ == "__main__":

    main()
