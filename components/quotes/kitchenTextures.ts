// The drawn materials of the 3D kitchen: oak boards, stone, the pores of a wood front, and the view out of the window.
import type * as T from "three";

type Three = typeof import("three");
type Paint = (x: number, y: number) => [number, number, number];

// each is drawn once and stays, so painting a door doesn't draw them again
const drawn = new Map<string, T.CanvasTexture>();

/** smooth noise, 0..1 */
function noise(seed: number) {
  const h = (x: number, y: number) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483629); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967295; };
  return (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
    const p = h(i, j), q = h(i + 1, j), r = h(i, j + 1), s = h(i + 1, j + 1);
    return p + (q - p) * u + (r - p) * v + (p - q - r + s) * u * v;
  };
}

function texture(three: Three, key: string, w: number, h: number, paint: Paint, color = true) {
  const hit = drawn.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!, img = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const c = paint(x / w, y / h);
    img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new three.CanvasTexture(canvas);
  if (color) t.colorSpace = three.SRGBColorSpace;
  t.wrapS = t.wrapT = three.MirroredRepeatWrapping; // turned over at every edge, so no seam shows
  t.anisotropy = 8;
  drawn.set(key, t);
  return t;
}

/** Oak, 2.4 m along the grain and 1.2 m across; the floor's shader cuts the boards out of it */
export const oakTexture = (three: Three) => {
  const a = noise(11), b = noise(23), c = noise(37);
  return texture(three, "oak", 1024, 1024, (u, v) => {
    const x = u * 2.4, y = v * 1.2;
    const ring = y * 30 + a(x * 0.8, y * 6) * 7 + b(x * 2.6, y * 14) * 1.2, s = 0.5 + 0.5 * Math.sin(ring * Math.PI);
    const pore = c(x * 14, y * 420), wide = b(x * 0.7 + 9, y * 6);
    const k = 1.035 - 0.045 * s * s * (0.3 + wide) - 0.055 * pore * pore - 0.08 * wide;
    return [222 * k, 198 * k - 2 * s, 167 * k - 4 * s];
  });
};

/** Stone on the counter's own color: faint clouds, and a few fine veins that come and go */
export const stoneTexture = (three: Three, hex: string, dark: boolean) => {
  const n = parseInt(hex.slice(1), 16), base = [n >> 16, (n >> 8) & 255, n & 255], vein = dark ? [205, 200, 192] : [150, 145, 138];
  const a = noise(n % 997), b = noise(5 + (n % 991)), c = noise(71);
  return texture(three, "stone" + hex, 1024, 1024, (u, v) => {
    const x = u * 2.4, y = v * 2.4;
    const wx = x + 0.45 * a(x * 1.7, y * 1.7) + 0.08 * b(x * 8, y * 8), wy = y + 0.45 * b(x * 1.7 + 5, y * 1.7) + 0.08 * a(x * 8, y * 8 + 3);
    const line = (f: number, o: number, thin: number) => Math.pow(1 - Math.abs(2 * a(wx * f + o, (wy + wx * 0.6) * f) - 1), thin);
    const here = Math.max(0, c(x * 1.1, y * 1.1) - 0.42) * 1.9;
    const k = Math.min(0.62, line(1.1, 0, 60) * 0.75 * here + line(2.7, 9, 45) * 0.32 * here), cloud = 1 + (b(wx * 2.2, wy * 2.2) - 0.5) * 0.022 + (c(x * 90, y * 90) - 0.5) * 0.012;
    return [0, 1, 2].map((i) => Math.min(255, (base[i] + (vein[i] - base[i]) * k) * cloud)) as [number, number, number];
  });
};

/** The pores of a wood front, along its height; grey, and half on average */
export const grainTexture = (three: Three) => {
  const a = noise(3), b = noise(17);
  return texture(three, "grain", 512, 512, (u, v) => {
    const g = 255 * (0.5 + 0.5 * (a(u * 190, v * 9) - 0.5) + 0.5 * (b(u * 70, v * 3) - 0.5));
    return [g, g, g];
  }, false);
};

/** What is out of the window: a bright sky and trees far out of focus, as a camera set for the room sees them */
const outside = (three: Three) => {
  const a = noise(41), b = noise(53);
  return texture(three, "outside", 256, 128, (u, v) => {
    const y = 1 - v, tree = 0.4 + 0.2 * a(u * 9, 1) + 0.05 * b(u * 30, 4), t = Math.min(1, Math.max(0, (tree - y) / 0.09 + 0.5));
    const sky = [226 + 18 * (1 - y), 237 + 9 * (1 - y), 248], leaf = 0.75 + 0.5 * a(u * 22, y * 14) * b(u * 9, y * 7 + 2) + 0.25 * y;
    const green = [158 * leaf, 178 * leaf, 138 * leaf];
    return [0, 1, 2].map((i) => Math.min(255, sky[i] + (green[i] + 26 - sky[i]) * t * 0.8)) as [number, number, number];
  });
};

/** The glass of a window. The view stands a few meters behind it, so it moves as you walk past. */
export const paneMaterial = (three: Three) => new three.ShaderMaterial({
  uniforms: { view: { value: outside(three) }, power: { value: 1.12 } },
  vertexShader: /* glsl */ `
varying vec3 vL;
varying vec3 vC;
varying float vY;
void main() {
	vL = position;
	vC = ( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz;
	vY = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).y;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
  fragmentShader: /* glsl */ `
uniform sampler2D view;
uniform float power;
varying vec3 vL;
varying vec3 vC;
varying float vY;
void main() {
	vec3 d = vL - vC;
	vec2 far = vL.xy + clamp( d.xy / max( 0.05, abs( d.z ) ), -3.0, 3.0 ) * 4.0;
	vec3 c = texture2D( view, vec2( far.x / 13.0, clamp( 0.5 + ( far.y + vY - 1.5 ) / 7.0, 0.02, 0.98 ) ) ).rgb;
	gl_FragColor = vec4( c * power, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
});
