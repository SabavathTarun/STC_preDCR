export type ProjectType =
  | 'building_permission'
  | 'layout_permission'
  | 'gated_community';

export type BuildingUse = 'residential' | 'commercial' | 'mixed';

export type SheetId =
  | 'site_plan'
  | 'building_section'
  | 'floor_plan'
  | 'terrace_plan'
  | 'basement_stilt'
  | 'location_contour'
  | 'master_layout';

export type AppView =
  | 'studio'
  | 'studio_3d'
  | 'guided_marking'
  | 'pre_scrutiny'
  | 'report';

export type CadTool =
  | 'select'
  | 'pan'
  | 'draw_plot'
  | 'draw_rect'
  | 'draw_opening'
  | 'draw_line'
  | 'measure'
  | 'delete';

export type BNLayerId =
  // Site Plan Layers
  | 'BN_Plot'
  | 'BN_NetPlot'
  | 'BN_RoadWidening'
  | 'BN_AbuttingPlot'
  | 'BN_MainRoad'
  | 'BN_Splay'
  | 'BN_Setback'
  | 'BN_ProposedWork'
  | 'BN_DirectionRef'
  // Building Section & Elevation Layers
  | 'BN_BuildingElevation'
  | 'BN_Section'
  | 'BN_GroundLevel'
  | 'BN_FloorInSection'
  | 'BN_StaircaseCabin'
  | 'BN_LiftMachineRoom'
  // Floor Plan Layers
  | 'BN_FloorPlan'
  | 'BN_CommercialBUA'
  | 'BN_ResidentialBUA'
  | 'BN_UnitBUA'
  | 'BN_Mortgage'
  | 'BN_Room'
  | 'BN_Balcony'
  | 'BN_Staircase'
  | 'BN_Passage'
  | 'BN_Lift'
  | 'BN_Door'
  | 'BN_Window'
  | 'BN_Column'
  // Terrace Layers
  | 'BN_TerraceOutline'
  | 'BN_Accessory'
  // Basement & Stilt Layers
  | 'BN_ParkingOutline'
  | 'BN_ParkingUnit'
  | 'BN_VisitorParking'
  | 'BN_Ramp'
  | 'BN_Driveway'
  | 'BN_VentilationDuct'
  | 'BN_SlabCutVoid'
  // Location, Contour & Key Plan Layers
  | 'BN_LocationPlan'
  | 'BN_ContourPlan'
  | 'BN_KeyPlan'
  | 'BN_PrintDetails'
  // Layout & Gated Community Layers
  | 'BN_SubPlot'
  | 'BN_OpenSpace'
  | 'BN_SocialInfra'
  | 'BN_Utilities'
  | 'BN_InternalRoad'
  | 'BN_CompoundWall'
  | 'BN_Amenity';

export interface LayerDefinition {
  id: BNLayerId;
  name: string;
  group:
    | 'Site Plan'
    | 'Section & Elevation'
    | 'Floor Plans'
    | 'Terrace'
    | 'Basement & Stilt'
    | 'Location & Contour'
    | 'Layout & Gated';
  color: string;
  aci: number; // AutoCAD Color Index
  lineType: 'CONTINUOUS' | 'DASHED' | 'DASHDOT';
  description: string;
  sheets: SheetId[];
  closedRequired: boolean;
  projectTypes: ProjectType[];
}

export interface Point2D {
  x: number;
  y: number;
}

export type EntityKind =
  | 'rect'
  | 'polygon'
  | 'line'
  | 'door'
  | 'window'
  | 'column'
  | 'annotation'
  | 'north_arrow'
  | 'wall'
  | 'fixture'
  | 'dimension'
  | 'datum'
  | 'stair_section'
  | 'hatch_zone';

export type CadViewMode = 'architectural' | 'buildnow' | 'both';
export type SectionSubView = 'combined' | 'section_aa' | 'front_elevation' | 'side_elevation';

export interface CadEntity {
  id: string;
  sheet: SheetId;
  /** Used when sheet is 'floor_plan' (0=Ground, 1=First...) or 'basement_stilt' (-1=Basement 1, 0=Stilt) */
  levelIndex?: number;
  layer: BNLayerId;
  kind: EntityKind;
  label: string;
  /** Coordinates in meters, world origin (0,0) = bottom-left of raw plot */
  x: number;
  y: number;
  width?: number;
  height?: number;
  points?: Point2D[];
  /** Rotation in degrees (for doors, windows, north arrow, fixtures) */
  rotation?: number;
  /** Drawing group tag: 'arch' only in architectural/both, 'bn' only in buildnow/both, or 'shared' */
  drawGroup?: 'arch' | 'bn' | 'shared';
  /** Sub-sheet tag for Section/Elevation filtering */
  subView?: 'section_aa' | 'front_elevation' | 'side_elevation' | 'all';
  /** Metadata for compliance rules & reports */
  meta?: {
    subType?: string;
    fixtureType?:
      | 'sofa'
      | 'bed'
      | 'bed_single'
      | 'dining'
      | 'kitchen'
      | 'wc'
      | 'sink'
      | 'shower'
      | 'wardrobe'
      | 'car'
      | 'car_side'
      | 'desk'
      | 'counter'
      | 'tree'
      | 'pooja'
      | 'washing'
      | 'oht_elev'
      | 'solar_panel';
    clearHeight?: number;
    slope?: string;
    plotNumber?: string;
    unitName?: string;
    presetCode?: string;
    rlValue?: number;
    orientation?: 'horizontal' | 'vertical';
    isExternal?: boolean;
    facing?: 'N' | 'S' | 'E' | 'W';
    strokeWidth?: number;
    fillOpacity?: number;
    dimText?: string;
    dimOffset?: number;
    vastuZone?: string;
    hatchType?: 'earth' | 'concrete' | 'brick' | 'glass' | 'pcc' | 'tiles' | 'metal' | 'facade' | 'plaster';
    colorOverride?: string;
    fillOverride?: string;
    dashed?: boolean;
    floorIndex?: number;
  };
}

export type RoadSide = 'south' | 'north' | 'east' | 'west';

export interface Setbacks {
  front: number;
  rear: number;
  left: number;
  right: number;
}

export interface AbuttingPlots {
  north: string;
  south: string;
  east: string;
  west: string;
}

export interface ProjectMeta {
  projectName: string;
  ownerName: string;
  surveyNo: string;
  plotNo: string;
  village: string;
  mandal: string;
  district: string;
  authority: 'GHMC' | 'HMDA' | 'DTCP' | 'ULB';
  ltpName: string;
  ltpLicenseNo: string;
  zone: string;
  date: string;
}

export interface RoadsBySide {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface PlotEdgeConfig {
  /** Road width in meters perpendicular to this edge (0 = abutting plot) */
  roadWidth: number;
  /** DCR setback in meters measured perpendicular inward from this edge */
  setback: number;
  /** Optional custom road or neighbor label */
  label?: string;
}

export interface SiteConfig {
  /** Plot dimensions in meters (bounding box for rect/polygon plots) */
  plotWidth: number;
  plotDepth: number;
  /** Custom plot vertices in meters if drawn manually or imported (origin near 0,0, CCW) */
  plotPolygon: Point2D[];
  /** Optional per-edge road width & perpendicular setback matching plotPolygon edges (edge i = vertex i -> i+1) */
  edgeConfigs?: PlotEdgeConfig[];
  /** Optional imported Built-Up Area polygon inside setbacks */
  builtUpPolygon?: Point2D[];
  /** Primary abutting road side (widest road) */
  roadSide: RoadSide;
  roadWidth: number;
  secondaryRoadSide: RoadSide | 'none';
  secondaryRoadWidth: number;
  /** Supports 1, 2, 3, or 4 abutting roads simultaneously */
  roadsBySide?: RoadsBySide;
  roadWideningDepth: number;
  splaySize: number;
  northAngle: number; // degrees clockwise from up
  abuttingPlots: AbuttingPlots;
  setbacks: Setbacks;
  /** Optional underlay reference image (data URL) from uploaded site sketch */
  referenceImageUrl?: string;
  showReferenceImage?: boolean;
  referenceImageOpacity?: number;
  hasStilt: boolean;
  stiltHeight: number;
  basementCount: number;
  basementHeight: number;
  floorsAbove: number; // number of habitable floors above ground/stilt
  floorHeight: number;
  plinthHeight: number;
  parapetHeight: number;
  buildingUse: BuildingUse;
}

export interface FloorLevelInfo {
  index: number;
  name: string;
  shortName: string;
  height: number;
  use: BuildingUse;
}

export interface CadProject {
  id: string;
  projectType: ProjectType;
  meta: ProjectMeta;
  site: SiteConfig;
  floorLevels: FloorLevelInfo[];
  entities: CadEntity[];
  visibleLayers: Record<string, boolean>;
  markedLayers: Record<string, boolean>;
  updatedAt: string;
}

export interface WindowDoorPreset {
  code: string;
  label: string;
  kind: 'door' | 'window';
  width: number;
  height: number;
  sillHeight: number;
  layer: BNLayerId;
  subType: string;
}

export type RuleStatus = 'pass' | 'warn' | 'fail';

export interface ValidationRuleResult {
  id: string;
  category:
    | 'Geometry & Origin'
    | 'Setbacks & Height'
    | 'BUA & Coverage'
    | 'Parking & Access'
    | 'Rooms & Circulation'
    | 'Terrace & Core'
    | 'Layout & OSR'
    | 'Documentation';
  title: string;
  status: RuleStatus;
  required: string;
  actual: string;
  reference: string;
  sheet: SheetId;
  levelIndex?: number;
  message: string;
  layers?: BNLayerId[];
}

export interface AreaSummary {
  rawPlotAreaSqm: number;
  roadWideningAreaSqm: number;
  netPlotAreaSqm: number;
  netPlotAreaSqyd: number;
  groundCoverageSqm: number;
  groundCoveragePct: number;
  residentialBuaSqm: number;
  commercialBuaSqm: number;
  totalBuaSqm: number;
  mortgageAreaSqm: number;
  mortgageRequiredSqm: number;
  buildingHeightExclStilt: number;
  totalHeightInclStilt: number;
  achievedFar: number;
  parkingRequiredEcs: number;
  parkingProvidedEcs: number;
  visitorParkingEcs: number;
  openSpaceSqm: number;
  openSpacePct: number;
  utilitiesSqm: number;
  socialInfraSqm: number;
  subPlotCount: number;
  subPlotAreaSqm: number;
  internalRoadAreaSqm: number;
  requiredSetbacks: Setbacks;
  floorWiseBua: {
    floorName: string;
    residentialSqm: number;
    commercialSqm: number;
    totalSqm: number;
  }[];
}
