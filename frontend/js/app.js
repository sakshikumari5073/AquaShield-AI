
// ==========================================
// AQUASHIELD AI - COMPLETE CORRECTED FRONTEND
// Weather + Live Sensor + Combined Alerts
// ==========================================

// GLOBAL VARIABLES
let currentWeatherData = null;
let riskChart = null;
let historyRiskChart = null;
let latestReport = null;
let totalReports = 0;

let sensorRefreshTimer = null;
let freshnessTimer = null;
let sensorFetchInProgress = false;

let latestSensorData = null;
let sensorApiOnline = false;
let sensorConnectionStatus = "WAITING";

const $ = id => document.getElementById(id);

// HISTORY SETTINGS
const HISTORY_STORAGE_KEY = "aquashield_weather_history_v1";
const MAX_HISTORY_RECORDS = 100;

// API SETTINGS
const API_BASE_URL = window.location.origin;
const SENSOR_API_URL = `${API_BASE_URL}/api/sensor`;
const SENSOR_STATUS_URL = `${API_BASE_URL}/api/sensor/status`;

const SENSOR_REFRESH_INTERVAL = 5000;
const SENSOR_REQUEST_TIMEOUT = 20000;


// ==========================================
// 1. COMMON FUNCTIONS
// ==========================================

function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value ?? "--";
}

function showStatus(id, message) {
    setText(id, message);
}

function formatNumber(value, decimals = 1) {
    if (value === null || value === undefined || value === "") {
        return "--";
    }

    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(decimals) : "--";
}

async function fetchJSON(url, timeoutMs = SENSOR_REQUEST_TIMEOUT) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: "GET",
            cache: "no-store",
            headers: {
                Accept: "application/json",
                "Cache-Control": "no-cache"
            },
            signal: controller.signal
        });

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error("Invalid server response.");
        }

        if (!response.ok) {
            throw new Error(data.message || `HTTP ${response.status}`);
        }

        if (!data.success) {
            throw new Error(data.message || "API request failed.");
        }

        return data;
    } finally {
        clearTimeout(timeout);
    }
}

async function getJSON(url) {
    return fetchJSON(url);
}


// ==========================================
// 2. WEATHER DESCRIPTION
// ==========================================

function getWeatherDescription(code) {
    const descriptions = {
        0: "Clear Sky",
        1: "Mainly Clear",
        2: "Partly Cloudy",
        3: "Overcast",
        45: "Fog",
        48: "Depositing Rime Fog",
        51: "Light Drizzle",
        53: "Moderate Drizzle",
        55: "Dense Drizzle",
        61: "Light Rain",
        63: "Moderate Rain",
        65: "Heavy Rain",
        71: "Light Snow",
        73: "Moderate Snow",
        75: "Heavy Snow",
        80: "Rain Showers",
        81: "Moderate Rain Showers",
        82: "Heavy Rain Showers",
        95: "Thunderstorm",
        96: "Thunderstorm with Hail",
        99: "Heavy Thunderstorm"
    };

    return descriptions[code] || "Weather information unavailable";
}

function formatDate(dateString) {
    if (!dateString) return "--";

    return new Date(dateString + "T00:00:00")
        .toLocaleDateString("en-IN", {
            weekday: "short",
            day: "numeric",
            month: "short"
        });
}


// ==========================================
// 3. CITY WEATHER SEARCH
// ==========================================

async function loadWeather() {
    const cityInput = $("cityInput");
    const city = cityInput ? cityInput.value.trim() : "";

    if (!city) {
        showStatus("weatherStatus", "Please enter a city name.");
        return;
    }

    const button = $("weatherSearchBtn");

    if (button) {
        button.disabled = true;
        button.textContent = "Loading...";
    }

    showStatus("weatherStatus", "Fetching weather information...");

    try {
        const data = await getJSON(
            `${API_BASE_URL}/api/weather?city=${encodeURIComponent(city)}`
        );

        updateDashboard(data);

        showStatus("weatherStatus", "Weather data updated successfully.");
        showStatus("locationStatus", "Location loaded using city search.");
    } catch (error) {
        console.error("Weather Search Error:", error);
        showStatus("weatherStatus", error.message);
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Search Weather";
        }
    }
}


// ==========================================
// 4. GPS LOCATION
// ==========================================

function loadCurrentLocation() {
    if (!navigator.geolocation) {
        showStatus("locationStatus", "Geolocation is not supported.");
        return;
    }

    const button = $("currentLocationBtn");

    if (button) {
        button.disabled = true;
        button.textContent = "Detecting Location...";
    }

    showStatus("locationStatus", "Detecting your location...");

    navigator.geolocation.getCurrentPosition(
        async position => {
            const lat = position.coords.latitude;
            const lon = position.coords.longitude;

            if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
                showStatus("locationStatus", "Invalid location coordinates.");

                if (button) {
                    button.disabled = false;
                    button.textContent = "📍 Use My Current Location";
                }
                return;
            }

            try {
                const data = await getJSON(
                    `${API_BASE_URL}/api/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
                );

                updateDashboard(data);

                showStatus(
                    "locationStatus",
                    "Your location weather was loaded successfully."
                );

                showStatus(
                    "weatherStatus",
                    "Weather data updated successfully."
                );
            } catch (error) {
                console.error("GPS Weather Error:", error);
                showStatus("locationStatus", error.message);
            } finally {
                if (button) {
                    button.disabled = false;
                    button.textContent = "📍 Use My Current Location";
                }
            }
        },
        error => {
            const messages = {
                1: "Location permission was denied.",
                2: "Your location is unavailable.",
                3: "Location request timed out."
            };

            showStatus(
                "locationStatus",
                messages[error.code] || "Unable to access your location."
            );

            if (button) {
                button.disabled = false;
                button.textContent = "📍 Use My Current Location";
            }
        },
        {
            enableHighAccuracy: false,
            timeout: 30000,
            maximumAge: 300000
        }
    );
}


// ==========================================
// 5. WEATHER DASHBOARD
// ==========================================

function updateDashboard(data) {
    if (
        !data ||
        !data.current ||
        !data.risk ||
        !data.location
    ) {
        console.error("Incomplete dashboard data:", data);
        showStatus("weatherStatus", "Incomplete weather data received.");
        return;
    }

    currentWeatherData = data;

    const current = data.current;
    const risk = data.risk;

    setText(
        "locationName",
        `${data.location.city}, ${data.location.country}`
    );

    setText(
        "weatherDescription",
        getWeatherDescription(Number(current.weather_code))
    );

    setText("temperature", `${formatNumber(current.temperature)} °C`);
    setText("feelsLike", `${formatNumber(current.feels_like)} °C`);
    setText("humidity", `${formatNumber(current.humidity, 0)}%`);
    setText("rainfall", `${formatNumber(current.precipitation)} mm`);
    setText("windSpeed", `${formatNumber(current.wind_speed)} km/h`);

    setText(
        "weatherTime",
        current.time ? new Date(current.time).toLocaleString("en-IN") : "--"
    );

    // WEATHER RISK
    setText("riskLevel", risk.level);
    setText("riskScore", `${risk.score}/100`);
    setText("riskAssessment", risk.assessment_type);

    const riskElement = $("riskLevel");

    if (riskElement) {
        riskElement.classList.remove("low", "medium", "high");

        const level = String(risk.level).toLowerCase();

        if (["low", "medium", "high"].includes(level)) {
            riskElement.classList.add(level);
        }
    }

    setText(
        "riskRainfall",
        `${formatNumber(risk.forecast_rainfall)} mm`
    );

    setText(
        "riskProbability",
        `${formatNumber(risk.maximum_rain_probability, 0)}%`
    );

    updateForecast(data.forecast);
    updateRiskChart(data.forecast);
    updateMonitoring(data);
    updateAlertCenter();
    updateReportSummary(data);

    saveWeatherHistory(data);

    latestReport = null;

    const downloadButton = $("downloadReportBtn");
    if (downloadButton) downloadButton.disabled = true;

    showStatus(
        "reportStatus",
        "Weather updated. Generate a new report to download the latest data."
    );

    const preview = $("reportPreview");

    if (preview) {
        preview.innerHTML = `
            <div class="empty-report">
                <h3>📊 No Reports Available</h3>
                <p>Generate a new report using the latest weather data.</p>
            </div>
        `;
    }
}


// ==========================================
// 6. WEATHER FORECAST
// ==========================================

function updateForecast(forecast) {
    const container = $("forecastCards");

    if (!container || !forecast || !forecast.time) return;

    container.innerHTML = "";

    forecast.time.forEach((date, index) => {
        const rainfall = forecast.precipitation_sum?.[index] ?? 0;
        const probability =
            forecast.precipitation_probability_max?.[index] ?? 0;

        const maxTemp = forecast.temperature_2m_max?.[index] ?? "--";
        const minTemp = forecast.temperature_2m_min?.[index] ?? "--";

        const card = document.createElement("div");
        card.className = "forecast-card";

        const heading = document.createElement("h4");
        heading.textContent = formatDate(date);

        const temperature = document.createElement("p");
        temperature.textContent = `${maxTemp}° / ${minTemp}°C`;

        const rain = document.createElement("p");
        rain.textContent = `Rainfall: ${rainfall} mm`;

        const chance = document.createElement("p");
        chance.textContent = `Rain chance: ${probability}%`;

        card.append(heading, temperature, rain, chance);
        container.appendChild(card);
    });
}


// ==========================================
// 7. WEATHER RISK CHART
// ==========================================

function updateRiskChart(forecast) {
    const canvas = $("riskChart");

    if (!canvas || typeof Chart === "undefined") return;
    if (!forecast || !forecast.time) return;

    if (riskChart) {
        riskChart.destroy();
        riskChart = null;
    }

    riskChart = new Chart(canvas, {
        type: "line",
        data: {
            labels: forecast.time.map(formatDate),
            datasets: [
                {
                    label: "Rainfall (mm)",
                    data: forecast.precipitation_sum || [],
                    borderWidth: 3,
                    tension: 0.35,
                    yAxisID: "rainAxis"
                },
                {
                    label: "Rain Probability (%)",
                    data: forecast.precipitation_probability_max || [],
                    borderWidth: 2,
                    borderDash: [5, 5],
                    tension: 0.35,
                    yAxisID: "probabilityAxis"
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: "index",
                intersect: false
            },
            plugins: {
                legend: { display: true }
            },
            scales: {
                rainAxis: {
                    type: "linear",
                    position: "left",
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: "Rainfall (mm)"
                    }
                },
                probabilityAxis: {
                    type: "linear",
                    position: "right",
                    beginAtZero: true,
                    max: 100,
                    title: {
                        display: true,
                        text: "Rain Probability (%)"
                    },
                    grid: {
                        drawOnChartArea: false
                    }
                }
            }
        }
    });
}


// ==========================================
// 8. WEATHER MONITORING SUMMARY
// ==========================================

function updateMonitoring(data) {
    setText("monitoringStatus", "Connected");
    setText("monitoringRisk", data.risk.level);

    setText(
        "monitoringTemperature",
        `${formatNumber(data.current.temperature)} °C`
    );

    setText(
        "monitoringRainfall",
        `${formatNumber(data.current.precipitation)} mm`
    );

    setText("monitoringHumidity", `${formatNumber(data.current.humidity, 0)}%`);
}


// ==========================================
// 9. COMBINED WEATHER + SENSOR ALERT CENTER
// ==========================================

function updateAlertCenter() {
    const list = $("alertList");
    if (!list) return;

    const alerts = [];

    // SENSOR ALERT
    // Sensor HIGH alert always gets first priority.

    if (latestSensorData) {
        const sensorRisk = String(
            latestSensorData.risk || "WAITING"
        ).toUpperCase();

        const sensorAlert = String(
            latestSensorData.alert || "NORMAL"
        ).toUpperCase();

        const isLive = sensorConnectionStatus === "LIVE";

        if (
            sensorRisk === "HIGH" ||
            sensorAlert === "FLOOD_WARNING"
        ) {
            alerts.push({
                type: "high",
                title: isLive
                    ? "HIGH SENSOR ALERT - FLOOD WARNING"
                    : "HIGH SENSOR ALERT - LAST RECEIVED READING",

                message:
                    `Water Level: ${formatNumber(latestSensorData.waterLevel)} cm. ` +
                    `Rain Intensity: ${formatNumber(latestSensorData.rainIntensity, 0)}%. ` +
                    `Sensor Risk: HIGH. ` +
                    (
                        isLive
                            ? "Sensor connection is currently LIVE. "
                            : "This is the last received reading; sensor data is not currently LIVE. "
                    ) +
                    "This is simulated sensor data, not an official flood warning."
            });

        } else if (sensorRisk === "MEDIUM") {
            alerts.push({
                type: "medium",
                title: "MODERATE SENSOR RISK",
                message:
                    `Water Level: ${formatNumber(latestSensorData.waterLevel)} cm. ` +
                    "Continue monitoring sensor readings."
            });

        } else if (sensorRisk === "LOW") {
            alerts.push({
                type: "low",
                title: "LOW SENSOR RISK",
                message:
                    "Latest received sensor reading indicates LOW risk."
            });
        }

    } else {
        alerts.push({
            type: "info",
            title: "SENSOR DATA NOT AVAILABLE",
            message:
                "Waiting for the ESP32 simulation to send sensor readings."
        });
    }

    // WEATHER ALERT - SEPARATE FROM SENSOR RISK

    if (currentWeatherData?.risk) {
        const weatherRisk = String(
            currentWeatherData.risk.level || "LOW"
        ).toUpperCase();

        if (weatherRisk === "HIGH") {
            alerts.push({
                type: "high",
                title: "HIGH ESTIMATED WEATHER RISK",
                message:
                    "Weather-based software estimate indicates HIGH risk. " +
                    "Check official local advisories."
            });

        } else if (weatherRisk === "MEDIUM") {
            alerts.push({
                type: "medium",
                title: "MODERATE ESTIMATED WEATHER RISK",
                message:
                    "Weather-based software estimate indicates MODERATE risk."
            });

        } else {
            alerts.push({
                type: "low",
                title: "LOW ESTIMATED WEATHER RISK",
                message:
                    "Current weather-based software estimate indicates LOW risk."
            });
        }

        // WEATHER PRECIPITATION NOTICE

        const rainfall = Number(
            currentWeatherData.current?.precipitation
        );

        if (Number.isFinite(rainfall) && rainfall > 0) {
            alerts.push({
                type: "info",
                title: "PRECIPITATION DETECTED",
                message:
                    `${rainfall} mm precipitation is currently reported.`
            });
        }
    }

    // SORT: HIGH -> MEDIUM -> LOW -> INFO

    const priority = {
        high: 1,
        medium: 2,
        low: 3,
        info: 4
    };

    alerts.sort((a, b) => priority[a.type] - priority[b.type]);

    // RENDER ALERTS

    list.innerHTML = "";

    alerts.forEach(alert => {
        const item = document.createElement("div");
        item.className = `alert-item ${alert.type}`;

        const heading = document.createElement("h3");
        heading.textContent = alert.title;

        const paragraph = document.createElement("p");
        paragraph.textContent = alert.message;

        item.append(heading, paragraph);
        list.appendChild(item);
    });

    // COUNT ONLY HIGH AND MEDIUM ALERTS

    const activeCount = alerts.filter(
        alert => alert.type === "high" || alert.type === "medium"
    ).length;

    setText("activeAlertCount", String(activeCount));
}


// ==========================================
// 10. REPORT SUMMARY
// ==========================================

function updateReportSummary(data) {
    setText("totalReports", String(totalReports));
    setText("reportRiskLevel", data.risk.level);

    setText(
        "reportRainfall",
        `${formatNumber(data.risk.forecast_rainfall)} mm`
    );
}


// ==========================================
// 11. SENSOR CONNECTION DISPLAY
// ==========================================

function updateSensorConnectionDisplay(status) {
    sensorConnectionStatus = String(status || "WAITING").toUpperCase();

    const labels = {
        LIVE: "LIVE",
        "DATA STALE": "DATA STALE",
        WAITING: "WAITING",
        DISCONNECTED: "DISCONNECTED"
    };

    setText(
        "sensorConnectionStatus",
        labels[sensorConnectionStatus] || sensorConnectionStatus
    );

    if (sensorConnectionStatus === "LIVE") {
        setText(
            "sensorStatusMessage",
            "Live sensor data received successfully from Wokwi ESP32 simulation."
        );

    } else if (sensorConnectionStatus === "DATA STALE") {
        setText(
            "sensorStatusMessage",
            "Backend is reachable, but no recent sensor update was received. Check that Wokwi simulation is running."
        );

    } else if (sensorConnectionStatus === "WAITING") {
        setText(
            "sensorStatusMessage",
            "Waiting for ESP32 simulation to send sensor readings."
        );

    } else {
        setText(
            "sensorStatusMessage",
            "Unable to contact sensor server. Retrying automatically."
        );
    }

    updateAlertCenter();
}


// ==========================================
// 12. SENSOR DATA DISPLAY
// ==========================================

function updateSensorDashboard(data) {
    if (!data) return;

    const hasSensorData = [
        data.waterLevel,
        data.rainIntensity,
        data.temperature,
        data.humidity
    ].every(value =>
        value !== null &&
        value !== undefined &&
        value !== "" &&
        Number.isFinite(Number(value))
    );

    if (!hasSensorData) {
        setText("sensorWaterLevel", "-- cm");
        setText("sensorRain", "-- %");
        setText("sensorTemperature", "-- °C");
        setText("sensorHumidity", "-- %");
        setText("sensorRisk", "WAITING");
        setText("sensorAlert", "NO DATA");
        setText("sensorLastUpdated", "--");

        updateAlertCenter();
        return;
    }

    setText(
        "sensorWaterLevel",
        `${formatNumber(data.waterLevel)} cm`
    );

    setText(
        "sensorRain",
        `${formatNumber(data.rainIntensity, 0)} %`
    );

    setText(
        "sensorTemperature",
        `${formatNumber(data.temperature)} °C`
    );

    setText(
        "sensorHumidity",
        `${formatNumber(data.humidity)} %`
    );

    const risk = String(data.risk || "WAITING").toUpperCase();

    setText("sensorRisk", risk);

    const riskElement = $("sensorRisk");

    if (riskElement) {
        riskElement.classList.remove("low", "medium", "high");

        if (["LOW", "MEDIUM", "HIGH"].includes(risk)) {
            riskElement.classList.add(risk.toLowerCase());
        }
    }

    setText("sensorAlert", data.alert || "NORMAL");

    const updateDate = new Date(data.lastUpdated);

    setText(
        "sensorLastUpdated",
        data.lastUpdated && Number.isFinite(updateDate.getTime())
            ? updateDate.toLocaleString("en-IN")
            : "--"
    );

    updateAlertCenter();
}


// ==========================================
// 13. FETCH SENSOR DATA AND STATUS
// ==========================================

async function loadSensorData() {
    if (sensorFetchInProgress) return;

    sensorFetchInProgress = true;

    try {
        const [sensorResult, statusResult] = await Promise.all([
            fetchJSON(SENSOR_API_URL),
            fetchJSON(SENSOR_STATUS_URL)
        ]);

        if (!sensorResult.data) {
            throw new Error("Sensor readings are not available.");
        }

        sensorApiOnline = true;
        latestSensorData = sensorResult.data;

        const backendStatus = String(
            statusResult.status || "WAITING"
        ).toUpperCase();

        if (
            statusResult.connected === true &&
            backendStatus === "LIVE"
        ) {
            updateSensorConnectionDisplay("LIVE");

        } else if (backendStatus === "DATA STALE") {
            updateSensorConnectionDisplay("DATA STALE");

        } else if (backendStatus === "WAITING") {
            updateSensorConnectionDisplay("WAITING");

        } else {
            updateSensorConnectionDisplay("DISCONNECTED");
        }

        updateSensorDashboard(latestSensorData);
        updateAlertCenter();

    } catch (error) {
        console.error("Sensor Fetch Error:", error);

        sensorApiOnline = false;

        updateSensorConnectionDisplay("DISCONNECTED");
        updateAlertCenter();

    } finally {
        sensorFetchInProgress = false;
    }
}


// ==========================================
// 14. AUTOMATIC SENSOR MONITORING
// ==========================================

function startSensorMonitoring() {
    if (sensorRefreshTimer) {
        clearInterval(sensorRefreshTimer);
    }

    if (freshnessTimer) {
        clearInterval(freshnessTimer);
    }

    loadSensorData();

    sensorRefreshTimer = setInterval(() => {
        loadSensorData();
    }, SENSOR_REFRESH_INTERVAL);

    freshnessTimer = setInterval(async () => {
        try {
            const status = await fetchJSON(SENSOR_STATUS_URL);

            sensorApiOnline = true;

            const backendStatus = String(
                status.status || "WAITING"
            ).toUpperCase();

            if (
                status.connected === true &&
                backendStatus === "LIVE"
            ) {
                updateSensorConnectionDisplay("LIVE");

            } else if (backendStatus === "DATA STALE") {
                updateSensorConnectionDisplay("DATA STALE");

            } else if (backendStatus === "WAITING") {
                updateSensorConnectionDisplay("WAITING");

            } else {
                updateSensorConnectionDisplay("DISCONNECTED");
            }

        } catch (error) {
            console.error("Sensor Status Check Error:", error);

            sensorApiOnline = false;

            updateSensorConnectionDisplay("DISCONNECTED");
        }
    }, SENSOR_REFRESH_INTERVAL);
}


// ==========================================
// 15. HISTORICAL WEATHER RECORDS
// ==========================================

function getWeatherHistory() {
    try {
        const savedHistory = localStorage.getItem(HISTORY_STORAGE_KEY);

        if (!savedHistory) return [];

        const records = JSON.parse(savedHistory);

        return Array.isArray(records) ? records : [];

    } catch (error) {
        console.error("History Read Error:", error);
        return [];
    }
}

function storeWeatherHistory(records) {
    try {
        localStorage.setItem(
            HISTORY_STORAGE_KEY,
            JSON.stringify(records)
        );

        return true;

    } catch (error) {
        console.error("History Storage Error:", error);

        showStatus(
            "historyStatus",
            "Unable to save history. Browser storage may be unavailable."
        );

        return false;
    }
}

function saveWeatherHistory(data) {
    if (!data || !data.current || !data.risk || !data.location) {
        return;
    }

    const record = {
        id: Date.now(),
        savedAt: new Date().toISOString(),

        location: `${data.location.city}, ${data.location.country}`,

        temperature: Number(data.current.temperature),
        humidity: Number(data.current.humidity),
        rainfall: Number(data.current.precipitation),
        windSpeed: Number(data.current.wind_speed),
        riskScore: Number(data.risk.score),
        riskLevel: String(data.risk.level),

        forecastRainfall: Number(data.risk.forecast_rainfall),
        rainProbability: Number(data.risk.maximum_rain_probability),

        dataSource: data.source || "Open-Meteo"
    };

    const history = getWeatherHistory();

    history.unshift(record);

    const limitedHistory = history.slice(0, MAX_HISTORY_RECORDS);

    if (storeWeatherHistory(limitedHistory)) {
        renderWeatherHistory();

        showStatus(
            "historyStatus",
            "New weather record saved successfully."
        );
    }
}


// ==========================================
// 16. HISTORICAL RISK CHART
// ==========================================

function renderHistoryTrendChart() {
    const canvas = $("historyRiskChart");

    if (!canvas || typeof Chart === "undefined") return;

    const records = getWeatherHistory().slice().reverse();

    if (historyRiskChart) {
        historyRiskChart.destroy();
        historyRiskChart = null;
    }

    if (records.length === 0) return;

    const labels = records.map(record => {
        const date = new Date(record.savedAt);

        if (Number.isNaN(date.getTime())) {
            return "Unknown date";
        }

        return date.toLocaleString("en-IN", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit"
        });
    });

    const scores = records.map(record => {
        const score = Number(record.riskScore);
        return Number.isFinite(score) ? score : 0;
    });

    historyRiskChart = new Chart(canvas, {
        type: "line",

        data: {
            labels,

            datasets: [{
                label: "Estimated Risk Score",
                data: scores,
                borderColor: "#167bc1",
                backgroundColor: "rgba(22, 123, 193, 0.12)",
                borderWidth: 3,
                fill: true,
                tension: 0.35,
                pointRadius: 4,
                pointHoverRadius: 7
            }]
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,

            interaction: {
                intersect: false,
                mode: "index"
            },

            plugins: {
                legend: { display: true },

                tooltip: {
                    callbacks: {
                        label: context =>
                            `Risk Score: ${context.parsed.y}/100`
                    }
                }
            },

            scales: {
                y: {
                    beginAtZero: true,
                    min: 0,
                    max: 100,

                    title: {
                        display: true,
                        text: "Risk Score (0–100)"
                    }
                },

                x: {
                    title: {
                        display: true,
                        text: "Record Date & Time"
                    }
                }
            }
        }
    });
}


// ==========================================
// 17. HISTORY TABLE AND STATISTICS
// ==========================================

function renderWeatherHistory() {
    const history = getWeatherHistory();
    const tableBody = $("historyTableBody");

    setText("historyTotal", String(history.length));

    if (history.length === 0) {
        setText("historyTemperature", "--");
        setText("historyRisk", "--");

        if (tableBody) {
            tableBody.innerHTML = "";

            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 7;
            cell.textContent = "No historical records available.";

            row.appendChild(cell);
            tableBody.appendChild(row);
        }

        renderHistoryTrendChart();
        return;
    }

    const validTemperatures = history
        .map(record => Number(record.temperature))
        .filter(Number.isFinite);

    const validRiskScores = history
        .map(record => Number(record.riskScore))
        .filter(Number.isFinite);

    const averageTemperature = validTemperatures.length
        ? validTemperatures.reduce((sum, value) => sum + value, 0) /
            validTemperatures.length
        : null;

    const averageRisk = validRiskScores.length
        ? validRiskScores.reduce((sum, value) => sum + value, 0) /
            validRiskScores.length
        : null;

    setText(
        "historyTemperature",
        averageTemperature === null
            ? "--"
            : `${averageTemperature.toFixed(1)} °C`
    );

    setText(
        "historyRisk",
        averageRisk === null
            ? "--"
            : `${averageRisk.toFixed(1)}/100`
    );

    renderHistoryTrendChart();

    if (!tableBody) return;

    tableBody.innerHTML = "";

    history.forEach(record => {
        const row = document.createElement("tr");
        const date = new Date(record.savedAt);

        const values = [
            Number.isNaN(date.getTime())
                ? "--"
                : date.toLocaleString("en-IN"),

            record.location || "--",
            `${formatNumber(record.temperature)} °C`,
            `${formatNumber(record.humidity)}%`,
            `${formatNumber(record.rainfall)} mm`,
            `${formatNumber(record.riskScore, 0)}/100`,
            record.riskLevel || "--"
        ];

        values.forEach((value, index) => {
            const cell = document.createElement("td");

            cell.textContent = String(value);

            if (index === 6) {
                const level = String(
                    record.riskLevel || ""
                ).toLowerCase();

                if (["low", "medium", "high"].includes(level)) {
                    cell.classList.add(level);
                }
            }

            row.appendChild(cell);
        });

        tableBody.appendChild(row);
    });
}


// ==========================================
// 18. DOWNLOAD HISTORY CSV
// ==========================================

function exportWeatherHistory() {
    const history = getWeatherHistory();

    if (history.length === 0) {
        showStatus(
            "historyStatus",
            "No history records available to download."
        );
        return;
    }

    const rows = [
        ["AQUASHIELD AI - HISTORICAL WEATHER RECORDS"],

        [
            "Date & Time",
            "Location",
            "Temperature (C)",
            "Humidity (%)",
            "Rainfall (mm)",
            "Wind Speed (km/h)",
            "Risk Score",
            "Risk Level",
            "Forecast Rainfall (mm)",
            "Maximum Rain Probability (%)",
            "Data Source"
        ]
    ];

    history.forEach(record => {
        rows.push([
            new Date(record.savedAt).toLocaleString("en-IN"),
            record.location,
            record.temperature,
            record.humidity,
            record.rainfall,
            record.windSpeed,
            record.riskScore,
            record.riskLevel,
            record.forecastRainfall,
            record.rainProbability,
            record.dataSource
        ]);
    });

    downloadCSV(
        rows,
        `AquaShield_History_${new Date().toISOString().slice(0, 10)}.csv`
    );

    showStatus(
        "historyStatus",
        "Historical weather CSV downloaded successfully."
    );
}

function downloadCSV(rows, filename) {
    const csv = rows.map(row =>
        row.map(value =>
            `"${String(value ?? "").replace(/"/g, '""')}"`
        ).join(",")
    ).join("\r\n");

    const blob = new Blob(["\uFEFF" + csv], {
        type: "text/csv;charset=utf-8;"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}


// ==========================================
// 19. CLEAR HISTORY
// ==========================================

function clearWeatherHistory() {
    const history = getWeatherHistory();

    if (history.length === 0) {
        showStatus("historyStatus", "There are no records to clear.");
        return;
    }

    const confirmed = window.confirm(
        "Are you sure you want to delete all historical weather records?"
    );

    if (!confirmed) return;

    try {
        localStorage.removeItem(HISTORY_STORAGE_KEY);

        renderWeatherHistory();

        showStatus(
            "historyStatus",
            "All historical weather records have been cleared."
        );

    } catch (error) {
        console.error("Clear History Error:", error);
        showStatus("historyStatus", "Unable to clear history.");
    }
}


// ==========================================
// 20. RISK SCORE EXPLANATION
// ==========================================

function getRiskExplanation(score) {
    const numericScore = Number(score);

    if (numericScore >= 60) {
        return "HIGH: Illustrative score is 60 or above.";
    }

    if (numericScore >= 30) {
        return "MEDIUM: Illustrative score is between 30 and 59.";
    }

    return "LOW: Illustrative score is below 30.";
}


// ==========================================
// 21. GENERATE REPORT
// ==========================================

function generateReport() {
    if (!currentWeatherData) {
        showStatus(
            "reportStatus",
            "Please search a city or load GPS weather first."
        );
        return;
    }

    const data = currentWeatherData;
    const now = new Date();

    const reportID =
        "ASAI-" +
        now.getFullYear() +
        String(now.getMonth() + 1).padStart(2, "0") +
        String(now.getDate()).padStart(2, "0") +
        "-" +
        now.getTime();

    const sensor = latestSensorData;

    latestReport = {
        project: "AquaShield AI",
        reportID,
        generatedAt: now.toLocaleString("en-IN"),

        location: `${data.location.city}, ${data.location.country}`,

        dataSource: data.source || "Open-Meteo",

        temperature: data.current.temperature,
        humidity: data.current.humidity,
        currentRainfall: data.current.precipitation,
        windSpeed: data.current.wind_speed,

        weatherRiskScore: data.risk.score,
        weatherRiskLevel: data.risk.level,

        riskExplanation: getRiskExplanation(data.risk.score),

        forecastRainfall: data.risk.forecast_rainfall,
        rainProbability: data.risk.maximum_rain_probability,
        assessment: data.risk.assessment_type,

        sensorWaterLevel: sensor?.waterLevel ?? "Not available",
        sensorRainIntensity: sensor?.rainIntensity ?? "Not available",
        sensorTemperature: sensor?.temperature ?? "Not available",
        sensorHumidity: sensor?.humidity ?? "Not available",
        sensorRisk: sensor?.risk ?? "Not available",
        sensorAlert: sensor?.alert ?? "Not available",
        sensorConnection: sensorConnectionStatus,

        officialWarning: "No",

        disclaimer:
            "Weather estimates are illustrative software outputs. Sensor values are simulated Wokwi data when using the simulator. This report is not an official flood forecast, emergency warning, or verified real-world measurement."
    };

    totalReports++;

    const report = latestReport;
    const preview = $("reportPreview");

    if (preview) {
        preview.innerHTML = "";

        const heading = document.createElement("h3");
        heading.textContent = "🌊 AquaShield AI Flood Intelligence Report";

        preview.appendChild(heading);

        const details = [
            ["Project", report.project],
            ["Report ID", report.reportID],
            ["Generated At", report.generatedAt],
            ["Location", report.location],
            ["Weather Data Source", report.dataSource],

            ["Weather Temperature", `${report.temperature} °C`],
            ["Weather Humidity", `${report.humidity}%`],
            ["Weather Rainfall", `${report.currentRainfall} mm`],
            ["Wind Speed", `${report.windSpeed} km/h`],

            ["Weather Risk Score", `${report.weatherRiskScore}/100`],
            ["Weather Risk Level", report.weatherRiskLevel],
            ["Weather Risk Explanation", report.riskExplanation],

            ["Forecast Rainfall", `${report.forecastRainfall} mm`],
            ["Maximum Rain Probability", `${report.rainProbability}%`],

            ["Sensor Water Level", `${report.sensorWaterLevel} cm`],
            ["Sensor Rain Intensity", `${report.sensorRainIntensity}%`],
            ["Sensor Temperature", `${report.sensorTemperature} °C`],
            ["Sensor Humidity", `${report.sensorHumidity}%`],
            ["Sensor Risk", report.sensorRisk],
            ["Sensor Alert", report.sensorAlert],
            ["Sensor Connection", report.sensorConnection],

            ["Official Warning", report.officialWarning]
        ];

        details.forEach(([label, value]) => {
            const paragraph = document.createElement("p");
            const strong = document.createElement("strong");

            strong.textContent = `${label}: `;

            paragraph.appendChild(strong);
            paragraph.appendChild(
                document.createTextNode(String(value))
            );

            preview.appendChild(paragraph);
        });

        const disclaimer = document.createElement("p");
        disclaimer.textContent = `Disclaimer: ${report.disclaimer}`;

        preview.appendChild(disclaimer);
    }

    const downloadButton = $("downloadReportBtn");

    if (downloadButton) {
        downloadButton.disabled = false;
    }

    setText("totalReports", String(totalReports));

    showStatus(
        "reportStatus",
        "Professional report generated successfully."
    );
}


// ==========================================
// 22. DOWNLOAD REPORT
// ==========================================

function downloadReport() {
    if (!latestReport) {
        showStatus("reportStatus", "Please generate a report first.");
        return;
    }

    const report = latestReport;

    const rows = [
        ["AQUASHIELD AI - FLOOD INTELLIGENCE REPORT"],
        ["Field", "Value"],

        ["Project", report.project],
        ["Report ID", report.reportID],
        ["Generated At", report.generatedAt],
        ["Location", report.location],

        ["Weather Data Source", report.dataSource],
        ["Weather Temperature (C)", report.temperature],
        ["Weather Humidity (%)", report.humidity],
        ["Weather Rainfall (mm)", report.currentRainfall],
        ["Wind Speed (km/h)", report.windSpeed],

        ["Weather Risk Score", report.weatherRiskScore],
        ["Weather Risk Level", report.weatherRiskLevel],
        ["Weather Risk Explanation", report.riskExplanation],

        ["Forecast Rainfall (mm)", report.forecastRainfall],
        ["Maximum Rain Probability (%)", report.rainProbability],

        ["Sensor Water Level (cm)", report.sensorWaterLevel],
        ["Sensor Rain Intensity (%)", report.sensorRainIntensity],
        ["Sensor Temperature (C)", report.sensorTemperature],
        ["Sensor Humidity (%)", report.sensorHumidity],
        ["Sensor Risk", report.sensorRisk],
        ["Sensor Alert", report.sensorAlert],
        ["Sensor Connection", report.sensorConnection],

        ["Official Warning", report.officialWarning],
        ["Disclaimer", report.disclaimer]
    ];

    downloadCSV(rows, `${report.reportID}.csv`);

    showStatus(
        "reportStatus",
        "Professional CSV report downloaded successfully."
    );
}


// ==========================================
// 23. DARK MODE
// ==========================================

function toggleDarkMode() {
    document.body.classList.toggle("dark-mode");

    const isDark = document.body.classList.contains("dark-mode");
    const button = $("themeToggle");

    if (button) {
        button.textContent = isDark
            ? "☀️ Light Mode"
            : "🌙 Dark Mode";
    }
}


// ==========================================
// 24. BACKEND HEALTH CHECK
// ==========================================

async function checkBackend() {
    try {
        const response = await fetch(`${API_BASE_URL}/api/health`, {
            method: "GET",
            cache: "no-store",
            headers: {
                Accept: "application/json"
            }
        });

        if (!response.ok) {
            throw new Error("Backend unavailable");
        }

        const data = await response.json();

        console.log("AquaShield Backend:", data.message);

    } catch (error) {
        console.error("Backend Error:", error.message);

        showStatus(
            "weatherStatus",
            "Backend connection failed. Please check the server."
        );
    }
}


// ==========================================
// 25. INITIALIZE APPLICATION
// ==========================================

document.addEventListener("DOMContentLoaded", () => {
    console.log("AquaShield AI initialized successfully.");

    checkBackend();

    renderWeatherHistory();

    startSensorMonitoring();

    const cityInput = $("cityInput");

    if (cityInput) {
        cityInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                loadWeather();
            }
        });
    }

    const exportButton = $("exportHistoryBtn");

    if (exportButton) {
        exportButton.addEventListener(
            "click",
            exportWeatherHistory
        );
    }

    const clearButton = $("clearHistoryBtn");

    if (clearButton) {
        clearButton.addEventListener(
            "click",
            clearWeatherHistory
        );
    }

    const downloadButton = $("downloadReportBtn");

    if (downloadButton) {
        downloadButton.disabled = true;
    }

    updateAlertCenter();
});
