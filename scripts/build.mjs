// =====================================================
// MAIN API CONFIGURATION
// =====================================================

const CONFIG = {
    source: "http://rodobite.cc:80/get.php",

    username: "8c0b992b1348",
    password: "f62389aabf",

    type: "m3u_plus",

    timeout: 60000
};

// =====================================================
// BUILD API URL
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

    return url;
}

// =====================================================
// FETCH MAIN API
// =====================================================

async function fetchSource() {

    console.log("================================");
    console.log("KBC MAIN API CONNECTION");
    console.log("================================");

    const apiURL = getSourceURL();

    let response;

    try {

        response = await fetch(apiURL, {
            method: "GET",

            headers: {
                "Accept": "application/x-mpegURL, application/vnd.apple.mpegurl, */*"
            },

            signal: AbortSignal.timeout(CONFIG.timeout),

            redirect: "follow"
        });

    } catch (error) {

        throw new Error(
            `API CONNECTION FAILED: ${error.message}`
        );
    }

    console.log(
        "HTTP Status:",
        response.status
    );

    if (!response.ok) {

        const status = response.status;

        const details = {
            401: "API authentication failed.",
            403: "API access forbidden. Contact API provider.",
            404: "API endpoint not found.",
            429: "API request limit reached.",
            500: "API server error.",
            502: "API gateway error.",
            503: "API temporarily unavailable."
        };

        throw new Error(
            details[status] ||
            `Main API HTTP Error: ${status}`
        );
    }

    const content = await response.text();

    if (!content.includes("#EXTINF")) {

        throw new Error(
            "API responded, but valid M3U playlist was not found."
        );
    }

    console.log("API CONNECTION SUCCESS");
    console.log("Playlist Downloaded");

    return content;
}
