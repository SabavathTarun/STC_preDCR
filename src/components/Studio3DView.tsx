import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Camera, ChevronDown, ChevronUp, Download } from 'lucide-react';
import { AreaSummary, CadProject } from '../types/cad';
import {
  buildArchitectural3DModel,
  BuiltModelInfo,
  FloorSliceMode,
  RenderStyleId,
  STYLE_PALETTES,
} from '../utils/arch3dBuilder';
import { round2 } from '../utils/geometry';

type CameraPreset = 'perspective' | 'front' | 'side' | 'rear' | 'aerial';
type TimeOfDay = 'morning' | 'noon' | 'golden' | 'dusk';

interface Studio3DViewProps {
  project: CadProject;
  summary: AreaSummary;
}

const TIME_PRESETS: Record<
  TimeOfDay,
  {
    label: string;
    sky: number;
    fogNear: number;
    fogFar: number;
    sunColor: number;
    sunIntensity: number;
    sunPos: [number, number, number];
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
    rimIntensity: number;
  }
> = {
  morning: {
    label: 'Morning',
    sky: 0xcbe2f7,
    fogNear: 75,
    fogFar: 220,
    sunColor: 0xfff3dc,
    sunIntensity: 2.0,
    sunPos: [48, 34, 28],
    hemiSky: 0xaad4ff,
    hemiGround: 0x6b705c,
    hemiIntensity: 0.95,
    rimIntensity: 0.45,
  },
  noon: {
    label: 'Noon',
    sky: 0xdbeafe,
    fogNear: 85,
    fogFar: 250,
    sunColor: 0xffffff,
    sunIntensity: 2.3,
    sunPos: [18, 62, 24],
    hemiSky: 0xe0f2fe,
    hemiGround: 0x737a65,
    hemiIntensity: 1.05,
    rimIntensity: 0.4,
  },
  golden: {
    label: 'Golden',
    sky: 0xf4cfa8,
    fogNear: 68,
    fogFar: 210,
    sunColor: 0xffb36b,
    sunIntensity: 2.15,
    sunPos: [-52, 20, 32],
    hemiSky: 0xfed7aa,
    hemiGround: 0x5c4a3d,
    hemiIntensity: 0.8,
    rimIntensity: 0.5,
  },
  dusk: {
    label: 'Dusk',
    sky: 0x1e293b,
    fogNear: 60,
    fogFar: 190,
    sunColor: 0x93c5fd,
    sunIntensity: 0.95,
    sunPos: [-36, 26, -34],
    hemiSky: 0x3b5278,
    hemiGround: 0x1f242c,
    hemiIntensity: 0.65,
    rimIntensity: 0.7,
  },
};

// Reusable module-scope math helpers (zero GC inside render loop)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

function computeCameraPose(
  preset: CameraPreset,
  info: BuiltModelInfo
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const c = info.center;
  const r = Math.max(14, info.radius);
  const pos = new THREE.Vector3();
  const target = new THREE.Vector3(c.x, c.y, c.z);

  switch (preset) {
    case 'front':
      pos.set(c.x, c.y * 0.92, c.z + r * 2.15);
      break;
    case 'side':
      pos.set(c.x + r * 2.25, c.y * 0.92, c.z);
      break;
    case 'rear':
      pos.set(c.x, c.y * 0.95, c.z - r * 2.15);
      break;
    case 'aerial':
      pos.set(c.x + r * 1.15, c.y + r * 2.1, c.z + r * 1.25);
      break;
    case 'perspective':
    default:
      pos.set(c.x + r * 1.55, c.y + r * 0.85, c.z + r * 1.65);
      break;
  }
  return { pos, target };
}

function disposeModelInfo(info: BuiltModelInfo | null) {
  if (!info) return;
  info.disposables.geometries.forEach((g) => g.dispose());
  info.disposables.materials.forEach((m) => m.dispose());
  info.disposables.textures.forEach((t) => t.dispose());
}

export const Studio3DView: React.FC<Studio3DViewProps> = ({ project, summary }) => {
  const mountRef = useRef<HTMLDivElement>(null);

  const [styleId, setStyleId] = useState<RenderStyleId>('modern_teak');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('morning');
  const [sliceMode, setSliceMode] = useState<FloorSliceMode>('all');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('perspective');
  const [dockOpen, setDockOpen] = useState(true);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    sunLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    rimLight: THREE.DirectionalLight;
    fog: THREE.Fog;
    modelInfo: BuiltModelInfo | null;
    isSoftwareGl: boolean;
    maxAniso: number;
    requestRender: () => void;
    glideTo: (preset: CameraPreset, instant?: boolean) => void;
    exportPng: (fileName: string) => void;
  } | null>(null);

  // Keyboard shortcut H to toggle Cinema / full viewport mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') setDockOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Initialize Three.js WebGL scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 500);
    container.appendChild(renderer.domElement);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const scene = new THREE.Scene();
    const tp = TIME_PRESETS.morning;
    scene.background = new THREE.Color(tp.sky);
    const fog = new THREE.Fog(tp.sky, tp.fogNear, tp.fogFar);
    scene.fog = fog;

    // Procedural studio environment map (no external assets)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.2,
      480
    );

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 6;
    controls.maxDistance = 180;

    // 3-point warm/cool architectural lighting rig
    const hemiLight = new THREE.HemisphereLight(tp.hemiSky, tp.hemiGround, tp.hemiIntensity);
    hemiLight.position.set(0, 60, 0);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(tp.sunColor, tp.sunIntensity);
    sunLight.position.set(...tp.sunPos);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 160;
    const d = 48;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, tp.rimIntensity);
    rimLight.position.set(-42, 24, -38);
    scene.add(rimLight);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let transitioning = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const requestRender = () => {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        if (transitioning) {
          if (isSoftwareGl) {
            camera.position.copy(_camGoalPos);
            controls.target.copy(_camGoalTarget);
            transitioning = false;
          } else {
            const k = 7.5;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, k, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, k, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, k, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, k, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, k, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, k, dt);
            if (
              camera.position.distanceTo(_camGoalPos) < 0.08 &&
              controls.target.distanceTo(_camGoalTarget) < 0.08
            ) {
              transitioning = false;
            } else {
              renderDirty = true;
            }
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const glideTo = (preset: CameraPreset, instant = false) => {
      const info = engineRef.current?.modelInfo;
      if (!info) return;
      const pose = computeCameraPose(preset, info);
      _camGoalPos.copy(pose.pos);
      _camGoalTarget.copy(pose.target);
      if (instant || isSoftwareGl) {
        camera.position.copy(pose.pos);
        controls.target.copy(pose.target);
        controls.update();
        transitioning = false;
      } else {
        transitioning = true;
      }
      requestRender();
    };

    const exportPng = (fileName: string) => {
      // Render synchronously immediately before toDataURL so drawing buffer is crisp
      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };

    controls.addEventListener('start', () => {
      transitioning = false;
    });
    controls.addEventListener('change', requestRender);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    // Build initial model immediately
    const initialModel = buildArchitectural3DModel(project, 'modern_teak', 'all', maxAniso);
    scene.add(initialModel.group);

    engineRef.current = {
      renderer,
      scene,
      camera,
      controls,
      sunLight,
      hemiLight,
      rimLight,
      fog,
      modelInfo: initialModel,
      isSoftwareGl,
      maxAniso,
      requestRender,
      glideTo,
      exportPng,
    };

    glideTo('perspective', true);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    return () => {
      ro.disconnect();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      controls.dispose();
      disposeModelInfo(engineRef.current?.modelInfo ?? null);
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rebuild 3D geometry whenever project, style, or floor slice changes
  const isFirstBuildRef = useRef(true);
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    if (isFirstBuildRef.current) {
      isFirstBuildRef.current = false;
      return;
    }
    if (eng.modelInfo) {
      eng.scene.remove(eng.modelInfo.group);
      disposeModelInfo(eng.modelInfo);
    }
    const next = buildArchitectural3DModel(project, styleId, sliceMode, eng.maxAniso);
    eng.scene.add(next.group);
    eng.modelInfo = next;
    eng.requestRender();
  }, [project, styleId, sliceMode]);

  // Update sun lighting & horizon fog when timeOfDay changes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const tp = TIME_PRESETS[timeOfDay];
    eng.scene.background = new THREE.Color(tp.sky);
    eng.fog.color.setHex(tp.sky);
    eng.fog.near = tp.fogNear;
    eng.fog.far = tp.fogFar;
    eng.sunLight.color.setHex(tp.sunColor);
    eng.sunLight.intensity = tp.sunIntensity;
    eng.sunLight.position.set(...tp.sunPos);
    eng.hemiLight.color.setHex(tp.hemiSky);
    eng.hemiLight.groundColor.setHex(tp.hemiGround);
    eng.hemiLight.intensity = tp.hemiIntensity;
    eng.rimLight.intensity = tp.rimIntensity;
    eng.requestRender();
  }, [timeOfDay]);

  const handlePreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    engineRef.current?.glideTo(preset);
  };

  const handleSavePng = () => {
    const slug = project.meta.projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 28);
    engineRef.current?.exportPng(`${slug || 'nagardraft'}_3d_${cameraPreset}.png`);
    setExportNote(`Saved 3D ${cameraPreset} render PNG`);
    setTimeout(() => setExportNote(null), 2400);
  };

  return (
    <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#1e293b]">
      {/* Isolated WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Minimal Top-Left Info Strip (solid rgba surface, no backdrop-blur) */}
      <div
        className="absolute top-3.5 left-4 px-3 py-2 rounded border border-[#2c384a] text-[#e6edf3] pointer-events-none"
        style={{ backgroundColor: 'rgba(15, 20, 28, 0.88)' }}
      >
        <p className="text-xs font-semibold leading-tight">{project.meta.projectName}</p>
        <p className="text-[10px] font-mono tabular-nums text-[#9aa7b8] mt-0.5">
          {round2(summary.netPlotAreaSqm).toFixed(0)} m² ·{' '}
          {project.projectType === 'layout_permission'
            ? `${summary.subPlotCount} plots`
            : `${project.site.hasStilt ? 'Stilt + ' : ''}${project.site.floorsAbove}F · ${summary.buildingHeightExclStilt.toFixed(1)}m`}
        </p>
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center transition-transform duration-200"
        style={{
          maxWidth: 'min(980px, 95vw)',
          transform: dockOpen ? 'translate(-50%, 0)' : 'translate(-50%, calc(100% - 28px))',
        }}
      >
        <button
          onClick={() => setDockOpen((v) => !v)}
          className="flex items-center gap-1 px-3 py-1 text-[10px] font-medium text-[#c9d1d9] border border-b-0 border-[#2f3d52] rounded-t"
          style={{ backgroundColor: 'rgba(18, 23, 31, 0.94)' }}
        >
          {dockOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          {dockOpen ? 'Hide 3D Controls' : 'Show 3D Controls'}
        </button>

        <div
          className="w-full px-3 py-2.5 rounded-md border border-[#2f3d52] shadow-xl flex flex-wrap items-center justify-center gap-x-4 gap-y-2"
          style={{ backgroundColor: 'rgba(18, 23, 31, 0.94)' }}
        >
          {/* Camera View Presets */}
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'perspective', label: '3/4 View' },
                { id: 'front', label: 'Front Elev' },
                { id: 'side', label: 'Side Elev' },
                { id: 'rear', label: 'Rear' },
                { id: 'aerial', label: 'Aerial' },
              ] as const
            ).map((cam) => (
              <button
                key={cam.id}
                onClick={() => handlePreset(cam.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  cameraPreset === cam.id
                    ? 'bg-[#2f81f7] text-white'
                    : 'text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#232e3f]'
                }`}
              >
                {cam.label}
              </button>
            ))}
          </div>

          <div className="h-4 w-px bg-[#2b3646] hidden md:block" />

          {/* Material Style Swatches */}
          <div className="flex items-center gap-1">
            {STYLE_PALETTES.map((st) => (
              <button
                key={st.id}
                onClick={() => setStyleId(st.id)}
                title={st.label}
                className={`flex items-center gap-1.5 px-2 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                  styleId === st.id
                    ? 'bg-[#233044] text-[#e6edf3] border border-[#3b4e6b]'
                    : 'text-[#8b949e] hover:text-[#e6edf3] border border-transparent'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-sm border border-black/30 shrink-0"
                  style={{ backgroundColor: st.swatch }}
                />
                <span className="hidden lg:inline">{st.label}</span>
              </button>
            ))}
          </div>

          <div className="h-4 w-px bg-[#2b3646] hidden md:block" />

          {/* Time of Day */}
          <div className="flex items-center gap-0.5">
            {(['morning', 'noon', 'golden', 'dusk'] as const).map((tod) => (
              <button
                key={tod}
                onClick={() => setTimeOfDay(tod)}
                className={`px-2 py-1 text-[10px] font-mono rounded transition-colors whitespace-nowrap ${
                  timeOfDay === tod
                    ? 'bg-[#1e293b] text-[#fde68a]'
                    : 'text-[#8b949e] hover:text-[#e6edf3]'
                }`}
              >
                {TIME_PRESETS[tod].label}
              </button>
            ))}
          </div>

          {/* Floor Slice Cutaway (building permission) */}
          {project.projectType === 'building_permission' && (
            <>
              <div className="h-4 w-px bg-[#2b3646] hidden md:block" />
              <select
                value={sliceMode}
                onChange={(e) => setSliceMode(e.target.value as FloorSliceMode)}
                className="px-2 py-1 text-[11px] bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                title="3D Floor Cutaway"
              >
                <option value="all">Full Building</option>
                <option value="no_roof">Hide Roof</option>
                <option value="ground">Ground Cutaway</option>
                {project.site.hasStilt && <option value="stilt">Stilt Only</option>}
              </select>
            </>
          )}

          {/* Save 3D Render PNG */}
          <button
            onClick={handleSavePng}
            className="flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold bg-[#2f81f7] hover:bg-[#4493f8] text-white rounded transition-colors whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            <Download className="w-3 h-3" />
            Save PNG
          </button>
        </div>
      </div>

      {/* Subtle Export Confirmation */}
      {exportNote && (
        <div
          className="absolute top-3.5 right-4 px-3 py-1.5 text-[11px] font-medium text-emerald-300 border border-emerald-500/40 rounded"
          style={{ backgroundColor: 'rgba(15, 23, 32, 0.92)' }}
        >
          {exportNote}
        </div>
      )}
    </div>
  );
};
