
const express = require("express");
const cors = require("cors");
const path = require("path");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;

// =====================================
// CONFIGURATION
// =====================================

const SENSOR_STALE_TIME = 60 * 1000;
const MAX_WATER_LEVEL = 200;

// Weather cache: 30 minutes
const WEATHER_CACHE_TTL = 30 * 60 * 1000;

// Rate-limit cooldown: 5 minutes
const WEATHER_RATE_LIMIT_COOLDOWN = 5 * 60 * 1000;
let weatherRateLimitUntil = 0;

// Weather storage
const weatherCache = new Map();
const pendingWeatherRequests = new Map();

// =====================================
// MIDDLEWARE
// =====================================

app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "../frontend")));

app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
});

// =====================================
// FETCH WITH TIMEOUT + DIAGNOSTICS
// =====================================

async function fetchWithTimeout(
    url,
    options = {},
    serviceName = "External API"
) {
    const controller = new AbortController();
    const startedAt = Date.now();
    let timedOut = false;

    const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, 15000);

    console.log(`[API DEBUG] ${serviceName}: request started`);

    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal
        });

        console.log(
            `[API DEBUG] ${serviceName}: HTTP ${response.status} (${Date.now() - startedAt} ms)`
        );

        return response;

    } catch (error) {
        const cause = error.cause;

        console.error(`[API DEBUG] ${serviceName}: request failed`, {
            name: error.name,
            message: error.message,
            timedOut,
            durationMs: Date.now() - startedAt,
            causeName: cause?.name || null,
            causeMessage: cause?.message || null,
            causeCode: cause?.code || null
        });

        throw error;

    } finally {
        clearTimeout(timeout);
    }
}

// =====================================
// HOME & HEALTH
// =====================================

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "../frontend/index.html"));
});

app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        project: "AquaShield AI",
        message: "Backend is running successfully",
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString()
    });
});

// =====================================
// SENSOR STORAGE
// =====================================

let sensorData = {
    waterLevel: null,
    rainIntensity: null,
    temperature: null,
    humidity: null,
    risk: "WAITING",
    alert: "NO_DATA",
    lastUpdated: null,
    source: "Waiting for ESP32"
};

// =====================================
// SENSOR STATUS
// =====================================

function getSensorStatus() {
    if (!sensorData.lastUpdated) {
        return {
            connected: false,
            status: "WAITING",
            ageSeconds: null
        };
    }

    const updatedTime = new Date(sensorData.lastUpdated).getTime();
    const ageMilliseconds = Date.now() - updatedTime;
    const ageSeconds = Math.floor(ageMilliseconds / 1000);

    const connected =
        ageMilliseconds >= 0 &&
        ageMilliseconds <= SENSOR_STALE_TIME;

    return {
        connected,
        status: connected ? "LIVE" : "DATA STALE",
        ageSeconds
    };
}

// =====================================
// SENSOR RISK CALCULATION
// =====================================

function calculateSensorRisk(level, rain) {
    if (level >= 140 || (level >= 100 && rain >= 70)) {
        return {
            risk: "HIGH",
            alert: "FLOOD_WARNING"
        };
    }

    if (level >= 80 || (level >= 50 && rain >= 50)) {
        return {
            risk: "MEDIUM",
            alert: "CAUTION"
        };
    }

    return {
        risk: "LOW",
        alert: "NORMAL"
    };
}

// =====================================
// RECEIVE ESP32 DATA
// =====================================

app.post("/api/sensor", (req, res) => {
    console.log("ESP32 REQUEST:", req.body);

    try {
        const {
            waterLevel,
            rainIntensity,
            temperature,
            humidity
        } = req.body || {};

        const values = [
            waterLevel,
            rainIntensity,
            temperature,
            humidity
        ];

        if (
            values.some(value =>
                value === undefined ||
                value === null ||
                value === "" ||
                !Number.isFinite(Number(value))
            ) ||
            Number(waterLevel) < 0 ||
            Number(waterLevel) > MAX_WATER_LEVEL ||
            Number(rainIntensity) < 0 ||
            Number(rainIntensity) > 100 ||
            Number(humidity) < 0 ||
            Number(humidity) > 100 ||
            Number(temperature) < -50 ||
            Number(temperature) > 100
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid sensor data"
            });
        }

        const level = Number(waterLevel);
        const rain = Number(rainIntensity);
        const temp = Number(temperature);
        const hum = Number(humidity);

        const result = calculateSensorRisk(level, rain);

        sensorData = {
            waterLevel: level,
            rainIntensity: rain,
            temperature: temp,
            humidity: hum,
            risk: result.risk,
            alert: result.alert,
            lastUpdated: new Date().toISOString(),
            source: "ESP32 Wokwi Simulation"
        };

        console.log("SENSOR DATA UPDATED:", sensorData);

        return res.json({
            success: true,
            message: "Sensor data received successfully",
            data: sensorData
        });

    } catch (error) {
        console.error("SENSOR API ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to process sensor data"
        });
    }
});

// =====================================
// GET SENSOR DATA
// =====================================

app.get("/api/sensor", (req, res) => {
    const status = getSensorStatus();

    res.json({
        success: true,
        data: sensorData,
        connection: status
    });
});

// =====================================
// SENSOR STATUS API
// =====================================

app.get("/api/sensor/status", (req, res) => {
    const status = getSensorStatus();

    res.json({
        success: true,
        connected: status.connected,
        status: status.status,
        ageSeconds: status.ageSeconds,
        lastUpdated: sensorData.lastUpdated
    });
});

// =====================================
// WEATHER FLOOD RISK
// =====================================

function calculateFloodRisk(weatherData) {
    const currentRain =
        Number(weatherData.current.precipitation) || 0;

    const humidity =
        Number(weatherData.current.relative_humidity_2m) || 0;

    const rainfall =
        (weatherData.daily.precipitation_sum || []).map(Number);

    const probabilities =
        (weatherData.daily.precipitation_probability_max || []).map(Number);

    const totalForecastRain = rainfall.reduce(
        (total, value) => total + (value || 0), 0
    );

    const maximumProbability = probabilities.length
        ? Math.max(...probabilities)
        : 0;

    let score = 0;

    score += Math.min(currentRain * 4, 30);
    score += Math.min(totalForecastRain * 2, 30);
    score += humidity * 0.15;
    score += maximumProbability * 0.20;

    score = Math.min(Math.round(score), 100);

    let level = "LOW";

    if (score >= 60) {
        level = "HIGH";
    } else if (score >= 30) {
        level = "MEDIUM";
    }

    return {
        score,
        level,
        current_rainfall: currentRain,
        forecast_rainfall: Number(totalForecastRain.toFixed(1)),
        maximum_rain_probability: maximumProbability,
        assessment_type: "Illustrative weather-based software estimate",
        official_warning: false
    };
}

// =====================================
// WEATHER REQUEST WITH RATE-LIMIT HANDLING
// =====================================

async function fetchWeatherWithRetry(weatherURL) {
    const response = await fetchWithTimeout(
        weatherURL,
        {},
        "Open-Meteo Forecast"
    );

    if (response.status === 429) {
        weatherRateLimitUntil =
            Date.now() + WEATHER_RATE_LIMIT_COOLDOWN;

        console.warn(
            "[WEATHER] HTTP 429 received. Cooling down for 5 minutes."
        );

        throw new Error(
            "Weather service is temporarily rate limited (HTTP 429). Please try again later."
        );
    }

    if (!response.ok) {
        throw new Error(`Weather service HTTP ${response.status}`);
    }

    return response;
}

// =====================================
// WEATHER DATA WITH CACHE
// =====================================

async function getWeatherData(latitude, longitude) {
    const cacheKey =
        `${Number(latitude).toFixed(3)},${Number(longitude).toFixed(3)}`;

    const cached = weatherCache.get(cacheKey);

    // Check fresh cache
    if (
        cached &&
        Date.now() - cached.timestamp < WEATHER_CACHE_TTL
    ) {
        console.log("[WEATHER CACHE] Using cached weather data");

        return {
            data: cached.data,
            cacheStatus: "HIT"
        };
    }

    // Prevent duplicate requests
    if (pendingWeatherRequests.has(cacheKey)) {
        console.log("[WEATHER CACHE] Reusing pending request");

        const data = await pendingWeatherRequests.get(cacheKey);

        return {
            data,
            cacheStatus: "SHARED"
        };
    }

    // Stop requests during cooldown
    if (Date.now() < weatherRateLimitUntil) {
        console.log("[WEATHER] Rate-limit cooldown active");

        if (cached) {
            return {
                data: cached.data,
                cacheStatus: "STALE"
            };
        }

        throw new Error(
            "Weather service is temporarily rate limited (HTTP 429). Please try again later."
        );
    }

    const requestPromise = (async () => {
        const weatherURL =
            `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
            "&current=temperature_2m,relative_humidity_2m,apparent_temperature," +
            "precipitation,rain,showers,weather_code,wind_speed_10m" +
            "&daily=precipitation_sum,precipitation_probability_max," +
            "temperature_2m_max,temperature_2m_min" +
            "&timezone=auto&forecast_days=7";

        console.log("[WEATHER DEBUG] Forecast URL:", weatherURL);

        const response = await fetchWeatherWithRetry(weatherURL);
        const data = await response.json();

        if (!data.current || !data.daily) {
            throw new Error("Invalid weather API response");
        }

        weatherCache.set(cacheKey, {
            data,
            timestamp: Date.now()
        });

        console.log("[WEATHER CACHE] Fresh weather data saved");

        return data;
    })();

    pendingWeatherRequests.set(cacheKey, requestPromise);

    try {
        const data = await requestPromise;

        return {
            data,
            cacheStatus: "MISS"
        };

    } catch (error) {
        // Use expired cache if fresh request fails
        if (cached) {
            console.warn(
                "[WEATHER CACHE] API failed. Using expired cached data."
            );

            return {
                data: cached.data,
                cacheStatus: "STALE"
            };
        }

        throw error;

    } finally {
        pendingWeatherRequests.delete(cacheKey);
    }
}

// =====================================
// REVERSE GEOCODING
// =====================================

async function getLocationName(latitude, longitude) {
    const geoURL =
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=14&addressdetails=1`;

    try {
        const response = await fetchWithTimeout(
            geoURL,
            {
                headers: {
                    "User-Agent": "AquaShieldAI/1.0 (weather application)"
                }
            },
            "Nominatim Reverse Geocoding"
        );

        if (!response.ok) {
            throw new Error(`Location service HTTP ${response.status}`);
        }

        const geoData = await response.json();
        const address = geoData.address || {};

        const city =
            address.city ||
            address.town ||
            address.village ||
            address.municipality ||
            address.suburb ||
            address.county ||
            "GPS Location";

        const district = address.state_district || address.county || "";
        const state = address.state || "";
        const country = address.country || "India";

        const parts = [city];

        if (district && district.toLowerCase() !== city.toLowerCase()) {
            parts.push(district);
        }

        if (
            state &&
            !parts.some(item => item.toLowerCase() === state.toLowerCase())
        ) {
            parts.push(state);
        }

        return {
            city: parts.join(", "),
            country
        };

    } catch (error) {
        console.error("[WEATHER DEBUG] REVERSE GEOCODING ERROR:", {
            name: error.name,
            message: error.message,
            cause: error.cause?.message || null,
            code: error.cause?.code || null
        });

        return {
            city: "GPS Location",
            country: "India"
        };
    }
}

// =====================================
// WEATHER API
// =====================================

app.get("/api/weather", async (req, res) => {
    console.log("[WEATHER DEBUG] Weather request received:", req.query);

    try {
        const { city, lat, lon } = req.query;

        let latitude;
        let longitude;
        let location = {};

        // GPS LOCATION
        if (lat !== undefined || lon !== undefined) {
            latitude = Number(lat);
            longitude = Number(lon);

            if (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                latitude < -90 ||
                latitude > 90 ||
                longitude < -180 ||
                longitude > 180
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid location coordinates"
                });
            }

            const detected = await getLocationName(
                latitude,
                longitude
            );

            location = {
                city: detected.city,
                country: detected.country,
                latitude,
                longitude,
                location_source: "Browser geolocation"
            };

        // CITY SEARCH
        } else if (city && city.trim()) {
            const geoURL =
                "https://geocoding-api.open-meteo.com/v1/search?name=" +
                encodeURIComponent(city.trim()) +
                "&count=1&language=en&format=json";

            console.log("[WEATHER DEBUG] Geocoding URL:", geoURL);

            const geoResponse = await fetchWithTimeout(
                geoURL,
                {},
                "Open-Meteo Geocoding"
            );

            if (!geoResponse.ok) {
                throw new Error(
                    `Geocoding service HTTP ${geoResponse.status}`
                );
            }

            const geoData = await geoResponse.json();

            if (!geoData.results || !geoData.results.length) {
                console.log("[WEATHER DEBUG] City not found:", city);

                return res.status(404).json({
                    success: false,
                    message: "City not found. Try another city name."
                });
            }

            const result = geoData.results[0];

            latitude = result.latitude;
            longitude = result.longitude;

            location = {
                city: result.name,
                country: result.country,
                latitude,
                longitude,
                location_source: "City search"
            };

            console.log("[WEATHER DEBUG] City coordinates:", {
                latitude,
                longitude
            });

        } else {
            return res.status(400).json({
                success: false,
                message: "Please provide a city or GPS coordinates"
            });
        }

        // FETCH WEATHER
        const weatherResult = await getWeatherData(
            latitude,
            longitude
        );

        const weatherData = weatherResult.data;
        const risk = calculateFloodRisk(weatherData);

        console.log("[WEATHER DEBUG] Weather request completed successfully");

        return res.json({
            success: true,
            location,

            current: {
                temperature: weatherData.current.temperature_2m,
                feels_like: weatherData.current.apparent_temperature,
                humidity: weatherData.current.relative_humidity_2m,
                precipitation: weatherData.current.precipitation,
                rain: weatherData.current.rain,
                wind_speed: weatherData.current.wind_speed_10m,
                weather_code: weatherData.current.weather_code,
                time: weatherData.current.time
            },

            forecast: weatherData.daily,
            risk,
            source: "Open-Meteo",
            cache: weatherResult.cacheStatus
        });

    } catch (error) {
        console.error("[WEATHER DEBUG] WEATHER API ERROR:", {
            name: error.name,
            message: error.message,
            causeName: error.cause?.name || null,
            causeMessage: error.cause?.message || null,
            causeCode: error.cause?.code || null
        });

        const isRateLimited =
            error.message.includes("429") ||
            error.message.toLowerCase().includes("cooling down");

        return res.status(isRateLimited ? 503 : 500).json({
            success: false,
            message: isRateLimited
                ? "Weather service is temporarily busy. Please try again later."
                : "Unable to fetch weather data.",
            debug: error.message
        });
    }
});

// =====================================
// 404 HANDLER
// =====================================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "API route not found"
    });
});

// =====================================
// GLOBAL ERROR HANDLER
// =====================================

app.use((error, req, res, next) => {
    console.error("SERVER ERROR:", error);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        success: false,
        message: "Internal server error"
    });
});

// =====================================
// START SERVER
// =====================================

app.listen(PORT, "0.0.0.0", () => {
    console.log("----------------------------------");
    console.log("       AQUASHIELD AI SERVER");
    console.log("----------------------------------");
    console.log(`Server running on port ${PORT}`);
    console.log("Weather API: /api/weather");
    console.log("Sensor API: /api/sensor");
    console.log("Sensor Status: /api/sensor/status");
    console.log("Health API: /api/health");
    console.log("Weather Cache: 30 minutes");
    console.log("----------------------------------");
});
