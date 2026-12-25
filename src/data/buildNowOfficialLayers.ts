import { BNLayerId, ProjectType } from '../types/cad';

export interface OfficialBuildNowLayer {
  name: string;
  aci: number;
  lineType: 'Continuous' | 'DASHED' | 'DASHDOT';
  closedPolygonOnly?: boolean;
  description: string;
}

/**
 * Exact 115-layer schema from the official Telangana BuildNow AutoCAD PreDCR Plugin
 * (captured directly from the AutoCAD Layer Properties Manager).
 * Case-sensitive names — note __BN_StairCase (capital C) vs __BN_StaircaseCabin (lowercase c).
 */
export const OFFICIAL_BUILDNOW_LAYERS: OfficialBuildNowLayer[] = [
  { name: '__BN_Accessory', aci: 30, lineType: 'Continuous', closedPolygonOnly: true, description: 'Terrace accessories (OHT, solar, pergola).' },
  { name: '__BN_Amenity', aci: 4, lineType: 'Continuous', closedPolygonOnly: true, description: 'Clubhouse / amenity block.' },
  { name: '__BN_Balcony', aci: 34, lineType: 'Continuous', closedPolygonOnly: true, description: 'Balcony / sit-out projection.' },
  { name: '__BN_Beam', aci: 151, lineType: 'Continuous', description: 'Structural beam projection.' },
  { name: '__BN_BufferZone', aci: 46, lineType: 'Continuous', closedPolygonOnly: true, description: 'Waterbody / nala / railway buffer zone.' },
  { name: '__BN_BuildingExtension', aci: 56, lineType: 'Continuous', closedPolygonOnly: true, description: 'Proposed extension to existing building.' },
  { name: '__BN_BuildingPlan', aci: 52, lineType: 'Continuous', closedPolygonOnly: true, description: 'Container outline for building plan / section / elevation.' },
  { name: '__BN_Canopy', aci: 92, lineType: 'Continuous', closedPolygonOnly: true, description: 'Entrance canopy / portico projection.' },
  { name: '__BN_CentralCourtyard', aci: 12, lineType: 'Continuous', closedPolygonOnly: true, description: 'Internal central courtyard open to sky.' },
  { name: '__BN_Column', aci: 172, lineType: 'Continuous', closedPolygonOnly: true, description: 'RCC structural column outline.' },
  { name: '__BN_CommBUAOutline', aci: 96, lineType: 'Continuous', closedPolygonOnly: true, description: 'Commercial built-up area outline.' },
  { name: '__BN_CommonBasement', aci: 112, lineType: 'Continuous', closedPolygonOnly: true, description: 'Common basement parking envelope.' },
  { name: '__BN_CommonStructure', aci: 102, lineType: 'Continuous', closedPolygonOnly: true, description: 'Common utility/shared block.' },
  { name: '__BN_CompoundWall', aci: 8, lineType: 'Continuous', description: 'Perimeter compound wall line/outline.' },
  { name: '__BN_ConnectingBridge', aci: 40, lineType: 'Continuous', closedPolygonOnly: true, description: 'Sky bridge / connecting corridor between blocks.' },
  { name: '__BN_ContourPlan', aci: 70, lineType: 'Continuous', description: 'Topographic RL contour lines.' },
  { name: '__BN_Corridor', aci: 235, lineType: 'Continuous', closedPolygonOnly: true, description: 'Main corridor / gallery.' },
  { name: '__BN_Culvert', aci: 36, lineType: 'Continuous', description: 'Stormwater / drainage culvert.' },
  { name: '__BN_DeductibleArea', aci: 38, lineType: 'Continuous', closedPolygonOnly: true, description: 'Non-BUA / FAR-deductible area outline.' },
  { name: '__BN_DirectionRef', aci: 56, lineType: 'Continuous', description: 'True North direction arrow reference.' },
  { name: '__BN_Door', aci: 94, lineType: 'Continuous', closedPolygonOnly: true, description: 'Door opening footprint.' },
  { name: '__BN_DoubleHeight', aci: 22, lineType: 'Continuous', closedPolygonOnly: true, description: 'Double-height room/atrium cutout.' },
  { name: '__BN_Driveway', aci: 81, lineType: 'DASHED', closedPolygonOnly: true, description: 'Vehicular maneuvering driveway.' },
  { name: '__BN_DwellingUnit', aci: 16, lineType: 'Continuous', closedPolygonOnly: true, description: 'Individual residential dwelling unit.' },
  { name: '__BN_ElectricalLine', aci: 231, lineType: 'Continuous', description: 'HT/LT overhead electrical line corridor.' },
  { name: '__BN_ElevationPlan', aci: 204, lineType: 'Continuous', description: 'Building elevation drawing frame & profile.' },
  { name: '__BN_EmptySpace', aci: 40, lineType: 'Continuous', closedPolygonOnly: true, description: 'Unbuilt / void empty space.' },
  { name: '__BN_EnvironmentalDeck', aci: 38, lineType: 'Continuous', closedPolygonOnly: true, description: 'Landscaped environmental podium deck.' },
  { name: '__BN_Escalator', aci: 92, lineType: 'Continuous', closedPolygonOnly: true, description: 'Escalator shaft outline.' },
  { name: '__BN_EscalatorDirection', aci: 92, lineType: 'Continuous', description: 'Escalator travel direction arrow line.' },
  { name: '__BN_FloorInSection', aci: 4, lineType: 'Continuous', closedPolygonOnly: true, description: 'Individual floor slab height box inside section.' },
  { name: '__BN_FloorPlan', aci: 145, lineType: 'Continuous', closedPolygonOnly: true, description: 'Container outline for each floor / terrace / parking plan.' },
  { name: '__BN_FuelPumpMachinery', aci: 11, lineType: 'Continuous', closedPolygonOnly: true, description: 'Fuel station dispenser/machinery footprint.' },
  { name: '__BN_FullTankLevel', aci: 134, lineType: 'Continuous', description: 'FTL (Full Tank Level) boundary line.' },
  { name: '__BN_FutureDevelopment', aci: 9, lineType: 'Continuous', closedPolygonOnly: true, description: 'Reserved area for future phase development.' },
  { name: '__BN_GreenBelt', aci: 140, lineType: 'Continuous', closedPolygonOnly: true, description: 'Green belt / tree-plantation buffer.' },
  { name: '__BN_GroundLevel', aci: 65, lineType: 'DASHDOT', description: 'Natural ground / road datum level line.' },
  { name: '__BN_HighlightEntity', aci: 40, lineType: 'Continuous', description: 'Pre-scrutiny highlighted issue geometry.' },
  { name: '__BN_IlluminationRegion', aci: 235, lineType: 'Continuous', closedPolygonOnly: true, description: 'Natural daylight / ventilation illumination region.' },
  { name: '__BN_IndivSubPlot', aci: 180, lineType: 'Continuous', closedPolygonOnly: true, description: 'Individual subdivided plot inside layout.' },
  { name: '__BN_InternalRoad', aci: 3, lineType: 'Continuous', closedPolygonOnly: true, description: 'Internal layout / community road.' },
  { name: '__BN_InvalidTotLotArea', aci: 94, lineType: 'Continuous', closedPolygonOnly: true, description: 'Undersized / non-conforming tot-lot area.' },
  { name: '__BN_KeyPlan', aci: 152, lineType: 'Continuous', description: '1:5000 ward / mandal key plan context.' },
  { name: '__BN_LandMortgage', aci: 126, lineType: 'Continuous', closedPolygonOnly: true, description: 'Mortgaged land/plot area for layout permissions.' },
  { name: '__BN_LeftOverOwnersLand', aci: 34, lineType: 'Continuous', closedPolygonOnly: true, description: 'Remaining land retained by owner.' },
  { name: '__BN_Lift', aci: 181, lineType: 'Continuous', closedPolygonOnly: true, description: 'Lift / elevator shaft closed outline.' },
  { name: '__BN_LiftMachineRoom', aci: 171, lineType: 'Continuous', closedPolygonOnly: true, description: 'Lift machine room (LMR) on terrace.' },
  { name: '__BN_LocationPlan', aci: 16, lineType: 'Continuous', description: 'Local neighborhood location map.' },
  { name: '__BN_Loft', aci: 72, lineType: 'Continuous', closedPolygonOnly: true, description: 'Storage loft projection.' },
  { name: '__BN_MarkedLocation', aci: 50, lineType: 'Continuous', description: 'Site pin / marked reference point.' },
  { name: '__BN_MasterPlanExtract', aci: 2, lineType: 'Continuous', description: 'Master plan zoning extract boundary.' },
  { name: '__BN_MaximumFloodLevel', aci: 204, lineType: 'Continuous', description: 'MFL (Maximum Flood Level) line.' },
  { name: '__BN_MortgageArea', aci: 136, lineType: 'Continuous', closedPolygonOnly: true, description: '10% mortgaged BUA for building permission.' },
  { name: '__BN_MortgageUnit', aci: 20, lineType: 'Continuous', closedPolygonOnly: true, description: 'Individual mortgaged flat / unit.' },
  { name: '__BN_NalaWidening', aci: 66, lineType: 'Continuous', closedPolygonOnly: true, description: 'Drainage / nala widening affected strip.' },
  { name: '__BN_NetPlot', aci: 133, lineType: 'Continuous', closedPolygonOnly: true, description: 'Net plot boundary after road/nala widening.' },
  { name: '__BN_NotifiedHeritageStructure', aci: 135, lineType: 'Continuous', description: 'Notified heritage structure boundary.' },
  { name: '__BN_NotifiedReligiousStructure', aci: 217, lineType: 'Continuous', description: 'Notified religious structure boundary.' },
  { name: '__BN_OpenSpace', aci: 8, lineType: 'Continuous', closedPolygonOnly: true, description: 'Open space / park / tot-lot area.' },
  { name: '__BN_OrganizedOpenSpace', aci: 2, lineType: 'Continuous', closedPolygonOnly: true, description: 'Mandatory organized open space (10% rule).' },
  { name: '__BN_Parking', aci: 60, lineType: 'Continuous', closedPolygonOnly: true, description: 'Total parking floor boundary outline.' },
  { name: '__BN_ParkingUnit', aci: 6, lineType: 'Continuous', closedPolygonOnly: true, description: 'Individual car/ECS parking bay.' },
  { name: '__BN_Passage', aci: 233, lineType: 'Continuous', closedPolygonOnly: true, description: 'Common passage / lobby.' },
  { name: '__BN_Pathway', aci: 36, lineType: 'Continuous', closedPolygonOnly: true, description: 'Pedestrian pathway.' },
  { name: '__BN_PeripheralRoad', aci: 192, lineType: 'Continuous', closedPolygonOnly: true, description: 'Peripheral road along plot/layout.' },
  { name: '__BN_Plot', aci: 7, lineType: 'Continuous', closedPolygonOnly: true, description: 'Gross deed plot boundary closed polyline.' },
  { name: '__BN_PlotAbuttingDetails', aci: 135, lineType: 'DASHED', closedPolygonOnly: true, description: 'Abutting neighboring plots / context details.' },
  { name: '__BN_Podium', aci: 40, lineType: 'Continuous', closedPolygonOnly: true, description: 'Podium level area.' },
  { name: '__BN_PodiumOutline', aci: 162, lineType: 'Continuous', closedPolygonOnly: true, description: 'Outer podium perimeter outline.' },
  { name: '__BN_PrintAdditionalDetails', aci: 193, lineType: 'Continuous', closedPolygonOnly: true, description: 'Title block, legends, and print sheet border.' },
  { name: '__BN_PrivateRoad', aci: 14, lineType: 'Continuous', closedPolygonOnly: true, description: 'Private access road.' },
  { name: '__BN_ProjectTitle', aci: 92, lineType: 'Continuous', description: 'Project title & drawing header block.' },
  { name: '__BN_ProposedWork', aci: 1, lineType: 'Continuous', closedPolygonOnly: true, description: 'Proposed building footprint on site plan.' },
  { name: '__BN_PublicFacilities', aci: 122, lineType: 'Continuous', closedPolygonOnly: true, description: 'Public facility reservation area.' },
  { name: '__BN_PublicUtility', aci: 9, lineType: 'Continuous', closedPolygonOnly: true, description: 'Utilities area (STP, WTP, transformer, OHT).' },
  { name: '__BN_RailwayProperty', aci: 71, lineType: 'Continuous', description: 'Adjacent railway property boundary.' },
  { name: '__BN_Ramp', aci: 135, lineType: 'Continuous', closedPolygonOnly: true, description: 'Vehicular ramp footprint.' },
  { name: '__BN_RampDirection', aci: 135, lineType: 'Continuous', description: 'Ramp slope/travel direction line.' },
  { name: '__BN_RampEntranceSlabCut', aci: 22, lineType: 'DASHED', closedPolygonOnly: true, description: 'Slab cutout void at ramp entrance.' },
  { name: '__BN_RampLanding', aci: 36, lineType: 'Continuous', closedPolygonOnly: true, description: 'Ramp top/bottom level landing.' },
  { name: '__BN_RefugeArea', aci: 134, lineType: 'Continuous', closedPolygonOnly: true, description: 'Fire refuge area for high-rise buildings.' },
  { name: '__BN_ResiBUAOutline', aci: 192, lineType: 'Continuous', closedPolygonOnly: true, description: 'Residential built-up area outline.' },
  { name: '__BN_Road', aci: 30, lineType: 'Continuous', closedPolygonOnly: true, description: 'Abutting public / main road polygon.' },
  { name: '__BN_RoadAccessLanding', aci: 150, lineType: 'Continuous', closedPolygonOnly: true, description: 'Site road access apron / landing.' },
  { name: '__BN_RoadWidening', aci: 66, lineType: 'DASHED', closedPolygonOnly: true, description: 'Road widening affected strip.' },
  { name: '__BN_Room', aci: 82, lineType: 'Continuous', closedPolygonOnly: true, description: 'Habitable room, kitchen, toilet, utility outline.' },
  { name: '__BN_RoomDimensions', aci: 4, lineType: 'Continuous', description: 'Room dimension lines and labels.' },
  { name: '__BN_Section', aci: 65, lineType: 'Continuous', closedPolygonOnly: true, description: 'Building Section A-A outline.' },
  { name: '__BN_SectionDimensions', aci: 4, lineType: 'Continuous', description: 'Vertical section height dimensions.' },
  { name: '__BN_SectionLine', aci: 30, lineType: 'DASHDOT', description: 'Section cut line A-A across floor plan.' },
  { name: '__BN_SemiEnclosedSpace', aci: 21, lineType: 'Continuous', closedPolygonOnly: true, description: 'Semi-enclosed sit-out / porch.' },
  { name: '__BN_ShortestJoiningLine', aci: 1, lineType: 'Continuous', description: 'Shortest perpendicular setback/joining line.' },
  { name: '__BN_SitePlan', aci: 2, lineType: 'Continuous', closedPolygonOnly: true, description: 'Container outline enclosing entire site plan.' },
  { name: '__BN_Slab', aci: 84, lineType: 'Continuous', closedPolygonOnly: true, description: 'Floor/roof structural slab outline.' },
  { name: '__BN_SlabCutoutVoid', aci: 111, lineType: 'DASHED', closedPolygonOnly: true, description: 'Slab cutout / void opening.' },
  { name: '__BN_SocialInfrastructure', aci: 3, lineType: 'Continuous', closedPolygonOnly: true, description: 'Social infrastructure plot (min 1% layout).' },
  { name: '__BN_Splay', aci: 36, lineType: 'Continuous', closedPolygonOnly: true, description: 'Corner road splay triangle.' },
  { name: '__BN_StackParking', aci: 40, lineType: 'Continuous', closedPolygonOnly: true, description: 'Mechanical stack parking bay.' },
  { name: '__BN_StairCase', aci: 6, lineType: 'Continuous', closedPolygonOnly: true, description: 'Staircase well closed polyline (exact capital C).' },
  { name: '__BN_StaircaseCabin', aci: 93, lineType: 'Continuous', closedPolygonOnly: true, description: 'Terrace staircase headroom cabin.' },
  { name: '__BN_StaircaseDirection', aci: 6, lineType: 'Continuous', description: 'Staircase flight direction line (UP arrow).' },
  { name: '__BN_SubPlotSitePlan', aci: 31, lineType: 'Continuous', closedPolygonOnly: true, description: 'Container outline for master layout / sub-plot site plan.' },
  { name: '__BN_TDROutline', aci: 134, lineType: 'Continuous', closedPolygonOnly: true, description: 'Transferable Development Rights (TDR) area.' },
  { name: '__BN_TerraceOutline', aci: 30, lineType: 'Continuous', closedPolygonOnly: true, description: 'Open terrace / parapet perimeter.' },
  { name: '__BN_ToBeDemolished', aci: 50, lineType: 'DASHED', closedPolygonOnly: true, description: 'Existing structure to be demolished.' },
  { name: '__BN_TravelPath', aci: 150, lineType: 'Continuous', description: 'Fire exit travel distance path line.' },
  { name: '__BN_Tree', aci: 94, lineType: 'Continuous', description: 'Site / avenue tree symbol.' },
  { name: '__BN_UnitBUA', aci: 211, lineType: 'DASHED', closedPolygonOnly: true, description: 'Individual flat / shop / office unit BUA.' },
  { name: '__BN_VentilationDuct', aci: 93, lineType: 'DASHED', closedPolygonOnly: true, description: 'Mechanical ventilation duct / OTS shaft.' },
  { name: '__BN_VentilationRegion', aci: 64, lineType: 'Continuous', closedPolygonOnly: true, description: 'Openable ventilation / light-well region.' },
  { name: '__BN_WaterBody', aci: 104, lineType: 'Continuous', closedPolygonOnly: true, description: 'Lake / pond / waterbody boundary.' },
  { name: '__BN_Window', aci: 135, lineType: 'Continuous', closedPolygonOnly: true, description: 'Window / ventilator opening footprint.' },
  { name: '_Hidden', aci: 1, lineType: 'DASHED', description: 'Non-scrutiny drafting details (walls, furniture, swings, treads, setback guide).' },
  { name: '_Text', aci: 3, lineType: 'Continuous', description: 'All text labels and annotations (kept off closed-polygon layers).' },
];

export const OFFICIAL_BUILDNOW_LAYER_NAMES = new Set<string>([
  '0',
  ...OFFICIAL_BUILDNOW_LAYERS.map((l) => l.name),
]);

/**
 * Exact mapping from internal NagarDraft BNLayerId -> official BuildNow PreDCR layer name.
 */
export function mapToOfficialBuildNowLayer(
  id: BNLayerId,
  projectType?: ProjectType
): string {
  switch (id) {
    case 'BN_Plot':
      return '__BN_Plot';
    case 'BN_NetPlot':
      return '__BN_NetPlot';
    case 'BN_RoadWidening':
      return '__BN_RoadWidening';
    case 'BN_AbuttingPlot':
      return '__BN_PlotAbuttingDetails';
    case 'BN_MainRoad':
      return '__BN_Road';
    case 'BN_Splay':
      return '__BN_Splay';
    case 'BN_Setback':
      // BuildNow computes setbacks directly from __BN_Plot / __BN_Road / __BN_ProposedWork.
      // Placing the reference envelope on _Hidden keeps it visible without polluting PreDCR.
      return '_Hidden';
    case 'BN_ProposedWork':
      return '__BN_ProposedWork';
    case 'BN_DirectionRef':
      return '__BN_DirectionRef';
    case 'BN_BuildingElevation':
      return '__BN_ElevationPlan';
    case 'BN_Section':
      return '__BN_Section';
    case 'BN_GroundLevel':
      return '__BN_GroundLevel';
    case 'BN_FloorInSection':
      return '__BN_FloorInSection';
    case 'BN_StaircaseCabin':
      return '__BN_StaircaseCabin';
    case 'BN_LiftMachineRoom':
      return '__BN_LiftMachineRoom';
    case 'BN_FloorPlan':
      return '__BN_FloorPlan';
    case 'BN_ResidentialBUA':
      return '__BN_ResiBUAOutline';
    case 'BN_CommercialBUA':
      return '__BN_CommBUAOutline';
    case 'BN_UnitBUA':
      return '__BN_UnitBUA';
    case 'BN_Mortgage':
      return projectType === 'layout_permission' ? '__BN_LandMortgage' : '__BN_MortgageArea';
    case 'BN_Room':
      return '__BN_Room';
    case 'BN_Balcony':
      return '__BN_Balcony';
    case 'BN_Staircase':
      return '__BN_StairCase'; // exact capital 'C' required by BuildNow plugin
    case 'BN_Passage':
      return '__BN_Passage';
    case 'BN_Lift':
      return '__BN_Lift';
    case 'BN_Door':
      return '__BN_Door';
    case 'BN_Window':
      return '__BN_Window';
    case 'BN_Column':
      return '__BN_Column';
    case 'BN_TerraceOutline':
      return '__BN_TerraceOutline';
    case 'BN_Accessory':
      return '__BN_Accessory';
    case 'BN_ParkingOutline':
      return '__BN_Parking';
    case 'BN_ParkingUnit':
      return '__BN_ParkingUnit';
    case 'BN_VisitorParking':
      return '__BN_ParkingUnit';
    case 'BN_Ramp':
      return '__BN_Ramp';
    case 'BN_Driveway':
      return '__BN_Driveway';
    case 'BN_VentilationDuct':
      return '__BN_VentilationDuct';
    case 'BN_SlabCutVoid':
      return '__BN_SlabCutoutVoid';
    case 'BN_LocationPlan':
      return '__BN_LocationPlan';
    case 'BN_ContourPlan':
      return '__BN_ContourPlan';
    case 'BN_KeyPlan':
      return '__BN_KeyPlan';
    case 'BN_PrintDetails':
      return '__BN_PrintAdditionalDetails';
    case 'BN_SubPlot':
      return '__BN_IndivSubPlot';
    case 'BN_OpenSpace':
      return '__BN_OpenSpace';
    case 'BN_SocialInfra':
      return '__BN_SocialInfrastructure';
    case 'BN_Utilities':
      return '__BN_PublicUtility';
    case 'BN_InternalRoad':
      return '__BN_InternalRoad';
    case 'BN_CompoundWall':
      return '__BN_CompoundWall';
    case 'BN_Amenity':
      return '__BN_Amenity';
    default:
      return '_Hidden';
  }
}

export const OFFICIAL_LAYER_MAP = new Map(
  OFFICIAL_BUILDNOW_LAYERS.map((l) => [l.name, l])
);
