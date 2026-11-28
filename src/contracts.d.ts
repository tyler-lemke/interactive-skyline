// Types shared by the three plans (plan 01, sections 5.4 and 11). Types only: nothing imports this at run time,
// and there is no build step. JavaScript modules reference these through JSDoc, e.g.
//   /** @type {import('./contracts').SimClock} */
// Phase 0 creates the file from the plan's declarations; each later task fills in the implementation behind one
// of them and corrects the declaration here if the implementation shows it has to change.
import type { Vector3, Matrix3, Matrix4, Color, Texture, Object3D, Scene, PerspectiveCamera, Camera } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Placeholders until the renderer migration (phase 2) brings three/webgpu and TSL types in.
export type Node = unknown;
export type NodeMaterial = unknown;
export type WebGPURenderer = unknown;
export type HeightField = unknown;
export type CityConfig = Record<string, unknown>;
export type Settings = Record<string, unknown>;
export type TallEntry = { data: Record<string, unknown>; mesh: Object3D; marker: Object3D; offset: Vector3 };
export type Emitter<Events> = { on<K extends keyof Events>(type: K, fn: (e: Events[K]) => void): () => void; emit<K extends keyof Events>(type: K, e: Events[K]): void };
export type FrameInfo = { nowMs: number; dtWallMs: number; simMs: number; dtSimMs: number; frame: number };
export type QualityProfile = Record<string, unknown>;
export type ModeRegistry = unknown;
export type FrameLoop = {
  invalidate(): void; settle(): Promise<void>;
  add(sub: Partial<Pick<Subsystem, 'update' | 'demand'>>, order?: number): () => void;   // section 5.5 frame order; 20-29 for modes
  readonly tier: Demand; readonly frames: number;
};
/** UTC ms of each event in [dayStartMs, dayStartMs + 24 h), or null when it does not happen that day (src/sky/ephemeris.js). */
export type DayEvents = { astronomicalDawn: number | null; nauticalDawn: number | null; civilDawn: number | null; sunrise: number | null;
  noon: number | null; sunset: number | null; civilDusk: number | null; nauticalDusk: number | null; astronomicalDusk: number | null;
  moonrise: number | null; moonset: number | null };
export type AtmosphereUniforms = Record<string, unknown>;
/** src/weather/medium.js atmosphereMedium(): what phase 3 writes into its uniforms with setAtmosphereFromWeather(). */
export interface AtmosphereMedium { rayleighExtinctionPerM: number; aerosolExtinctionPerM: number; aerosolScaleHeightM: number; aerosolOpticalDepth: number;
  angstrom: number; asymmetryG: number; singleScatteringAlbedo: number; singleScatteringAlbedo440: number; dustShare: number; visibilityM: number;
  aerosolTopM?: number }   // [atmosphere-2] where the aerosol layer ends above the ground (decision 34); none: no top
export type OverrideKey = 'lowCloud' | 'highCloud' | 'cloudBase' | 'haze' | 'dust' | 'humidity' | 'windSpeed' | 'windDir' | 'rain' | 'lightning';
// section 6.4 (src/weather/schema.js): one instant after fusion and overrides; SI units, UTC ms, heights above sea level
export interface CloudLayer { genus: 'cu' | 'tcu' | 'cb' | 'sc' | 'st' | 'ac' | 'as' | 'ci' | 'cs'; baseM: number; topM: number; cover: number }
export interface WeatherSample {
  t: number;
  source: { surface: 'metar' | 'model' | 'preset'; clouds: 'metar' | 'model' | 'preset'; aerosol: 'cams' | 'climatology' | 'preset' };
  tempC: number; dewPointC: number; rh: number; pressureHPa: number;   // pressure at the ground
  wind: { dirDeg: number; speedMs: number; gustMs: number };
  windAloft: { level: 850 | 700 | 500 | 300; dirDeg: number; speedMs: number }[];
  visibilityM: number; visibilityCensored: boolean;
  aerosol: { aod550: number; angstrom: number; dustUgM3: number; pm25UgM3: number; layerHeightM: number };
  clouds: CloudLayer[];
  precip: { rateMmH: number; kind: 'none' | 'drizzle' | 'rain' | 'snow' | 'virga' | 'hail'; convective: boolean; virgaBaseM: number | null };
  storm: { thunder: boolean; flashRatePerMin: number; cells: number; capeJKg: number | null };
  dustWall: { active: boolean; bearingDeg: number; distanceM: number; speedMs: number; heightM: number;
              frontM?: number; visibilityM?: number; strength?: number } | null;   // T7.6: signed front, inside visibility, build-up
  wxCodes: string[];
}

// ---- section 5.4: internal interfaces
// src/app/context.js
export interface AppContext {
  cityId: string; city: CityConfig;
  renderer: WebGPURenderer; scene: Scene; camera: PerspectiveCamera; controls: OrbitControls;
  events: Emitter<AppEvents>; settings: Settings;
  clock: SimClock; timeline: Timeline; env: Environment; quality: Quality; loop: FrameLoop; modes: ModeRegistry;
}
export interface AppEvents {
  'buildings:changed': { hidden: ReadonlySet<string>; moved: ReadonlyMap<string, { dx: number; dz: number }> }; // emitted by interaction/edits.js
  'buildings:rebuilt': { tall: TallEntry[] };            // height cutoff changed (rebuild(), main.js:850)
  'settings:changed': { key: string; value: unknown };
  'mode:changed': { from: string; to: string };
}

// every subsystem in sky/, weather/ and render/ implements this
export type Demand = 'idle' | 'ambient' | 'animated' | 'continuous';
export interface Subsystem {
  init(ctx: AppContext): void | Promise<void>;
  update(f: FrameInfo): void;          // CPU work for this frame; set uniforms; flag LUTs dirty
  demand(): Demand;                    // vote for the next frame (section 5.5)
  setQuality(p: QualityProfile): void;
  dispose(): void;
}

// src/sky/ephemeris.js  (pure, no three.js; unit-tested against JPL Horizons)
export declare function createEphemeris(observer: { lat: number; lon: number; elevationM: number }): {
  at(timeMs: number): CelestialState;                          // memoised to 1 s of simulation time
  events(dayStartMs: number): DayEvents;                       // sunrise, sunset, twilights, moonrise, moonset for the scrubber
  eqjToScene(timeMs: number): Matrix3;                         // J2000 equatorial -> scene axes, for stars and the Milky Way
  timeOfSunAltitude(altDeg: number, dayMs: number, which: 'rising' | 'setting'): number | null;   // what env.ephemeris exposes
  readonly observer: { lat: number; lon: number; elevationM: number };
};
export interface BodyState { dir: Vector3; azDeg: number; altDeg: number; trueAltDeg: number; distanceM: number; angularRadiusRad: number; magnitude: number }
export interface CelestialState {
  sun: BodyState & { eclipsedFraction: number };
  moon: BodyState & { phaseFraction: number; phaseAngleDeg: number; libration: { lonDeg: number; latDeg: number };
                      orientation: Matrix3 /* moon-fixed -> scene */; umbra: number /* 0..1 during a lunar eclipse */;
                      eclipse: LunarEclipse | null /* T8.1: null unless some of the Moon is in the Earth's penumbra */ };
  planets: Record<'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn', BodyState>;
}

/** The Earth's shadow on the Moon as drawn (src/sky/eclipse.js lunarEclipseAt, T8.1). */
export interface LunarEclipse {
  shadowDir: Vector3;                 // the shadow's centre seen from the city (unit, scene axes)
  umbraRad: number; penumbraRad: number;   // the shadow's angular radii there
  earthToSun: number;                 // the Earth's angular radius over the Sun's, seen from the Moon
  umbra: number;                      // the share of the Moon's disc inside the umbra, 0..1
  light: number; rgb: [number, number, number];   // the disc's mean light relative to the uneclipsed Moon (luminance; linear sRGB)
}

// src/sky/atmosphere/index.js
export declare function createAtmosphere(ctx: AppContext): Subsystem & {
  uniforms: AtmosphereUniforms;                                // every medium parameter is a uniform (section 7.4)
  luts: { transmittance: Texture; multiScatter: Texture; skyView: Texture; skyViewCloudy: Texture; froxels: Texture };
  nodes: {
    sky(dirWorld: Node): Node;                                 // vec3 luminance toward infinity
    aerialPerspective(posWorld: Node): Node;                   // vec4: rgb in-scattered luminance, a transmittance
    transmittanceToLight(posWorld: Node, lightDir: Node): Node;
    composite(color: Node, depth: Node): Node;                 // the post node
  };
  cpu: { lightAt(altitudeM: number, lightDir: Vector3, e0Lux: number): { illuminanceLux: number; color: Color } };
};

// src/sky/lightRegistry.js  (section 7.8)
export type Distribution = 'garstang' | 'facade' | 'upward' | 'beam';
export interface Emitter {
  id: string; buildingId?: string;                             // buildingId links the emitter to hide and move
  position: [number, number, number];                          // world metres
  intensityCd: number;                                         // peak luminous intensity
  distribution: Distribution; color?: [number, number, number];
  inSatellite: boolean;                                        // true: subtracted from the VIIRS base so it is not counted twice
}
export interface LightRegistry {
  register(e: Emitter | Emitter[]): () => void;
  setBuildingState(buildingId: string, s: { visible: boolean; dx: number; dz: number }): void;
  readonly version: number;                                    // bumps on any change; sky glow recomputes when it moves
  totals(): { lumens: number; byBuilding: Map<string, number> };
  // phase 4 (src/sky/lightRegistry.js)
  current(): Emitter[];                                        // where they are now: hidden ones out, moved ones carried
  all(): Emitter[];                                            // every registered emitter at home
  buildingEmitters(): Emitter[];                               // the facade emitters sky glow gathers
  satelliteShare(grid: { x0: number; y0: number; step: number; nx: number; ny: number }, k: number): Float32Array;
  baseRadiance(radiance: Float32Array, share: Float32Array): { base: Float32Array; capped: number };
  on(fn: (version: number) => void): () => void;
}
/** Facade emitters (buildings) carry these too (phase 4). */
export interface FacadeEmitter extends Emitter { distribution: 'facade'; upCd?: number; lumens?: number; facadeArea?: number }

// src/sky/skyglow.js (as built in phase 4: the volume and the view tables on the CPU, in a worker; the GPU reads them)
export interface Skyglow {
  nodes: {
    sky(o: { dir: Node }): Node;                               // vec3 pre-exposed artificial sky toward a world direction
    haze(o: { view: Node; dist: Node }): Node;                 // vec3 pre-exposed light the haze adds in front of a surface
    /** section 11.7's fluence at a world position for T6.5: vec4(net flux xyz, scalar illuminance), lux, with the
     *  lights-out factor and switch-on states; not pre-exposed; zero outside the volume (+-100 km, 0..20 km). */
    fluence(posWorld: Node): Node;
  };
  fluence(pos: Vector3 | [number, number, number]): { E: number; F: [number, number, number] } | null;   // the CPU twin
  luminance(pos: Vector3, dir: Vector3): { cdM2: number; channels: number[] } | null;   // cd/m2, artificial part only
  zenith(pos?: Vector3): { cdM2: number; magArcsec2: number; channels: number[] } | null;
  tableLuminance(dir: Vector3): number;
  emittersZenith(emitters: Emitter[], pos: Vector3): number;
  setWeights(street: number, rest: number, buildings: number): void;
  readonly weights: [number, number, number];
  settled(): Promise<void>;
  readonly stats: { results: number; volumeBuilds: number; tables: number; pending: boolean; volumeVersion: number; camera: number[] | null };
}

// src/sky/nightSky.js: window.__skyline.night (phase 4)
export interface NightSky {
  skyglow: Skyglow; registry: LightRegistry; nightlights: NightLights & { readonly source: string | null };
  stars: { readonly loaded: boolean; count(o: object): { count: number; limitZenith: number } };
  milky: { readonly loaded: '2k' | '4k' | null };
  /** artificialScale: the city glow times this (tests; 1 by default) */
  readout(opts?: { artificialScale?: number }): { zenithCdM2: number; naturalCdM2: number; artificialCdM2: number; magArcsec2: number; limitingMag: number;
               bortle: number; stars: number; milkyWay: boolean; cityFactor: number; adaptationCdM2: number } | null;
  cityTerms(): { cityLux: number; emissionLux: number } | null;
  glowShareOf(buildingIds: string[], pos?: Vector3): number | null;   // the share of the glow overhead those buildings make
  ready(): Promise<boolean>;
  settled(): Promise<void>;
}

// src/weather/service.js
export interface WeatherService extends Subsystem {
  setSource(s: { kind: 'live' } | { kind: 'history' } | { kind: 'preset'; id: string }): void;
  setOverride(key: OverrideKey, value: number | null): void;   // null = follow data
  sample(timeMs: number): WeatherSample;                       // interpolated, overrides applied (section 6.4)
  readonly status: { kind: string; observedAtMs: number | null; station: string | null; stale: boolean; attribution: string[] };
}

// src/render/pipeline.js
export type StageAt = 'beforeScene' | 'afterScene' | 'afterWorld' | 'beforeBloom' | 'afterAA' | 'afterBloom' | 'overlay';
export interface Pipeline {
  render(): void;
  setCamera(camera: Camera): void;      // the active view; shadows, atmosphere and exposure follow it
  addStage(s: { id: string; at: StageAt;
                render?: (renderer: WebGPURenderer, f: FrameInfo) => void;      // draw into your own targets, or run a pass of your own
                node?: (input: { color: Node; depth: Node; bloom: Node; bloomAt: ((uv: Node) => Node) | null }) => Node }): () => void;  // bloomAt: phase 7
  readonly sceneColor: Node;  readonly sceneDepth: Node;  readonly bloom: Node;
  probe(ndcX: number, ndcY: number): Promise<{ luminanceCdM2: number; rgb: [number, number, number] }>;  // scene-referred, before exposure
}

// ---- section 11: the public contracts
export interface SimClock {
  readonly timeMs: number;      // UTC epoch milliseconds. The only time base in the app.
  readonly rate: number;        // simulation seconds per wall second. 1 = real time. May be negative.
  readonly playing: boolean;
  readonly live: boolean;       // following the wall clock
  readonly zone: string;        // IANA zone of the city, from cities.json `tz` ('America/Los_Angeles')
  set(timeMs: number): void;    // jump; leaves live mode; emits 'seek'
  setLocal(p: { year: number; month: number; day: number; hour: number; minute: number; second?: number }): void;
  setTimeOfDay(hour: number, minute?: number): void;       // keeps the local date
  play(): void;  pause(): void;  setRate(rate: number): void;  goLive(): void;
  local(timeMs?: number): { year: number; month: number; day: number; hour: number; minute: number; second: number;
                            weekday: number; zoneAbbr: string; offsetMin: number };
  format(timeMs?: number, style?: 'time' | 'date' | 'full'): string;
  on(type: 'tick' | 'seek' | 'rate' | 'state', fn: (e: { clock: SimClock; simMs: number; dtSimMs: number }) => void): () => void;
  step(dtSimMs: number): void;  // tests: advance by an exact amount with no wall clock involved
}

export interface Journey {
  id: string;  label: string;
  durationS: number;                    // seconds of real travel along the path
  recordedStartMs?: number;             // the real start of a recorded track (ADS-B); absent for a computed drive
  markers?: { progressS: number; label: string }[];
  onProgress?(progressS: number, info: { seek: boolean; dtS: number }): void;  // place the camera and the vehicle here, or read the clock yourself
  rebase?(startMs: number): void;       // called when the departure moves, for a journey that keeps its own time mapping
  atEnd?: 'pause' | 'hold' | 'loop';    // default 'pause'
}
export interface JourneyHandle {
  readonly progressS: number;  readonly startMs: number;
  seek(progressS: number): void;        // clock.set(startMs + progressS * 1000)
  setStart(startMs: number): void;      // keep the position on the path, move the sky
  setTimeOfDay(hour: number, minute?: number): void;   // setStart so that the present moment has that local time
  useRecordedStart(): void;
  end(): void;
  readonly journey: Journey;  readonly coupling: 'clock' | 'frozen-sky';   // phase 1 additions, read by the transport bar
}
export interface Timeline {
  begin(j: Journey, o?: { startMs?: number; coupling?: 'clock' | 'frozen-sky' }): JourneyHandle;
  readonly active: JourneyHandle | null;
  on(type: 'begin' | 'end', fn: (h: JourneyHandle) => void): () => void;
  // phase 1: the timeline is the frame loop's step 10 (loop.add(timeline, 10)); a journey playing asks for every frame
  update(f: { dtWallMs: number }): void;
  demand(): Demand;
}
export interface Transport {
  attachJourney(j: Journey | null): JourneyHandle | null;   // the same as timeline.begin(j) and handle.end()
  readonly slotAbove: HTMLElement;      // where a mode mounts its own bar, directly above the transport
}

export interface Environment {
  readonly state: EnvState;             // rebuilt at frame step 40; treat as read-only
  readonly nodes: EnvNodes;             // 11.5
  readonly lights: LightRegistry;       // section 5.4; register emitters so they feed sky glow and obey hide, move and lights-out
  readonly nightlights: NightLights;    // 11.7
  readonly ephemeris: { at(timeMs: number): CelestialState;             // any instant, not only now
                        timeOfSunAltitude(altDeg: number, dayMs: number, which: 'rising' | 'setting'): number | null };
  readonly exposure: { setMeteringMask(mask: Texture | null): void };   // meter through the windscreen, not the dashboard
  at(posWorld: Vector3): LocalEnv;      // CPU query anywhere in the world, valid after step 40
  lightAt(posWorld: Vector3): { sunLux: number; sunColor: Color; moonLux: number; moonColor: Color; ambientLux: number };
  lightning: { strikesBetween(t0Ms: number, t1Ms: number): Strike[];        // deterministic; safe to call ahead of time
               on(type: 'strike', fn: (s: Strike) => void): () => void };
  precipitation: { setShelter(v: { matrixWorld: Matrix4; halfSize: Vector3 } | null): void;   // no rain drawn inside this box (car, cabin)
                   setIlluminators(spots: { position: Vector3; direction: Vector3; coneDeg: number; candela: number; color: Color }[]): void };  // up to 4; lights rain in headlights
  setCityFactor(f: number): void;       // phase 4: the lights-out slider, 0..1; not persisted; freeze({ lights }) wins over it
  readonly cityFactor: number;
  freeze(o: { time?: string | number; weather?: string | WeatherSample; seed?: number; ev100?: number;
              lights?: number; sunAzAlt?: [number, number] }): void;       // pin anything for tests and screenshots
  unfreeze(): void;
  on(type: 'weather' | 'lights' | 'quality' | 'mode' | 'night', fn: (payload?: unknown) => void): () => void;
  // phase 1 additions: the two states of section 4.2 ('pinned' is today's app; 'clock' follows the SimClock)
  readonly mode: 'pinned' | 'clock';
  enterClock(): void;                   // what any time control does
  pin(night: boolean): void;            // back to a pinned look; pauses the clock
  // phase 6 additions (additive): the weather a state at any instant holds (the clouds' advection integrates its wind),
  // and the cloud field's answer behind at().cloudDensity, at().inCloud and the cloud's visibility
  weatherAt(timeMs: number): WeatherSample;
  setCloudQuery(fn: ((posWorld: Vector3) => { cloudDensity: number; inCloud: boolean; visibilityM?: number } | null) | null): void;
}

export interface EnvState {
  timeMs: number;  seed: number;
  sun: LightBody & { eclipsedFraction: number };   // T8.1: of the discs as drawn (a frozen Sun included); illuminanceLux has it
  moon: LightBody & { phaseFraction: number; eclipseLight: number };   // T8.1: 1, or the disc's mean light in the Earth's shadow
  key: { body: 'sun' | 'moon' | 'none'; dir: Vector3; illuminanceLux: number; color: Color };   // the light that casts shadows
  sky: { ambientLux: number; horizontalLux: number; zenithCdM2: number; magArcsec2: number; bortle: number; limitingMag: number;
         phase: 'day' | 'civil' | 'nautical' | 'astronomical' | 'night' };
  exposure: { ev100: number; scale: number };   // scale converts cd/m2 to HDR-buffer units
  lights: { cityFactor: number;                 // the lights-out slider, 0..1
            windows: number; street: number; signs: number };   // 0..1 switch-on state from dusk and hour of night
  weather: WeatherSample;                       // section 6.4; interpolated, overrides applied
  medium: AtmosphereMedium | null;              // section 7.5, from the weather; null until the weather code has loaded (phase 5)
  wind: Vector3;                                // m/s at 10 m, world axes
  visibilityM: number;                          // meteorological range at the camera
  rain: { rateMmH: number; fallSpeedMs: number; streakM: number };   // at the camera
  wetness: { film: number; puddles: number };   // 0..1 at the camera
  lightning: { flash: number; last: Strike | null };                 // flash = current 0..1 envelope of the brightest active flash
  dust: { extinctionPerM: number; visibilityM: number } | null;      // T7.6: the dust wall's added extinction at the viewer (src/weather/dust.js)
}
export interface LightBody { dir: Vector3; azDeg: number; altDeg: number; illuminanceLux: number; color: Color;
                      angularRadiusRad: number; aboveHorizon: boolean }
export interface LocalEnv { rainRateMmH: number; wetness: { film: number; puddles: number }; cloudDensity: number; inCloud: boolean;
                     dustExtinctionPerM: number; visibilityM: number; artificialLux: number;
                     tempC: number; wind: Vector3 }   // air temperature and wind at that position's height, not at 10 m
export interface Strike { timeMs: number; position: Vector3; kind: 'cloud-ground' | 'in-cloud'; peakCandela: number;
                   strokeOffsetsMs: number[] }

export interface EnvNodes {
  exposure: Node;                                       // float
  cityFactor: Node;                                     // float, the lights-out slider
  switchOn: { windows: Node; street: Node; signs: Node };
  emissive(cdM2: Node | number, o?: { artificial?: boolean }): Node;      // cd/m2 -> HDR units; x cityFactor when artificial
  pointSource(candela: Node | number, o?: { artificial?: boolean; minPixels?: number }): { color: Node; sizePx: Node };
  keyLightDir: Node;
  keyLight(posWorld: Node): Node;                       // vec3 illuminance x colour at that point; terrain and cloud shadow included
  ambient(normalWorld: Node, posWorld?: Node): Node;    // vec3 irradiance: sky (natural and artificial) plus ground bounce
  skyReflection(dirWorld: Node, roughness?: Node): Node;   // vec3 luminance of sky and clouds, for glass, paint and water
  artificialLight(posWorld: Node): Node;                // vec3 lux arriving from the city (lights an aircraft belly, a cabin ceiling)
  aerialPerspective(posWorld: Node): Node;              // vec4: rgb in-scattered luminance, a transmittance
  transmittance(posWorld: Node): Node;                  // vec3 from the camera to that point; for sprites, which have no depth
  cloudShadow(posWorld: Node): Node;                    // float 0..1
  terrainShadow(posWorld: Node): Node;                  // float 0..1: the far terrain shadow of the key light (T3.6)
  wetness(posWorld: Node): Node;                        // vec2: film, puddles
  wetLayer(s: SurfaceNodes, o?: { porosity?: Node; puddleMask?: Node }): SurfaceNodes;
  applyWetSurface(material: NodeMaterial, o: { porosity: number; puddleMask?: Node }): void;   // wetLayer() wired into a standard node material
}
export interface SurfaceNodes { albedo: Node; roughness: Node; normal: Node; f0: Node }

export interface Shadows {
  readonly castsFrom: 'sun' | 'moon' | 'none';
  addLocalCascade(target: Object3D, o: { radiusM: number; mapSize?: number }): () => void;
  registerHeightField(hf: HeightField): () => void;     // extra terrain (the drive corridor, the flight region) joins the far terrain shadow
}

export interface NightLights {
  radiance(x: number, z: number): number;        // nW cm-2 sr-1; the satellite's annual near-nadir composite
  baseRadiance(x: number, z: number): number;    // the same with registered `inSatellite` emitters removed
  upwardLuminance(x: number, z: number): number; // cd/m2 toward the zenith, area-averaged: baseRadiance / k
  groundEmission(x: number, z: number): number;  // lm per m2 of ground (Garstang inversion)
  readonly texture: Texture;  toUV(posWorld: Node): Node;   // for shaders
  setDrawnMask(mask: Texture | null): void;      // where a plan draws real lamps, the terrain's own emission is suppressed
  setLampCells(cells: LampCells | null): void;   // street-lamp lumens per cell by class; splits the base (section 7.8)
}
export interface LampCells { x0: number; z0: number; step: number; nx: number; nz: number;
                      sodiumLm: Float32Array; ledLm: Float32Array; otherLm: Float32Array }

export interface Quality {
  readonly level: 'low' | 'high' | 'ultra';
  readonly backend: 'webgpu' | 'webgl2';
  readonly profile: QualityProfile;              // section 7.14; other plans read it to scale their own detail
  readonly caps: { webgpu: boolean; compute: boolean; reversedDepth: boolean; floatTargets: boolean; maxTextureSize: number };
  readonly renderScale: number;                  // current dynamic resolution, 0.6 to 1.0
  readonly budgetMs: { frame: number; environment: number; weather: number; city: number; modes: number };   // section 9.1
  set(level: 'auto' | 'low' | 'high' | 'ultra'): void;
  on(type: 'change', fn: (q: Quality) => void): () => void;
}
