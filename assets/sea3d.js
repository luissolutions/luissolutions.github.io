// Animated sea for the island model (Online VR + 3D Studio). No textures to download, one draw call, headset friendly.
// makeSea(THREE, modelRoot) hides the flat Ocean_* discs and returns { mesh, update(seconds), light({...}), dispose() }, or null
// when the model has no ocean. The shore follows the island's sand dome, so depth, foam and clear shallows line up with the beach.

const SAND = { a: 16.5, b: 14.2, y: -1.15, h: 2.75 };   // Island_Sand ellipsoid in the model builder
const LEVEL = -0.07;                                     // water height at rest
const SHORE = 0.92, FALL = 4.0;                          // where the sand meets the water, and how fast the sea floor drops (m per island radius)
const WADE = 1.2, FLOOR_END = 4, DEEP = 3.4;             // you can walk out to WADE; the floor levels off DEEP metres down

const VERT = /* glsl */`
  uniform float uT;
  varying vec3 vW;
  varying float vD;
  #include <common>
  #include <fog_pars_vertex>
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vD = length(w.xz / vec2(${SAND.a.toFixed(1)}, ${SAND.b.toFixed(1)}));
    float open = smoothstep(1.0, 4.0, vD);
    w.y += 0.022 * sin(uT * 0.55 + vD * 5.0)                              // the lapping that climbs the sand
      + open * (0.055 * sin(w.x * 0.21 + uT * 0.8) + 0.045 * sin(w.z * 0.27 - uT * 0.65 + w.x * 0.08));
    vW = w.xyz;
    vec4 mvPosition = viewMatrix * w;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const FRAG = /* glsl */`
  uniform float uT, uSunI;
  uniform sampler2D uN;
  uniform vec3 uTop, uHor, uSunDir, uSunCol, uLight;
  varying vec3 vW;
  varying float vD;
  #include <common>
  #include <fog_pars_fragment>
  void main() {
    vec3 toEye = cameraPosition - vW;
    float dist = length(toEye);
    vec3 V = toEye / dist;

    // ripples: three sliding layers, calmer near the beach and far away (far ripples would shimmer)
    vec4 s1 = texture2D(uN, vW.xz * 0.23 + vec2(uT * 0.017, uT * 0.011));
    vec4 s2 = texture2D(uN, mat2(0.80, 0.60, -0.60, 0.80) * vW.xz * 0.11 + vec2(-uT * 0.009, uT * 0.013));
    vec4 s3 = texture2D(uN, mat2(0.36, -0.93, 0.93, 0.36) * vW.xz * 0.023 + vec2(uT * 0.004, -uT * 0.003));
    vec2 slope = (s1.xy - 0.5) * 0.55 + (s2.xy - 0.5) * 0.7 + (s3.xy - 0.5) * 0.6;
    slope *= mix(0.55, 1.0, smoothstep(0.95, 1.6, vD)) / (1.0 + dist * 0.035);
    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

    // depth over the sea floor, then colour by depth
    float depth = max(0.0, vW.y - (${LEVEL.toFixed(2)} - (vD - ${SHORE.toFixed(2)}) * ${FALL.toFixed(1)}));
    vec3 body = mix(vec3(0.34, 0.80, 0.74), vec3(0.05, 0.56, 0.62), smoothstep(0.0, 1.4, depth));
    body = mix(body, vec3(0.015, 0.27, 0.45), smoothstep(1.6, 7.0, depth));
    body = mix(body, vec3(0.006, 0.10, 0.24), smoothstep(7.0, 40.0, depth));
    body *= uLight * (0.86 + 0.5 * (s1.z - 0.5) + 0.35 * (s2.z - 0.5));

    // sky mirrored by the angle you look at it, plus the sun or moon glitter
    float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 R = reflect(-V, N);
    vec3 sky = mix(uHor, uTop, pow(clamp(R.y, 0.0, 1.0), 0.55));
    vec3 col = mix(body, sky, min(fres, 0.85));
    float g = max(dot(normalize(vec3(R.x, abs(R.y), R.z)), uSunDir), 0.0);
    col += uSunCol * uSunI * (pow(g, 420.0) * 1.6 + pow(g, 40.0) * 0.05);

    // foam: a soft edge on the sand and two thin lines that roll in
    float n = s1.z * 0.6 + s2.z * 0.4;
    float edge = 1.0 - smoothstep(0.0, 0.10 + 0.07 * n, depth);
    float roll = 0.0;
    for (int i = 0; i < 2; i++) {
      float ph = fract(uT * 0.055 + float(i) * 0.5);
      float at = mix(0.80, 0.02, ph);
      float w = 0.03 + 0.035 * (1.0 - ph);
      roll += (1.0 - smoothstep(0.0, w, abs(depth - at - (n - 0.5) * 0.25))) * smoothstep(0.0, 0.25, ph) * (1.0 - smoothstep(0.85, 1.0, ph));
    }
    float foam = clamp(edge * 0.85 + roll * smoothstep(0.42, 0.62, n) * 0.8, 0.0, 1.0);
    col = mix(col, vec3(0.95, 0.98, 1.0) * uLight, foam);

    col = mix(col, uHor, smoothstep(120.0, 370.0, dist) * 0.75);   // no hard line at the horizon
    float path = depth / max(V.y, 0.12);                            // more water to look through at a low angle
    float alpha = clamp(max(max(1.0 - 0.82 * exp(-path * 0.55), fres), foam), 0.0, 1.0);
    alpha = mix(alpha, 1.0, smoothstep(1.2, 3.0, depth));
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// Seamless ripple map: xy = slope, z = height. Whole-number waves, so it tiles without a seam.
function rippleMap(THREE) {
  const S = 256, waves = [], h = new Float32Array(S * S), gx = new Float32Array(S * S), gy = new Float32Array(S * S);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 34; i++) {
    const k = 2 + rnd() * 15, a = rnd() * Math.PI * 2, kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k);
    if (kx || ky) waves.push([kx, ky, rnd() * Math.PI * 2, 1 / Math.pow(Math.hypot(kx, ky), 1.15)]);
  }
  let hm = 0, gm = 0;
  for (let y = 0, p = 0; y < S; y++) for (let x = 0; x < S; x++, p++) {
    for (const [kx, ky, ph, amp] of waves) {
      const t = (kx * x + ky * y) / S * Math.PI * 2 + ph;
      h[p] += Math.sin(t) * amp; gx[p] += Math.cos(t) * amp * kx; gy[p] += Math.cos(t) * amp * ky;
    }
    hm = Math.max(hm, Math.abs(h[p])); gm = Math.max(gm, Math.abs(gx[p]), Math.abs(gy[p]));
  }
  const d = new Uint8Array(S * S * 4), b = (v) => Math.round((v * 0.5 + 0.5) * 255);
  for (let p = 0; p < S * S; p++) { d[p * 4] = b(gx[p] / gm); d[p * 4 + 1] = b(gy[p] / gm); d[p * 4 + 2] = b(h[p] / hm); d[p * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

// Sand under the shallows, from just inside the beach out to where the water hides it.
function floorGeometry(THREE, from, to) {
  const A = 96, n = 9, pos = [], uv = [], idx = [];
  for (let r = 0; r <= n; r++) for (let i = 0; i < A; i++) {
    const d = from + (to - from) * r / n, t = i / A * Math.PI * 2, x = Math.cos(t) * SAND.a * d, z = Math.sin(t) * SAND.b * d;
    pos.push(x, LEVEL - Math.min((d - SHORE) * FALL, DEEP), z);
    uv.push(x * 0.25, z * 0.25);
  }
  for (let r = 0; r < n; r++) for (let i = 0; i < A; i++) {
    const a = r * A + i, b = r * A + (i + 1) % A, c = a + A, e = b + A;
    idx.push(a, b, c, b, e, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Rings around the island: fine at the shore, wide at the horizon, nothing under the middle of the island.
function seaGeometry(THREE) {
  const A = 96, pos = [], idx = [], R = [];
  for (let d = 0.84; d < 23; d *= d < 1.1 ? 1.018 : d < 2.5 ? 1.09 : 1.24) R.push(d);
  R.push(24);
  for (const d of R) for (let i = 0; i < A; i++) {
    const t = i / A * Math.PI * 2, far = Math.min(1, Math.max(0, (d - 2) / 10)), b = SAND.b + (SAND.a - SAND.b) * far;
    pos.push(Math.cos(t) * SAND.a * d, LEVEL, Math.sin(t) * b * d);
  }
  for (let r = 0; r < R.length - 1; r++) for (let i = 0; i < A; i++) {
    const a = r * A + i, b = r * A + (i + 1) % A, c = a + A, e = b + A;
    idx.push(a, b, c, b, e, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function makeSea(THREE, modelRoot) {
  const old = [];
  let sand = null;
  modelRoot.traverse((o) => {
    if (!o.isMesh) return;
    if (/^Ocean_/.test(o.name || "")) old.push(o);
    else if (/^Island_Sand/.test(o.name || "")) sand = o.material;
  });
  if (!old.length) return null;
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uT: { value: 0 }, uSunI: { value: 1 }, uN: { value: null }, uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uLight: { value: new THREE.Color(1, 1, 1) } }]);
  u.uN.value = rippleMap(THREE);
  const mesh = new THREE.Mesh(seaGeometry(THREE), new THREE.ShaderMaterial({
    uniforms: u, vertexShader: VERT, fragmentShader: FRAG, transparent: true, fog: true, side: THREE.DoubleSide }));
  mesh.name = "Ocean_Live";
  mesh.frustumCulled = false;
  mesh.raycast = () => {};            // you wade on the sand under it, and clicks pass through
  for (const o of old) { o.visible = false; o.raycast = () => {}; }
  modelRoot.add(mesh);
  const floors = [[SHORE - 0.02, WADE], [WADE, FLOOR_END]].map(([a, b], i) => {
    const f = new THREE.Mesh(floorGeometry(THREE, a, b), sand || new THREE.MeshStandardMaterial({ color: 0xe8cf9a, roughness: 1 }));
    f.name = "Ocean_Floor_" + i;
    f.receiveShadow = true;
    if (i) f.raycast = () => {};      // past this the water is over your head
    modelRoot.add(f);
    return f;
  });
  return {
    mesh,
    update(sec) { u.uT.value = sec % 3600; },
    light({ top, horizon, sunDir, sunColor, sunI, hemiI }) {
      u.uTop.value.set(top); u.uHor.value.set(horizon); u.uSunCol.value.set(sunColor);
      u.uSunDir.value.copy(sunDir).normalize();
      u.uSunI.value = Math.min(2.2, 0.25 + sunI * 0.6);
      u.uLight.value.set(sunColor).lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(Math.min(1, hemiI * 0.6 + sunI * 0.22));
    },
    dispose() { u.uN.value.dispose(); mesh.geometry.dispose(); mesh.material.dispose(); for (const f of floors) f.geometry.dispose(); },
  };
}
