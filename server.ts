import { checkLayouts } from './src/utils/aiLayout';
import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '15mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getHttpErrorInfo(err: unknown): { status: number; message: string } {
  const msg =
    err instanceof Error ? err.message : 'Unexpected server error calling Gemini API.';
  const lower = msg.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('not configured')) {
    return { status: 400, message: msg };
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'API key permission denied. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      message: 'API quota exhausted. Try again shortly or upgrade key billing tier.',
    };
  }
  return { status: 500, message: msg };
}

// Plan generation via Claude when ANTHROPIC_API_KEY is set
const strictSchema = (n: any): any =>
  Array.isArray(n) ? n.map(strictSchema)
  : n && typeof n === 'object'
    ? { ...Object.fromEntries(Object.entries(n).map(([k, v]) => [k, strictSchema(v)])), ...(n.type === 'object' ? { additionalProperties: false } : {}) }
    : n;

async function runClaude(prompt: string, schema: unknown): Promise<{ output_text: string }> {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: process.env.CLAUDE_MODEL || 'claude-opus-5-6',
      max_tokens: 16000,
      messages: [{ role: 'user', content: prompt }],
      output_config: { format: { type: 'json_schema', schema: strictSchema(schema) } },
    }),
  });
  const data: any = await r.json();
  if (!r.ok) throw new Error(`Claude API ${r.status}: ${data?.error?.message ?? 'request failed'}`);
  if (data.stop_reason !== 'end_turn') throw new Error(`Claude did not finish the plan (${data.stop_reason}).`);
  return { output_text: data.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') };
}

// POST /api/generate-plan
app.post('/api/generate-plan', async (req: Request, res: Response) => {
  try {
    const { projectType, site, meta, brief } = req.body ?? {};
    if (!projectType || !site || typeof site.plotWidth !== 'number' || typeof site.plotDepth !== 'number') {
      res.status(400).json({ error: 'Missing required projectType or site dimensions.' });
      return;
    }

    const useClaude = Boolean(process.env.ANTHROPIC_API_KEY);
    const ai = useClaude ? null : getGeminiClient();

    const prompt = `You are a Principal Architect & Senior Telangana Municipal Draftsman (COA-registered, GHMC/HMDA/DTCP BuildNow specialist) with 20 years of experience drafting working drawings, Vastu-compliant residential/apartment plans, commercial complexes, and gated layouts.

Site Survey Input:
- Permission Type: ${projectType}
- Plot Width: ${site.plotWidth} m (Frontage), Plot Depth: ${site.plotDepth} m
- Gross Plot Area: ${(site.plotWidth * site.plotDepth).toFixed(1)} sq.m (${(site.plotWidth * site.plotDepth * 1.19599).toFixed(1)} sq.yds)
- Main Road Side: ${site.roadSide.toUpperCase()}, Road Width: ${site.roadWidth} m
- Corner Cross Road: ${site.secondaryRoadSide !== 'none' ? `${site.secondaryRoadSide.toUpperCase()} (${site.secondaryRoadWidth}m)` : 'None'}
- Road Widening Deduction: ${site.roadWideningDepth ?? 0} m
- Current Building Use: ${site.buildingUse}
- Requested Floors Above: ${site.floorsAbove}, Stilt: ${site.hasStilt}, Basement: ${site.basementCount}
- Authority: ${meta?.authority ?? 'GHMC'}, Zone: ${meta?.zone ?? 'R1 Residential'}
- Architect's Brief: ${String(brief || 'Design a crisp, practical, well-ventilated, Vastu-compliant floor plan with realistic room proportions, attached baths, proper dining/kitchen/utility flow, staircase + lift core, balconies, and modern elevation.')}

Return an architect-grade spatial blueprint JSON. Our parametric CAD drafting engine will compile your blueprint into double-line walls (0.23m external / 0.115m internal), aligned door/window openings, sanitary/furniture blocks, exterior dimension chains, BuildNow BN_* scrutiny polylines, a fully detailed Section A-A (footings, earth hatch, plinth, RCC slabs, dog-legged staircase flights, LMR, datum levels), and Front + Side Elevations.`;

    const schema = {
      type: 'object',
      properties: {
        planTitle: { type: 'string' },
        typology: {
          type: 'string',
          enum: [
            '3bhk_single',
            '2bhk_single',
            'twin_2bhk',
            'duplex_villa',
            'commercial_office',
            'clinic_mixed',
            'mixed_ground_commercial',
          ],
        },
        architecturalSummary: { type: 'string' },
        vastuNotes: { type: 'string' },
        recommendedSetbacks: {
          type: 'object',
          properties: {
            front: { type: 'number' },
            rear: { type: 'number' },
            left: { type: 'number' },
            right: { type: 'number' },
          },
          required: ['front', 'rear', 'left', 'right'],
        },
        groundFloorUse: {
          type: 'string',
          enum: ['residential', 'commercial', 'mixed'],
        },
        typicalFloorUse: {
          type: 'string',
          enum: ['residential', 'commercial', 'mixed'],
        },
        includeStilt: { type: 'boolean' },
        includeBasement: { type: 'boolean' },
        floorsAbove: { type: 'integer' },
        floorHeight: { type: 'number' },
        corePlacement: {
          type: 'string',
          enum: ['center_rear', 'center_mid', 'left_side', 'right_side'],
        },
        elevationStyle: {
          type: 'string',
          enum: ['modern_cantilever', 'contemporary_fins', 'minimal_glass', 'classic_telangana'],
        },
        roomProgram: {
          type: 'array',
          description: '6 to 10 real architectural rooms with Vastu quadrant notes.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              vastuZone: { type: 'string' },
              minAreaSqm: { type: 'number' },
            },
            required: ['name', 'vastuZone', 'minAreaSqm'],
          },
        },
        roomLabels: {
          type: 'array',
          items: { type: 'string' },
        },
        commercialLabels: {
          type: 'array',
          items: { type: 'string' },
        },
        terraceAccessories: {
          type: 'array',
          items: { type: 'string' },
        },
        layoutPlotRows: { type: 'integer' },
        layoutPlotCols: { type: 'integer' },
        complianceTips: {
          type: 'array',
          items: { type: 'string' },
        },
      },
      required: [
        'planTitle',
        'typology',
        'architecturalSummary',
        'vastuNotes',
        'recommendedSetbacks',
        'groundFloorUse',
        'typicalFloorUse',
        'includeStilt',
        'includeBasement',
        'floorsAbove',
        'floorHeight',
        'corePlacement',
        'elevationStyle',
        'roomProgram',
        'roomLabels',
        'commercialLabels',
        'terraceAccessories',
        'layoutPlotRows',
        'layoutPlotCols',
        'complianceTips',
      ],
    };

const num = { type: 'number' };
    (schema.properties as any).floorLayouts = { type: 'array', items: { type: 'object', required: ['floor', 'rooms'], properties: {
      floor: { type: 'string', enum: ['ground', 'typical'] },
      rooms: { type: 'array', items: { type: 'object', required: ['name', 'type', 'x', 'y', 'w', 'd'], properties: {
        name: { type: 'string' }, type: { type: 'string', enum: ['room', 'toilet', 'passage', 'stair', 'lift'] }, x: num, y: num, w: num, d: num } } } } } };
    schema.required.push('floorLayouts');
    const sb: any = (site as any).setbacks ?? {};
    const bW = Math.max(4, site.plotWidth - (sb.left ?? 2) - (sb.right ?? 2));
    const bD = Math.max(4, site.plotDepth - (sb.front ?? 3) - (sb.rear ?? 2));
    const layoutBrief = `\n\nDesign floorLayouts (ground and typical) for a buildable envelope of about ${bW.toFixed(1)} m (east-west) x ${bD.toFixed(1)} m (north-south). x,y,w,d are fractions 0..1, origin south-west, y=1 is north. Rectangles must not overlap. Every room and stair must share an edge with a passage (the entrance lobby is a passage). Stair and lift must be identical on both floors. Follow the Architect's Brief exactly for entrance and core position. Put toilets and shafts where they stack.`;
    const run = async (model: string, feedback: string) => {
          return await ai!.interactions.create({
      model,
      input: prompt + layoutBrief + feedback,
      system_instruction:
        'You are a Principal Telangana Architect. Return strictly valid JSON matching the schema. Prioritize realistic room sizes (living >= 16 sqm, master bed >= 14 sqm, bed 2 >= 11 sqm, kitchen >= 7 sqm, toilet >= 2.8 sqm), natural light & ventilation, G.O.Ms.No.168 Table-III setbacks, and clear Vastu zoning.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });

    };
    const primary = process.env.GEMINI_MODEL || 'gemini-4-carbon';
    let plan: any, errors: string[] = [], feedback = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const interaction = useClaude
        ? await runClaude(prompt + layoutBrief + feedback, schema)
        : await run(primary, feedback).catch(() => run('gemini-helium', feedback));
      const raw = interaction.output_text?.trim();
      if (!raw) continue;
      plan = JSON.parse(raw);
      errors = checkLayouts(plan.floorLayouts, bW, bD);
      if (!errors.length) break;
      feedback = `\n\nYour previous layout was rejected. Fix: ${errors.slice(0, 12).join(' ')} Previous: ${JSON.stringify(plan.floorLayouts)}`;
    }
    if (!plan) {
      res.status(502).json({ error: 'Gemini returned an empty response.' });
      return;
    }
    if (errors.length) {
      delete plan.floorLayouts;
      plan.planTitle = `${plan.planTitle} (TEMPLATE FALLBACK: AI layout failed checks)`;
      plan.complianceTips = [...errors.slice(0, 5), ...(plan.complianceTips ?? [])];
    }
    res.json({ plan });
  } catch (err) {
    const info = getHttpErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

// POST /api/compliance-advice
app.post('/api/compliance-advice', async (req: Request, res: Response) => {
  try {
    const { projectType, summary, failingRules } = req.body ?? {};
    if (!Array.isArray(failingRules)) {
      res.status(400).json({ error: 'failingRules array is required.' });
      return;
    }

    const ai = getGeminiClient();

    const prompt = `Review these Telangana BuildNow / G.O.Ms.No.168 pre-scrutiny findings for a ${projectType} project and give practical, exact CAD drafting fixes.

Key Metrics:
- Net Plot Area: ${summary?.netPlotAreaSqm ?? 0} m²
- Ground Coverage: ${summary?.groundCoveragePct ?? 0}%
- Total BUA: ${summary?.totalBuaSqm ?? 0} m²
- Building Height (excl. stilt): ${summary?.buildingHeightExclStilt ?? 0} m
- Parking: ${summary?.parkingProvidedEcs ?? 0}/${summary?.parkingRequiredEcs ?? 0} ECS
- Open Space: ${summary?.openSpacePct ?? 0}%

Findings to Resolve:
${failingRules
  .map(
    (r: { title?: string; status?: string; required?: string; actual?: string; message?: string }, i: number) =>
      `${i + 1}. [${String(r.status).toUpperCase()}] ${r.title}: Required ${r.required}, Actual ${r.actual} (${r.message})`
  )
  .join('\n')}`;

    const schema = {
      type: 'object',
      properties: {
        overallReadiness: { type: 'string' },
        fixes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ruleTitle: { type: 'string' },
              actionStep: { type: 'string' },
              cadLayer: { type: 'string' },
              priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            },
            required: ['ruleTitle', 'actionStep', 'cadLayer', 'priority'],
          },
        },
      },
      required: ['overallReadiness', 'fixes'],
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'Act as an expert Telangana BuildNow pre-scrutiny officer and CAD draftsman. Be direct, practical, and reference exact BN_* layers.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty response.' });
      return;
    }
    res.json({ advice: JSON.parse(raw) });
  } catch (err) {
    const info = getHttpErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

// POST /api/analyze-site — Multimodal extraction of plot boundary, multi-road widths, DCR setbacks & BUA polygon
app.post('/api/analyze-site', async (req: Request, res: Response) => {
  try {
    const { mimeType, dataBase64, fileName, totalAreaHintSqm } = req.body ?? {};
    if (!mimeType || !dataBase64 || typeof dataBase64 !== 'string') {
      res.status(400).json({ error: 'Missing mimeType or base64 file content.' });
      return;
    }

    const ai = getGeminiClient();
    const isPdf = mimeType === 'application/pdf';
    const mediaType = isPdf ? 'document' : 'image';

    const prompt = `You are a senior Telangana municipal surveyor and CAD draftsman analyzing an uploaded site drawing ("${String(fileName || 'site_drawing')}").
${totalAreaHintSqm ? `The user states total plot area is approximately ${Number(totalAreaHintSqm)} sq.m.` : ''}

Carefully read ALL annotations, roads, slanted/trapezoidal/irregular edges, setback labels ("Set Back 6m", "Set Back 1.5m", etc.), hatched "Built Up Area" polygons, and abutting plots on every side (North=top, South=bottom, East=right, West=left).

Rules:
1. Extract exact road widths in meters on EACH side (north, south, east, west). Use 0 if that side is an abutting plot instead of a road.
2. Extract exact DCR setbacks in meters on EACH side (north, south, east, west). Setbacks are measured PERPENDICULAR to each boundary edge (including inclined/slanted edges).
3. Determine plotShape: estimate realistic plotWidth (horizontal base in meters) and plotDepth (vertical height in meters) proportional to the drawing and compatible with the setbacks and road widths (if exact dimensions aren't printed, infer realistic proportions — e.g. for a plot with 6m north setback + 1.5m south setback + BUA, depth is typically >= 16m-24m and width >= 26m-36m).
4. Provide plotPolygon as UNIQUE corner vertices ONLY (do NOT repeat the first vertex at the end!), in meters with origin (0,0) at the bottom-left (SW) corner, ordered strictly counter-clockwise (e.g. for a 4-sided plot: [SW, SE, NE, NW]; for a 5+ sided irregular plot, walk CCW around all real corners). PRESERVE EVERY inclined/slanted/chamfered angle faithfully on ANY edge (North, South, East, or West)! For example, if the East edge slants inward toward the top-right (narrower at North than South), make NE.x < SE.x.
5. If a hatched Built Up Area polygon is shown inside, extract builtUpPolygon (unique CCW vertices, no duplicate closing point) in the exact same coordinate frame, parallel to every slanted edge.
6. Set primaryRoadSide to the side with the WIDEST road.`;

    const schema = {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        plotWidth: { type: 'number' },
        plotDepth: { type: 'number' },
        plotPolygon: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
            },
            required: ['x', 'y'],
          },
        },
        builtUpPolygon: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
            },
            required: ['x', 'y'],
          },
        },
        primaryRoadSide: {
          type: 'string',
          enum: ['north', 'south', 'east', 'west'],
        },
        roadsBySide: {
          type: 'object',
          properties: {
            north: { type: 'number' },
            south: { type: 'number' },
            east: { type: 'number' },
            west: { type: 'number' },
          },
          required: ['north', 'south', 'east', 'west'],
        },
        setbacksBySide: {
          type: 'object',
          properties: {
            north: { type: 'number' },
            south: { type: 'number' },
            east: { type: 'number' },
            west: { type: 'number' },
          },
          required: ['north', 'south', 'east', 'west'],
        },
        abuttingPlots: {
          type: 'object',
          properties: {
            north: { type: 'string' },
            south: { type: 'string' },
            east: { type: 'string' },
            west: { type: 'string' },
          },
          required: ['north', 'south', 'east', 'west'],
        },
        detectedLabels: {
          type: 'array',
          items: { type: 'string' },
        },
        notes: { type: 'string' },
      },
      required: [
        'summary',
        'plotWidth',
        'plotDepth',
        'plotPolygon',
        'primaryRoadSide',
        'roadsBySide',
        'setbacksBySide',
        'abuttingPlots',
        'detectedLabels',
        'notes',
      ],
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: mediaType,
          mime_type: mimeType,
          data: dataBase64,
        },
        {
          type: 'text',
          text: prompt,
        },
      ],
      system_instruction:
        'Extract exact geometric survey details, road widths, slanted/trapezoidal boundary vertices, and DCR setback dimensions as strict JSON matching the schema.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty site analysis.' });
      return;
    }
    const parsed = JSON.parse(raw);
    res.json({ analysis: parsed });
  } catch (err) {
    const info = getHttpErrorInfo(err);
    res.status(info.status).json({ error: info.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NagarDraft server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
