import {
  AreaSummary,
  CadProject,
  Setbacks,
  ValidationRuleResult,
} from '../types/cad';
import {
  computePerpendicularOffsetPolygon,
  entityArea,
  entityBounds,
  getRectCorners,
  isBoxInside,
  isPointInPolygon,
  polygonArea,
  resolveEdgeConfigs,
  round2,
  sanitizePolygon,
  SQM_TO_SQYD,
} from './geometry';

/**
 * Telangana Building Rules — G.O.Ms.No.168 Table-III (Non-High-Rise) & Table-IV (High-Rise)
 * Calculates minimum required front, side, and rear setbacks in meters.
 */
export function calculateRequiredSetbacks(
  netPlotAreaSqm: number,
  buildingHeightExclStilt: number,
  roadWidth: number
): Setbacks {
  // High-rise (> 18m) triggers Table-IV uniform all-round setbacks
  if (buildingHeightExclStilt > 18) {
    const uniform =
      buildingHeightExclStilt <= 21
        ? 7.0
        : buildingHeightExclStilt <= 24
        ? 8.0
        : buildingHeightExclStilt <= 30
        ? 9.0
        : 10.0;
    return {
      front: Math.max(uniform, roadWidth >= 24 ? 7.5 : uniform),
      rear: uniform,
      left: uniform,
      right: uniform,
    };
  }

  // Front setback based on abutting road width
  let front = 1.5;
  if (roadWidth <= 9) {
    front = netPlotAreaSqm < 100 ? 1.5 : 2.0;
  } else if (roadWidth <= 12) {
    front = 3.0;
  } else if (roadWidth <= 18) {
    front = 4.0;
  } else if (roadWidth <= 24) {
    front = 5.0;
  } else if (roadWidth <= 30) {
    front = 6.0;
  } else {
    front = 7.5;
  }

  // Side & rear setbacks based on plot area & height slab
  let sideRear = 1.5;
  if (netPlotAreaSqm < 50) {
    sideRear = 0;
  } else if (netPlotAreaSqm <= 100) {
    sideRear = buildingHeightExclStilt <= 7 ? 0.5 : 1.0;
  } else if (netPlotAreaSqm <= 200) {
    sideRear = buildingHeightExclStilt <= 10 ? 1.0 : 1.5;
  } else if (netPlotAreaSqm <= 300) {
    sideRear = buildingHeightExclStilt <= 10 ? 1.0 : 1.5;
  } else if (netPlotAreaSqm <= 400) {
    sideRear = buildingHeightExclStilt <= 7 ? 1.5 : 2.0;
  } else if (netPlotAreaSqm <= 500) {
    sideRear = buildingHeightExclStilt <= 7 ? 2.0 : 2.5;
  } else if (netPlotAreaSqm <= 750) {
    sideRear = buildingHeightExclStilt <= 12 ? 3.0 : 3.5;
  } else if (netPlotAreaSqm <= 1000) {
    sideRear = buildingHeightExclStilt <= 12 ? 3.5 : 4.0;
  } else {
    sideRear = buildingHeightExclStilt <= 15 ? 4.5 : 5.0;
  }

  return {
    front: round2(front),
    rear: round2(sideRear),
    left: round2(sideRear),
    right: round2(sideRear),
  };
}

export function getSetbackEnvelopeBounds(project: CadProject): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const { plotWidth, plotDepth, roadSide, roadWideningDepth, setbacks } =
    project.site;
  let minX = 0;
  let minY = 0;
  let maxX = plotWidth;
  let maxY = plotDepth;

  if (roadSide === 'south') {
    minY += roadWideningDepth + setbacks.front;
    maxY -= setbacks.rear;
    minX += setbacks.left;
    maxX -= setbacks.right;
  } else if (roadSide === 'north') {
    maxY -= roadWideningDepth + setbacks.front;
    minY += setbacks.rear;
    minX += setbacks.left;
    maxX -= setbacks.right;
  } else if (roadSide === 'east') {
    maxX -= roadWideningDepth + setbacks.front;
    minX += setbacks.rear;
    minY += setbacks.right;
    maxY -= setbacks.left;
  } else {
    minX += roadWideningDepth + setbacks.front;
    maxX -= setbacks.rear;
    minY += setbacks.left;
    maxY -= setbacks.right;
  }

  return {
    minX: round2(minX),
    minY: round2(minY),
    maxX: round2(maxX),
    maxY: round2(maxY),
  };
}

export function computeAreaSummary(project: CadProject): AreaSummary {
  const { site, entities, floorLevels, projectType } = project;

  const rawPlotAreaSqm =
    site.plotPolygon.length >= 3
      ? polygonArea(site.plotPolygon)
      : site.plotWidth * site.plotDepth;

  const roadEdgeLen =
    site.roadSide === 'north' || site.roadSide === 'south'
      ? site.plotWidth
      : site.plotDepth;
  const roadWideningAreaSqm = Math.min(
    rawPlotAreaSqm * 0.4,
    site.roadWideningDepth * roadEdgeLen
  );
  const netPlotAreaSqm = Math.max(0, rawPlotAreaSqm - roadWideningAreaSqm);

  // Proposed footprint on site plan
  const proposedEntities = entities.filter(
    (e) => e.sheet === 'site_plan' && e.layer === 'BN_ProposedWork'
  );
  const groundCoverageSqm = proposedEntities.reduce(
    (sum, e) => sum + entityArea(e),
    0
  );
  const groundCoveragePct =
    netPlotAreaSqm > 0 ? (groundCoverageSqm / netPlotAreaSqm) * 100 : 0;

  // Heights
  const buildingHeightExclStilt = round2(
    site.plinthHeight +
      floorLevels.reduce((acc, f) => acc + f.height, 0)
  );
  const totalHeightInclStilt = round2(
    buildingHeightExclStilt + (site.hasStilt ? site.stiltHeight : 0)
  );

  // Floor-wise BUA
  let residentialBuaSqm = 0;
  let commercialBuaSqm = 0;
  const floorWiseBua = floorLevels.map((lvl) => {
    const res = entities
      .filter(
        (e) =>
          e.sheet === 'floor_plan' &&
          (e.levelIndex ?? 0) === lvl.index &&
          e.layer === 'BN_ResidentialBUA'
      )
      .reduce((s, e) => s + entityArea(e), 0);
    const com = entities
      .filter(
        (e) =>
          e.sheet === 'floor_plan' &&
          (e.levelIndex ?? 0) === lvl.index &&
          e.layer === 'BN_CommercialBUA'
      )
      .reduce((s, e) => s + entityArea(e), 0);
    residentialBuaSqm += res;
    commercialBuaSqm += com;
    return {
      floorName: lvl.name,
      residentialSqm: round2(res),
      commercialSqm: round2(com),
      totalSqm: round2(res + com),
    };
  });

  const totalBuaSqm = round2(residentialBuaSqm + commercialBuaSqm);

  // Mortgage
  const mortgageEntities = entities.filter((e) => e.layer === 'BN_Mortgage');
  const mortgageAreaSqm = round2(
    mortgageEntities.reduce((s, e) => s + entityArea(e), 0)
  );

  // Layout stats
  const subPlots = entities.filter(
    (e) => e.sheet === 'master_layout' && e.layer === 'BN_SubPlot'
  );
  const subPlotAreaSqm = round2(
    subPlots.reduce((s, e) => s + entityArea(e), 0)
  );
  const openSpaceSqm = round2(
    entities
      .filter((e) => e.sheet === 'master_layout' && e.layer === 'BN_OpenSpace')
      .reduce((s, e) => s + entityArea(e), 0)
  );
  const utilitiesSqm = round2(
    entities
      .filter((e) => e.sheet === 'master_layout' && e.layer === 'BN_Utilities')
      .reduce((s, e) => s + entityArea(e), 0)
  );
  const socialInfraSqm = round2(
    entities
      .filter(
        (e) => e.sheet === 'master_layout' && e.layer === 'BN_SocialInfra'
      )
      .reduce((s, e) => s + entityArea(e), 0)
  );
  const internalRoadAreaSqm = round2(
    entities
      .filter(
        (e) => e.sheet === 'master_layout' && e.layer === 'BN_InternalRoad'
      )
      .reduce((s, e) => s + entityArea(e), 0)
  );

  const openSpacePct =
    netPlotAreaSqm > 0 ? (openSpaceSqm / netPlotAreaSqm) * 100 : 0;

  // Required mortgage: 10% of BUA for building permission (if plot > 200 sqm), 15% of plotted area for layouts
  const mortgageRequiredSqm =
    projectType === 'layout_permission'
      ? round2(subPlotAreaSqm * 0.15)
      : netPlotAreaSqm > 200
      ? round2(totalBuaSqm * 0.1)
      : 0;

  // Parking ECS (approx 1 ECS per 100 sqm residential, 1 per 50 sqm commercial, plus 10% visitor)
  const parkingRequiredEcs =
    projectType === 'layout_permission'
      ? 0
      : Math.max(
          1,
          Math.ceil(residentialBuaSqm / 110 + commercialBuaSqm / 55)
        );
  const parkingProvidedEcs = entities.filter(
    (e) => e.layer === 'BN_ParkingUnit'
  ).length;
  const visitorParkingEcs = entities.filter(
    (e) => e.layer === 'BN_VisitorParking'
  ).length;

  const achievedFar = netPlotAreaSqm > 0 ? round2(totalBuaSqm / netPlotAreaSqm) : 0;
  const requiredSetbacks = calculateRequiredSetbacks(
    netPlotAreaSqm,
    buildingHeightExclStilt,
    site.roadWidth
  );

  return {
    rawPlotAreaSqm: round2(rawPlotAreaSqm),
    roadWideningAreaSqm: round2(roadWideningAreaSqm),
    netPlotAreaSqm: round2(netPlotAreaSqm),
    netPlotAreaSqyd: round2(netPlotAreaSqm * SQM_TO_SQYD),
    groundCoverageSqm: round2(groundCoverageSqm),
    groundCoveragePct: round2(groundCoveragePct),
    residentialBuaSqm: round2(residentialBuaSqm),
    commercialBuaSqm: round2(commercialBuaSqm),
    totalBuaSqm,
    mortgageAreaSqm,
    mortgageRequiredSqm,
    buildingHeightExclStilt,
    totalHeightInclStilt,
    achievedFar,
    parkingRequiredEcs,
    parkingProvidedEcs,
    visitorParkingEcs,
    openSpaceSqm,
    openSpacePct: round2(openSpacePct),
    utilitiesSqm,
    socialInfraSqm,
    subPlotCount: subPlots.length,
    subPlotAreaSqm,
    internalRoadAreaSqm,
    requiredSetbacks,
    floorWiseBua,
  };
}

export function runPreScrutinyValidation(
  project: CadProject
): ValidationRuleResult[] {
  const { site, entities, projectType } = project;
  const summary = computeAreaSummary(project);
  const req = summary.requiredSetbacks;
  const results: ValidationRuleResult[] = [];

  // 1. Origin Alignment
  const plotEntity = entities.find(
    (e) => e.sheet === 'site_plan' && e.layer === 'BN_Plot'
  );
  const plotBounds = plotEntity ? entityBounds(plotEntity) : null;
  const nearOrigin =
    plotBounds !== null &&
    Math.abs(plotBounds.minX) <= 5 &&
    Math.abs(plotBounds.minY) <= 5;
  results.push({
    id: 'origin_alignment',
    category: 'Geometry & Origin',
    title: 'Drawing Origin Alignment (0,0)',
    status: plotEntity ? (nearOrigin ? 'pass' : 'warn') : 'fail',
    required: 'Base point near (0,0)',
    actual: plotBounds
      ? `(${round2(plotBounds.minX)}, ${round2(plotBounds.minY)})`
      : 'Missing BN_Plot',
    reference: 'BuildNow CAD Init Guide',
    sheet: 'site_plan',
    layers: ['BN_Plot'],
    message: plotEntity
      ? nearOrigin
        ? 'Plot base point is properly anchored at the CAD origin.'
        : 'Move plot closer to (0,0) before running BuildNow server scrutiny.'
      : 'Draw a closed plot boundary on layer BN_Plot.',
  });

  // 2. Site Plan Essential Layers
  const hasNetPlot = entities.some((e) => e.layer === 'BN_NetPlot');
  const hasRoad = entities.some((e) => e.layer === 'BN_MainRoad');
  const hasDirection = entities.some((e) => e.layer === 'BN_DirectionRef');
  results.push({
    id: 'site_essentials',
    category: 'Geometry & Origin',
    title: 'Site Plan Core Markers (Net Plot, Road & North)',
    status: hasNetPlot && hasRoad && hasDirection ? 'pass' : 'fail',
    required: 'BN_NetPlot, BN_MainRoad, BN_DirectionRef',
    actual: [
      hasNetPlot ? 'Net Plot' : null,
      hasRoad ? 'Main Road' : null,
      hasDirection ? 'North' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'None',
    reference: 'BuildNow 1.1 Site Plan',
    sheet: 'site_plan',
    layers: ['BN_NetPlot', 'BN_MainRoad', 'BN_DirectionRef'],
    message:
      hasNetPlot && hasRoad && hasDirection
        ? 'All mandatory site boundary, road, and direction reference layers are marked.'
        : 'Ensure Net Plot, abutting Main Road, and North arrow are all drafted on the Site Plan.',
  });

  // Building & Gated Community Rules
  if (projectType !== 'layout_permission') {
    // 3. Front Setback
    results.push({
      id: 'setback_front',
      category: 'Setbacks & Height',
      title: 'Front Setback (Building Line)',
      status: site.setbacks.front >= req.front ? 'pass' : 'fail',
      required: `≥ ${req.front.toFixed(2)} m (for ${site.roadWidth}m road)`,
      actual: `${site.setbacks.front.toFixed(2)} m`,
      reference: 'G.O.Ms.No.168 Table-III',
      sheet: 'site_plan',
      layers: ['BN_Setback', 'BN_MainRoad'],
      message:
        site.setbacks.front >= req.front
          ? 'Front setback satisfies the abutting road width requirement.'
          : `Increase front setback by ${(req.front - site.setbacks.front).toFixed(2)} m.`,
    });

    // 4. Side & Rear Setbacks
    const sideRearMin = Math.min(
      site.setbacks.rear,
      site.setbacks.left,
      site.setbacks.right
    );
    results.push({
      id: 'setback_side_rear',
      category: 'Setbacks & Height',
      title: 'Side & Rear Setbacks (Remaining Sides)',
      status: sideRearMin >= req.rear ? 'pass' : 'fail',
      required: `≥ ${req.rear.toFixed(2)} m (plot ${round2(summary.netPlotAreaSqm)} m², h=${summary.buildingHeightExclStilt}m)`,
      actual: `R:${site.setbacks.rear.toFixed(2)}m · L:${site.setbacks.left.toFixed(2)}m · Rt:${site.setbacks.right.toFixed(2)}m`,
      reference:
        summary.buildingHeightExclStilt > 18
          ? 'G.O.Ms.No.168 Table-IV (High-Rise)'
          : 'G.O.Ms.No.168 Table-III',
      sheet: 'site_plan',
      layers: ['BN_Setback'],
      message:
        sideRearMin >= req.rear
          ? 'All remaining sides meet minimum open margin requirements.'
          : 'One or more side/rear setbacks are below the statutory G.O.Ms.No.168 Table-III minimum.',
    });

    // 5. Building Footprint Inside Setback Envelope (true polygon check for inclined/slanted edges)
    const sbEntity = entities.find(
      (e) => e.sheet === 'site_plan' && e.layer === 'BN_Setback' && e.kind === 'polygon' && e.points && e.points.length >= 3
    );
    const plotPolyClean =
      project.site.plotPolygon.length >= 3
        ? sanitizePolygon(project.site.plotPolygon)
        : getRectCorners(0, 0, project.site.plotWidth, project.site.plotDepth);
    const sbPoly =
      sbEntity?.points && sbEntity.points.length >= 3
        ? sanitizePolygon(sbEntity.points)
        : computePerpendicularOffsetPolygon(
            plotPolyClean,
            resolveEdgeConfigs(plotPolyClean, project.site).map((c) => c.setback)
          );
    const env = getSetbackEnvelopeBounds(project);
    const proposed = entities.filter(
      (e) => e.sheet === 'site_plan' && e.layer === 'BN_ProposedWork'
    );
    const allContained =
      proposed.length > 0 &&
      proposed.every((e) => {
        if (sbPoly.length >= 3) {
          const verts =
            e.kind === 'polygon' && e.points && e.points.length >= 3
              ? e.points
              : getRectCorners(e.x, e.y, e.width ?? 0, e.height ?? 0);
          return verts.every((pt) => isPointInPolygon(pt, sbPoly, 0.2));
        }
        return isBoxInside(entityBounds(e), env, 0.1);
      });
    results.push({
      id: 'footprint_envelope',
      category: 'Setbacks & Height',
      title: 'Proposed Work Inside Setback Envelope',
      status:
        proposed.length === 0 ? 'fail' : allContained ? 'pass' : 'fail',
      required: 'Contained within BN_Setback',
      actual:
        proposed.length === 0
          ? 'No BN_ProposedWork'
          : allContained
          ? `${proposed.length} block(s) clear`
          : 'Protrusion detected',
      reference: 'BuildNow Pre-Scrutiny Rule',
      sheet: 'site_plan',
      layers: ['BN_ProposedWork', 'BN_Setback'],
      message:
        proposed.length === 0
          ? 'Draw the proposed building footprint inside the setback envelope.'
          : allContained
          ? 'Building footprint fits strictly inside the perpendicular setback boundary.'
          : 'Adjust BN_ProposedWork polygon so it does not encroach into inclined or straight setbacks.',
    });

    // 6. Ground Coverage Check
    const maxCoverage = summary.netPlotAreaSqm <= 300 ? 75 : 65;
    results.push({
      id: 'ground_coverage',
      category: 'BUA & Coverage',
      title: 'Permissible Ground Coverage',
      status:
        summary.groundCoverageSqm === 0
          ? 'warn'
          : summary.groundCoveragePct <= maxCoverage
          ? 'pass'
          : 'warn',
      required: `≤ ${maxCoverage}%`,
      actual: `${summary.groundCoveragePct.toFixed(1)}% (${summary.groundCoverageSqm.toFixed(1)} m²)`,
      reference: 'G.O.Ms.No.168 Rule 5',
      sheet: 'site_plan',
      layers: ['BN_ProposedWork'],
      message:
        summary.groundCoveragePct <= maxCoverage
          ? 'Ground coverage is within recommended norms for this plot tier.'
          : 'Ground coverage is high; verify mandatory open setback proportions.',
    });

    // 7. Section & Elevation Heights
    const hasSection = entities.some(
      (e) => e.sheet === 'building_section' && e.layer === 'BN_Section'
    );
    const hasFloorInSec = entities.some(
      (e) => e.sheet === 'building_section' && e.layer === 'BN_FloorInSection'
    );
    const hasGroundLvl = entities.some(
      (e) => e.sheet === 'building_section' && e.layer === 'BN_GroundLevel'
    );
    results.push({
      id: 'section_completeness',
      category: 'Setbacks & Height',
      title: 'Building Section, Elevation & Floor Slabs',
      status:
        hasSection && hasFloorInSec && hasGroundLvl ? 'pass' : 'fail',
      required: 'BN_Section, BN_FloorInSection, BN_GroundLevel',
      actual:
        hasSection && hasFloorInSec && hasGroundLvl
          ? `Height ${summary.buildingHeightExclStilt}m (excl. stilt)`
          : 'Incomplete section',
      reference: 'BuildNow 1.2 Building Section',
      sheet: 'building_section',
      layers: ['BN_Section', 'BN_FloorInSection', 'BN_GroundLevel'],
      message:
        hasSection && hasFloorInSec && hasGroundLvl
          ? 'Section levels, plinth, and floor heights are synchronized.'
          : 'Add BN_Section, BN_FloorInSection, and BN_GroundLevel entities.',
    });

    // 8. Mortgage Area (10% of BUA for plot > 200 sqm)
    if (summary.netPlotAreaSqm > 200) {
      results.push({
        id: 'mortgage_area',
        category: 'BUA & Coverage',
        title: 'Mandatory 10% Mortgage Built-Up Area',
        status:
          summary.mortgageAreaSqm >= summary.mortgageRequiredSqm * 0.98
            ? 'pass'
            : summary.mortgageAreaSqm > 0
            ? 'warn'
            : 'fail',
        required: `≥ ${summary.mortgageRequiredSqm.toFixed(2)} m² (10% BUA)`,
        actual: `${summary.mortgageAreaSqm.toFixed(2)} m²`,
        reference: 'G.O.Ms.No.168 Mortgage Rule',
        sheet: 'floor_plan',
        layers: ['BN_Mortgage'],
        message:
          summary.mortgageAreaSqm >= summary.mortgageRequiredSqm * 0.98
            ? 'Mortgage area adequately covers the statutory 10% Built-Up Area.'
            : 'Mark additional floor area on layer BN_Mortgage to reach 10% of total BUA.',
      });
    }

    // 9. Parking ECS & Driveway / Ramp Alignment
    const hasRamp = entities.some((e) => e.layer === 'BN_Ramp');
    const hasDriveway = entities.some((e) => e.layer === 'BN_Driveway');
    const hasVoid = entities.some((e) => e.layer === 'BN_SlabCutVoid');
    const drivewayEntity = entities.find((e) => e.layer === 'BN_Driveway');
    const drivewayWidth = drivewayEntity
      ? Math.min(drivewayEntity.width ?? 0, drivewayEntity.height ?? 0)
      : 0;
    results.push({
      id: 'parking_ecs',
      category: 'Parking & Access',
      title: 'Parking ECS Units & Visitor Bays',
      status:
        summary.parkingProvidedEcs >= summary.parkingRequiredEcs
          ? 'pass'
          : summary.parkingProvidedEcs > 0
          ? 'warn'
          : 'fail',
      required: `≥ ${summary.parkingRequiredEcs} ECS bays`,
      actual: `${summary.parkingProvidedEcs} bays (+${summary.visitorParkingEcs} visitor)`,
      reference: 'G.O.Ms.No.168 Parking Norms',
      sheet: 'basement_stilt',
      layers: ['BN_ParkingUnit', 'BN_VisitorParking'],
      message:
        summary.parkingProvidedEcs >= summary.parkingRequiredEcs
          ? 'Demarcated parking bays satisfy estimated BUA demand.'
          : 'Add standard 2.5m × 5.0m ECS parking bays on layer BN_ParkingUnit.',
    });

    if (site.hasStilt || site.basementCount > 0) {
      const rampOk = hasRamp && hasDriveway && (site.basementCount === 0 || hasVoid);
      results.push({
        id: 'ramp_driveway',
        category: 'Parking & Access',
        title: 'Ramp, Driveway Width & Slab Cut Void',
        status:
          rampOk && drivewayWidth >= 3.5
            ? 'pass'
            : hasRamp && hasDriveway
            ? 'warn'
            : 'fail',
        required: 'Ramp + Driveway ≥ 4.5m + Slab Cut Void (basement)',
        actual: `${hasRamp ? 'Ramp OK' : 'No Ramp'} · DW ${drivewayWidth.toFixed(1)}m · ${hasVoid ? 'Void OK' : 'No Void'}`,
        reference: 'BuildNow 1.5 Basement & Stilt',
        sheet: 'basement_stilt',
        layers: ['BN_Ramp', 'BN_Driveway', 'BN_SlabCutVoid'],
        message:
          rampOk
            ? 'Ramp, maneuvering driveway, and slab cut void are aligned.'
            : 'Verify ramp entry, min 4.5m cellar driveway, and aligned BN_SlabCutVoid.',
      });
    }

    // 10. Staircase, Lift & Openings
    const hasStair = entities.some(
      (e) => e.sheet === 'floor_plan' && e.layer === 'BN_Staircase'
    );
    const hasLift = entities.some(
      (e) => e.sheet === 'floor_plan' && e.layer === 'BN_Lift'
    );
    const needsLift = summary.buildingHeightExclStilt >= 12 || project.floorLevels.length >= 4;
    const doorsCount = entities.filter((e) => e.layer === 'BN_Door').length;
    const windowsCount = entities.filter((e) => e.layer === 'BN_Window').length;
    results.push({
      id: 'core_vertical',
      category: 'Rooms & Circulation',
      title: 'Staircase & Elevator Provision',
      status: hasStair && (!needsLift || hasLift) ? 'pass' : 'fail',
      required: needsLift ? 'Staircase + Lift (≥ 4 floors / 12m)' : 'Staircase',
      actual: `${hasStair ? 'Stair OK' : 'Missing Stair'} · ${hasLift ? 'Lift OK' : 'No Lift'}`,
      reference: 'NBC / G.O.Ms.No.168',
      sheet: 'floor_plan',
      layers: ['BN_Staircase', 'BN_Lift'],
      message:
        hasStair && (!needsLift || hasLift)
          ? 'Vertical circulation core meets building height requirements.'
          : 'Add BN_Staircase and mandatory BN_Lift shafts across all floors.',
    });

    results.push({
      id: 'openings_ventilation',
      category: 'Rooms & Circulation',
      title: 'Doors, Windows & Ventilation Presets',
      status: doorsCount > 0 && windowsCount > 0 ? 'pass' : 'warn',
      required: 'BN_Door + BN_Window (W1/W2/V1)',
      actual: `${doorsCount} doors · ${windowsCount} windows/vents`,
      reference: 'BuildNow 1.3 Floor Plans',
      sheet: 'floor_plan',
      layers: ['BN_Door', 'BN_Window'],
      message:
        doorsCount > 0 && windowsCount > 0
          ? 'Doors and ventilator/window presets are placed for light & air checks.'
          : 'Place doors and window presets on wall edges for automated ventilation checks.',
    });

    // 11. Terrace Cabin & LMR
    const hasTerrace = entities.some(
      (e) => e.sheet === 'terrace_plan' && e.layer === 'BN_TerraceOutline'
    );
    const hasCabin = entities.some(
      (e) => e.sheet === 'terrace_plan' && e.layer === 'BN_StaircaseCabin'
    );
    const hasLmr = entities.some(
      (e) => e.sheet === 'terrace_plan' && e.layer === 'BN_LiftMachineRoom'
    );
    results.push({
      id: 'terrace_elements',
      category: 'Terrace & Core',
      title: 'Terrace Outline, Staircase Cabin & LMR',
      status:
        hasTerrace && hasCabin && (!needsLift || hasLmr) ? 'pass' : 'warn',
      required: 'BN_TerraceOutline, BN_StaircaseCabin, BN_LiftMachineRoom',
      actual: [
        hasTerrace ? 'Terrace' : null,
        hasCabin ? 'Cabin' : null,
        hasLmr ? 'LMR' : null,
      ]
        .filter(Boolean)
        .join(', ') || 'Missing',
      reference: 'BuildNow 1.4 Terrace Plan',
      sheet: 'terrace_plan',
      layers: ['BN_TerraceOutline', 'BN_StaircaseCabin', 'BN_LiftMachineRoom'],
      message:
        hasTerrace && hasCabin
          ? 'Terrace outline and headroom cabin are marked.'
          : 'Draft terrace outline, staircase cabin, and lift machine room.',
    });
  }

  // Layout & Gated Community Rules
  if (
    projectType === 'layout_permission' ||
    projectType === 'gated_community'
  ) {
    results.push({
      id: 'layout_open_space',
      category: 'Layout & OSR',
      title: 'Open Space / Park & Tot-Lot Allocation',
      status:
        summary.openSpacePct >= 10
          ? 'pass'
          : summary.openSpacePct >= 7.5
          ? 'warn'
          : 'fail',
      required: '≥ 10.0% of total layout area',
      actual: `${summary.openSpacePct.toFixed(1)}% (${summary.openSpaceSqm.toFixed(1)} m²)`,
      reference: 'Telangana Layout Rules',
      sheet: 'master_layout',
      layers: ['BN_OpenSpace'],
      message:
        summary.openSpacePct >= 10
          ? 'Organized park and tot-lot open space meets the 10% norm.'
          : 'Allocate at least 10% of net layout area to BN_OpenSpace (parks/tot-lots).',
    });

    const utilitiesPct =
      summary.netPlotAreaSqm > 0
        ? (summary.utilitiesSqm / summary.netPlotAreaSqm) * 100
        : 0;
    const socialPct =
      summary.netPlotAreaSqm > 0
        ? (summary.socialInfraSqm / summary.netPlotAreaSqm) * 100
        : 0;
    results.push({
      id: 'layout_utilities_social',
      category: 'Layout & OSR',
      title: 'Utilities & Social Infrastructure Reservations',
      status:
        utilitiesPct >= 0.9 && socialPct >= 0.9 ? 'pass' : 'warn',
      required: 'Utilities ≥ 1% · Social Infra ≥ 1%',
      actual: `Util: ${utilitiesPct.toFixed(1)}% · Social: ${socialPct.toFixed(1)}%`,
      reference: 'HMDA / DTCP Layout Rules',
      sheet: 'master_layout',
      layers: ['BN_Utilities', 'BN_SocialInfra'],
      message:
        utilitiesPct >= 0.9 && socialPct >= 0.9
          ? 'Utilities (STP/transformer/OHT) and social infrastructure parcels are earmarked.'
          : 'Ensure 1% Utilities and 1% Social Infra parcels are marked on Master Layout.',
    });

    const roads = entities.filter(
      (e) => e.sheet === 'master_layout' && e.layer === 'BN_InternalRoad'
    );
    const minRoadW = roads.reduce((min, r) => {
      const rw = Math.min(r.width ?? 0, r.height ?? 0);
      return rw > 0 ? Math.min(min, rw) : min;
    }, Infinity);
    results.push({
      id: 'layout_road_width',
      category: 'Layout & OSR',
      title: 'Internal Road Network Width',
      status:
        roads.length === 0
          ? 'fail'
          : minRoadW >= 9
          ? minRoadW >= 12
            ? 'pass'
            : 'warn'
          : 'fail',
      required: '≥ 12.0m standard (min 9.0m)',
      actual: roads.length === 0 ? 'No roads' : `Min ${minRoadW.toFixed(1)}m`,
      reference: 'Telangana Layout Rules',
      sheet: 'master_layout',
      layers: ['BN_InternalRoad'],
      message:
        minRoadW >= 12
          ? 'Internal layout roads satisfy 12m minimum width.'
          : 'Standard layouts require 12m internal roads (9m permitted only for compact pockets).',
    });

    if (projectType === 'layout_permission') {
      const mPct =
        summary.subPlotAreaSqm > 0
          ? (summary.mortgageAreaSqm / summary.subPlotAreaSqm) * 100
          : 0;
      results.push({
        id: 'layout_mortgage',
        category: 'Layout & OSR',
        title: '15% Plotted Mortgage Area',
        status: mPct >= 14.5 ? 'pass' : mPct > 0 ? 'warn' : 'fail',
        required: '≥ 15.0% of saleable plot area',
        actual: `${mPct.toFixed(1)}% (${summary.mortgageAreaSqm.toFixed(1)} m²)`,
        reference: 'Telangana Layout Mortgage Rule',
        sheet: 'master_layout',
        layers: ['BN_Mortgage'],
        message:
          mPct >= 14.5
            ? 'Mortgaged plots satisfy the 15% development guarantee requirement.'
            : 'Mark additional plots under BN_Mortgage to reach 15% of plotted area.',
      });
    }

    if (projectType === 'gated_community') {
      const hasWall = entities.some((e) => e.layer === 'BN_CompoundWall');
      const hasAmenity = entities.some((e) => e.layer === 'BN_Amenity');
      results.push({
        id: 'gated_features',
        category: 'Layout & OSR',
        title: 'Perimeter Compound Wall & Amenities Block',
        status: hasWall && hasAmenity ? 'pass' : 'fail',
        required: 'BN_CompoundWall + BN_Amenity (Clubhouse)',
        actual: `${hasWall ? 'Wall OK' : 'No Wall'} · ${hasAmenity ? 'Clubhouse OK' : 'No Amenity'}`,
        reference: 'Gated Community Guidelines',
        sheet: 'master_layout',
        layers: ['BN_CompoundWall', 'BN_Amenity'],
        message:
          hasWall && hasAmenity
            ? 'Perimeter security enclosure and community amenity block are marked.'
            : 'Add perimeter compound wall and clubhouse/amenities on the Master Layout.',
      });
    }
  }

  // 12. Location, Contour, Key Plan & Print Additional Details
  const hasLoc = entities.some((e) => e.layer === 'BN_LocationPlan');
  const hasContour = entities.some((e) => e.layer === 'BN_ContourPlan');
  const hasKey = entities.some((e) => e.layer === 'BN_KeyPlan');
  const hasPrint = entities.some((e) => e.layer === 'BN_PrintDetails');
  results.push({
    id: 'location_contour_docs',
    category: 'Documentation',
    title: 'Location, Contour, Key Plan & Print Details',
    status: hasLoc && hasContour && hasKey && hasPrint ? 'pass' : 'warn',
    required: 'All 4 submission annexures marked',
    actual: [
      hasLoc ? 'Location' : null,
      hasContour ? 'Contour' : null,
      hasKey ? 'Key' : null,
      hasPrint ? 'Print Block' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'None',
    reference: 'BuildNow 1.6 Location & Contour',
    sheet: 'location_contour',
    layers: ['BN_LocationPlan', 'BN_ContourPlan', 'BN_KeyPlan', 'BN_PrintDetails'],
    message:
      hasLoc && hasContour && hasKey && hasPrint
        ? 'All mandatory location, contour, key plan, and print details are included.'
        : 'Complete Location, Contour, Key Plan, and Title Block details.',
  });

  return results;
}
