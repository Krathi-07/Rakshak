(function () {
  "use strict";

  // Placeholder map view until campus GeoJSON loads.
  const DEFAULT_CENTER = [20.5937, 78.9629];
  const DEFAULT_ZOOM = 5;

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

  const mapStatus = document.getElementById("map-status");
  const safetyPanel = document.getElementById("safety-panel");
  const safetyList = document.getElementById("safety-list");
  const safetyModeTag = document.getElementById("safety-mode-tag");
  const safetyToggle = document.getElementById("safety-toggle");
  const engine = window.RakshakEngine;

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
      fillOpacity: 0.45,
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
      weight: 4,
      opacity: 0.9,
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

  let campus = null;
  const assemblyMarkersById = new Map();
  const assemblyNamesById = new Map();

  function showStatus(message) {
    if (!mapStatus) return;
    mapStatus.textContent = message;
    mapStatus.hidden = false;
  }

  function hideStatus() {
    if (!mapStatus) return;
    mapStatus.textContent = "";
    mapStatus.hidden = true;
  }

  function getKind(feature) {
    return feature && feature.properties && feature.properties.kind
      ? feature.properties.kind
      : "";
  }

  function buildPopupContent(title, verdictText) {
    const container = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = title;
    container.appendChild(heading);

    if (verdictText) {
      const detail = document.createElement("div");
      detail.textContent = verdictText;
      container.appendChild(detail);
    }

    return container;
  }

  function renderSafetyChecks(mode) {
    if (safetyModeTag) {
      safetyModeTag.textContent = MODE_LABELS[mode] || mode;
    }

    if (!campus || !engine || !safetyList) return;

    const checks = engine.checkAssemblyPoints(campus, mode);
    safetyList.textContent = "";

    if (checks.length === 0) {
      const empty = document.createElement("li");
      empty.className = "safety-item-meta";
      empty.textContent = "No assembly points found in campus data.";
      safetyList.appendChild(empty);
      return;
    }

    checks.forEach(function (check) {
      const verdict = VERDICT_COLORS[check.verdict] ? check.verdict : "caution";
      const color = VERDICT_COLORS[verdict];
      const displayName =
        assemblyNamesById.get(check.id) || "Assembly " + check.id;

      // Update assembly marker colour and popup to match current mode verdict.
      const marker = assemblyMarkersById.get(check.id);
      if (marker) {
        marker.setStyle({ fillColor: color });
        marker.bindPopup(
          buildPopupContent(
            displayName + " (" + check.id + ")",
            "Verdict: " + verdict.toUpperCase() + " (DEMO DATA)"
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
      badge.className = "verdict-pill";
      badge.dataset.verdict = verdict;
      badge.textContent = verdict;

      topRow.appendChild(nameEl);
      topRow.appendChild(badge);
      button.appendChild(topRow);

      const meta = document.createElement("div");
      meta.className = "safety-item-meta";
      meta.textContent =
        "Dist " +
        check.distance_m +
        "m · Margin " +
        check.margin_m +
        "m · Area " +
        check.area_m2 +
        "m² · Cap " +
        check.assigned_headcount +
        "/" +
        check.capacity +
        (check.in_flood_zone ? " · Flood zone" : "");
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

  function loadCampusData() {
    // Leaflet's L.geoJSON expects GeoJSON [longitude, latitude] order natively.
    fetch("data/campus.geojson")
      .then(function (response) {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.json();
      })
      .then(function (geojson) {
        hideStatus();

        if (engine) {
          campus = engine.loadCampus(geojson, {});
        }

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
            const labelText = props.name || props.kind;

            if (kind === "assembly" && props.id) {
              assemblyMarkersById.set(props.id, layer);
              assemblyNamesById.set(props.id, props.name || props.id);
            }

            if (labelText) {
              layer.bindPopup(buildPopupContent(labelText));
            }
          },
        }).addTo(map);

        renderSafetyChecks(document.body.dataset.mode || "normal");

        const bounds = campusLayer.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, {
            paddingTopLeft: [24, 80],
            paddingBottomRight: [24, 220],
            maxZoom: 19,
          });
        }
      })
      .catch(function (error) {
        console.error("Failed to load data/campus.geojson:", error);
        showStatus("Could not load campus map data.");
      });
  }

  if (safetyToggle && safetyPanel) {
    safetyToggle.addEventListener("click", function () {
      const collapsed = safetyPanel.classList.toggle("is-collapsed");
      safetyToggle.setAttribute("aria-expanded", String(!collapsed));
      safetyToggle.textContent = collapsed ? "Show" : "Hide";
    });
  }

  const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

  function setMode(selectedMode) {
    document.body.dataset.mode = selectedMode;

    modeButtons.forEach(function (button) {
      const isSelected = button.dataset.mode === selectedMode;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });

    renderSafetyChecks(selectedMode);
  }

  modeButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      const mode = button.dataset.mode;
      if (mode) {
        setMode(mode);
      }
    });
  });

  // Ensure initial visual and ARIA state matches the default mode.
  setMode(document.body.dataset.mode || "normal");
  loadCampusData();
})();
