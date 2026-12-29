// Small WebGL viewer for the cases on the project page, no library.
// models.json: per model its parts as [vertices, triangles] (base64, int16 in 1/200 mm and uint16),
// "exp" the way each part moves when the case is opened, "screen" the front of the display
// (middle, right, up, out) where the logo is drawn. The cases are the print files next to this
// script; display, ESP32, screws, nuts and inserts are simplified.
(function () {
  const VERTEX = `
attribute vec3 point;
uniform mat3 turn;
uniform vec3 offset;
uniform float scale, aspect;
varying vec3 seen, own;
void main() {
  own = point;
  seen = turn * (point + offset);
  gl_Position = vec4(seen.x * scale / aspect, seen.y * scale, -seen.z * .004, 1.);
}`;
  const FRAGMENT = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec3 seen, own;
uniform vec3 color;
uniform float display;
uniform vec3 s0, s1, s2, s3;
void main() {
  vec3 n = normalize(cross(dFdx(seen), dFdy(seen)));
  if (n.z < 0.) n = -n;
  float key = max(dot(n, normalize(vec3(-.45, .75, .6))), 0.);
  float fill = max(dot(n, normalize(vec3(.8, -.1, .45))), 0.);
  vec3 c = color * (.26 + .72 * key + .22 * fill) + .05 * pow(key, 12.);
  vec3 w = own - s0;
  if (display > .5 && dot(w, s3) > -.05) {
    vec2 m = vec2(dot(w, s1), dot(w, s2));
    float r = length(m), edge = .09;
    if (r < 15.6) {   // the glass with the logo
      vec3 teal = vec3(.114, .62, .46), amber = vec3(.937, .624, .153);
      vec3 k = mix(vec3(.012), teal, smoothstep(edge, -edge, abs(r - 12.4) - .45));
      for (int i = 0; i < 6; i++) {
        float a = radians(120. - 60. * float(i));
        float d = length(m - 12.4 * vec2(cos(a), sin(a)));
        k = mix(k, i == 0 ? amber : teal, smoothstep(edge, -edge, d - (i == 0 ? 2.86 : 2.08)));
      }
      c = k * (.9 + .1 * key);
    } else c = vec3(.012) * (.26 + .72 * key + .22 * fill) + .05 * pow(key, 12.);
  }
  gl_FragColor = vec4(pow(c, vec3(.86)), 1.);
}`;
  const COLORS = { display: [0.10, 0.20, 0.34], esp: [0.20, 0.23, 0.29], inserts: [0.95, 0.68, 0.28], screws: [0.74, 0.76, 0.78], nuts: [0.74, 0.76, 0.78] };
  const SHADE = { lid: 0.88, holder: 1.35, rings: 1.35 };   // a little darker or lighter than the case
  const FRAME = { magnet: [42, 21], proto: [50, 7] };       // half the visible height in mm, closed and added when open

  const decode = (text, Type) => new Type(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);
  const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 1.15);

  // Returns the viewer, or null where the browser has no WebGL
  function viewer(canvas, models) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: true });
    if (!gl || !gl.getExtension('OES_standard_derivatives')) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT.trim()]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    const at = (name) => gl.getUniformLocation(program, name);
    const u = { turn: at('turn'), offset: at('offset'), scale: at('scale'), aspect: at('aspect'), color: at('color'), display: at('display'), screen: ['s0', 's1', 's2', 's3'].map(at) };
    const point = gl.getAttribLocation(program, 'point');
    gl.enableVertexAttribArray(point);

    const loaded = {};
    const partsOf = (name) => (loaded[name] ??= Object.entries(models[name].parts).map(([part, [v, t]]) => {
      const vertices = decode(v, Int16Array), triangles = decode(t, Uint16Array);
      const points = new Float32Array(triangles.length * 3);
      triangles.forEach((index, i) => { for (let j = 0; j < 3; j++) points[i * 3 + j] = vertices[index * 3 + j] / 200; });
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
      return { part, buffer, count: triangles.length };
    }));

    const view = { model: 'magnet', color: '#23674d', open: 0, ry: -0.55, rx: 0.3, touched: false, draw };
    function draw() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const parts = partsOf(view.model), { exp, screen } = models[view.model], [closed, more] = FRAME[view.model];
      const cy = Math.cos(view.ry), sy = Math.sin(view.ry), cx = Math.cos(view.rx), sx = Math.sin(view.rx);
      gl.uniformMatrix3fv(u.turn, false, [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]);
      gl.uniform1f(u.aspect, w / h);
      gl.uniform1f(u.scale, Math.min(1, w / h) / (closed + view.open * more));
      screen.forEach((v, i) => gl.uniform3f(u.screen[i], ...v));
      const base = rgb(view.color);
      for (const { part, buffer, count } of parts) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.vertexAttribPointer(point, 3, gl.FLOAT, false, 0, 0);
        gl.uniform3f(u.offset, ...(exp[part] || [0, 0, 0]).map((x) => x * view.open));
        gl.uniform3f(u.color, ...(COLORS[part] || base.map((x) => x * (SHADE[part] || 1))));
        gl.uniform1f(u.display, part === 'display' ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }
    }

    let last = null;
    canvas.addEventListener('pointerdown', (ev) => {
      view.touched = true;
      last = [ev.clientX, ev.clientY];
      canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!last) return;
      view.ry += (ev.clientX - last[0]) * 0.01;
      view.rx = Math.max(-1.4, Math.min(1.4, view.rx + (ev.clientY - last[1]) * 0.01));
      last = [ev.clientX, ev.clientY];
      draw();
    });
    for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { last = null; });
    new ResizeObserver(draw).observe(canvas);
    return view;
  }

  window.CaseViewer = viewer;
})();
