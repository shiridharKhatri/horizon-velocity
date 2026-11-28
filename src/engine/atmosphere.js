import * as T from "three/webgpu";

export const skies = {
  Clear: [1, 0.00068, 0, 1],
  "Partly cloudy": [0.86, 0.0009, 0, 1],
  Overcast: [0.46, 0.0019, 0, 0.96],
  Fog: [0.55, 0.009, 0, 0.91],
  "Light rain": [0.52, 0.0035, 0.38, 0.82],
  "Heavy rain": [0.32, 0.007, 1, 0.67],
};
export const hours = {
  Sunrise: [0.66, 12, 0xffb981],
  Morning: [0.92, 38, 0xffe3c1],
  Afternoon: [1, 52, 0xffeaca],
  "Golden hour": [0.76, 17, 0xffbd7d],
  Sunset: [0.45, 8, 0xff9962],
  Night: [0.05, 32, 0x9eb9ff],
};
export function atmosphere(scene, sun, ambient) {
  let level = 1,
    wet = 0,
    altitude = 52;
  const tint = new T.Color(),
    nightFog = new T.Color(0x17273f),
    dayFog = new T.Color(0xa3b4c4);
  const geometry = new T.BufferGeometry(),
    coords = new Float32Array(480 * 6);
  for (let i = 0; i < coords.length; i += 6) {
    const x = Math.random() * 40 - 20,
      y = Math.random() * 22,
      z = Math.random() * 40 - 20;
    coords.set([x, y, z, x + 0.07, y - 0.62, z], i);
  }
  geometry.setAttribute("position", new T.BufferAttribute(coords, 3));
  const drops = new T.LineSegments(
    geometry,
    new T.LineBasicMaterial({
      color: 0xb1c9d1,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    }),
  );
  scene.add(drops);
  return {
    update(settings, p, dt, time) {
      const [light, fog, rain, grip] = skies[settings.weather] || skies.Clear;
      const [energy, height, color] = hours[settings.hour] || hours.Afternoon;
      const blend = 1 - Math.exp(-dt * 2);
      level = T.MathUtils.lerp(level, light * energy, blend);
      wet = T.MathUtils.lerp(wet, rain, blend);
      altitude = T.MathUtils.lerp(altitude, height, blend);
      sun.color.lerp(tint.setHex(color), blend);
      sun.intensity = 3.4 * level;
      ambient.intensity = 0.06 + 0.3 * level;
      // Sun from the south-west; altitude follows the time of day for long, low shadows.
      sun.position.set(p.x + 70, p.y + altitude * 1.6, p.z - 55);
      sun.target.position.copy(p);
      scene.backgroundIntensity = 0.035 + 0.815 * level;
      scene.environmentIntensity = 0.1 + 0.6 * level;
      if (scene.fog) {
        scene.fog.density = T.MathUtils.lerp(scene.fog.density, fog * (scene.userData.fogScale ?? 1), blend);
        scene.fog.color.lerpColors(nightFog, dayFog, Math.sqrt(level));
      }
      drops.visible = wet > 0.015;
      geometry.setDrawRange(0, 2 * Math.round(480 * wet));
      drops.position.set(p.x, p.y - 3 - ((time * 13) % 7), p.z);
      return grip;
    },
    dispose() {
      drops.removeFromParent();
      geometry.dispose();
      drops.material.dispose();
    },
  };
}
