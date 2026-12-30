(function () {
  "use strict";

  const DEFAULT_CENTER = [20.5937, 78.9629];
  const DEFAULT_ZOOM = 5;
  const SNAP_WARNING_M = 30;

  const MODE_LABELS = {
    normal: "Normal",
    earthquake: "Earthquake",
    flood: "Flood",
  };

  const VERDICT_COLORS = {
    safe: "#16a34a",
    caution: "#d97706",
    unsafe: "#dc2626",
  };

  const FEATURE_STYLES = {
    building: {
      color: "#334155",
      weight: 2,
      fillColor: "#64748b",
      fillOpacity: 0.55,
    },
    assembly_area: {
      color: "#15803d",
      weight: 2,
      fillColor: "#22c55e",
      fillOpacity: 0.4,
    },
    flood_zone: {
      color: "#1d4ed8",
      weight: 2,
      dashArray: "6 4",
      fillColor: "#3b82f6",
      fillOpacity: 0.4,
    },
    path: {
      color: "#d97706",
      weight: 6,
      opacity: 0.92,
    },
    pathBlocked: {
      color: "#dc2626",
      weight: 6,
      dashArray: "8 6",
      opacity: 1,
    },
    exit: {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: "#0d9488",
      fillOpacity: 1,
    },
    assembly: {
      radius: 10,
      color: "#ffffff",
      weight: 2.5,
      fillColor: VERDICT_COLORS.safe,
      fillOpacity: 1,
    },
    junction: {
      radius: 5,
      color: "#ffffff",
      weight: 1.5,
      fillColor: "#475569",
      fillOpacity: 1,
    },
  };

  const DEFAULT_STYLE = {
    color: "#6366f1",
    weight: 2,
    fillColor: "#818cf8",
    fillOpacity: 0.35,
  };

  const DEFAULT_POINT_STYLE = {
    radius: 6,
    color: "#ffffff",
    weight: 1.5,
    fillColor: "#6366f1",
    fillOpacity: 1,
  };

  // DOM references
  const mapStage = document.querySelector(".map-stage");
  const offlineBadge = document.getElementById("offline-badge");
  const mapStatus = document.getElementById("map-status");
  const startHint = document.getElementById("start-hint");
  const myLocationBtn = document.getElementById("my-location-btn");
  const setStartBtn = document.getElementById("set-start-btn");
  const routeBody = document.getElementById("route-body");
  const blockedSummary = document.getElementById("blocked-summary");
  const clearBlocksBtn = document.getElementById("clear-blocks-btn");
  const safetyPanel = document.getElementById("safety-panel");
  const safetyList = document.getElementById("safety-list");
  const safetyModeTag = document.getElementById("safety-mode-tag");
  const safetyToggle = document.getElementById("safety-toggle");
  const rawToggle = document.getElementById("raw-toggle");
  const rawBody = document.getElementById("raw-body");
  const rawSampleNote = document.getElementById("raw-sample-note");
  const rawStatus = document.getElementById("raw-status");
  const rawList = document.getElementById("raw-list");
  const rawAverage = document.getElementById("raw-average");
  const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

  const isSampleRawMode = new URLSearchParams(window.location.search).has(
    "sample"
  );

  const map = L.map("map", {
    zoomControl: true,
    center: DEFAULT_CENTER,
    zoom: DEFAULT_ZOOM,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const engine = window.RakshakEngine;

  // App state
  let campus = null;
  let activeMode = document.body.dataset.mode || "normal";
  let startLatLng = null;
  let isSettingStart = false;
  let geoWatchId = null;
  let hasCenteredOnGps = false;
  let startMarker = null;
  let routeLayer = null;
  let rawLayerGroup = null;
  let showRawPoints = false;

  const blockedPathIds = new Set();
  const pathLayersById = new Map();
  const assemblyMarkersById = new Map();
  const assemblyNamesById = new Map();

  function showError(message) {
    if (!mapStatus) return;
    mapStatus.textContent = message;
    mapStatus.hidden = false;
  }

  function clearError() {
    if (!mapStatus) return;
    mapStatus.textContent = "";
    mapStatus.hidden = true;
  }

  function formatMeters(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "—";
    }
    return value.toFixed(1) + " m";
  }

  function getKind(feature) {
    return feature && feature.properties && feature.properties.kind
      ? feature.properties.kind
      : "";
  }

  function buildPopupContent(title, detailText) {
    const container = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = title;
    container.appendChild(heading);

    if (detailText) {
      const detail = document.createElement("div");
      detail.textContent = detailText;
      container.appendChild(detail);
    }

    return container;
  }

  function getDestinationName(destinationId) {
    if (!destinationId) return "Unknown";
    if (campus && campus.pointsById && campus.pointsById.has(destinationId)) {
      const pt = campus.pointsById.get(destinationId);
      if (pt && pt.properties && pt.properties.name) {
        return pt.properties.name;
      }
    }
    return assemblyNamesById.get(destinationId) || destinationId;
  }

  function updateStartMarker() {
    if (!startLatLng) {
      if (startMarker) {
        map.removeLayer(startMarker);
        startMarker = null;
      }
      return;
    }

    const coords = [startLatLng.lat, startLatLng.lng];
    if (startMarker) {
      startMarker.setLatLng(coords);
    } else {
      startMarker = L.circleMarker(coords, {
        radius: 9,
        color: "#ffffff",
        weight: 3,
        fillColor: "#0ea5e9",
        fillOpacity: 1,
      })
        .bindPopup(buildPopupContent("Start"))
        .addTo(map);
    }
    startMarker.bringToFront();
  }

  function setStartMode(enabled) {
    isSettingStart = enabled;
    if (setStartBtn) {
      setStartBtn.classList.toggle("is-active", enabled);
      setStartBtn.setAttribute("aria-pressed", String(enabled));
    }
    if (mapStage) {
      mapStage.classList.toggle("is-setting-start", enabled);
    }
    if (startHint) {
      startHint.hidden = !enabled;
    }
  }

  function stopLocationTracking() {
    if (geoWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchId);
    }
    geoWatchId = null;
    hasCenteredOnGps = false;
    if (myLocationBtn) {
      myLocationBtn.classList.remove("is-active");
      myLocationBtn.setAttribute("aria-pressed", "false");
      myLocationBtn.textContent = "My location";
    }
  }

  function startLocationTracking() {
    if (!navigator.geolocation) {
      showError("Location is not supported on this device.");
      return;
    }

    clearError();
    setStartMode(false);
    hasCenteredOnGps = false;

    if (myLocationBtn) {
      myLocationBtn.classList.add("is-active");
      myLocationBtn.setAttribute("aria-pressed", "true");
      myLocationBtn.textContent = "Stop GPS";
    }

    geoWatchId = navigator.geolocation.watchPosition(
      function (pos) {
        clearError();
        startLatLng = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        updateStartMarker();
        if (!hasCenteredOnGps) {
          hasCenteredOnGps = true;
          map.panTo([startLatLng.lat, startLatLng.lng]);
        }
        recalculate();
      },
      function (err) {
        stopLocationTracking();
        showError(err && err.message ? err.message : "Could not get location.");
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );
  }

  function applyStartPoint(latlng) {
    startLatLng = { lat: latlng.lat, lng: latlng.lng };
    updateStartMarker();
    recalculate();
  }

  function updatePathStyles() {
    pathLayersById.forEach(function (layer, id) {
      const blocked = blockedPathIds.has(id);
      layer.setStyle(blocked ? FEATURE_STYLES.pathBlocked : FEATURE_STYLES.path);
    });

    if (blockedSummary && clearBlocksBtn) {
      const count = blockedPathIds.size;
      if (count > 0) {
        const list = Array.from(blockedPathIds).sort().join(", ");
        blockedSummary.textContent = "Blocked: " + list;
        blockedSummary.hidden = false;
        clearBlocksBtn.hidden = false;
      } else {
        blockedSummary.textContent = "";
        blockedSummary.hidden = true;
        clearBlocksBtn.hidden = true;
      }
    }
  }

  function togglePathBlocked(pathId) {
    if (!pathId) return;
    if (blockedPathIds.has(pathId)) {
      blockedPathIds.delete(pathId);
    } else {
      blockedPathIds.add(pathId);
    }
    updatePathStyles();
    recalculate();
  }

  function renderSafetyChecks() {
    if (safetyModeTag) {
      safetyModeTag.textContent = MODE_LABELS[activeMode] || activeMode;
    }

    if (!campus || !engine || !safetyList) return;

    const checks = engine.checkAssemblyPoints(campus, activeMode);
    safetyList.textContent = "";

    if (checks.length === 0) {
      const empty = document.createElement("li");
      empty.className = "panel-empty";
      empty.textContent = "No assembly points found.";
      safetyList.appendChild(empty);
      return;
    }

    checks.forEach(function (check) {
      const verdict = VERDICT_COLORS[check.verdict] ? check.verdict : "caution";
      const color = VERDICT_COLORS[verdict];
      const displayName =
        check.name || assemblyNamesById.get(check.id) || check.id;

      const marker = assemblyMarkersById.get(check.id);
      if (marker) {
        marker.setStyle({ fillColor: color });
        marker.bindPopup(
          buildPopupContent(
            displayName + " (" + check.id + ")",
            "Verdict: " + verdict.toUpperCase()
          )
        );
      }

      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "safety-item";

      const topRow = document.createElement("div");
      topRow.className = "safety-item-top";

      const nameEl = document.createElement("span");
      nameEl.className = "safety-item-name";
      nameEl.textContent = displayName + " (" + check.id + ")";

      const badge = document.createElement("span");
      badge.className = "pill";
      badge.dataset.level = verdict;
      badge.textContent = verdict;

      topRow.appendChild(nameEl);
      topRow.appendChild(badge);
      button.appendChild(topRow);

      const meta = document.createElement("div");
      meta.className = "safety-item-meta";
      meta.textContent =
        "Nearest building: " +
        formatMeters(check.distance_to_building_m) +
        " · Margin: " +
        formatMeters(check.margin_m) +
        " · Assigned: " +
        check.assigned_headcount +
        " / Capacity: " +
        check.capacity;
      button.appendChild(meta);

      if (Array.isArray(check.reasons) && check.reasons.length > 0) {
        const reasonsList = document.createElement("ul");
        reasonsList.className = "safety-item-reasons";
        check.reasons.forEach(function (reason) {
          const reasonItem = document.createElement("li");
          reasonItem.textContent = reason;
          reasonsList.appendChild(reasonItem);
        });
        button.appendChild(reasonsList);
      }

      button.addEventListener("click", function () {
        if (marker) {
          map.panTo(marker.getLatLng());
          marker.openPopup();
        }
      });

      item.appendChild(button);
      safetyList.appendChild(item);
    });
  }

  function renderRoute() {
    if (routeLayer) {
      map.removeLayer(routeLayer);
      routeLayer = null;
    }

    if (!routeBody) return;
    routeBody.textContent = "";

    if (!campus || !engine) {
      const msg = document.createElement("p");
      msg.className = "panel-empty";
      msg.textContent = "Loading map data...";
      routeBody.appendChild(msg);
      return;
    }

    if (!startLatLng) {
      const msg = document.createElement("p");
      msg.className = "panel-empty";
      msg.textContent = 'Tap "My location" or "Set start".';
      routeBody.appendChild(msg);
      return;
    }

    const blockedIds = Array.from(blockedPathIds);
    const route = engine.findRoute(campus, startLatLng, activeMode, blockedIds);

    if (!route) {
      const msg = document.createElement("p");
      msg.className = "route-alert route-alert--warn";
      msg.textContent = "No route found";
      routeBody.appendChild(msg);
      return;
    }

    // Swap engine [lng, lat] coordinates to Leaflet [lat, lng].
    const latLngs = route.coordinates.map(function (coord) {
      return [coord[1], coord[0]];
    });

    routeLayer = L.polyline(latLngs, {
      color: "#0ea5e9",
      weight: 7,
      opacity: 0.92,
      interactive: false,
    }).addTo(map);
    routeLayer.bringToFront();
    if (startMarker) {
      startMarker.bringToFront();
    }

    const headerRow = document.createElement("div");
    headerRow.className = "route-header-row";

    const destEl = document.createElement("span");
    destEl.className = "route-dest";
    destEl.textContent = getDestinationName(route.destination_id);

    const riskBadge = document.createElement("span");
    riskBadge.className = "pill";
    riskBadge.dataset.level = route.risk_level || "low";
    riskBadge.textContent = (route.risk_level || "low") + " risk";

    headerRow.appendChild(destEl);
    headerRow.appendChild(riskBadge);
    routeBody.appendChild(headerRow);

    const statsEl = document.createElement("div");
    statsEl.className = "route-stats";
    statsEl.textContent =
      "Distance: " +
      formatMeters(route.distance_m) +
      " · Risk: " +
      (route.risk_level || "low");
    routeBody.appendChild(statsEl);

    if (route.snap_distance_m > SNAP_WARNING_M) {
      const farEl = document.createElement("p");
      farEl.className = "route-alert route-alert--far";
      farEl.textContent = "You are far from any mapped path";
      routeBody.appendChild(farEl);
    }

    if (route.warning) {
      const warnEl = document.createElement("p");
      warnEl.className = "route-alert route-alert--warn";
      warnEl.textContent = route.warning;
      routeBody.appendChild(warnEl);
    }
  }

  function recalculate() {
    if (!campus || !engine) return;
    try {
      clearError();
      renderSafetyChecks();
      renderRoute();
    } catch (error) {
      console.error("Engine error:", error);
      showError(error && error.message ? error.message : String(error));
    }
  }

  function loadCampusData() {
    if (!engine) {
      showError("Engine failed to load. Check Turf.js and js/engine.js.");
      return;
    }

    Promise.all([
      fetch("data/campus.geojson").then(function (response) {
        if (!response.ok) {
          throw new Error("Could not load campus.geojson (HTTP " + response.status + ")");
        }
        return response.json();
      }),
      fetch("data/config.json").then(function (response) {
        if (!response.ok) {
          throw new Error("Could not load config.json (HTTP " + response.status + ")");
        }
        return response.json();
      }),
    ])
      .then(function (results) {
        const geojson = results[0];
        const config = results[1];

        campus = engine.loadCampus(geojson, config);
        clearError();

        pathLayersById.clear();
        assemblyMarkersById.clear();
        assemblyNamesById.clear();

        const campusLayer = L.geoJSON(geojson, {
          style: function (feature) {
            return FEATURE_STYLES[getKind(feature)] || DEFAULT_STYLE;
          },
          pointToLayer: function (feature, latlng) {
            const pointStyle =
              FEATURE_STYLES[getKind(feature)] || DEFAULT_POINT_STYLE;
            return L.circleMarker(latlng, pointStyle);
          },
          onEachFeature: function (feature, layer) {
            const props = feature.properties || {};
            const kind = getKind(feature);

            if (kind === "path" && props.id) {
              pathLayersById.set(props.id, layer);

              // Wide transparent hit area so paths are easy to tap on phones.
              const latLngs = feature.geometry.coordinates.map(function (c) {
                return [c[1], c[0]];
              });
              const hitLine = L.polyline(latLngs, {
                color: "#000000",
                weight: 24,
                opacity: 0,
              }).addTo(map);

              hitLine.on("click", function (event) {
                if (isSettingStart) {
                  applyStartPoint(event.latlng);
                  setStartMode(false);
                  return;
                }
                togglePathBlocked(props.id);
              });

              layer.on("click", function (event) {
                if (isSettingStart) {
                  applyStartPoint(event.latlng);
                  setStartMode(false);
                  return;
                }
                togglePathBlocked(props.id);
              });
              return;
            }

            if (kind === "assembly" && props.id) {
              assemblyMarkersById.set(props.id, layer);
              assemblyNamesById.set(props.id, props.name || props.id);
            }

            const labelText = props.name || props.kind;
            if (labelText) {
              layer.bindPopup(buildPopupContent(labelText));
            }

            layer.on("click", function (event) {
              if (isSettingStart) {
                L.DomEvent.stopPropagation(event);
                layer.closePopup();
                applyStartPoint(event.latlng);
                setStartMode(false);
              }
            });
          },
        }).addTo(map);

        updatePathStyles();
        recalculate();
        if (showRawPoints) {
          loadAndRenderRawPoints();
        }

        const bounds = campusLayer.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, {
            padding: [28, 28],
            maxZoom: 19,
          });
        }
      })
      .catch(function (error) {
        console.error("Failed to load campus:", error);
        showError(error && error.message ? error.message : String(error));
      });
  }

  // Events
  map.on("click", function (event) {
    if (!isSettingStart) return;
    applyStartPoint(event.latlng);
    setStartMode(false);
  });

  if (myLocationBtn) {
    myLocationBtn.addEventListener("click", function () {
      if (geoWatchId !== null) {
        stopLocationTracking();
      } else {
        startLocationTracking();
      }
    });
  }

  if (setStartBtn) {
    setStartBtn.addEventListener("click", function () {
      if (isSettingStart) {
        setStartMode(false);
      } else {
        stopLocationTracking();
        setStartMode(true);
      }
    });
  }

  if (clearBlocksBtn) {
    clearBlocksBtn.addEventListener("click", function () {
      blockedPathIds.clear();
      updatePathStyles();
      recalculate();
    });
  }

  if (safetyToggle && safetyPanel) {
    safetyToggle.addEventListener("click", function () {
      const collapsed = safetyPanel.classList.toggle("is-collapsed");
      safetyToggle.setAttribute("aria-expanded", String(!collapsed));
      safetyToggle.textContent = collapsed ? "Show" : "Hide";
      map.invalidateSize();
    });
  }

  function setMode(selectedMode) {
    activeMode = selectedMode;
    document.body.dataset.mode = selectedMode;

    modeButtons.forEach(function (button) {
      const isSelected = button.dataset.mode === selectedMode;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });

    recalculate();
  }

  modeButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      const mode = button.dataset.mode;
      if (mode) {
        setMode(mode);
      }
    });
  });

  function clearRawComparison() {
    if (rawLayerGroup) {
      map.removeLayer(rawLayerGroup);
      rawLayerGroup = null;
    }
    if (rawList) rawList.textContent = "";
    if (rawStatus) {
      rawStatus.textContent = "";
      rawStatus.hidden = true;
    }
    if (rawAverage) {
      rawAverage.textContent = "";
      rawAverage.hidden = true;
    }
    if (rawSampleNote) {
      rawSampleNote.hidden = true;
    }
  }

  function showNoRawPoints() {
    if (rawList) rawList.textContent = "";
    if (rawAverage) {
      rawAverage.textContent = "";
      rawAverage.hidden = true;
    }
    if (rawStatus) {
      rawStatus.textContent = "No raw points yet";
      rawStatus.hidden = false;
    }
  }

  function distanceBetweenCoordsM(coordA, coordB) {
    if (window.turf && typeof window.turf.distance === "function") {
      return window.turf.distance(
        window.turf.point(coordA),
        window.turf.point(coordB),
        { units: "meters" }
      );
    }
    const R = 6371000;
    const toRad = function (d) {
      return (d * Math.PI) / 180;
    };
    const dLat = toRad(coordB[1] - coordA[1]);
    const dLon = toRad(coordB[0] - coordA[0]);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(coordA[1])) *
        Math.cos(toRad(coordB[1])) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function loadAndRenderRawPoints() {
    clearRawComparison();

    if (!showRawPoints) {
      if (rawBody) rawBody.hidden = true;
      return;
    }

    if (rawBody) rawBody.hidden = false;
    if (rawSampleNote) rawSampleNote.hidden = !isSampleRawMode;

    if (!campus || !campus.pointsById) {
      showNoRawPoints();
      return;
    }

    const rawUrl = isSampleRawMode
      ? "data/raw_points.sample.geojson"
      : "data/raw_points.geojson";

    fetch(rawUrl)
      .then(function (response) {
        if (!response.ok) {
          throw new Error("Missing raw points file (HTTP " + response.status + ")");
        }
        return response.json();
      })
      .then(function (geojson) {
        if (!showRawPoints) return;

        const features =
          geojson && Array.isArray(geojson.features) ? geojson.features : [];
        const matches = [];

        features.forEach(function (feature) {
          if (
            !feature ||
            !feature.geometry ||
            feature.geometry.type !== "Point" ||
            !Array.isArray(feature.geometry.coordinates) ||
            feature.geometry.coordinates.length < 2
          ) {
            return;
          }
          const props = feature.properties || {};
          const id = props.id;
          if (!id || !campus.pointsById.has(id)) return;

          const campusFeature = campus.pointsById.get(id);
          const campusCoords = campusFeature.geometry.coordinates;
          const rawCoords = feature.geometry.coordinates;
          const offsetM = distanceBetweenCoordsM(rawCoords, campusCoords);

          matches.push({
            id: id,
            name:
              (campusFeature.properties && campusFeature.properties.name) ||
              props.name ||
              id,
            rawCoords: rawCoords,
            campusCoords: campusCoords,
            offsetM: offsetM,
          });
        });

        if (matches.length === 0) {
          showNoRawPoints();
          return;
        }

        if (rawStatus) rawStatus.hidden = true;
        rawLayerGroup = L.layerGroup().addTo(map);
        let totalOffset = 0;

        matches.forEach(function (match) {
          totalOffset += match.offsetM;
          const rawLatLng = [match.rawCoords[1], match.rawCoords[0]];
          const campusLatLng = [match.campusCoords[1], match.campusCoords[0]];

          L.polyline([rawLatLng, campusLatLng], {
            color: "#7c3aed",
            weight: 2.5,
            dashArray: "4 4",
            interactive: false,
          }).addTo(rawLayerGroup);

          const rawDot = L.circleMarker(rawLatLng, {
            radius: 7,
            color: "#7c3aed",
            weight: 3,
            fillColor: "#7c3aed",
            fillOpacity: 0,
          }).addTo(rawLayerGroup);

          const label =
            match.name + " (" + match.id + ") raw — offset " + formatMeters(match.offsetM);
          rawDot.bindPopup(
            buildPopupContent(
              label,
              isSampleRawMode ? "SAMPLE - not survey results" : null
            )
          );

          if (rawList) {
            const li = document.createElement("li");
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "raw-item";

            const nameSpan = document.createElement("span");
            nameSpan.textContent = match.name + " (" + match.id + ")";

            const offsetSpan = document.createElement("span");
            offsetSpan.className = "raw-item-offset";
            offsetSpan.textContent = formatMeters(match.offsetM);

            btn.appendChild(nameSpan);
            btn.appendChild(offsetSpan);
            btn.addEventListener("click", function () {
              map.panTo(rawLatLng);
              rawDot.openPopup();
            });

            li.appendChild(btn);
            rawList.appendChild(li);
          }
        });

        if (rawAverage) {
          const avg = totalOffset / matches.length;
          rawAverage.textContent =
            "Average offset: " + formatMeters(avg) + " (" + matches.length + " pts)";
          rawAverage.hidden = false;
        }
      })
      .catch(function (error) {
        if (!showRawPoints) return;
        console.warn("Raw points unavailable:", error);
        showNoRawPoints();
      });
  }

  function updateOfflineStatus() {
    const isOffline = !navigator.onLine;
    if (offlineBadge) {
      offlineBadge.hidden = !isOffline;
    }
    if (mapStage) {
      mapStage.classList.toggle("is-offline", isOffline);
    }
  }

  if (rawToggle) {
    rawToggle.addEventListener("click", function () {
      showRawPoints = !showRawPoints;
      rawToggle.classList.toggle("is-on", showRawPoints);
      rawToggle.setAttribute("aria-checked", String(showRawPoints));
      rawToggle.textContent = showRawPoints ? "On" : "Off";
      loadAndRenderRawPoints();
    });
  }

  window.addEventListener("online", updateOfflineStatus);
  window.addEventListener("offline", updateOfflineStatus);
  window.addEventListener("resize", function () {
    map.invalidateSize();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function (error) {
        console.warn("Service worker registration failed:", error);
      });
    });
  }

  updateOfflineStatus();
  setMode(activeMode);
  loadCampusData();
})();
