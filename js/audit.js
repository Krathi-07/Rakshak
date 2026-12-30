(function () {
  "use strict";

  const MODES = [
    { id: "normal", label: "Normal" },
    { id: "earthquake", label: "Earthquake" },
    { id: "flood", label: "Flood" },
  ];

  const VERDICT_LABELS = {
    safe: "Safe",
    caution: "Caution",
    unsafe: "Unsafe",
  };

  const dateEl = document.getElementById("audit-date");
  const errorEl = document.getElementById("audit-error");
  const contentEl = document.getElementById("audit-content");
  const printBtn = document.getElementById("print-btn");

  if (dateEl) {
    const today = new Date();
    dateEl.textContent =
      "Date: " +
      today.toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
  }

  if (printBtn) {
    printBtn.addEventListener("click", function () {
      window.print();
    });
  }

  function showError(message) {
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
    if (contentEl) {
      contentEl.textContent = "";
    }
  }

  function formatNumber(value, decimals) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "—";
    }
    return value.toFixed(decimals);
  }

  function getPointLabel(campus, id) {
    if (!id) return "Not placed";
    if (campus.pointsById && campus.pointsById.has(id)) {
      const pt = campus.pointsById.get(id);
      if (pt && pt.properties && pt.properties.name) {
        return pt.properties.name + " (" + id + ")";
      }
    }
    return id;
  }

  function makeCell(text, className) {
    const td = document.createElement("td");
    if (className) td.className = className;
    td.textContent = text;
    return td;
  }

  function buildSafetyTable(campus, mode) {
    const section = document.createElement("section");
    section.className = "section";

    const heading = document.createElement("h2");
    heading.textContent = mode.label + " Mode — Assembly Point Checks";
    section.appendChild(heading);

    const checks = window.RakshakEngine.checkAssemblyPoints(campus, mode.id);

    if (checks.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-msg";
      empty.textContent = "No assembly points found.";
      section.appendChild(empty);
      return section;
    }

    const wrap = document.createElement("div");
    wrap.className = "table-wrap";

    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    [
      { label: "Assembly point", cls: "" },
      { label: "Verdict", cls: "" },
      { label: "Reasons", cls: "" },
      { label: "Nearest building (m)", cls: "num" },
      { label: "Margin (m)", cls: "num" },
      { label: "In flood zone", cls: "" },
      { label: "Area (m²)", cls: "num" },
      { label: "Capacity", cls: "num" },
      { label: "Assigned people", cls: "num" },
    ].forEach(function (col) {
      const th = document.createElement("th");
      th.textContent = col.label;
      if (col.cls) th.className = col.cls;
      headRow.appendChild(th);
    });

    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");

    checks.forEach(function (check) {
      const tr = document.createElement("tr");

      const pointName = check.name
        ? check.name + " (" + check.id + ")"
        : check.id;
      tr.appendChild(makeCell(pointName));

      const verdictTd = document.createElement("td");
      const verdictKey = VERDICT_LABELS[check.verdict]
        ? check.verdict
        : "caution";
      const badge = document.createElement("span");
      badge.className = "verdict verdict--" + verdictKey;
      badge.textContent = VERDICT_LABELS[verdictKey];
      verdictTd.appendChild(badge);
      tr.appendChild(verdictTd);

      const reasonsTd = document.createElement("td");
      if (Array.isArray(check.reasons) && check.reasons.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "reasons-list";
        check.reasons.forEach(function (reason) {
          const li = document.createElement("li");
          li.textContent = reason;
          ul.appendChild(li);
        });
        reasonsTd.appendChild(ul);
      } else {
        reasonsTd.textContent = "None";
      }
      tr.appendChild(reasonsTd);

      tr.appendChild(makeCell(formatNumber(check.distance_to_building_m, 1), "num"));
      tr.appendChild(makeCell(formatNumber(check.margin_m, 1), "num"));
      tr.appendChild(makeCell(check.in_flood_zone ? "Yes" : "No"));
      tr.appendChild(makeCell(formatNumber(check.area_m2, 1), "num"));
      tr.appendChild(makeCell(String(check.capacity), "num"));
      tr.appendChild(makeCell(String(check.assigned_headcount), "num"));

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    wrap.appendChild(table);
    section.appendChild(wrap);
    return section;
  }

  function buildGroupPlanSection(campus) {
    const section = document.createElement("section");
    section.className = "section";

    const heading = document.createElement("h2");
    heading.textContent = "Group Plan (assignGroups)";
    section.appendChild(heading);

    MODES.forEach(function (mode) {
      const subHeading = document.createElement("h3");
      subHeading.textContent = mode.label + " Mode";
      section.appendChild(subHeading);

      const assignments = window.RakshakEngine.assignGroups(
        campus,
        mode.id,
        []
      );

      if (assignments.length === 0) {
        const empty = document.createElement("p");
        empty.className = "empty-msg";
        empty.textContent = "No exits with people to assign.";
        section.appendChild(empty);
        return;
      }

      const wrap = document.createElement("div");
      wrap.className = "table-wrap";

      const table = document.createElement("table");
      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");

      [
        { label: "Exit", cls: "" },
        { label: "Assembly point", cls: "" },
        { label: "People", cls: "num" },
      ].forEach(function (col) {
        const th = document.createElement("th");
        th.textContent = col.label;
        if (col.cls) th.className = col.cls;
        headRow.appendChild(th);
      });

      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");

      assignments.forEach(function (entry) {
        const tr = document.createElement("tr");
        tr.appendChild(makeCell(getPointLabel(campus, entry.exit_id)));

        if (entry.assembly_id === null || entry.assembly_id === undefined) {
          tr.appendChild(makeCell("Not placed", "not-placed"));
        } else {
          tr.appendChild(makeCell(getPointLabel(campus, entry.assembly_id)));
        }

        tr.appendChild(makeCell(String(entry.headcount), "num"));
        tbody.appendChild(tr);
      });

      table.appendChild(tbody);
      wrap.appendChild(table);
      section.appendChild(wrap);
    });

    return section;
  }

  function buildConfigSection(config) {
    const section = document.createElement("section");
    section.className = "section";

    const heading = document.createElement("h2");
    heading.textContent = "Config Limits Used";
    section.appendChild(heading);

    const list = document.createElement("ul");
    list.className = "config-list";

    const items = [
      "Minimum building distance: " + config.min_building_distance_m + " m",
      "Building outline error: " + config.outline_error_m + " m",
      "Space per person: " + config.space_per_person_m2 + " m²",
    ];

    if (config.risk_weights) {
      MODES.forEach(function (mode) {
        const w = config.risk_weights[mode.id];
        if (w) {
          const pairs = Object.keys(w).map(function (key) {
            return key + ": " + w[key];
          });
          items.push("Risk weights (" + mode.label + "): " + pairs.join(", "));
        }
      });
    }

    items.forEach(function (text) {
      const li = document.createElement("li");
      li.textContent = text;
      list.appendChild(li);
    });

    section.appendChild(list);

    if (config._note) {
      const note = document.createElement("p");
      note.className = "config-note";
      note.textContent = config._note;
      section.appendChild(note);
    }

    return section;
  }

  function runAudit() {
    if (!window.RakshakEngine) {
      showError("Engine failed to load. Check Turf.js and js/engine.js.");
      return;
    }

    Promise.all([
      fetch("data/campus.geojson").then(function (response) {
        if (!response.ok) {
          throw new Error(
            "Could not load data/campus.geojson (HTTP " + response.status + ")"
          );
        }
        return response.json();
      }),
      fetch("data/config.json").then(function (response) {
        if (!response.ok) {
          throw new Error(
            "Could not load data/config.json (HTTP " + response.status + ")"
          );
        }
        return response.json();
      }),
    ])
      .then(function (results) {
        const geojson = results[0];
        const config = results[1];
        const campus = window.RakshakEngine.loadCampus(geojson, config);

        if (!contentEl) return;
        contentEl.textContent = "";

        MODES.forEach(function (mode) {
          contentEl.appendChild(buildSafetyTable(campus, mode));
        });

        contentEl.appendChild(buildGroupPlanSection(campus));
        contentEl.appendChild(buildConfigSection(config));
      })
      .catch(function (error) {
        console.error("Audit failed:", error);
        showError(error && error.message ? error.message : String(error));
      });
  }

  runAudit();
})();
