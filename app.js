// Istanbul Metrobus GPX Simulator & Generator - Core Logic

// Global variables
let map = null;
let routeData = null; // Loaded from route_data.json
let activeRouteKey = 'forward'; // 'forward' or 'reverse'

let activePath = [];      // Coordinates of active route segment
let activeStations = [];  // Stations on active route segment
let pathDistances = [];   // Cumulative distances along activePath
let totalDistance = 0;    // Total length in meters

let simulatedPoints = []; // Pre-computed physics points
let currentPointIndex = 0;
let isPlaying = false;
let simTimer = null;

// Configurable Parameters
let maxSpeedKmh = 60;
let accelMs2 = 1.2;
let decelMs2 = 1.2;
let dwellTimeSec = 20;
let recordIntervalSec = 1;
let gpxFormat = 'clean'; // 'clean' or 'extended'
let startDateTime = new Date();
let speedMultiplier = 5;

// Leaflet Layer References
let routePolyline = null;
let simPolyline = null;
let busMarker = null;
let stationMarkers = [];

// SVG Bus Icon Markup (Dynamic Rotation Support)
const BUS_SVG = `
<div class="custom-bus-marker">
    <div class="bus-marker-pulse"></div>
    <svg class="bus-marker-svg" viewBox="0 0 32 32" width="32" height="32">
        <ellipse cx="16" cy="18" rx="13" ry="8" fill="rgba(0,0,0,0.4)" />
        <!-- Bus Body -->
        <rect x="7" y="6" width="18" height="20" rx="3" fill="#0f172a" stroke="#00f0ff" stroke-width="1.5" />
        <!-- Windshield -->
        <rect x="9" y="8" width="14" height="5" rx="1" fill="#38bdf8" />
        <!-- Headlights -->
        <circle cx="10" cy="23" r="1.5" fill="#fef08a" />
        <circle cx="22" cy="23" r="1.5" fill="#fef08a" />
        <!-- Tail lights -->
        <rect x="9" y="5" width="2" height="1" fill="#f43f5e" />
        <rect x="21" y="5" width="2" height="1" fill="#f43f5e" />
        <!-- Wheels -->
        <rect x="5" y="10" width="2" height="4" rx="0.5" fill="#00f0ff" />
        <rect x="25" y="10" width="2" height="4" rx="0.5" fill="#00f0ff" />
        <rect x="5" y="20" width="2" height="4" rx="0.5" fill="#00f0ff" />
        <rect x="25" y="20" width="2" height="4" rx="0.5" fill="#00f0ff" />
        <!-- Direction Arrow -->
        <path d="M16,4 L20,8 L12,8 Z" fill="#00f0ff" />
    </svg>
</div>
`;

// Helper: Haversine distance in meters
function haversineDistance(pt1, pt2) {
    const R = 6371000; // Earth radius in meters
    const phi1 = pt1.lat * Math.PI / 180;
    const phi2 = pt2.lat * Math.PI / 180;
    const deltaPhi = (pt2.lat - pt1.lat) * Math.PI / 180;
    const deltaLambda = (pt2.lon - pt1.lon) * Math.PI / 180;

    const a = Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
              Math.cos(phi1) * Math.cos(phi2) *
              Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
}

// Helper: Bearing in degrees
function calculateBearing(pt1, pt2) {
    const lat1 = pt1.lat * Math.PI / 180;
    const lat2 = pt2.lat * Math.PI / 180;
    const lon1 = pt1.lon * Math.PI / 180;
    const lon2 = pt2.lon * Math.PI / 180;

    const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) -
              Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
    const brng = Math.atan2(y, x) * 180 / Math.PI;
    return (brng + 360) % 360;
}

// Helper: Format elapsed time (seconds) to HH:MM:SS
function formatTimeHMS(sec) {
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const secs = Math.floor(sec % 60);
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

// Helper: Find closest point index in activePath
function findClosestPathIndex(lat, lon) {
    let minD = Infinity;
    let idx = 0;
    for (let i = 0; i < activePath.length; i++) {
        const d = haversineDistance({ lat, lon }, activePath[i]);
        if (d < minD) {
            minD = d;
            idx = i;
        }
    }
    return idx;
}

// Helper: Clean string for file name (Turkish characters conversion & alphanumeric check)
function cleanStringForFileName(str) {
    const turkishChars = {
        'ı': 'i', 'İ': 'I',
        'ğ': 'g', 'Ğ': 'G',
        'ü': 'u', 'Ü': 'U',
        'ş': 's', 'Ş': 'S',
        'ö': 'o', 'Ö': 'O',
        'ç': 'c', 'Ç': 'C'
    };
    let cleaned = str.split('').map(char => turkishChars[char] || char).join('');
    cleaned = cleaned.replace(/[^a-zA-Z0-9]/g, '_').replace(/_+/g, '_');
    return cleaned.replace(/^_+|_+$/g, '');
}

// Document Ready Setup
document.addEventListener("DOMContentLoaded", () => {
    resetTimeInputToNow();
    initMap();
    loadRouteJSON();
    setupUIEventListeners();
    setupHelpModal();
});

function resetTimeInputToNow() {
    const now = new Date();
    const tzOffset = now.getTimezoneOffset() * 60000;
    const localISOTime = (new Date(now - tzOffset)).toISOString().slice(0, 16);
    document.getElementById('start-time-input').value = localISOTime;
    startDateTime = new Date(localISOTime);
}

function initMap() {
    // Center map around Istanbul
    map = L.map('map', {
        center: [41.0082, 28.9784],
        zoom: 11,
        zoomControl: true,
        attributionControl: true
    });

    // Dark tiles
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        subdomains: 'abcd',
        maxZoom: 20
    }).addTo(map);
}

function loadRouteJSON() {
    fetch('route_data.json')
        .then(response => response.json())
        .then(data => {
            routeData = data;
            setupRouteSelectors();
        })
        .catch(err => {
            console.error("Error loading route data:", err);
            alert("Metrobüs rota verileri yüklenemedi. Lütfen 'route_data.json' dosyasının mevcut olduğunu kontrol edin.");
        });
}

function setupRouteSelectors() {
    const dir = activeRouteKey;
    const stations = routeData[dir].stations;
    
    const startSelect = document.getElementById('start-station-select');
    const endSelect = document.getElementById('end-station-select');
    
    startSelect.innerHTML = '';
    endSelect.innerHTML = '';
    
    stations.forEach((st, idx) => {
        const optStart = document.createElement('option');
        optStart.value = idx;
        optStart.textContent = st.name;
        if (idx === 0) optStart.selected = true;
        startSelect.appendChild(optStart);
        
        const optEnd = document.createElement('option');
        optEnd.value = idx;
        optEnd.textContent = st.name;
        if (idx === stations.length - 1) optEnd.selected = true;
        endSelect.appendChild(optEnd);
    });

    updateSelectedRouteSegment();
}

function updateSelectedRouteSegment() {
    if (!routeData) return;
    
    stopSimulation();
    
    const dir = activeRouteKey;
    const startIdx = parseInt(document.getElementById('start-station-select').value) || 0;
    const endIdx = parseInt(document.getElementById('end-station-select').value) || (routeData[dir].stations.length - 1);
    
    if (startIdx >= endIdx) {
        // Swap values to make it logical or show warning
        alert("Başlangıç istasyonu bitiş istasyonundan önce olmalıdır!");
        document.getElementById('start-station-select').value = 0;
        document.getElementById('end-station-select').value = routeData[dir].stations.length - 1;
        updateSelectedRouteSegment();
        return;
    }
    
    // Extract sliced stations list
    const stationsRaw = routeData[dir].stations;
    const originalPath = routeData[dir].path;
    
    activeStations = stationsRaw.slice(startIdx, endIdx + 1);
    
    // Find closest index of start and end stations in the path to slice the path coordinates
    const startCoord = activeStations[0];
    const endCoord = activeStations[activeStations.length - 1];
    
    let pathStartIdx = 0;
    let pathEndIdx = originalPath.length - 1;
    
    let minDistStart = Infinity;
    let minDistEnd = Infinity;
    
    for (let i = 0; i < originalPath.length; i++) {
        const pt = originalPath[i];
        const dStart = haversineDistance(startCoord, pt);
        const dEnd = haversineDistance(endCoord, pt);
        
        if (dStart < minDistStart) {
            minDistStart = dStart;
            pathStartIdx = i;
        }
        if (dEnd < minDistEnd) {
            minDistEnd = dEnd;
            pathEndIdx = i;
        }
    }
    
    // Slice high-resolution path
    activePath = originalPath.slice(pathStartIdx, pathEndIdx + 1);
    
    // Safety check: ensure first and last points match station coordinates exactly
    activePath[0] = { lat: startCoord.lat, lon: startCoord.lon };
    activePath[activePath.length - 1] = { lat: endCoord.lat, lon: endCoord.lon };

    // Calculate cumulative distances
    pathDistances = [0];
    totalDistance = 0;
    for (let i = 1; i < activePath.length; i++) {
        totalDistance += haversineDistance(activePath[i-1], activePath[i]);
        pathDistances.push(totalDistance);
    }
    
    // Map stations to their cumulative distance along activePath
    activeStations.forEach(st => {
        const idxInSlicedPath = findClosestPathIndex(st.lat, st.lon);
        st.dist = pathDistances[idxInSlicedPath];
    });
    
    // Force start station to 0 distance and end station to totalDistance
    activeStations[0].dist = 0;
    activeStations[activeStations.length - 1].dist = totalDistance;
    
    // Render and fit map
    renderRouteElementsOnMap();
    precomputeSimulationPhysics();
}

function renderRouteElementsOnMap() {
    // Clear old elements
    if (routePolyline) map.removeLayer(routePolyline);
    if (simPolyline) map.removeLayer(simPolyline);
    if (busMarker) map.removeLayer(busMarker);
    
    stationMarkers.forEach(m => map.removeLayer(m));
    stationMarkers = [];
    
    // 1. Draw route line
    const latlngs = activePath.map(pt => [pt.lat, pt.lon]);
    routePolyline = L.polyline(latlngs, {
        color: 'rgba(255, 255, 255, 0.15)',
        weight: 3,
        dashArray: '5, 10'
    }).addTo(map);
    
    // 2. Draw sim progress line (initially empty)
    simPolyline = L.polyline([], {
        color: 'var(--accent)',
        weight: 4,
        shadowColor: 'rgba(0, 240, 255, 0.5)',
        shadowBlur: 10
    }).addTo(map);
    
    // 3. Draw Station Markers
    activeStations.forEach((st, idx) => {
        const isStart = idx === 0;
        const isEnd = idx === activeStations.length - 1;
        
        const myIcon = L.divIcon({
            className: 'station-dot-marker',
            html: `<div class="station-marker-circle" id="station-marker-${idx}"></div>`,
            iconSize: [10, 10],
            iconAnchor: [5, 5]
        });
        
        const marker = L.marker([st.lat, st.lon], { icon: myIcon }).addTo(map);
        marker.bindPopup(`
            <div style="font-family: var(--font-sans); color: #1e293b;">
                <h4 style="margin-bottom:4px;">${st.name} Metrobüs Durağı</h4>
                <p style="font-size:11px; margin:0;">Uzaklık: ${(st.dist/1000).toFixed(2)} km</p>
                <p style="font-size:11px; margin:0;">Sıra: #${idx + 1}</p>
            </div>
        `);
        
        stationMarkers.push(marker);
    });
    
    // Fit map bounds
    if (activePath.length > 0) {
        map.fitBounds(routePolyline.getBounds(), { padding: [40, 40] });
    }
    
    // Update distance indicator text in UI
    document.getElementById('route-distance-text').textContent = `${(totalDistance/1000).toFixed(2)} km`;
}

function precomputeSimulationPhysics() {
    if (activePath.length < 2) return;
    
    const V_max = maxSpeedKmh / 3.6; // Convert to m/s
    const dt = recordIntervalSec;    // Simulation step in seconds
    
    simulatedPoints = [];
    
    let s = 0; // current distance along path
    let v = 0; // current speed m/s
    let t = 0; // elapsed time in seconds
    let currentStationIndex = 0;
    let dwellTimer = 0; // remaining dwell timer
    
    // Add start point
    const headingStart = calculateBearing(activePath[0], activePath[1]);
    simulatedPoints.push({
        lat: activePath[0].lat,
        lon: activePath[0].lon,
        time: new Date(startDateTime.getTime()),
        speed: 0,
        heading: headingStart,
        distance: 0,
        stage: `Durakta Bekliyor (${activeStations[0].name})`,
        prevStation: activeStations[0].name,
        nextStation: activeStations[1] ? activeStations[1].name : "Varış"
    });
    
    const maxSteps = 100000;
    let stepCount = 0;
    
    while (s < totalDistance && stepCount < maxSteps) {
        stepCount++;
        let stage = "";
        let lat, lon, heading;
        
        // A. If we are currently waiting at a station
        if (dwellTimer > 0) {
            v = 0;
            dwellTimer -= dt;
            if (dwellTimer < 0) dwellTimer = 0;
            t += dt;
            
            const station = activeStations[currentStationIndex];
            lat = station.lat;
            lon = station.lon;
            stage = `Durakta Bekliyor (${station.name})`;
            
            const pIdx = findClosestPathIndex(lat, lon);
            const nextPathPt = activePath[Math.min(activePath.length - 1, pIdx + 1)];
            heading = calculateBearing(station, nextPathPt);
            
            simulatedPoints.push({
                lat: lat,
                lon: lon,
                time: new Date(startDateTime.getTime() + t * 1000),
                speed: 0,
                heading: heading,
                distance: s,
                stage: stage,
                prevStation: station.name,
                nextStation: (currentStationIndex + 1 < activeStations.length) ? activeStations[currentStationIndex + 1].name : "Varış"
            });
            continue;
        }
        
        // B. Moving. Find next station details
        let nextStationIndex = currentStationIndex + 1;
        if (nextStationIndex >= activeStations.length) nextStationIndex = activeStations.length - 1;
        const nextSt = activeStations[nextStationIndex];
        const d_next = nextSt.dist - s;
        
        // Braking distance calculation: d = v^2 / (2*a)
        const d_braking = (v * v) / (2 * decelMs2);
        
        if (d_next <= d_braking && d_next > 0) {
            // Decelerating to stop at next station
            v = Math.max(0.5, v - decelMs2 * dt); // Keep a small crawl speed to avoid stopping too early
            stage = "Yavaşlıyor";
        } else if (v < V_max) {
            // Accelerating
            v = Math.min(V_max, v + accelMs2 * dt);
            stage = "Hızlanıyor";
        } else {
            // Cruising at max speed (with minor speed variance of +/- 1.5 km/h for realism)
            const variance = 1.0 + (Math.sin(s / 80) * 0.015);
            v = Math.min(V_max * variance, V_max + 1);
            stage = "Seyir Halinde";
        }
        
        let ds = v * dt;
        let next_s = s + ds;
        
        // C. Check if we reached the station in this step
        if (next_s >= nextSt.dist) {
            // Snap to station
            s = nextSt.dist;
            v = 0;
            currentStationIndex = nextStationIndex;
            dwellTimer = (currentStationIndex === activeStations.length - 1) ? 0 : dwellTimeSec; // No dwell at destination
            t += dt;
            
            lat = nextSt.lat;
            lon = nextSt.lon;
            stage = (currentStationIndex === activeStations.length - 1) ? "Varış Durağına Ulaştı" : `Durağa Ulaştı (${nextSt.name})`;
            
            const pIdx = findClosestPathIndex(lat, lon);
            const nextPathPt = activePath[Math.min(activePath.length - 1, pIdx + 1)];
            heading = calculateBearing(nextSt, nextPathPt);
            
            simulatedPoints.push({
                lat: lat,
                lon: lon,
                time: new Date(startDateTime.getTime() + t * 1000),
                speed: 0,
                heading: heading,
                distance: s,
                stage: stage,
                prevStation: nextSt.name,
                nextStation: (currentStationIndex + 1 < activeStations.length) ? activeStations[currentStationIndex + 1].name : "Varış"
            });
            
            if (currentStationIndex === activeStations.length - 1) {
                // Terminate simulation
                break;
            }
            continue;
        }
        
        // D. Normal movement along high-resolution path
        s = next_s;
        t += dt;
        
        // Interpolate coordinate in high-resolution activePath
        let segIdx = 0;
        for (let i = 0; i < activePath.length - 1; i++) {
            if (s >= pathDistances[i] && s <= pathDistances[i+1]) {
                segIdx = i;
                break;
            }
        }
        
        const ptStart = activePath[segIdx];
        const ptEnd = activePath[segIdx + 1];
        const segLen = pathDistances[segIdx + 1] - pathDistances[segIdx];
        const ratio = (segLen > 0) ? (s - pathDistances[segIdx]) / segLen : 0;
        
        lat = ptStart.lat + ratio * (ptEnd.lat - ptStart.lat);
        lon = ptStart.lon + ratio * (ptEnd.lon - ptStart.lon);
        
        // Calculate bearing pointing to next point in route path
        heading = calculateBearing({ lat, lon }, ptEnd);
        
        simulatedPoints.push({
            lat: lat,
            lon: lon,
            time: new Date(startDateTime.getTime() + t * 1000),
            speed: v,
            heading: heading,
            distance: s,
            stage: stage,
            prevStation: activeStations[currentStationIndex].name,
            nextStation: nextSt.name
        });
    }
    
    // Draw initial bus position
    drawBusMarkerAtPoint(0);
    updateHUDDisplays(0);
}

function drawBusMarkerAtPoint(index) {
    if (simulatedPoints.length === 0) return;
    
    const pt = simulatedPoints[index];
    
    // Update marker coordinate
    if (busMarker) {
        busMarker.setLatLng([pt.lat, pt.lon]);
    } else {
        const busIcon = L.divIcon({
            className: 'custom-bus-marker-container',
            html: BUS_SVG,
            iconSize: [32, 32],
            iconAnchor: [16, 16]
        });
        busMarker = L.marker([pt.lat, pt.lon], { icon: busIcon }).addTo(map);
    }
    
    // Rotate the bus SVG icon
    const el = document.querySelector('.bus-marker-svg');
    if (el) {
        el.style.transform = `rotate(${pt.heading}deg)`;
    }
    
    // Update simulated progress path
    const passedPoints = simulatedPoints.slice(0, index + 1).map(p => [p.lat, p.lon]);
    if (simPolyline) {
        simPolyline.setLatLngs(passedPoints);
    }
    
    // Highlight passed stations on the map
    activeStations.forEach((st, idx) => {
        const dotEl = document.getElementById(`station-marker-${idx}`);
        if (dotEl) {
            if (pt.distance >= st.dist) {
                dotEl.classList.add('highlight');
            } else {
                dotEl.classList.remove('highlight');
            }
        }
    });
}

function updateHUDDisplays(index) {
    if (simulatedPoints.length === 0) return;
    
    const pt = simulatedPoints[index];
    
    // Current Speed in km/h
    const speedKmh = Math.round(pt.speed * 3.6);
    document.getElementById('hud-speed').textContent = speedKmh;
    
    // Status text
    document.getElementById('hud-state-display').textContent = pt.stage;
    
    // Elapsed Time
    const elapsedSec = (pt.time.getTime() - startDateTime.getTime()) / 1000;
    document.getElementById('hud-elapsed').textContent = formatTimeHMS(elapsedSec);
    
    // Distance Covered
    document.getElementById('hud-distance').textContent = `${(pt.distance / 1000).toFixed(2)} km`;
    
    // Stations HUD
    document.getElementById('hud-prev-station').textContent = pt.prevStation;
    document.getElementById('hud-next-station').textContent = pt.nextStation;
    
    // Station Progress bar
    let progressPercent = 0;
    const prevSt = activeStations.find(s => s.name === pt.prevStation);
    const nextSt = activeStations.find(s => s.name === pt.nextStation);
    
    if (prevSt && nextSt && nextSt.dist > prevSt.dist) {
        progressPercent = ((pt.distance - prevSt.dist) / (nextSt.dist - prevSt.dist)) * 100;
    } else if (pt.nextStation === "Varış") {
        progressPercent = 100;
    }
    
    document.getElementById('hud-progress-fill').style.width = `${Math.min(100, Math.max(0, progressPercent))}%`;
}

// Playback Loops
function togglePlayPause() {
    if (isPlaying) {
        pauseSimulation();
    } else {
        playSimulation();
    }
}

function playSimulation() {
    if (simulatedPoints.length === 0) return;
    
    isPlaying = true;
    setStatus('simulating');
    
    // Update play button layout
    const btn = document.getElementById('btn-play-pause');
    btn.innerHTML = `
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
            <rect x="6" y="4" width="4" height="16"></rect>
            <rect x="14" y="4" width="4" height="16"></rect>
        </svg>
        Duraklat
    `;
    
    // Loop interval based on multiplier
    // Since dt is recordIntervalSec (e.g. 1 sec), real speed is 1000ms.
    // If multiplier is 5x, interval should be 1000 / 5 = 200ms.
    const intervalMs = Math.max(10, (recordIntervalSec * 1000) / speedMultiplier);
    
    simTimer = setInterval(() => {
        currentPointIndex++;
        
        if (currentPointIndex >= simulatedPoints.length) {
            // End of simulation
            currentPointIndex = simulatedPoints.length - 1;
            stopSimulation();
            setStatus('ready');
            return;
        }
        
        drawBusMarkerAtPoint(currentPointIndex);
        updateHUDDisplays(currentPointIndex);
        
        // Auto-center map on bus marker during play
        if (busMarker) {
            map.panTo(busMarker.getLatLng());
        }
    }, intervalMs);
}

function pauseSimulation() {
    isPlaying = false;
    setStatus('paused');
    
    const btn = document.getElementById('btn-play-pause');
    btn.innerHTML = `
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
            <polygon points="5 3 19 12 5 21 5 3"></polygon>
        </svg>
        Başlat
    `;
    
    if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
    }
}

function stopSimulation() {
    isPlaying = false;
    if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
    }
    
    const btn = document.getElementById('btn-play-pause');
    if (btn) {
        btn.innerHTML = `
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
            Başlat
        `;
    }
}

function resetSimulation() {
    stopSimulation();
    currentPointIndex = 0;
    drawBusMarkerAtPoint(0);
    updateHUDDisplays(0);
    setStatus('ready');
    
    // Re-center map to show entire segment
    if (routePolyline) {
        map.fitBounds(routePolyline.getBounds(), { padding: [40, 40] });
    }
}

function setStatus(state) {
    const badge = document.getElementById('sim-status-badge');
    const txt = document.getElementById('status-text');
    
    badge.className = `status-badge ${state}`;
    
    if (state === 'ready') {
        txt.textContent = 'HAZIR';
    } else if (state === 'simulating') {
        txt.textContent = 'CANLI SİM';
    } else if (state === 'paused') {
        txt.textContent = 'DURAKLADI';
    }
}

// UI Event Listeners
function setupUIEventListeners() {
    // 1. Segment Control (Direction toggle)
    const btnForward = document.getElementById('btn-dir-forward');
    const btnReverse = document.getElementById('btn-dir-reverse');
    
    btnForward.addEventListener('click', () => {
        if (activeRouteKey !== 'forward') {
            activeRouteKey = 'forward';
            btnForward.classList.add('active');
            btnReverse.classList.remove('active');
            setupRouteSelectors();
        }
    });
    
    btnReverse.addEventListener('click', () => {
        if (activeRouteKey !== 'reverse') {
            activeRouteKey = 'reverse';
            btnReverse.classList.add('active');
            btnForward.classList.remove('active');
            setupRouteSelectors();
        }
    });
    
    // 2. Dropdown station selections
    document.getElementById('start-station-select').addEventListener('change', updateSelectedRouteSegment);
    document.getElementById('end-station-select').addEventListener('change', updateSelectedRouteSegment);
    
    // 3. Physics engine sliders
    const maxSpeedSlider = document.getElementById('max-speed-slider');
    maxSpeedSlider.addEventListener('input', (e) => {
        maxSpeedKmh = parseInt(e.target.value);
        document.getElementById('max-speed-val').textContent = `${maxSpeedKmh} km/h`;
        precomputeSimulationPhysics();
    });
    
    const accelSlider = document.getElementById('accel-slider');
    accelSlider.addEventListener('input', (e) => {
        accelMs2 = parseFloat(e.target.value);
        document.getElementById('accel-val').textContent = `${accelMs2} m/s²`;
        precomputeSimulationPhysics();
    });
    
    const decelSlider = document.getElementById('decel-slider');
    decelSlider.addEventListener('input', (e) => {
        decelMs2 = parseFloat(e.target.value);
        document.getElementById('decel-val').textContent = `${decelMs2} m/s²`;
        precomputeSimulationPhysics();
    });
    
    const dwellSlider = document.getElementById('dwell-slider');
    dwellSlider.addEventListener('input', (e) => {
        dwellTimeSec = parseInt(e.target.value);
        document.getElementById('dwell-val').textContent = `${dwellTimeSec} sn`;
        precomputeSimulationPhysics();
    });
    
    // 4. GPX Export Settings
    const intervalSlider = document.getElementById('interval-slider');
    intervalSlider.addEventListener('input', (e) => {
        recordIntervalSec = parseInt(e.target.value);
        document.getElementById('interval-val').textContent = `${recordIntervalSec} sn`;
        precomputeSimulationPhysics();
    });
    
    document.getElementById('gpx-format').addEventListener('change', (e) => {
        gpxFormat = e.target.value;
    });
    
    const timeInput = document.getElementById('start-time-input');
    timeInput.addEventListener('change', (e) => {
        startDateTime = new Date(e.target.value);
        precomputeSimulationPhysics();
    });
    
    document.getElementById('btn-set-now').addEventListener('click', (e) => {
        e.preventDefault();
        resetTimeInputToNow();
        precomputeSimulationPhysics();
    });
    
    // 5. Playback buttons
    document.getElementById('btn-play-pause').addEventListener('click', togglePlayPause);
    document.getElementById('btn-reset').addEventListener('click', resetSimulation);
    
    const speedSelect = document.getElementById('sim-speed-multiplier');
    speedSelect.addEventListener('change', (e) => {
        speedMultiplier = parseInt(e.target.value);
        if (isPlaying) {
            pauseSimulation();
            playSimulation();
        }
    });
    
    // 6. Export Button
    document.getElementById('btn-export-gpx').addEventListener('click', generateAndDownloadGPX);
}

// GPX Exporter Logic
function generateAndDownloadGPX() {
    if (simulatedPoints.length === 0) return;
    
    // To ensure AVD (Android Virtual Device) simulator compatibility, 
    // the GPX timestamps should start exactly at the current download time (now) 
    // rather than a stale/past startDateTime, otherwise the AVD player may disable playback.
    const downloadStartTime = new Date();
    const timeDiffOffset = downloadStartTime.getTime() - startDateTime.getTime();
    
    let gpxContent = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="IstanbulMetrobusGPXSimulator"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>Istanbul Metrobus Route Simulation</name>
    <desc>Simulated GPX track for Istanbul Metrobus line segment from ${activeStations[0].name} to ${activeStations[activeStations.length-1].name}</desc>
    <time>${downloadStartTime.toISOString().split('.')[0]}Z</time>
  </metadata>
  <trk>
    <name>Metrobüs - ${activeStations[0].name} ↔ ${activeStations[activeStations.length-1].name}</name>
    <trkseg>
`;
    
    simulatedPoints.forEach(pt => {
        // Shift time to be relative to the download start time
        const adjustedTime = new Date(pt.time.getTime() + timeDiffOffset);
        // Strip milliseconds to ensure AVD compatibility
        const isoTime = adjustedTime.toISOString().split('.')[0] + 'Z';
        
        gpxContent += `      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lon.toFixed(6)}">
        <time>${isoTime}</time>
`;
        
        if (gpxFormat === 'extended') {
            // Speed in Garmin extension needs to be in m/s (meters per second)
            gpxContent += `        <extensions>
          <gpxtpx:TrackPointExtension xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
            <gpxtpx:speed>${pt.speed.toFixed(2)}</gpxtpx:speed>
          </gpxtpx:TrackPointExtension>
        </extensions>
`;
        }
        
        gpxContent += `      </trkpt>\n`;
    });
    
    gpxContent += `    </trkseg>
  </trk>
</gpx>`;

    // Download Blob file in browser
    const blob = new Blob([gpxContent], { type: 'application/gpx+xml;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    
    // File name formatting
    const startNameClean = cleanStringForFileName(activeStations[0].name);
    const endNameClean = cleanStringForFileName(activeStations[activeStations.length-1].name);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = `34G_${startNameClean}_${endNameClean}.gpx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// Help Modal controls
function setupHelpModal() {
    const helpBtn = document.getElementById('btn-toggle-help');
    const helpModal = document.getElementById('help-modal');
    const closeBtn = document.getElementById('btn-close-help');
    
    helpBtn.addEventListener('click', () => {
        helpModal.classList.add('active');
    });
    
    closeBtn.addEventListener('click', () => {
        helpModal.classList.remove('active');
    });
    
    helpModal.addEventListener('click', (e) => {
        if (e.target === helpModal) {
            helpModal.classList.remove('active');
        }
    });
}
