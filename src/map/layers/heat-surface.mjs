import { animateHeight, check, filterPredicate, themeName } from './effect-core.mjs';
import { pickSurface, surfaceDomain, surfaceMesh, surfaceColors } from './surface-field.mjs';

const surfaceVertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 pigment;
layout(location=2) in vec3 normalAndValue;
uniform mat4 camera;
uniform float growth;
out vec3 base;
out vec3 normal;
out float intensity;
void main(){
  gl_Position=camera*vec4(position.xy,position.z*growth,1.);
  base=pigment;
  normal=vec3(normalAndValue.xy*growth,1.);
  intensity=normalAndValue.z;
}`;
const surfaceFragment = `#version 300 es
precision highp float;
in vec3 base;
in vec3 normal;
in float intensity;
uniform float opacity;
out vec4 pixel;
void main(){
  if(intensity<=.002)discard;
  vec3 N=normalize(normal);
  float diffuse=max(0.,dot(N,normalize(vec3(-.52,-.45,.74))));
  float shine=pow(max(0.,dot(N,normalize(vec3(-.26,-.34,.92)))),18.);
  float alpha=opacity*smoothstep(.002,.135,intensity);
  vec3 lit=base*(.66+.44*diffuse)+shine*.15;
  pixel=vec4(min(lit,vec3(1.))*alpha,alpha);
}`;

function surfaceRenderer(gl) {
  if (!gl.createVertexArray) throw Error('The heat surface requires WebGL 2');
  const program = gl.createProgram(),
    vao = gl.createVertexArray(),
    points = gl.createBuffer(),
    triangles = gl.createBuffer();
  function dispose() {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(points);
    gl.deleteBuffer(triangles);
    gl.deleteProgram(program);
  }
  try {
    for (const [type, code] of [
      [gl.VERTEX_SHADER, surfaceVertex],
      [gl.FRAGMENT_SHADER, surfaceFragment],
    ]) {
      const shader = gl.createShader(type);
      try {
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      } finally {
        gl.deleteShader(shader);
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  } catch (error) {
    dispose();
    throw error;
  }
  const uniforms = ['camera', 'growth', 'opacity'].map((name) => gl.getUniformLocation(program, name));
  let uploaded;
  return {
    draw(mesh, matrix, growth, opacity) {
      if (!mesh.indices.length) return;
      const cull = gl.isEnabled(gl.CULL_FACE);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      try {
        if (mesh !== uploaded) {
          gl.bindBuffer(gl.ARRAY_BUFFER, points);
          gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
          for (let i = 0; i < 3; i++) {
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
          }
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
          uploaded = mesh;
        }
        gl.uniformMatrix4fv(uniforms[0], false, matrix);
        gl.uniform1f(uniforms[1], growth);
        gl.uniform1f(uniforms[2], opacity);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
      } finally {
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        if (cull) gl.enable(gl.CULL_FACE);
      }
    },
    dispose,
  };
}

export class HeatSurfaceLayer {
  constructor(map, options) {
    const { provider, id, data, theme, onPick, ...settings } = options;
    check(map, provider, id);
    if (map.getLayer(id)) throw Error('Surface ID already exists');
    if (map.getTerrain?.()) throw Error('The heat surface needs a flat Mercator basemap');
    this.map = map;
    this.id = id;
    this.provider = provider;
    this.options = structuredClone(settings);
    this.theme = themeName(theme);
    this.predicate = () => true;
    this.destroyed = false;
    this.growth = 1;
    this.setData(data);
    this.custom = {
      id,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (_map, gl) => {
        this.renderer = surfaceRenderer(gl);
      },
      onRemove: () => {
        this.renderer?.dispose();
        this.renderer = null;
        this.matrix = null;
      },
      render: (_gl, input) => {
        if (this.destroyed || !this.renderer) return;
        const matrix = input.defaultProjectionData?.mainMatrix ?? input;
        // Center in double precision before uploading a relative matrix to WebGL.
        const [x, y] = this.mesh.origin,
          relative = new Float32Array(matrix);
        for (let i = 0; i < 4; i++) relative[12 + i] = matrix[12 + i] + x * matrix[i] + y * matrix[i + 4];
        this.matrix = relative;
        this.renderer.draw(
          this.mesh,
          relative,
          this.growth,
          this.options.opacity ?? (this.theme === 'light' ? 0.88 : 0.96)
        );
      },
    };
    this.remove = () => this.destroy();
    this.click = (event) => {
      if (!this.matrix || this.destroyed || this.options.opacity === 0) return;
      const canvas = map.getCanvas();
      const item = pickSurface(
        this.mesh,
        this.matrix,
        this.growth,
        (2 * event.point.x) / canvas.clientWidth - 1,
        1 - (2 * event.point.y) / canvas.clientHeight
      );
      if (item) onPick(item);
    };
    try {
      map.addLayer(this.custom);
      if (!map.getLayer(id)) throw Error('Surface layer registration failed');
      map.on('remove', this.remove);
      map.on('click', this.click);
      this.stop = animateHeight(this.options.introDuration ?? 1100, (p) => {
        this.growth = p;
        map.triggerRepaint?.();
      });
    } catch (error) {
      this.destroy();
      throw error;
    }
  }
  update(data, domain, predicate, original) {
    const visible = [];
    data.features.forEach((row, i) => {
      if (predicate(row)) visible.push(i);
    });
    const mesh =
      visible.length === data.features.length
        ? original
        : surfaceMesh(domain, visible, this.options, original.peak);
    Object.assign(this, { data, domain, predicate, mesh, original, count: visible.length });
    this.matrix = null;
    this.map.triggerRepaint?.();
    return this.count;
  }
  setData(data) {
    if (this.destroyed) return;
    const copy = structuredClone(data);
    const domain = surfaceDomain(copy, this.options);
    const original = surfaceMesh(domain, domain.samples.keys(), this.options);
    return this.update(copy, domain, this.predicate, original);
  }
  setFilter(predicate = () => true) {
    if (!this.destroyed)
      return this.update(this.data, this.domain, filterPredicate(predicate), this.original);
  }
  setTheme(theme) {
    if (this.destroyed) return;
    this.theme = themeName(theme);
    this.map.triggerRepaint?.();
  }
  inspect() {
    return {
      id: this.id,
      effect: 'heat-surface',
      count: this.count,
      provider: this.provider,
      rendererOwner: 'custom',
      registered: !!this.renderer && !this.destroyed,
      paused: null,
      destroyed: this.destroyed,
      resolution: this.domain.n,
      radiusMeters: this.domain.radius,
      maxHeight: this.mesh.height,
      peak: this.mesh.peak,
      weight: this.options.weight,
      scale: this.options.scale ?? 'linear',
      triangles: this.mesh.indices.length / 3,
      colors: [...(this.options.colors ?? surfaceColors)],
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop?.();
    this.map.off('click', this.click);
    this.map.off('remove', this.remove);
    const current = this.map.getLayer(this.id);
    if (current && (this.renderer || current === this.custom || current.implementation === this.custom))
      this.map.removeLayer(this.id);
    this.renderer?.dispose();
    this.renderer = null;
  }
}
