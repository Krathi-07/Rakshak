(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    let turf;
    try {
      turf = require('@turf/turf');
    } catch (err) {
      throw new Error(
        'RakshakEngine requires Turf.js 7.2.0 (@turf/turf). ' +
        'Install it with: npm install --save-exact @turf/turf@7.2.0. ' +
        'Original error: ' + (err && err.message ? err.message : String(err))
      );
    }
    module.exports = factory(turf);
  } else {
    if (!root.turf) {
      throw new Error(
        'RakshakEngine requires Turf.js 7.2.0 loaded globally as window.turf before js/engine.js.'
      );
    }
    root.RakshakEngine = factory(root.turf);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (turf) {
  'use strict';

  const POINT_KINDS = new Set(['exit', 'assembly', 'junction']);
  const POLYGON_KINDS = new Set(['building', 'assembly_area', 'flood_zone']);
  const VALID_MODES = ['normal', 'earthquake', 'flood'];
  const SNAP_TOLERANCE_M = 3;
  const COORD_EPS = 1e-10;
  const START_NODE_ID = '__rakshak_start__';

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isValidCoord(coord) {
    return (
      Array.isArray(coord) &&
      coord.length >= 2 &&
      isFiniteNumber(coord[0]) &&
      isFiniteNumber(coord[1]) &&
      coord[0] >= -180 &&
      coord[0] <= 180 &&
      coord[1] >= -90 &&
      coord[1] <= 90
    );
  }

  function coordsEqual(a, b) {
    return Math.abs(a[0] - b[0]) <= COORD_EPS && Math.abs(a[1] - b[1]) <= COORD_EPS;
  }

  function describeFeature(feature, index) {
    const props = isPlainObject(feature && feature.properties) ? feature.properties : {};
    const parts = [];
    if (isNonEmptyString(props.kind)) {
      parts.push('kind="' + props.kind + '"');
    }
    if (isNonEmptyString(props.id)) {
      parts.push('id="' + props.id + '"');
    } else if (isNonEmptyString(props.name)) {
      parts.push('name="' + props.name + '"');
    }
    return parts.length > 0
      ? 'feature #' + index + ' (' + parts.join(', ') + ')'
      : 'feature #' + index;
  }

  function validateConfig(config) {
    if (!isPlainObject(config)) {
      throw new Error('Config error: config must be a JSON object.');
    }

    if (!isFiniteNumber(config.min_building_distance_m) || config.min_building_distance_m < 0) {
      throw new Error('Config error: min_building_distance_m must be a finite number >= 0.');
    }
    if (!isFiniteNumber(config.outline_error_m) || config.outline_error_m < 0) {
      throw new Error('Config error: outline_error_m must be a finite number >= 0.');
    }
    if (!isFiniteNumber(config.space_per_person_m2) || config.space_per_person_m2 <= 0) {
      throw new Error('Config error: space_per_person_m2 must be a finite number > 0.');
    }

    if (!isPlainObject(config.risk_weights)) {
      throw new Error('Config error: risk_weights must be an object.');
    }
    for (const mode of VALID_MODES) {
      const weights = config.risk_weights[mode];
      if (!isPlainObject(weights)) {
        throw new Error('Config error: risk_weights.' + mode + ' must be an object.');
      }
      const weightKeys = Object.keys(weights);
      if (weightKeys.length === 0) {
        throw new Error('Config error: risk_weights.' + mode + ' must define at least one weight.');
      }
      for (const key of weightKeys) {
        const w = weights[key];
        if (!isFiniteNumber(w) || w < 1) {
          throw new Error(
            'Config error: risk_weights.' + mode + '.' + key + ' must be a finite number >= 1.'
          );
        }
      }
    }
  }

  function validatePolygonGeometry(geometry, label) {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
      throw new Error('Invalid geometry on ' + label + ': Polygon must have at least one ring.');
    }
    for (let r = 0; r < geometry.coordinates.length; r++) {
      const ring = geometry.coordinates[r];
      if (!Array.isArray(ring) || ring.length < 4) {
        throw new Error(
          'Invalid geometry on ' + label + ': Polygon ring ' + r + ' must have at least 4 coordinates.'
        );
      }
      for (let c = 0; c < ring.length; c++) {
        if (!isValidCoord(ring[c])) {
          throw new Error(
            'Invalid geometry on ' + label + ': Polygon ring ' + r + ' coordinate ' + c + ' is not valid [lng, lat].'
          );
        }
      }
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new Error(
          'Invalid geometry on ' + label + ': Polygon ring ' + r + ' must be closed (first coordinate equals last).'
        );
      }
    }
  }

  function findNearestPoint(coord, points) {
    let nearest = null;
    let minDistance = Infinity;
    const target = turf.point(coord);
    for (const pt of points) {
      const d = turf.distance(target, pt, { units: 'meters' });
      if (d < minDistance) {
        minDistance = d;
        nearest = pt;
      }
    }
    return { point: nearest, distance_m: minDistance };
  }

  function polylineLengthMeters(coords) {
    if (coords.length < 2) {
      return 0;
    }
    let total = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      total += turf.distance(turf.point(coords[i]), turf.point(coords[i + 1]), {
        units: 'meters'
      });
    }
    return total;
  }

  /**
   * Builds an immutable base path graph from validated nodes and snapped paths,
   * preserving every vertex of each path's LineString geometry.
   */
  function buildGraph(pointsById, paths) {
    const nodes = new Map();
    for (const [id, feature] of pointsById.entries()) {
      nodes.set(id, {
        id: id,
        kind: feature.properties.kind,
        coord: feature.geometry.coordinates.slice(0, 2)
      });
    }

    const edges = [];
    for (const p of paths) {
      const coordsCopy = p.coordinates.map((c) => c.slice(0, 2));
      const lengthM = polylineLengthMeters(coordsCopy);
      edges.push({
        id: p.id,
        from: p.startNodeId,
        to: p.endNodeId,
        coordinates: coordsCopy,
        length_m: lengthM
      });
    }

    return {
      nodes: nodes,
      edges: edges
    };
  }

  /**
   * Splits a polyline at a snapped coordinate lying on segment [idx, idx + 1].
   */
  function splitPolyline(coords, snappedCoord, segIndex) {
    const clampedIndex = Math.max(0, Math.min(segIndex, coords.length - 2));

    const first = coords.slice(0, clampedIndex + 1).map((c) => c.slice(0, 2));
    if (!coordsEqual(first[first.length - 1], snappedCoord)) {
      first.push(snappedCoord.slice(0, 2));
    }

    const second = coords.slice(clampedIndex + 1).map((c) => c.slice(0, 2));
    if (!coordsEqual(second[0], snappedCoord)) {
      second.unshift(snappedCoord.slice(0, 2));
    }

    return {
      firstCoords: first,
      secondCoords: second
    };
  }

  const SEGMENT_SAMPLE_M = 2;

  function isPointNearAnyBuilding(pt, buildings, minDistM) {
    for (const bldg of buildings) {
      if (distancePointToPolygonEdgeMeters(pt, bldg) < minDistM) {
        return true;
      }
    }
    return false;
  }

  function isPointInAnyFloodZone(pt, floodZones) {
    for (const fz of floodZones) {
      if (turf.booleanPointInPolygon(pt, fz)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes real length (m), risk-weighted cost, and hazard-exposed lengths for a
   * polyline by sampling small chunks so risk weights apply only to the portion of
   * a path that is near a building or inside a flood zone.
   */
  function evaluatePolylineCost(coords, campus, mode) {
    const weights = (campus.config.risk_weights && campus.config.risk_weights[mode]) || {};
    const baseFactor = Math.max(1, isFiniteNumber(weights.base) ? weights.base : 1);
    const nearBldgWeight = Math.max(1, isFiniteNumber(weights.near_building) ? weights.near_building : 1);
    const floodWeight = Math.max(1, isFiniteNumber(weights.in_flood_zone) ? weights.in_flood_zone : 1);
    const minDist = campus.config.min_building_distance_m;

    let lengthM = 0;
    let cost = 0;
    let nearBuildingM = 0;
    let inFloodM = 0;

    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];
      const segLenM = turf.distance(turf.point(a), turf.point(b), { units: 'meters' });
      if (segLenM === 0) {
        continue;
      }

      const steps = Math.max(1, Math.ceil(segLenM / SEGMENT_SAMPLE_M));
      const chunkLenM = segLenM / steps;

      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const midPt = turf.point([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t
        ]);

        let factor = baseFactor;
        let nearBldg = false;
        let inFlood = false;

        if (nearBldgWeight > 1 && isPointNearAnyBuilding(midPt, campus.buildings, minDist)) {
          nearBldg = true;
          factor *= nearBldgWeight;
        }
        if (floodWeight > 1 && isPointInAnyFloodZone(midPt, campus.floodZones)) {
          inFlood = true;
          factor *= floodWeight;
        }

        lengthM += chunkLenM;
        cost += chunkLenM * factor;
        if (nearBldg) {
          nearBuildingM += chunkLenM;
        }
        if (inFlood) {
          inFloodM += chunkLenM;
        }
      }
    }

    return {
      length_m: lengthM,
      cost: Math.max(cost, lengthM), // cost factor is never below 1
      near_building_m: nearBuildingM,
      in_flood_m: inFloodM
    };
  }

  /**
   * Adds an undirected edge to an ephemeral adjacency map.
   */
  function addAdjacencyEdge(adj, from, to, pathId, coords, metrics) {
    if (!adj.has(from)) {
      adj.set(from, []);
    }
    if (!adj.has(to)) {
      adj.set(to, []);
    }
    adj.get(from).push({
      to: to,
      pathId: pathId,
      coordinates: coords,
      length_m: metrics.length_m,
      cost: metrics.cost,
      near_building_m: metrics.near_building_m,
      in_flood_m: metrics.in_flood_m
    });
    adj.get(to).push({
      to: from,
      pathId: pathId,
      coordinates: coords.slice().reverse(),
      length_m: metrics.length_m,
      cost: metrics.cost,
      near_building_m: metrics.near_building_m,
      in_flood_m: metrics.in_flood_m
    });
  }

  /**
   * Builds a per-call adjacency list excluding blocked paths, evaluates mode-specific
   * edge costs, and snaps the user's start position to the nearest open path without
   * mutating campus.
   */
  function buildSnappedOverlay(campus, startCoord, mode, blockedSet) {
    const openEdges = campus.graph.edges.filter((edge) => !blockedSet.has(edge.id));
    if (openEdges.length === 0) {
      return null;
    }

    const userPoint = turf.point(startCoord);
    let bestEdge = null;
    let bestSnapCoord = null;
    let bestSegIndex = 0;
    let bestGapM = Infinity;

    for (const edge of openEdges) {
      const line = turf.lineString(edge.coordinates);
      const snapped = turf.nearestPointOnLine(line, userPoint, { units: 'meters' });
      const snapCoord = snapped.geometry.coordinates.slice(0, 2);
      const gapM = turf.distance(userPoint, snapped, { units: 'meters' });

      if (gapM < bestGapM) {
        bestGapM = gapM;
        bestEdge = edge;
        bestSnapCoord = snapCoord;
        bestSegIndex = typeof snapped.properties.index === 'number'
          ? snapped.properties.index
          : 0;
      }
    }

    if (!bestEdge) {
      return null;
    }

    const adj = new Map();
    for (const nodeId of campus.graph.nodes.keys()) {
      adj.set(nodeId, []);
    }
    adj.set(START_NODE_ID, []);

    for (const edge of openEdges) {
      if (edge === bestEdge) {
        const split = splitPolyline(edge.coordinates, bestSnapCoord, bestSegIndex);
        const firstCoords = split.firstCoords.length >= 2
          ? split.firstCoords
          : [edge.coordinates[0].slice(0, 2), bestSnapCoord.slice(0, 2)];
        const secondCoords = split.secondCoords.length >= 2
          ? split.secondCoords
          : [bestSnapCoord.slice(0, 2), edge.coordinates[edge.coordinates.length - 1].slice(0, 2)];

        addAdjacencyEdge(
          adj,
          edge.from,
          START_NODE_ID,
          edge.id,
          firstCoords,
          evaluatePolylineCost(firstCoords, campus, mode)
        );
        addAdjacencyEdge(
          adj,
          START_NODE_ID,
          edge.to,
          edge.id,
          secondCoords,
          evaluatePolylineCost(secondCoords, campus, mode)
        );
      } else {
        addAdjacencyEdge(
          adj,
          edge.from,
          edge.to,
          edge.id,
          edge.coordinates,
          evaluatePolylineCost(edge.coordinates, campus, mode)
        );
      }
    }

    return {
      adj: adj,
      startNodeId: START_NODE_ID,
      snappedCoord: bestSnapCoord,
      snappedPathId: bestEdge.id,
      snapDistanceM: bestGapM
    };
  }

  /**
   * Weighted Dijkstra from startNodeId minimizing risk-weighted edge cost.
   */
  function runDijkstra(adj, startNodeId) {
    const cost = new Map();
    const prev = new Map();
    const visited = new Set();

    for (const nodeId of adj.keys()) {
      cost.set(nodeId, Infinity);
    }
    cost.set(startNodeId, 0);

    while (true) {
      let current = null;
      let currentCost = Infinity;

      for (const [nodeId, c] of cost.entries()) {
        if (!visited.has(nodeId) && c < currentCost) {
          currentCost = c;
          current = nodeId;
        }
      }

      if (current === null) {
        break;
      }

      visited.add(current);
      const neighbors = adj.get(current) || [];
      for (const edge of neighbors) {
        if (visited.has(edge.to)) {
          continue;
        }
        const alt = currentCost + edge.cost;
        if (alt < cost.get(edge.to)) {
          cost.set(edge.to, alt);
          prev.set(edge.to, { from: current, edge: edge });
        }
      }
    }

    return { cost: cost, prev: prev };
  }

  function reconstructRoute(prev, startNodeId, targetNodeId, userCoord, snappedCoord) {
    const segments = [];
    let lengthM = 0;
    let totalCost = 0;
    let nearBuildingM = 0;
    let inFloodM = 0;

    let curr = targetNodeId;
    while (curr !== startNodeId) {
      const step = prev.get(curr);
      if (!step) {
        return null;
      }
      segments.push(step.edge.coordinates);
      lengthM += step.edge.length_m;
      totalCost += step.edge.cost;
      nearBuildingM += step.edge.near_building_m;
      inFloodM += step.edge.in_flood_m;
      curr = step.from;
    }
    segments.reverse();

    const coords = [];
    coords.push(userCoord.slice(0, 2));
    if (!coordsEqual(userCoord, snappedCoord)) {
      coords.push(snappedCoord.slice(0, 2));
    }

    for (const seg of segments) {
      for (const pt of seg) {
        if (coords.length === 0 || !coordsEqual(coords[coords.length - 1], pt)) {
          coords.push(pt.slice(0, 2));
        }
      }
    }

    return {
      coordinates: coords,
      length_m: lengthM,
      cost: totalCost,
      near_building_m: nearBuildingM,
      in_flood_m: inFloodM
    };
  }

  function computeRiskLevel(destVerdict, routeLengthM, routeCost) {
    const ratio = routeLengthM > 0 ? routeCost / routeLengthM : 1;
    if (destVerdict === 'unsafe' || ratio >= 2.0) {
      return 'high';
    }
    if (destVerdict === 'caution' || ratio >= 1.25) {
      return 'medium';
    }
    return 'low';
  }

  /**
   * Phase 2 + 3: Validates campus GeoJSON and config, snaps path ends to points
   * within 3 m, and builds the immutable base path graph.
   * @param {object} geojson - GeoJSON FeatureCollection (longitude first).
   * @param {object} config - Safety thresholds and risk weights.
   * @returns {object} Validated campus object with path graph.
   */
  function loadCampus(geojson, config) {
    validateConfig(config);

    if (!isPlainObject(geojson) || geojson.type !== 'FeatureCollection') {
      throw new Error('GeoJSON error: root object must be a FeatureCollection.');
    }
    if (!Array.isArray(geojson.features)) {
      throw new Error('GeoJSON error: FeatureCollection must have a features array.');
    }

    const seenIds = new Set();
    const seenAssemblyAreaIds = new Set();

    const pointsById = new Map();
    const exits = [];
    const assemblies = [];
    const junctions = [];
    const allPoints = [];
    const rawPaths = [];
    const buildings = [];
    const assemblyAreasById = new Map();
    const floodZones = [];

    for (let i = 0; i < geojson.features.length; i++) {
      const feature = geojson.features[i];
      const label = describeFeature(feature, i);

      if (!isPlainObject(feature) || feature.type !== 'Feature') {
        throw new Error('Invalid ' + label + ': must be a GeoJSON Feature.');
      }
      if (!isPlainObject(feature.properties)) {
        throw new Error('Invalid ' + label + ': missing properties object.');
      }
      if (!isPlainObject(feature.geometry) || !isNonEmptyString(feature.geometry.type)) {
        throw new Error('Invalid ' + label + ': missing valid geometry.');
      }

      const props = feature.properties;
      const geom = feature.geometry;
      const kind = props.kind;

      if (!isNonEmptyString(kind)) {
        throw new Error('Missing kind on ' + label + '.');
      }

      if (POINT_KINDS.has(kind)) {
        if (geom.type !== 'Point') {
          throw new Error('Wrong geometry on ' + label + ': expected Point, got ' + geom.type + '.');
        }
        if (!isValidCoord(geom.coordinates)) {
          throw new Error('Invalid geometry on ' + label + ': Point coordinates must be valid [lng, lat].');
        }
        if (!isNonEmptyString(props.id)) {
          throw new Error('Missing id on ' + label + '.');
        }
        if (seenIds.has(props.id)) {
          throw new Error('Duplicate id "' + props.id + '" on ' + label + '.');
        }
        if (!isNonEmptyString(props.name)) {
          throw new Error('Missing name on ' + label + '.');
        }
        if (!isFiniteNumber(props.accuracy_m) || props.accuracy_m < 0) {
          throw new Error('Invalid accuracy_m on ' + label + ': must be a finite number >= 0.');
        }

        if (kind === 'exit') {
          if (!isFiniteNumber(props.headcount) || props.headcount < 0) {
            throw new Error('Invalid headcount on ' + label + ': exit requires a finite number >= 0.');
          }
          exits.push(feature);
        } else if (kind === 'assembly') {
          assemblies.push(feature);
        } else if (kind === 'junction') {
          junctions.push(feature);
        }

        seenIds.add(props.id);
        pointsById.set(props.id, feature);
        allPoints.push(feature);
      } else if (kind === 'path') {
        if (geom.type !== 'LineString') {
          throw new Error('Wrong geometry on ' + label + ': expected LineString, got ' + geom.type + '.');
        }
        if (!Array.isArray(geom.coordinates) || geom.coordinates.length < 2) {
          throw new Error('Invalid geometry on ' + label + ': LineString must have at least 2 coordinates.');
        }
        for (let c = 0; c < geom.coordinates.length; c++) {
          if (!isValidCoord(geom.coordinates[c])) {
            throw new Error(
              'Invalid geometry on ' + label + ': LineString coordinate ' + c + ' is not valid [lng, lat].'
            );
          }
        }
        if (!isNonEmptyString(props.id)) {
          throw new Error('Missing id on ' + label + '.');
        }
        if (seenIds.has(props.id)) {
          throw new Error('Duplicate id "' + props.id + '" on ' + label + '.');
        }
        seenIds.add(props.id);
        rawPaths.push(feature);
      } else if (POLYGON_KINDS.has(kind)) {
        if (geom.type !== 'Polygon') {
          throw new Error('Wrong geometry on ' + label + ': expected Polygon, got ' + geom.type + '.');
        }
        validatePolygonGeometry(geom, label);

        if (kind === 'building') {
          if (props.id !== undefined && props.id !== null) {
            if (!isNonEmptyString(props.id)) {
              throw new Error('Invalid id on ' + label + ': must be a non-empty string if provided.');
            }
            if (seenIds.has(props.id)) {
              throw new Error('Duplicate id "' + props.id + '" on ' + label + '.');
            }
            seenIds.add(props.id);
          }
          if (!isNonEmptyString(props.name)) {
            throw new Error('Missing name on ' + label + '.');
          }
          if (props.height_m !== undefined && props.height_m !== null) {
            if (!isFiniteNumber(props.height_m) || props.height_m < 0) {
              throw new Error('Invalid height_m on ' + label + ': must be a finite number >= 0.');
            }
          }
          buildings.push(feature);
        } else if (kind === 'assembly_area') {
          if (!isNonEmptyString(props.id)) {
            throw new Error('Missing id on ' + label + '.');
          }
          if (seenAssemblyAreaIds.has(props.id)) {
            throw new Error('Duplicate assembly_area id "' + props.id + '" on ' + label + '.');
          }
          seenAssemblyAreaIds.add(props.id);
          assemblyAreasById.set(props.id, feature);
        } else if (kind === 'flood_zone') {
          if (props.id !== undefined && props.id !== null) {
            if (!isNonEmptyString(props.id)) {
              throw new Error('Invalid id on ' + label + ': must be a non-empty string if provided.');
            }
            if (seenIds.has(props.id)) {
              throw new Error('Duplicate id "' + props.id + '" on ' + label + '.');
            }
            seenIds.add(props.id);
          }
          floodZones.push(feature);
        }
      } else {
        throw new Error('Unknown kind "' + kind + '" on ' + label + '.');
      }
    }

    // Validate matching assembly points and assembly_area polygons
    for (const [areaId] of assemblyAreasById.entries()) {
      const point = pointsById.get(areaId);
      if (!point || point.properties.kind !== 'assembly') {
        throw new Error(
          'Unmatched assembly_area id="' + areaId + '": no matching assembly point found.'
        );
      }
    }
    for (const asm of assemblies) {
      const asmId = asm.properties.id;
      if (!assemblyAreasById.has(asmId)) {
        throw new Error(
          'Unmatched assembly point id="' + asmId + '": no matching assembly_area polygon found.'
        );
      }
    }

    // Validate path endpoint snapping within 3 m
    const paths = [];
    for (const pathFeature of rawPaths) {
      const pid = pathFeature.properties.id;
      const coords = pathFeature.geometry.coordinates;
      if (allPoints.length === 0) {
        throw new Error(
          'Cannot snap path id="' + pid + '": no exit, assembly, or junction points exist.'
        );
      }

      const startSnap = findNearestPoint(coords[0], allPoints);
      if (startSnap.distance_m > SNAP_TOLERANCE_M) {
        throw new Error(
          'Path id="' + pid + '" start end is ' + startSnap.distance_m.toFixed(2) +
          ' m from the nearest point (id="' + startSnap.point.properties.id +
          '"), exceeding the ' + SNAP_TOLERANCE_M + ' m snap limit.'
        );
      }

      const endSnap = findNearestPoint(coords[coords.length - 1], allPoints);
      if (endSnap.distance_m > SNAP_TOLERANCE_M) {
        throw new Error(
          'Path id="' + pid + '" end is ' + endSnap.distance_m.toFixed(2) +
          ' m from the nearest point (id="' + endSnap.point.properties.id +
          '"), exceeding the ' + SNAP_TOLERANCE_M + ' m snap limit.'
        );
      }

      paths.push({
        feature: pathFeature,
        id: pid,
        coordinates: coords,
        startNodeId: startSnap.point.properties.id,
        endNodeId: endSnap.point.properties.id,
        startSnapDistanceM: startSnap.distance_m,
        endSnapDistanceM: endSnap.distance_m
      });
    }

    const graph = buildGraph(pointsById, paths);

    return {
      geojson: geojson,
      config: config,
      pointsById: pointsById,
      exits: exits,
      assemblies: assemblies,
      junctions: junctions,
      paths: paths,
      buildings: buildings,
      assemblyAreasById: assemblyAreasById,
      floodZones: floodZones,
      graph: graph
    };
  }

  const VERDICT_RANK = {
    safe: 0,
    caution: 1,
    unsafe: 2
  };

  function validateMode(mode) {
    const activeMode = mode === undefined ? 'normal' : mode;
    if (!VALID_MODES.includes(activeMode)) {
      throw new Error(
        'Invalid mode "' + activeMode + '": expected one of ' + VALID_MODES.join(', ') + '.'
      );
    }
    return activeMode;
  }

  function worstVerdict(a, b) {
    return VERDICT_RANK[b] > VERDICT_RANK[a] ? b : a;
  }

  /**
   * Shortest distance in meters from a Turf Point to a Polygon's outer/inner edges.
   * Returns 0 if the point lies inside or on the boundary of the polygon.
   */
  function distancePointToPolygonEdgeMeters(pt, polygonFeature) {
    if (turf.booleanPointInPolygon(pt, polygonFeature)) {
      return 0;
    }
    const boundary = turf.polygonToLine(polygonFeature);
    if (boundary.type === 'FeatureCollection') {
      let minDist = Infinity;
      for (const f of boundary.features) {
        const d = distancePointToLineFeatureMeters(pt, f);
        if (d < minDist) {
          minDist = d;
        }
      }
      return minDist;
    }
    return distancePointToLineFeatureMeters(pt, boundary);
  }

  function distancePointToLineFeatureMeters(pt, lineFeature) {
    if (lineFeature.geometry.type === 'MultiLineString') {
      let minDist = Infinity;
      for (const lineCoords of lineFeature.geometry.coordinates) {
        const d = turf.pointToLineDistance(pt, turf.lineString(lineCoords), {
          units: 'meters'
        });
        if (d < minDist) {
          minDist = d;
        }
      }
      return minDist;
    }
    return turf.pointToLineDistance(pt, lineFeature, { units: 'meters' });
  }

  /**
   * Builds a per-call adjacency list excluding blocked paths without snapping a
   * free user coordinate (used when routing directly from exit nodes).
   */
  function buildOpenAdjacency(campus, mode, blockedSet) {
    const openEdges = campus.graph.edges.filter((edge) => !blockedSet.has(edge.id));
    if (openEdges.length === 0) {
      return null;
    }

    const adj = new Map();
    for (const nodeId of campus.graph.nodes.keys()) {
      adj.set(nodeId, []);
    }

    for (const edge of openEdges) {
      addAdjacencyEdge(
        adj,
        edge.from,
        edge.to,
        edge.id,
        edge.coordinates,
        evaluatePolylineCost(edge.coordinates, campus, mode)
      );
    }

    return adj;
  }

  /**
   * Internal verdict computation with assigned_headcount left at 0 to avoid
   * circular calls between checkAssemblyPoints() and assignGroups().
   */
  function evaluateAssemblyPointsInternal(campus, activeMode) {
    const config = campus.config;
    const minDist = config.min_building_distance_m;
    const outlineErr = config.outline_error_m;
    const spacePerPerson = config.space_per_person_m2;

    return campus.assemblies.map((asmFeature) => {
      const props = asmFeature.properties;
      const id = props.id;
      const name = props.name;

      if (!isFiniteNumber(props.accuracy_m) || props.accuracy_m < 0) {
        throw new Error(
          'Missing or invalid accuracy_m on assembly point id="' + id +
          '": accuracy_m must be a finite number >= 0.'
        );
      }

      const pt = turf.point(asmFeature.geometry.coordinates.slice(0, 2));

      let nearestBuildingDist = Infinity;
      let nearestBuildingName = null;
      let insideBuilding = false;

      for (const bldg of campus.buildings) {
        const d = distancePointToPolygonEdgeMeters(pt, bldg);
        if (d < nearestBuildingDist) {
          nearestBuildingDist = d;
          nearestBuildingName = (bldg.properties && bldg.properties.name) || 'a building';
          if (d === 0) {
            insideBuilding = true;
          }
        }
      }

      const marginM = Number.isFinite(nearestBuildingDist)
        ? nearestBuildingDist - props.accuracy_m - outlineErr - minDist
        : Infinity;

      let inFloodZone = false;
      for (const fz of campus.floodZones) {
        if (turf.booleanPointInPolygon(pt, fz)) {
          inFloodZone = true;
          break;
        }
      }

      let verdict = 'safe';
      const reasons = [];

      if (insideBuilding) {
        verdict = worstVerdict(verdict, 'unsafe');
        reasons.push('Inside building "' + nearestBuildingName + '" (0 m clearance).');
      } else if (nearestBuildingDist < minDist) {
        verdict = worstVerdict(verdict, 'unsafe');
        reasons.push(
          'Too close to "' + nearestBuildingName + '" (' +
          nearestBuildingDist.toFixed(1) + ' m < ' + minDist + ' m minimum).'
        );
      } else if (marginM < 0) {
        verdict = worstVerdict(verdict, 'caution');
        reasons.push(
          'Distance to "' + nearestBuildingName + '" (' + nearestBuildingDist.toFixed(1) +
          ' m) passes raw minimum, but drops below it after survey and outline errors (margin ' +
          marginM.toFixed(1) + ' m).'
        );
      }

      if (inFloodZone) {
        if (activeMode === 'flood') {
          verdict = worstVerdict(verdict, 'unsafe');
          reasons.push('Inside a flood zone during flood mode.');
        } else {
          verdict = worstVerdict(verdict, 'caution');
          reasons.push('Inside a flood zone (flagged caution outside flood mode).');
        }
      }

      const areaPolygon = campus.assemblyAreasById.get(id);
      const areaM2 = areaPolygon ? turf.area(areaPolygon) : 0;
      const capacity = Math.floor(areaM2 / spacePerPerson);

      return {
        id: id,
        name: name,
        verdict: verdict,
        reasons: reasons,
        distance_to_building_m: nearestBuildingDist,
        margin_m: marginM,
        in_flood_zone: inFloodZone,
        area_m2: areaM2,
        capacity: capacity,
        assigned_headcount: 0
      };
    });
  }

  /**
   * Internal deterministic group assignment using precomputed verdicts.
   * Exits are processed in ascending id order so results are repeatable.
   */
  function assignGroupsInternal(campus, activeMode, blockedSet, verdicts) {
    const remainingCapacity = new Map();
    for (const v of verdicts) {
      remainingCapacity.set(v.id, v.capacity);
    }

    const adj = buildOpenAdjacency(campus, activeMode, blockedSet);
    const sortedExits = campus.exits.slice().sort((a, b) => {
      const idA = a.properties.id;
      const idB = b.properties.id;
      return idA < idB ? -1 : idA > idB ? 1 : 0;
    });

    const assignments = [];

    for (const exitFeature of sortedExits) {
      const exitId = exitFeature.properties.id;
      let remaining = exitFeature.properties.headcount;
      if (remaining <= 0) {
        continue;
      }

      if (!adj) {
        assignments.push({
          exit_id: exitId,
          assembly_id: null,
          headcount: remaining
        });
        continue;
      }

      const { cost } = runDijkstra(adj, exitId);

      const safeCandidates = [];
      const cautionCandidates = [];

      for (const v of verdicts) {
        if (v.verdict === 'unsafe') {
          continue;
        }
        const c = cost.get(v.id);
        if (c === undefined || !Number.isFinite(c)) {
          continue;
        }
        const entry = { id: v.id, cost: c };
        if (v.verdict === 'safe') {
          safeCandidates.push(entry);
        } else if (v.verdict === 'caution') {
          cautionCandidates.push(entry);
        }
      }

      const sortByCostThenId = (a, b) => {
        if (a.cost !== b.cost) {
          return a.cost - b.cost;
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      };
      safeCandidates.sort(sortByCostThenId);
      cautionCandidates.sort(sortByCostThenId);

      const orderedCandidates = safeCandidates.concat(cautionCandidates);

      for (const candidate of orderedCandidates) {
        if (remaining <= 0) {
          break;
        }
        const avail = remainingCapacity.get(candidate.id) || 0;
        if (avail <= 0) {
          continue;
        }
        const take = Math.min(remaining, avail);
        assignments.push({
          exit_id: exitId,
          assembly_id: candidate.id,
          headcount: take
        });
        remaining -= take;
        remainingCapacity.set(candidate.id, avail - take);
      }

      if (remaining > 0) {
        assignments.push({
          exit_id: exitId,
          assembly_id: null,
          headcount: remaining
        });
      }
    }

    return assignments;
  }

  /**
   * Phase 5 + 6: Evaluates each assembly point against buildings, error margins,
   * flood zones, and area capacity, and fills assigned_headcount (with no blocked
   * paths) without circular calls.
   * @param {object} campus - Output from loadCampus().
   * @param {"normal"|"earthquake"|"flood"} mode - Active hazard mode.
   * @returns {Array<object>} Assembly point verdict objects.
   */
  function checkAssemblyPoints(campus, mode) {
    const activeMode = validateMode(mode);
    const verdicts = evaluateAssemblyPointsInternal(campus, activeMode);
    const assignments = assignGroupsInternal(campus, activeMode, new Set(), verdicts);

    const assignedById = new Map();
    for (const a of assignments) {
      if (a.assembly_id !== null) {
        assignedById.set(
          a.assembly_id,
          (assignedById.get(a.assembly_id) || 0) + a.headcount
        );
      }
    }

    for (const v of verdicts) {
      v.assigned_headcount = assignedById.get(v.id) || 0;
    }

    return verdicts;
  }

  /**
   * Phase 4: Snaps start position onto the nearest unblocked path and picks the
   * lowest risk-weighted cost route to a safe assembly point (falling back to
   * caution, then unsafe, with plain-words warnings). Returns null only if no
   * assembly point is reachable.
   * @param {object} campus - Output from loadCampus().
   * @param {{lat: number, lng: number}} start - User position.
   * @param {"normal"|"earthquake"|"flood"} mode - Active hazard mode.
   * @param {Array<string>} blockedPathIds - Blocked path feature IDs.
   * @returns {object|null} Route object (with snap_distance_m) or null if unreachable.
   */
  function findRoute(campus, start, mode, blockedPathIds) {
    const activeMode = validateMode(mode);
    if (!start || !isFiniteNumber(start.lat) || !isFiniteNumber(start.lng)) {
      throw new Error('findRoute error: start must have finite lat and lng numbers.');
    }

    const userCoord = [start.lng, start.lat];
    const blockedSet = new Set(Array.isArray(blockedPathIds) ? blockedPathIds : []);
    const overlay = buildSnappedOverlay(campus, userCoord, activeMode, blockedSet);
    if (!overlay) {
      return null;
    }

    const verdicts = checkAssemblyPoints(campus, activeMode);
    const { cost, prev } = runDijkstra(overlay.adj, overlay.startNodeId);

    const tiers = ['safe', 'caution', 'unsafe'];
    let chosenVerdict = null;
    let bestCost = Infinity;

    for (const tier of tiers) {
      let tierBest = null;
      let tierBestCost = Infinity;
      for (const v of verdicts) {
        if (v.verdict !== tier) {
          continue;
        }
        const c = cost.get(v.id);
        if (c !== undefined && Number.isFinite(c) && c < tierBestCost) {
          tierBestCost = c;
          tierBest = v;
        }
      }
      if (tierBest !== null) {
        chosenVerdict = tierBest;
        bestCost = tierBestCost;
        break;
      }
    }

    if (chosenVerdict === null || !Number.isFinite(bestCost)) {
      return null;
    }

    const details = reconstructRoute(
      prev,
      overlay.startNodeId,
      chosenVerdict.id,
      userCoord,
      overlay.snappedCoord
    );
    if (!details) {
      return null;
    }

    const warnings = [];
    if (chosenVerdict.verdict === 'caution') {
      warnings.push(
        'No safe assembly point is reachable. Routing to caution point "' +
        chosenVerdict.name + '".'
      );
    } else if (chosenVerdict.verdict === 'unsafe') {
      warnings.push(
        'No safe or caution assembly point is reachable. Routing to unsafe point "' +
        chosenVerdict.name + '" as a last resort.'
      );
    }

    if (details.near_building_m > 0) {
      warnings.push(
        'Route passes near a building for ' + details.near_building_m.toFixed(1) + ' m.'
      );
    }
    if (details.in_flood_m > 0) {
      warnings.push(
        'Route crosses a flood zone for ' + details.in_flood_m.toFixed(1) + ' m.'
      );
    }

    return {
      coordinates: details.coordinates,
      distance_m: overlay.snapDistanceM + details.length_m,
      snap_distance_m: overlay.snapDistanceM,
      destination_id: chosenVerdict.id,
      risk_level: computeRiskLevel(chosenVerdict.verdict, details.length_m, details.cost),
      warning: warnings.length > 0 ? warnings.join(' ') : null
    };
  }

  /**
   * Phase 6: Sends each exit's headcount (processed in ascending exit id order)
   * to reachable safe assembly points ordered by route cost, within capacity,
   * splitting groups as needed. Uses caution points only after safe ones are full
   * or unreachable, never unsafe points. Unplaced people receive assembly_id: null.
   * @param {object} campus - Output from loadCampus().
   * @param {"normal"|"earthquake"|"flood"} mode - Active hazard mode.
   * @param {Array<string>} blockedPathIds - Blocked path feature IDs.
   * @returns {Array<{exit_id: string, assembly_id: string|null, headcount: number}>}
   */
  function assignGroups(campus, mode, blockedPathIds) {
    const activeMode = validateMode(mode);
    const blockedSet = new Set(Array.isArray(blockedPathIds) ? blockedPathIds : []);
    const verdicts = evaluateAssemblyPointsInternal(campus, activeMode);
    return assignGroupsInternal(campus, activeMode, blockedSet, verdicts);
  }

  return {
    loadCampus: loadCampus,
    checkAssemblyPoints: checkAssemblyPoints,
    findRoute: findRoute,
    assignGroups: assignGroups
  };
});
