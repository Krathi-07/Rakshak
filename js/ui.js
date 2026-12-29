(function () {
  "use strict";

  // Placeholder map view until campus coordinates are supplied.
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
