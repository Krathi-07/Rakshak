(function (global) {
  "use strict";

  // Placeholder engine for UI development and testing (DEMO DATA only).
  // Replace with the real teammate-owned engine when ready.

  const EARTH_RADIUS_M = 6371000;

  function toRadians(deg) {
    return (deg * Math.PI) / 180;
  }

  function haversineMeters(lon1, lat1, lon2, lat2) {
    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function polygonAreaM2(ring) {
    if (!Array.isArray(ring) || ring.length < 3) return 0;

    // Equirectangular projection around the ring's first vertex (accurate for small areas).
    const refLon = ring[0][0];
    const refLat = ring[0][1];
    const cosLat = Math.cos(toRadians(refLat));
    let sum = 0;

    for (let i = 0; i < ring.length - 1; i++) {
      const x1 = toRadians(ring[i][0] - refLon) * EARTH_RADIUS_M * cosLat;
      const y1 = toRadians(ring[i][1] - refLat) * EARTH_RADIUS_M;
      const x2 = toRadians(ring[i + 1][0] - refLon) * EARTH_RADIUS_M * cosLat;
      const y2 = toRadians(ring[i + 1][1] - refLat) * EARTH_RADIUS_M;
      sum += x1 * y2 - x2 * y1;
    }

    return Math.round(Math.abs(sum) / 2);
  }

  function lineLengthMeters(coords) {
    if (!Array.isArray(coords) || coords.length < 2) return 0;
    let total = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      total += haversineMeters(
        coords[i][0],
        coords[i][1],
        coords[i + 1][0],
        coords[i + 1][1]
      );
    }
    return Math.round(total);
  }

  function loadCampus(geojson, config) {
    const features =
      geojson && Array.isArray(geojson.features) ? geojson.features : [];

    function byKind(kind) {
      return features.filter(function (feature) {
        return feature && feature.properties && feature.properties.kind === kind;
      });
    }

    return {
      isDemo: true,
      geojson: geojson,
      config: config || {},
      buildings: byKind("building"),
      assemblyAreas: byKind("assembly_area"),
      assemblyPoints: byKind("assembly"),
      exits: byKind("exit"),
      paths: byKind("path"),
      floodZones: byKind("flood_zone"),
      junctions: byKind("junction"),
    };
  }

  function assignGroups(campus, mode, blockedPathIds) {
    const blocked = new Set(Array.isArray(blockedPathIds) ? blockedPathIds : []);
    const exits = campus && Array.isArray(campus.exits) ? campus.exits : [];
    const assemblyPoints =
      campus && Array.isArray(campus.assemblyPoints)
        ? campus.assemblyPoints
        : [];
    const paths = campus && Array.isArray(campus.paths) ? campus.paths : [];

    const hasOpenPath = paths.some(function (path) {
      const id = path.properties && path.properties.id;
      return !blocked.has(id);
    });

    if (assemblyPoints.length === 0 || (paths.length > 0 && !hasOpenPath)) {
      return exits.map(function (exit) {
        const props = exit.properties || {};
        return {
          exit_id: props.id || null,
          assembly_id: null,
          headcount: Number(props.headcount) || 0,
        };
      });
    }

    // Placeholder assignment: route exits to the first available assembly point.
    const targetId =
      (assemblyPoints[0].properties && assemblyPoints[0].properties.id) || null;

    return exits.map(function (exit) {
      const props = exit.properties || {};
      return {
        exit_id: props.id || null,
        assembly_id: targetId,
        headcount: Number(props.headcount) || 0,
      };
    });
  }

  function checkAssemblyPoints(campus, mode) {
    const currentMode = mode || "normal";
    const assemblyPoints =
      campus && Array.isArray(campus.assemblyPoints)
        ? campus.assemblyPoints
        : [];
    const assemblyAreas =
      campus && Array.isArray(campus.assemblyAreas) ? campus.assemblyAreas : [];
    const exits = campus && Array.isArray(campus.exits) ? campus.exits : [];
    const assignments = assignGroups(campus, currentMode, []);

    return assemblyPoints.map(function (point, index) {
      const props = point.properties || {};
      const id = props.id || "A" + (index + 1);
      const coords =
        point.geometry && Array.isArray(point.geometry.coordinates)
          ? point.geometry.coordinates
          : null;

      // Distance from the first exit (or 0 if unavailable).
      let distanceM = 0;
      if (
        coords &&
        exits.length > 0 &&
        exits[0].geometry &&
        Array.isArray(exits[0].geometry.coordinates)
      ) {
        const exitCoords = exits[0].geometry.coordinates;
        distanceM = Math.round(
          haversineMeters(exitCoords[0], exitCoords[1], coords[0], coords[1])
        );
      }

      // Rough area from a matching assembly_area polygon if present.
      const areaFeature = assemblyAreas.find(function (area) {
        return area.properties && area.properties.id === id;
      });
      const areaM2 =
        areaFeature &&
        areaFeature.geometry &&
        areaFeature.geometry.type === "Polygon" &&
        Array.isArray(areaFeature.geometry.coordinates)
          ? polygonAreaM2(areaFeature.geometry.coordinates[0])
          : 0;

      const capacity = areaM2 > 0 ? Math.max(10, Math.floor(areaM2 / 2)) : 60;
      const assignedHeadcount = assignments
        .filter(function (entry) {
          return entry.assembly_id === id;
        })
        .reduce(function (total, entry) {
          return total + (Number(entry.headcount) || 0);
        }, 0);

      let verdict = "safe";
      let marginM = 12;
      let inFloodZone = false;
      let reasons = ["DEMO: Clear access and sufficient space in normal mode."];

      if (currentMode === "earthquake") {
        verdict = "caution";
        marginM = 4;
        reasons = [
          "DEMO: Close to nearby building footprint — check debris clearance.",
        ];
      } else if (currentMode === "flood") {
        verdict = "unsafe";
        marginM = 0;
        inFloodZone = true;
        reasons = [
          "DEMO: Simulated flood-zone overlap in flood mode.",
          "DEMO: Choose elevated shelter if available.",
        ];
      }

      if (assignedHeadcount > capacity) {
        if (verdict === "safe") verdict = "caution";
        reasons.push("DEMO: Assigned headcount exceeds estimated capacity.");
      }

      return {
        id: id,
        verdict: verdict,
        reasons: reasons,
        distance_m: distanceM,
        margin_m: marginM,
        in_flood_zone: inFloodZone,
        area_m2: areaM2,
        capacity: capacity,
        assigned_headcount: assignedHeadcount,
      };
    });
  }

  function findRoute(campus, startLatLng, mode, blockedPathIds) {
    const currentMode = mode || "normal";
    const blocked = new Set(Array.isArray(blockedPathIds) ? blockedPathIds : []);
    const paths = campus && Array.isArray(campus.paths) ? campus.paths : [];
    const assemblyPoints =
      campus && Array.isArray(campus.assemblyPoints)
        ? campus.assemblyPoints
        : [];

    const openPath = paths.find(function (path) {
      const id = path.properties && path.properties.id;
      return (
        !blocked.has(id) &&
        path.geometry &&
        path.geometry.type === "LineString" &&
        Array.isArray(path.geometry.coordinates) &&
        path.geometry.coordinates.length >= 2
      );
    });

    if (!openPath) return null;

    const coords = openPath.geometry.coordinates.slice();
    const destinationId =
      assemblyPoints.length > 0 && assemblyPoints[0].properties
        ? assemblyPoints[0].properties.id || null
        : null;

    let risk = "low";
    let warning = null;

    if (currentMode === "earthquake") {
      risk = "medium";
      warning = "DEMO: Stay clear of building walls along this route.";
    } else if (currentMode === "flood") {
      risk = "high";
      warning = "DEMO: Low-lying path may be flooded; verify water depth.";
    }

    return {
      coordinates: coords,
      distance_m: lineLengthMeters(coords),
      destination_id: destinationId,
      risk: risk,
      warning: warning,
    };
  }

  global.RakshakEngine = {
    loadCampus: loadCampus,
    checkAssemblyPoints: checkAssemblyPoints,
    findRoute: findRoute,
    assignGroups: assignGroups,
  };
})(window);
