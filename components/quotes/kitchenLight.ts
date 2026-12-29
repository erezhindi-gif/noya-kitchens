// The light of the 3D kitchen. The kitchen stands still and only the camera walks, so the light is worked out once, on the
// graphics card, into one picture that wraps every surface (a light map): soft daylight from the whole room, the window, the
// LED strips, and the dark where things meet. Drawing a frame then costs less than live lights and shadows did.
// Reflections come from a picture taken inside this very kitchen, corrected for where in the room the surface stands.
import type * as T from "three";

type Three = typeof import("three");

/** Where the kitchen stands, in meters: the reflections are laid on the walls of this box. */
export type Room = { min: T.Vector3; max: T.Vector3; /** the inward directions of the long walls */ walls: T.Vector3[] };

/** Marks buildKitchen leaves on meshes: `room` = wall, floor or ceiling; `led` = a lamp; `pane` = window glass */
export type LightMark = { room?: "wall" | "flat"; led?: "strip" | "spot" | "pendant"; pane?: { w: number; h: number } };

type Baked = { hash: number; target: T.WebGLRenderTarget };
type Sheet = {
  geometry: T.BufferGeometry; hash: number; W: number; H: number; cabinets: number; solid: number;
  strips: { a: T.Vector3; b: T.Vector3 }[]; spots: T.Vector3[]; pendants: T.Vector3[]; panes: { at: T.Vector3; u: T.Vector3; n: T.Vector3; w: number; h: number }[];
};

// how bright each thing is, next to a white wall in good light (= 1)
const CEILING = [1.16, 1.16, 1.16], OPEN = [1.18, 1.18, 1.2], WALL = [0.98, 0.975, 0.96], FLOOR = [0.88, 0.85, 0.8];
const BOUNCE = 0.46; // what still comes back from a surface that hides the room
const WINDOW = [4.4, 4.5, 4.65], SUN = [1.15, 1.07, 0.92], STRIP = [0.17, 0.142, 0.102], SPOT = [0.34, 0.31, 0.26], PENDANT = [0.3, 0.26, 0.2];

/** Lays every surface of the kitchen on one sheet, each at its true size, and gathers the kitchen into a single mesh. */
function sheetOf(three: Three, root: T.Object3D, cm: number, width: number, maxHeight: number): Sheet {
  root.updateMatrixWorld(true);
  type Chart = { mesh: number; verts: number[]; u0: number; v0: number; su: number; sv: number; w: number; h: number; x: number; y: number };
  const meshes: { m: T.Mesh; rank: number }[] = [];
  const out: Omit<Sheet, "geometry" | "hash" | "W" | "H" | "cabinets" | "solid"> = { strips: [], spots: [], pendants: [], panes: [] };
  root.traverse((o) => {
    const m = o as T.Mesh;
    if (!m.isMesh) return;
    const mark = m.userData as LightMark, at = new three.Vector3().setFromMatrixPosition(m.matrixWorld);
    if (mark.pane) {
      const e = m.matrixWorld.elements;
      out.panes.push({ at, u: new three.Vector3(e[0], e[1], e[2]).normalize(), n: new three.Vector3(e[8], e[9], e[10]).normalize(), ...mark.pane });
      return;
    }
    if (mark.led === "strip") {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!, x = b.max.x, y = b.min.y - 0.006;
      out.strips.push({ a: new three.Vector3(-x, y, 0).applyMatrix4(m.matrixWorld), b: new three.Vector3(x, y, 0).applyMatrix4(m.matrixWorld) });
    } else if (mark.led) out[mark.led === "spot" ? "spots" : "pendants"].push(at);
    if (mark.led || !(m.material as T.MeshStandardMaterial).isMeshStandardMaterial || (m.material as T.Material).transparent) return;
    meshes.push({ m, rank: mark.room === "flat" ? 2 : mark.room === "wall" ? 1 : 0 });
  });
  meshes.sort((a, b) => a.rank - b.rank);

  let verts = 0, tris = 0;
  for (const { m } of meshes) { verts += m.geometry.attributes.position.count; tris += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count; }
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), uv = new Float32Array(verts * 2), index = new Uint32Array(tris);
  const charts: Chart[] = [], p = new three.Vector3(), nm = new three.Matrix3();
  let v0 = 0, i0 = 0, cabinets = 0, solid = 0;
  meshes.forEach(({ m, rank }, k) => {
    const g = m.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, ix = g.index, count = ix ? ix.count : P.count;
    nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld).toArray(pos, (v0 + i) * 3);
      p.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(nor, (v0 + i) * 3);
    }
    for (let i = 0; i < count; i++) index[i0 + i] = v0 + (ix ? ix.getX(i) : i);
    // three.js's own shapes come apart into faces that don't overlap: a box's six sides, a cylinder's side and caps
    const parts = g.groups.length ? g.groups : [{ start: 0, count }];
    for (const part of parts) {
      let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity, su = 0, sv = 0;
      const mine = new Set<number>();
      for (let i = part.start; i < part.start + part.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((q) => (ix ? ix.getX(i + q) : i + q));
        for (const q of [a, b, c]) { mine.add(q); u0 = Math.min(u0, U.getX(q)); u1 = Math.max(u1, U.getX(q)); w0 = Math.min(w0, U.getY(q)); w1 = Math.max(w1, U.getY(q)); }
        // how many meters one step of u and of v is on this triangle
        const A = (v0 + a) * 3, B = (v0 + b) * 3, C = (v0 + c) * 3;
        const du1 = U.getX(b) - U.getX(a), dv1 = U.getY(b) - U.getY(a), du2 = U.getX(c) - U.getX(a), dv2 = U.getY(c) - U.getY(a), det = du1 * dv2 - du2 * dv1;
        if (Math.abs(det) < 1e-9) continue;
        let lu = 0, lv = 0;
        for (let q = 0; q < 3; q++) {
          const e1 = pos[B + q] - pos[A + q], e2 = pos[C + q] - pos[A + q];
          lu += ((e1 * dv2 - e2 * dv1) / det) ** 2;
          lv += ((e2 * du1 - e1 * du2) / det) ** 2;
        }
        su = Math.max(su, Math.sqrt(lu));
        sv = Math.max(sv, Math.sqrt(lv));
      }
      const t = (rank ? 2 : 1) * cm * 0.01, side = (len: number) => Math.min(width - 2, Math.max(2, Math.ceil(len / t)));
      charts.push({ mesh: k, verts: Array.from(mine).map((q) => v0 + q), u0, v0: w0, su: u1 - u0 || 1, sv: w1 - w0 || 1, w: side((u1 - u0) * su), h: side((w1 - w0) * sv), x: 0, y: 0 });
      for (const q of Array.from(mine)) { uv[(v0 + q) * 2] = U.getX(q); uv[(v0 + q) * 2 + 1] = U.getY(q); }
    }
    v0 += P.count;
    i0 += count;
    if (rank === 0) cabinets = i0;
    if (rank <= 1) solid = i0;
  });
  // shelves of falling height, one texel between neighbours
  let x = 1, y = 1, row = 0;
  for (const c of [...charts].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x + c.w + 1 > width) { x = 1; y += row + 1; row = 0; }
    c.x = x; c.y = y;
    x += c.w + 1;
    row = Math.max(row, c.h);
  }
  const H = y + row + 1;
  if (H > maxHeight) return sheetOf(three, root, cm * Math.max(1.08, Math.sqrt(H / maxHeight)), width, maxHeight);
  for (const c of charts) for (const q of c.verts) {
    uv[q * 2] = (c.x + 0.4 + ((uv[q * 2] - c.u0) / c.su) * (c.w - 0.8)) / width;
    uv[q * 2 + 1] = (c.y + 0.4 + ((uv[q * 2 + 1] - c.v0) / c.sv) * (c.h - 0.8)) / H;
  }
  let at = 0;
  for (const { m } of meshes) {
    const n = m.geometry.attributes.position.count;
    m.geometry.setAttribute("uv1", new three.BufferAttribute(uv.slice(at * 2, (at + n) * 2), 2));
    at += n;
  }
  const geometry = new three.BufferGeometry();
  geometry.setAttribute("position", new three.BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new three.BufferAttribute(nor, 3));
  geometry.setAttribute("uv1", new three.BufferAttribute(uv, 2));
  geometry.setIndex(new three.BufferAttribute(index, 1));
  // the same shapes in the same places have the same light, whatever they are painted
  let hash = 2166136261;
  const mix = (a: ArrayBuffer) => { const w = new Uint32Array(a); for (let i = 0; i < w.length; i++) hash = Math.imul(hash ^ w[i], 16777619); };
  mix(pos.buffer);
  mix(uv.buffer);
  mix(new Float32Array([...out.strips.flatMap((s) => [...s.a.toArray(), ...s.b.toArray()]), ...[...out.spots, ...out.pendants, ...out.panes.map((q) => q.at)].flatMap((q) => q.toArray())]).buffer);
  return { geometry, hash, W: width, H, cabinets, solid, ...out };
}

const VERT = /* glsl */ `
attribute vec2 uv1;
varying vec3 vP;
varying vec3 vN;
void main() { vP = position; vN = normal; gl_Position = vec4(uv1 * 2.0 - 1.0, 0.0, 1.0); }`;

/** The room's own light, from four directions at once: each has its quarter of the shadow picture. */
const SKY = /* glsl */ `
uniform sampler2DShadow depthMap;
uniform mat4 toMap[4];
uniform vec3 light[4]; // how bright it is that way, its share already in it
uniform vec3 at[4];
uniform vec3 dark; // what comes back when something stands in the way
uniform float share;
uniform vec3 roomMin;
uniform vec3 roomMax;
varying vec3 vP;
varying vec3 vN;
void main() {
  vec3 n = normalize(vN), sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float c = dot(n, at[i]);
    if (c <= 0.0) continue;
    vec3 s = (toMap[i] * vec4(vP + n * 0.011 + at[i] * 0.006, 1.0)).xyz;
    float seen = 1.0;
    if (all(greaterThan(s, vec3(0.001))) && all(lessThan(s, vec3(0.999)))) seen = texture(depthMap, vec3((s.xy + vec2(i % 2, i / 2)) * 0.5, s.z));
    sum += mix(dark * (1.0 - 0.65 * max(n.y, 0.0)), light[i], seen) * c * (1.0 - 0.1 * max(n.y, 0.0));
  }
  // the corners of the room itself, where wall meets wall, floor and ceiling
  vec3 a = abs(n), e = max(vec3(0.0), min(vP - roomMin, roomMax - vP));
  vec3 k = 1.0 - (1.0 - a) * (0.26 * exp(-e / 0.22) + 0.1 * exp(-e / 0.9));
  gl_FragColor = vec4(sum * k.x * k.y * k.z, share);
}`;

/** The window and the lamps: one place on them at a time */
const LAMP = /* glsl */ `
uniform sampler2DShadow depthMap;
uniform mat4 toMap;
uniform vec3 light;
uniform vec3 at;
uniform vec3 face; // where it looks
uniform float area; // of the window; 0 = a lamp, -1 = the sun
uniform vec3 pane, across; // the window the sun comes through
uniform vec2 opening;
varying vec3 vP;
varying vec3 vN;
void main() {
  vec3 n = normalize(vN), d = at - vP, normal_ = vec3(-across.z, 0.0, across.x);
  float r2 = dot(d, d);
  d = area < 0.0 ? -face : d / sqrt(r2);
  float c = dot(n, d), turned = dot(-d, face), k = 0.0;
  if (c > 0.0 && turned > 0.0) {
    vec4 q = toMap * vec4(vP + n * 0.007 + d * 0.004, 1.0);
    vec3 s = q.xyz / q.w;
    if (q.w > 0.0 && all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)))) k = texture(depthMap, s) * c * turned * (area > 0.0 ? area / (3.14159 * r2 + area * 0.6) : area < 0.0 ? 1.0 : 1.0 / max(r2, 0.02));
  }
  if (area < 0.0) {
    // only what the sun reaches through the glass
    vec3 way = vP + d * dot(pane - vP, normal_) / dot(d, normal_) - pane;
    if (abs(dot(way, across)) > opening.x || abs(way.y) > opening.y || dot(vP - pane, normal_) < 0.0) k = 0.0;
  }
  gl_FragColor = vec4(light * k, 0.0);
}`;

const nextFrame = () => new Promise<void>((ok) => { if (document.hidden) setTimeout(ok, 0); else requestAnimationFrame(() => ok()); });

export type Quality = { /** cm of wall in one dot of the light map */ cm: number; width: number; maxHeight: number; /** directions light comes from */ rays: number; depth: number; mirror: number };

/** What this device can take: a computer, a phone, or a machine without a graphics card (the server that makes the PDF). */
export function qualityOf(renderer: T.WebGLRenderer): Quality {
  const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info");
  const card = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  if (/swiftshader|llvmpipe|software|basic render/i.test(card)) return { cm: 3, width: 1024, maxHeight: 512, rays: 64, depth: 1024, mirror: 64 };
  const phone = /android|iphone|ipad|mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
  if (phone) return { cm: 2, width: 1024, maxHeight: 2048, rays: 192, depth: 1024, mirror: 256 };
  return { cm: 1.2, width: 2048, maxHeight: 2048, rays: 512, depth: 2048, mirror: 256 };
}

export function kitchenLight(three: Three, renderer: T.WebGLRenderer, scene: T.Scene) {
  const q = qualityOf(renderer);
  const depthTarget = new three.WebGLRenderTarget(q.depth, q.depth, { depthBuffer: true });
  const depth = (depthTarget.depthTexture = new three.DepthTexture(q.depth, q.depth, three.UnsignedIntType));
  depth.compareFunction = three.LessEqualCompare;
  depth.minFilter = depth.magFilter = three.LinearFilter;
  const depthMat = new three.MeshBasicMaterial({ side: three.DoubleSide, colorWrite: false });
  const quad = <X,>(make: () => X) => ({ value: [make(), make(), make(), make()] }), v3 = () => new three.Vector3();
  const sky = { depthMap: { value: depth }, toMap: quad(() => new three.Matrix4()), light: quad(v3), at: quad(v3), dark: { value: v3() }, share: { value: 0 }, roomMin: { value: v3() }, roomMax: { value: v3() } };
  const lamp = { depthMap: { value: depth }, toMap: { value: new three.Matrix4() }, light: { value: v3() }, at: { value: v3() }, face: { value: v3() }, area: { value: 0 }, pane: { value: v3() }, across: { value: v3() }, opening: { value: new three.Vector2() } };
  const adds = { side: three.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: three.CustomBlending, blendSrc: three.OneFactor, blendDst: three.OneFactor, blendSrcAlpha: three.OneFactor, blendDstAlpha: three.OneFactor, blendEquation: three.AddEquation };
  const skyMat = new three.ShaderMaterial({ vertexShader: VERT, fragmentShader: SKY, uniforms: sky, ...adds }), lampMat = new three.ShaderMaterial({ vertexShader: VERT, fragmentShader: LAMP, uniforms: lamp, ...adds });
  const stage = new three.Scene(), ortho = new three.OrthographicCamera(), wide = new three.PerspectiveCamera(150, 1, 0.01, 30);
  const half = new three.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const pmrem = new three.PMREMGenerator(renderer);
  let baked: Baked | null = null, mirror: T.WebGLRenderTarget | null = null, dead = false, job = 0;
  const place = { kMin: { value: new three.Vector3() }, kMax: { value: new three.Vector3() }, kEye: { value: new three.Vector3() } };

  /** Works out the light, a little on every frame so the page stays alive. False when a newer kitchen took over. */
  async function bake(sheet: Sheet, room: Room, sync: boolean): Promise<T.WebGLRenderTarget | null> {
    const mine = ++job;
    const target = new three.WebGLRenderTarget(sheet.W, sheet.H, { type: three.HalfFloatType, format: three.RGBAFormat, depthBuffer: false, minFilter: three.LinearFilter, magFilter: three.LinearFilter, generateMipmaps: false });
    const mesh: T.Mesh<T.BufferGeometry, T.Material> = new three.Mesh(sheet.geometry, skyMat);
    mesh.frustumCulled = false;
    const cab = new three.Box3().setFromBufferAttribute(sheet.geometry.attributes.position as T.BufferAttribute);
    // the shadows' picture covers the cabinets only
    const cut = new three.Box3(), p = new three.Vector3(), ix = sheet.geometry.index!, P = sheet.geometry.attributes.position;
    for (let i = 0; i < sheet.cabinets; i += 3) cut.expandByPoint(p.fromBufferAttribute(P, ix.getX(i)));
    const ball = (cut.isEmpty() ? cab : cut).getBoundingSphere(new three.Sphere());
    ball.radius *= 1.1;

    sky.roomMin.value.copy(room.min);
    sky.roomMax.value.copy(room.max);
    const jobs: (() => void)[] = [];
    stage.clear();
    stage.add(mesh);
    /** what the light sees, in its part of the shadow picture */
    const shadows = (cam: T.Camera, range: number, part = -1) => {
      const d = part < 0 ? q.depth : q.depth / 2;
      cam.updateMatrixWorld(true);
      mesh.material = depthMat;
      sheet.geometry.setDrawRange(0, range);
      depthTarget.viewport.set(part < 0 ? 0 : (part % 2) * d, part < 2 ? 0 : d, d, d);
      renderer.setRenderTarget(depthTarget);
      if (part <= 0) renderer.clear(true, true, false);
      if (range) renderer.render(stage, cam);
      return new three.Matrix4().copy(half).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    };
    const add = (mat: T.Material) => {
      mesh.material = mat;
      sheet.geometry.setDrawRange(0, Infinity);
      renderer.setRenderTarget(target);
      renderer.render(stage, ortho);
    };
    // a room without a window is lit from its open side, a room with one mostly by it. With the window's share
    // on top both come out as bright, so a shade of Bluran looks the same in every kitchen
    const key = new three.Vector3(-0.5, 0.42, 0.9).normalize(), lobe = sheet.panes.length ? 0.5 : 0.75, level = sheet.panes.length ? 1 : 0.84;
    const N = q.rays, golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i += 4) jobs.push(() => {
      for (let j = 0; j < 4; j++) {
        // four far from one another, all together spread evenly
        const n = i / 4 + (j * N) / 4, y = 1 - (2 * (n + 0.5)) / N, r = Math.sqrt(1 - y * y), d = sky.at.value[j].set(Math.cos(golden * n) * r, y, Math.sin(golden * n) * r);
        // what is seen that way, when nothing stands in it: the ceiling, the floor, a wall or the open side of the room
        const wall = Math.max(0, ...room.walls.map((w) => Math.min(1, Math.max(0, -d.dot(w) * 3)))), glow = lobe * Math.pow(Math.max(0, d.dot(key)), 5);
        const up = Math.min(1, Math.max(0, (d.y - 0.12) / 0.4)), down = Math.min(1, Math.max(0, (-d.y - 0.05) / 0.25));
        sky.light.value[j].fromArray([0, 1, 2].map((c) => { const s = OPEN[c] + (WALL[c] - OPEN[c]) * wall, t = s + (CEILING[c] - s) * up; return (t + (FLOOR[c] - t) * down + glow) * ((level * 4) / N); }));
        ortho.position.copy(ball.center).addScaledVector(d, ball.radius);
        ortho.up.set(0, Math.abs(d.y) > 0.9 ? 0 : 1, Math.abs(d.y) > 0.9 ? 1 : 0);
        ortho.lookAt(ball.center);
        sky.toMap.value[j].copy(shadows(ortho, sheet.cabinets, j));
      }
      add(skyMat);
    });
    ortho.left = ortho.bottom = -ball.radius;
    ortho.right = ortho.top = ball.radius;
    ortho.near = 0;
    ortho.far = ball.radius * 2;
    ortho.updateProjectionMatrix();
    sky.dark.value.set(1, 0.97, 0.93).multiplyScalar((BOUNCE * 4) / N);
    sky.share.value = 4 / N;
    const shine = (at: T.Vector3, face: T.Vector3, light: number[], share: number, area = 0) => jobs.push(() => {
      lamp.light.value.fromArray(light).multiplyScalar(share);
      lamp.at.value.copy(at);
      lamp.face.value.copy(face);
      lamp.area.value = area;
      wide.position.copy(at);
      wide.up.set(0, Math.abs(face.y) > 0.9 ? 0 : 1, Math.abs(face.y) > 0.9 ? 1 : 0);
      wide.lookAt(p.copy(at).add(face));
      lamp.toMap.value.copy(shadows(wide, sheet.solid));
      add(lampMat);
    });
    const big = [...sheet.panes].sort((a, b) => b.w * b.h - a.w * a.h)[0], all = cab.getBoundingSphere(new three.Sphere()), far = new three.OrthographicCamera(-all.radius, all.radius, all.radius, -all.radius, 0, all.radius * 2);
    const sun = (dir: T.Vector3, share: number) => jobs.push(() => {
      lamp.light.value.fromArray(SUN).multiplyScalar(share);
      lamp.face.value.copy(dir);
      lamp.area.value = -1;
      lamp.pane.value.copy(big.at);
      lamp.across.value.crossVectors(new three.Vector3(0, 1, 0), big.n);
      lamp.opening.value.set(big.w / 2, big.h / 2);
      far.position.copy(all.center).addScaledVector(dir, -all.radius);
      far.lookAt(all.center);
      lamp.toMap.value.copy(shadows(far, sheet.cabinets));
      add(lampMat);
    });
    const few = N < 100 ? 2 : N < 300 ? 3 : 5;
    for (const w of sheet.panes) for (let a = 0; a < few + 1; a++) for (let b = 0; b < few - 1; b++) {
      // the places are a little out of line, so their shadows melt into one another
      const x = ((a + 0.5 + ((b % 2) - 0.5) * 0.4) / (few + 1) - 0.5) * w.w, y = ((b + 0.5) / (few - 1) - 0.5) * w.h;
      shine(w.at.clone().addScaledVector(w.u, x).add(new three.Vector3(0, y, 0)).addScaledVector(w.n, 0.075), w.n, WINDOW, 1 / ((few + 1) * (few - 1)), w.w * w.h);
    }
    // a patch of sun through the biggest window, its edge a little soft
    const rays = N < 100 ? 4 : 9;
    if (big) for (let k = 0; k < rays; k++) sun(new three.Vector3(0, -0.8, 0).addScaledVector(big.n, 0.8).addScaledVector(big.u, 0.42).normalize().add(p.set(Math.cos(k * 2.4), Math.sin(k * 2.4), Math.sin(k * 4.1)).multiplyScalar(0.016 * Math.sqrt((k + 0.5) / rays))).normalize(), 1 / rays);
    const downward = new three.Vector3(0, -1, 0);
    const long = sheet.strips.reduce((s, t) => s + t.a.distanceTo(t.b), 0), gap = Math.max(N < 100 ? 0.6 : 0.2, long / 28);
    for (const s of sheet.strips) {
      const len = s.a.distanceTo(s.b), n = Math.max(1, Math.round(len / gap));
      for (let k = 0; k < n; k++) shine(s.a.clone().lerp(s.b, (k + 0.5) / n), downward, STRIP, len / n);
    }
    const some = <X,>(xs: X[], n: number) => xs.filter((_, i) => i % Math.max(1, Math.ceil(xs.length / n)) === 0);
    for (const s of some(sheet.spots, 12)) shine(s.clone().add(new three.Vector3(0, -0.01, 0)), downward, SPOT, Math.max(1, sheet.spots.length / 12));
    for (const s of some(sheet.pendants, 6)) shine(s.clone().add(new three.Vector3(0, -0.12, 0)), downward, PENDANT, 1);

    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.setRenderTarget(null);
    const dot = new Uint16Array(4), wait = () => renderer.readRenderTargetPixels(target, 0, 0, 1, 1, dot);
    let done = 0, slice = sync ? jobs.length : 4;
    while (done < jobs.length) {
      const t0 = performance.now(), to = Math.min(jobs.length, done + slice);
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      for (let i = done; i < to; i++) jobs[i]();
      renderer.autoClear = auto;
      renderer.setRenderTarget(null);
      if (!sync) {
        wait(); // how long the card really took; the next bit is cut to fit
        const each = (performance.now() - t0) / (to - done);
        slice = Math.max(2, Math.min(60, Math.round(40 / each)));
      }
      done = to;
      if (sync) continue;
      await nextFrame();
      if (dead || mine !== job) { target.dispose(); return null; }
    }
    sheet.geometry.dispose();
    return target;
  }

  /** Every lit material takes its light from the map and its reflections from the picture of the kitchen. */
  function dress(root: T.Object3D, map: T.Texture) {
    const seen = new Set<T.Material>();
    root.traverse((o) => {
      const m = o as T.Mesh, mat = m.material as T.MeshStandardMaterial;
      if (!m.isMesh || !mat.isMeshStandardMaterial || mat.transparent) return;
      if (!m.geometry.attributes.uv1) m.geometry.setAttribute("uv1", new three.BufferAttribute(new Float32Array(m.geometry.attributes.position.count * 2), 2));
      if (seen.has(mat)) return;
      seen.add(mat);
      mat.lightMap = map;
      const floor = !!mat.userData.planks, wood = !!mat.userData.grain, bowl = mat.userData.bowl as { w: number; d: number } | undefined;
      mat.customProgramCacheKey = () => `kitchen${floor ? "-floor" : ""}${wood ? "-wood" : ""}${bowl ? "-bowl" : ""}`;
      mat.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, place, wood ? { kGrain: { value: mat.userData.grain } } : {}, bowl ? { kBowl: { value: new three.Vector3(bowl.w / 2, 0.18, bowl.d / 2) } } : {});
        if (bowl) s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 kL, kC;").replace("#include <begin_vertex>", "#include <begin_vertex>\nkL = position; kC = ( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz;");
        s.fragmentShader = s.fragmentShader
          .replace("#include <common>", `#include <common>\nuniform vec3 kMin, kMax, kEye;\n${wood ? "uniform sampler2D kGrain;" : ""}\n${floor ? HASH : ""}${bowl ? "varying vec3 kL, kC; uniform vec3 kBowl;" : ""}`)
          .replace("#include <envmap_physical_pars_fragment>", three.ShaderChunk.envmap_physical_pars_fragment.replace("reflectVec = inverseTransformDirection( reflectVec, viewMatrix );", MIRROR))
          .replace("#include <lights_fragment_maps>", LIT);
        if (floor) s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", PLANKS).replace("#include <roughnessmap_fragment>", "float roughnessFactor = roughness * kRough;");
        if (bowl) s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", BOWL);
        if (wood) s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>\n${GRAIN}`);
      };
      mat.needsUpdate = true;
    });
  }

  /** The picture of the kitchen from inside it, that the fridge, the ovens, the faucet and the handles mirror. */
  function reflect(root: T.Object3D, room: Room) {
    const eye = new three.Vector3((room.min.x + room.max.x) / 2, 1.45, room.min.z + (room.max.z - room.min.z) * 0.42);
    place.kMin.value.copy(room.min);
    place.kMax.value.copy(room.max);
    place.kEye.value.copy(eye);
    const cube = new three.WebGLCubeRenderTarget(q.mirror, { type: three.HalfFloatType });
    const cam = new three.CubeCamera(0.05, 40, cube);
    cam.position.copy(eye);
    // the rest of the room, which isn't drawn: soft walls and a bright glass door on the open side
    const size = new three.Vector3().subVectors(room.max, room.min);
    const shell = new three.Mesh(new three.BoxGeometry(size.x, size.y, size.z), new three.ShaderMaterial({ side: three.BackSide, vertexShader: "varying vec3 vP; varying vec3 vQ; void main() { vQ = uv.xyx; vP = position / vec3(" + size.toArray().map((v) => v.toFixed(3)).join(",") + "); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }", fragmentShader: SHELL }));
    shell.position.addVectors(room.min, room.max).multiplyScalar(0.5);
    scene.add(shell);
    const hidden: T.Object3D[] = [];
    root.traverse((o) => { if ((o as T.LineSegments).isLineSegments && o.visible) { o.visible = false; hidden.push(o); } if ((o.userData as LightMark).pane) ((o as T.Mesh).material as T.ShaderMaterial).uniforms.power.value *= 2.2; });
    const take = () => {
      cam.update(renderer, scene);
      const next = pmrem.fromCubemap(cube.texture);
      mirror?.dispose();
      mirror = next;
      scene.environment = next.texture;
    };
    // the metals in the picture need a room to mirror too: the first time, the bare room
    if (!mirror) { root.visible = false; take(); root.visible = true; }
    take();
    hidden.forEach((o) => { o.visible = true; });
    root.traverse((o) => { if ((o.userData as LightMark).pane) ((o as T.Mesh).material as T.ShaderMaterial).uniforms.power.value /= 2.2; });
    scene.remove(shell);
    shell.geometry.dispose();
    shell.material.dispose();
    cube.dispose();
  }

  return {
    quality: q,
    /** Lights a kitchen that was just built, before it is shown. `sync`: all at once (the PDF). */
    async light(root: T.Object3D, room: Room, sync = false): Promise<boolean> {
      const sheet = sheetOf(three, root, q.cm, q.width, q.maxHeight);
      if (baked?.hash !== sheet.hash) {
        const target = await bake(sheet, room, sync);
        if (!target) return false;
        baked?.target.dispose();
        baked = { hash: sheet.hash, target };
        baked.target.texture.channel = 1;
      } else { job++; sheet.geometry.dispose(); }
      dress(root, baked.target.texture);
      return true;
    },
    reflect,
    dispose() {
      dead = true;
      baked?.target.dispose();
      mirror?.dispose();
      depthTarget.dispose();
      depth.dispose();
      depthMat.dispose();
      skyMat.dispose();
      lampMat.dispose();
      pmrem.dispose();
    },
  };
}

// ---- what the materials' shaders get ----

const MIRROR = /* glsl */ `
	reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
	{
		// where on the room's walls this reflection really lands
		vec3 kp = clamp( cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz, kMin + 0.02, kMax - 0.02 );
		vec3 ks = mix( vec3( 1e-4 ), reflectVec, step( vec3( 1e-4 ), abs( reflectVec ) ) );
		vec3 kt = max( ( kMin - kp ) / ks, ( kMax - kp ) / ks );
		reflectVec = normalize( kp + reflectVec * min( kt.x, min( kt.y, kt.z ) ) - kEye );
	}`;

const LIT = /* glsl */ `
#if defined( RE_IndirectDiffuse ) && defined( USE_LIGHTMAP )
	vec4 kl = texture2D( lightMap, vLightMapUv );
	vec3 kE = kl.a < 0.02 ? vec3( 0.9 ) : kl.rgb / kl.a; // too thin for the map: plain light
	kE *= mix( 0.45, 1.0, smoothstep( 0.1, 0.62, kE.g ) );
	iblIrradiance += kE * PI;
	// a corner the light doesn't reach mirrors little too
	#ifdef USE_ENVMAP
	radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * smoothstep( 0.05, 0.62, dot( kE, vec3( 0.3, 0.6, 0.1 ) ) );
	// the tone curve takes the first 4% of every mirror out, so what shines gets it back
	radiance *= 1.0 + 0.7 * ( 1.0 - metalnessFactor ) * ( 1.0 - smoothstep( 0.18, 0.4, roughnessFactor ) );
	#endif
#endif`;

const HASH = /* glsl */ `
float kRough = 1.0;
float kHash( vec2 p ) { return fract( sin( dot( p, vec2( 41.3, 289.1 ) ) ) * 43758.5453 ); }`;

/** Oak planks: every board is cut from another place in the wood, so nothing repeats. vMapUv is in meters. */
const PLANKS = /* glsl */ `
{
	vec2 m = vMapUv;
	const vec2 S = vec2( 1.9, 0.19 );
	float row = floor( m.y / S.y );
	m.x += kHash( vec2( row, 7.0 ) ) * S.x;
	vec2 id = vec2( floor( m.x / S.x ), row ), f = fract( m / S );
	vec2 k = vec2( 1.0 / 2.4, 1.0 / 1.2 );
	vec2 at = f * S * k + vec2( kHash( id ), kHash( id + 3.7 ) );
	vec3 wood = textureGrad( map, at, dFdx( vMapUv ) * k, dFdy( vMapUv ) * k ).rgb;
	float tone = kHash( id + 9.1 );
	wood *= mix( vec3( 0.86, 0.85, 0.83 ), vec3( 1.07, 1.06, 1.05 ), tone );
	vec2 e = min( f, 1.0 - f ) * S, w = fwidth( vMapUv );
	vec2 gap = ( 1.0 - smoothstep( vec2( 0.0012 ), vec2( 0.0012 ) + max( w, vec2( 0.0008 ) ), e ) ) * min( vec2( 1.0 ), 0.0022 / max( w, vec2( 0.0008 ) ) );
	wood *= 1.0 - 0.5 * max( gap.x, gap.y );
	kRough = 0.85 + 0.3 * tone;
	diffuseColor.rgb *= wood;
}`;

/** The sink's bowl: the look goes down through the flat plate on the counter to the bowl's sides and bottom. */
const BOWL = /* glsl */ `
{
	vec3 d = normalize( kL - kC ), p = vec3( kL.x, 0.0, kL.z );
	d.y = min( d.y, -0.02 );
	vec2 side = ( sign( d.xz ) * kBowl.xz - p.xz ) / ( abs( d.xz ) + 1e-4 ) * sign( d.xz );
	float down = kBowl.y / - d.y, t = min( down, min( side.x, side.y ) );
	p += d * t;
	float deep = - p.y / kBowl.y;
	vec2 e = kBowl.xz - abs( p.xz );
	if ( t < down ) diffuseColor.rgb *= mix( 0.98, 0.5, smoothstep( 0.0, 1.0, deep ) ) * ( side.x < side.y ? 0.84 : ( d.z < 0.0 ? 0.92 : 0.74 ) );
	else {
		diffuseColor.rgb *= 0.86 - 0.36 * exp( - min( e.x, e.y ) / 0.05 );
		float r = length( p.xz );
		diffuseColor.rgb *= 1.0 - 0.5 * smoothstep( 0.046, 0.043, r ) + 0.3 * smoothstep( 0.037, 0.034, r ) * ( 0.6 + 0.4 * step( 0.5, fract( r * 90.0 ) ) );
	}
}`;

/** The fine pores of the wood, finer than the swatch photo shows; on average they change nothing in the shade. */
const GRAIN = /* glsl */ `
{
	float g = texture2D( kGrain, vMapUv * vec2( 3.0, 0.8 ) ).r;
	diffuseColor.rgb *= 0.8 + 0.4 * g;
}`;

const SHELL = /* glsl */ `
varying vec3 vP;
void main() {
	vec3 c = mix( vec3( 0.62, 0.60, 0.57 ), vec3( 0.86, 0.85, 0.83 ), smoothstep( -0.5, 0.35, vP.y ) );
	if ( vP.y > 0.499 ) c = vec3( 1.0 );
	if ( vP.y < -0.499 ) c = vec3( 0.38, 0.31, 0.24 );
	if ( vP.z > 0.499 ) {
		// the glass door behind the camera
		vec2 q = vec2( vP.x + 0.12, vP.y + 0.08 );
		float in_ = smoothstep( 0.27, 0.25, abs( q.x ) ) * smoothstep( 0.40, 0.385, abs( q.y ) );
		float bar = smoothstep( 0.004, 0.007, abs( q.x ) );
		c = mix( c, mix( vec3( 0.9, 1.0, 0.86 ), vec3( 2.1, 2.2, 2.4 ), smoothstep( -0.3, 0.1, q.y ) ), in_ * bar );
	}
	gl_FragColor = vec4( c, 1.0 );
}`;
