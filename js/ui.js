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
      radius: 9,
      color: "#ffffff",
      weight: 2,
      fillColor: "#16a34a",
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
            const labelText = props.name || props.kind;
            if (labelText) {
              const popupContent = document.createElement("strong");
              popupContent.textContent = labelText;
              layer.bindPopup(popupContent);
            }
          },
        }).addTo(map);

        const bounds = campusLayer.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, {
            paddingTopLeft: [24, 80],
            paddingBottomRight: [24, 100],
            maxZoom: 19,
          });
        }
      })
      .catch(function (error) {
        console.error("Failed to load data/campus.geojson:", error);
        showStatus("Could not load campus map data.");
      });
  }

  loadCampusData();

  const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

  function setMode(selectedMode) {
    document.body.dataset.mode = selectedMode;

    modeButtons.forEach(function (button) {
      const isSelected = button.dataset.mode === selectedMode;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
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
})();
