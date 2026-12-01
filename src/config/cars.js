export const cars = [{
  id: 'ferrari-458',
  name: 'Ferrari 458 Italia',
  model: '/assets/cars/ferrari-458/model.glb',
  yaw: Math.PI,
  length: 4.52,
  boost: { power: 0.24, duration: 4.1, outlets: [0] },
  wheels: ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'],
  paintMesh: 'body',
  headlightMesh: 'lights',
  brakeMesh: 'lights_red',
  steeringParts: '^steering_(?!column)',
  interiorMirror: [0.004, 0.511, 0.455],
  interiorMirrorSize: [0.218, 0.052],
  // 4.5L F136 flat-plane V8 (9000 RPM): clean 4th & 8th firing scream, zero half-order rumble
  sound: {
    rpmScale: 1.0,
    orders: [[4.0, 'sawtooth', 0.56], [2.0, 'triangle', 0.34], [8.0, 'sawtooth', 0.30], [6.0, 'sawtooth', 0.16]],
    cutoffBase: 380, cutoffSpan: 2400, formantHz: 1850, formantQ: 1.6, formantDb: 6,
    drive: 2.3, gain: 0.038, turbo: 0, blowOff: false, burble: 0.15
  }
}, {
  id: 'bugatti-veyron',
  name: 'Bugatti Veyron 16.4',
  model: '/assets/cars/bugatti-veyron/model.glb',
  steeringParts: 'cockpit_steering_wheel',
  mirrorGlass: '^mirror(Left|Right|Middle)$',
  yaw: 0,
  length: 4.46,
  boost: { power: 0.20, duration: 4.6, outlets: [0] },
  handling: { track: 1.72, wheelbase: 2.70 },
  wheels: [
    'bug_veyron_09_wheel_wheel_tire_',
    'bug_veyron_09_wheel_wheel_tire_002',
    'bug_veyron_09_wheel_wheel_tire_001',
    'bug_veyron_09_wheel_wheel_tire_003'
  ],
  paintMaterial: 'body',
  headlightMaterial: 'head_light',
  brakeMaterial: 'tail_light_lod0',
  glassMaterial: ['window', 'glass'],
  // 8.0L quad-turbo W16 (6500 RPM): dense 8th firing roar + low turbine bass + quad-turbo whistle & BOV
  sound: {
    rpmScale: 0.722,
    orders: [[2.0, 'triangle', 0.58], [4.0, 'sawtooth', 0.44], [8.0, 'sawtooth', 0.42], [1.0, 'sine', 0.36]],
    cutoffBase: 220, cutoffSpan: 1150, formantHz: 420, formantQ: 1.1, formantDb: 5,
    drive: 1.45, gain: 0.042, turbo: 0.95, turboMaxHz: 4800, blowOff: true, burble: 0.05
  }
}, {
  id: 'aston-martin-db10',
  name: 'Aston Martin DB10',
  model: '/assets/cars/aston-martin-db10/model.glb',
  steeringParts: '^steeringwheel_a',
  interiorMirror: [-0.01, 0.55, -0.08],
  yaw: 0,
  length: 4.41,
  boost: { power: 0.27, duration: 3.9, outlets: [-0.58, 0.58] },
  handling: { track: 1.74, wheelbase: 2.65 },
  wheels: ['WHEEL_LF_955', 'WHEEL_RF_995', 'WHEEL_LR_975', 'WHEEL_RR_1015'],
  paintMaterial: 'DASH_EMISSIVE_10',
  headlightMaterial: ['DASH_EMISSIVE_3', 'DASH_EMISSIVE_5'],
  brakeMesh: [
    'taillightl_a.004_854', 'taillightl_a.006_856',
    'taillightr_a.004_864', 'taillightr_a.006_866',
    'taillightc_a_842', 'taillightc_a.004_846'
  ],
  glassMaterial: 'DASH_EMISSIVE_2',
  // 4.7L NA cross-plane V8 (7300 RPM): deep 0.5x & 1.5x uneven-bank growl + baritone 4th firing bark
  sound: {
    rpmScale: 0.811,
    orders: [[1.5, 'sawtooth', 0.54], [4.0, 'sawtooth', 0.46], [0.5, 'triangle', 0.42], [3.0, 'sawtooth', 0.24]],
    cutoffBase: 260, cutoffSpan: 1450, formantHz: 620, formantQ: 1.35, formantDb: 6,
    drive: 2.7, gain: 0.042, turbo: 0, blowOff: false, burble: 0.45
  }
}, {
  id: 'bmw-m3-g80',
  name: 'BMW M3 G80',
  model: '/assets/cars/bmw-m3-g80/model.glb',
  interiorMirror: [-0.002, 0.652, 0.309],
  interiorMirrorSize: [0.216, 0.050],
  interiorMirrorHeightOffset: -0.009,
  // Door-mirror glass (chrome) found from the cockpit; the body mesh holds no separate housing.
  sideMirrors: [[0.89, 0.44, 0.36], [-0.89, 0.44, 0.36]],
  yaw: 0,
  length: 4.79,
  boost: { power: 0.30, duration: 3.7, outlets: [-0.56, 0.56] },
  handling: { track: 1.58, wheelbase: 2.85 },
  splitAxles: [
    { source: 'Object_84', names: ['tire_fl', 'tire_fr'] },
    { source: 'Object_85', names: ['tire_rl', 'tire_rr'] }
  ],
  wheels: [
    ['Object_26', 'Object_73', 'tire_fl'],
    ['Object_24', 'Object_76', 'tire_fr'],
    ['Object_16', 'Object_78', 'Object_79', 'tire_rl'],
    ['Object_21', 'Object_80', 'tire_rr']
  ],
  paintMaterial: 'body',
  headlightMaterial: 'lights',
  brakeMaterial: 'r_lights',
  glassMaterial: ['glass', 'd_glass'],
  // 3.0L S58 twin-turbo I6 (7200 RPM): smooth 3rd order + metallic 4.5x/6x straight-six rasp + turbo & overrun pops
  sound: {
    rpmScale: 0.80,
    orders: [[3.0, 'sawtooth', 0.58], [6.0, 'triangle', 0.42], [4.5, 'sawtooth', 0.30], [1.5, 'triangle', 0.22]],
    cutoffBase: 310, cutoffSpan: 1950, formantHz: 1180, formantQ: 1.85, formantDb: 6.5,
    drive: 2.4, gain: 0.039, turbo: 0.52, turboMaxHz: 3900, blowOff: true, burble: 0.85
  }
}];

export const carById = id => cars.find(c => c.id === id) || cars[0];
