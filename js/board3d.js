// The 3D table: tiles, camera controls (pan, zoom, rotate, tilt), picking cells.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { symbolCanvas } from './tiles.js';
import { key } from './rules.js';

const TILE = 0.92, H = 0.3;

export class Board3D {
  constructor(el) {
    this.el = el;
    this.theme = { tile: '#19191c', table: '#e8e1d2' };
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;
    this.canvas.style.touchAction = 'none';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
    this.camera.position.set(0, 12, 9);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.25);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-6, 14, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0008;
    sun.shadow.radius = 4;
    this.sun = sun;
    this.scene.add(sun, sun.target);

    this.tableMat = new THREE.MeshStandardMaterial({ color: this.theme.table, roughness: 0.92 });
    const table = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), this.tableMat);
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    this.scene.add(table);
    this.table = table;

    this.grid = new THREE.GridHelper(41, 41, 0xffffff, 0xffffff);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.1;
    this.grid.position.y = 0.002;
    this.scene.add(this.grid);

    this.bodyGeo = new RoundedBoxGeometry(TILE, H, TILE, 3, 0.075);
    this.topGeo = new THREE.PlaneGeometry(TILE * 0.84, TILE * 0.84);
    this.topGeo.rotateX(-Math.PI / 2);
    this.bodyMat = new THREE.MeshStandardMaterial({ color: this.theme.tile, roughness: 0.5, metalness: 0.05 });
    this.topMats = new Map();

    this.ringGeo = new THREE.RingGeometry(0.67, 0.75, 4, 1, Math.PI / 4);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.lastMat = new THREE.MeshBasicMaterial({ color: 0xff4fa8, transparent: true, opacity: 1, polygonOffset: true, polygonOffsetFactor: -4 });
    this.goodMat = new THREE.MeshBasicMaterial({ color: 0x2ed47a, transparent: true, opacity: 0.95 });
    this.badMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0.95 });
    // Last-move frame: a bright border on the tile's top face, so neighbors can't hide it
    const sq = (h) => [[-h, -h], [h, -h], [h, h], [-h, h]].map(p => new THREE.Vector2(...p));
    const frame = new THREE.Shape(sq(0.415));
    frame.holes.push(new THREE.Path(sq(0.35)));
    this.frameGeo = new THREE.ShapeGeometry(frame);
    this.frameGeo.rotateX(-Math.PI / 2);
    this.hintGeo = new THREE.PlaneGeometry(0.86, 0.86);
    this.hintGeo.rotateX(-Math.PI / 2);
    this.hintMat = new THREE.MeshBasicMaterial({ color: 0x2ed47a, transparent: true, opacity: 0.22, depthWrite: false });

    this.committed = new THREE.Group();
    this.pendingG = new THREE.Group();
    this.markers = new THREE.Group();
    this.hintsG = new THREE.Group();
    this.ghostG = new THREE.Group();
    this.scene.add(this.committed, this.pendingG, this.markers, this.hintsG, this.ghostG);
    this.tileMeshes = new Map(); // "x,y" -> group
    this.pendingMeshes = [];
    this.anims = [];
    this.calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

    const c = new OrbitControls(this.camera, this.canvas);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.screenSpacePanning = false;
    c.minDistance = 3.5;
    c.maxDistance = 70;
    c.maxPolarAngle = 1.38;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.zoomToCursor = true;
    this.controls = c;

    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Taps and dragging pending tiles: listen on the container in capture phase,
    // so we can claim a pointer before the camera controls see it.
    this.onCellTap = null; this.onPendingTap = null; this.onPendingDrag = null;
    let down = null;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.pointerType === 'mouse') { down = null; return; }
      const pi = this.pendingAt(e.clientX, e.clientY);
      if (pi != null && this.onPendingDrag) {
        e.stopPropagation(); e.preventDefault();
        this.onPendingDrag(pi, e);
        down = null;
        return;
      }
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, multi: false };
    }, true);
    el.addEventListener('pointerdown', e => { if (down && e.pointerId !== down.id) down.multi = true; });
    el.addEventListener('pointerup', e => {
      if (!down || e.pointerId !== down.id || down.multi) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 8 && performance.now() - down.t < 600) {
        const cell = this.cellAt(e.clientX, e.clientY);
        if (cell && this.onCellTap) this.onCellTap(cell, e);
      }
      down = null;
    }, true);

    this.resize();
    new ResizeObserver(() => this.resize()).observe(el);
    this.setView({ polar: 0.62, azimuth: 0, dist: 13, target: new THREE.Vector3(0, 0, 0) }, false);
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _loop(t) {
    requestAnimationFrame(this._loop);
    if (document.hidden) return;
    if (this.camAnim) {
      const a = this.camAnim, k = Math.min(1, (t - a.t0) / a.dur), e = 1 - (1 - k) ** 3;
      this._applySpherical(lerp(a.from.polar, a.to.polar, e), lerpAngle(a.from.azimuth, a.to.azimuth, e), lerp(a.from.dist, a.to.dist, e), a.from.target.clone().lerp(a.to.target, e));
      if (k >= 1) this.camAnim = null;
    }
    this.anims = this.anims.filter(a => {
      const k = Math.min(1, (t - (a.t0 ??= t)) / a.dur);
      a.fn(1 - (1 - k) ** 3);
      return k < 1;
    });
    if (!this.calm) this.lastMat.opacity = 0.92 + 0.08 * Math.sin(t / 420); // gentle pulse on the last move
    this.controls.update();
    if (this.onFrame) this.onFrame();
    this.renderer.render(this.scene, this.camera);
  }

  /* ---------- theme ---------- */
  setTheme(theme) {
    this.theme = theme;
    this.tableMat.color.set(theme.table);
    this.bodyMat.color.set(theme.tile);
    const light = luma(theme.table) > 0.45;
    this.grid.material.color.set(light ? 0x000000 : 0xffffff);
    this.grid.material.opacity = light ? 0.09 : 0.07;
    this.renderer.setClearColor(theme.table);
    for (const m of this.topMats.values()) { m.map.dispose(); m.dispose(); }
    this.topMats.clear();
    const rebuild = (g) => { const top = g.children[1]; if (top) top.material = this._topMat(g.userData.t); };
    for (const g of this.tileMeshes.values()) rebuild(g);
    for (const g of this.pendingMeshes) rebuild(g);
  }

  _topMat(t) {
    const id = t % 36;
    if (!this.topMats.has(id)) {
      const tex = new THREE.CanvasTexture(symbolCanvas(id, this.theme.tile));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      this.topMats.set(id, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.32, polygonOffset: true, polygonOffsetFactor: -2 }));
    }
    return this.topMats.get(id);
  }

  _makeTile(t, opts = {}) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(this.bodyGeo, opts.ghost ? this.ghostBody() : this.bodyMat);
    body.position.y = H / 2;
    body.castShadow = !opts.ghost;
    body.receiveShadow = true;
    const top = new THREE.Mesh(this.topGeo, this._topMat(t));
    top.position.y = H + 0.003;
    g.add(body, top);
    g.userData.t = t;
    return g;
  }
  ghostBody() {
    if (!this._ghostBody) this._ghostBody = new THREE.MeshStandardMaterial({ color: this.theme.tile, transparent: true, opacity: 0.55 });
    this._ghostBody.color.set(this.theme.tile);
    return this._ghostBody;
  }

  /* ---------- content ---------- */
  setBoard(list, lastMove = [], animateNew = true) {
    const want = new Map();
    for (const [x, y, t] of list) want.set(key(x, y), t);
    for (const [k, g] of this.tileMeshes) {
      if (want.get(k) !== g.userData.t) { this.committed.remove(g); this.tileMeshes.delete(k); }
    }
    for (const [k, t] of want) {
      if (this.tileMeshes.has(k)) continue;
      const [x, y] = k.split(',').map(Number);
      const g = this._makeTile(t);
      g.position.set(x, 0, y);
      this.committed.add(g);
      this.tileMeshes.set(k, g);
      if (animateNew && this._hadBoard) {
        g.position.y = 1.2;
        this.anims.push({ dur: 380, fn: e => { g.position.y = 1.2 * (1 - e); } });
      }
    }
    this._hadBoard = true;
    this.markers.clear();
    for (const [x, y] of lastMove) {
      const g = this.tileMeshes.get(key(x, y));
      if (!g) continue;
      const r = new THREE.Mesh(this.frameGeo, this.lastMat);
      r.position.set(x, H + 0.008, y);
      this.markers.add(r);
    }
    this._recenterGrid();
    this._fitShadow();
  }

  setPending(placements, state) { // state: 'good' | 'bad' | 'neutral'
    this.pendingG.clear();
    this.pendingMeshes = [];
    for (const p of placements) {
      const g = this._makeTile(p.t);
      g.position.set(p.x, 0.06, p.y);
      g.userData.cell = [p.x, p.y];
      if (state !== 'neutral') {
        const r = new THREE.Mesh(this.ringGeo, state === 'bad' ? this.badMat : this.goodMat);
        r.position.y = -0.054;
        r.scale.setScalar(1.06);
        g.add(r);
      }
      this.pendingG.add(g);
      this.pendingMeshes.push(g);
    }
    this._recenterGrid();
  }

  setHints(cells) {
    this.hintsG.clear();
    for (const [x, y] of cells || []) {
      const m = new THREE.Mesh(this.hintGeo, this.hintMat);
      m.position.set(x, 0.004, y);
      this.hintsG.add(m);
    }
  }

  setGhost(cell, t) {
    this.ghostG.clear();
    if (!cell) return;
    const g = this._makeTile(t, { ghost: true });
    g.position.set(cell.x, 0.02, cell.y);
    this.ghostG.add(g);
  }

  _recenterGrid() {
    const b = this.bounds();
    this.grid.position.x = Math.round((b.minX + b.maxX) / 2);
    this.grid.position.z = Math.round((b.minY + b.maxY) / 2);
    const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) + 24;
    const n = span % 2 ? span : span + 1;
    if (this.grid.userData.n !== n) {
      this.scene.remove(this.grid);
      const g = new THREE.GridHelper(n, n, 0xffffff, 0xffffff);
      g.material = this.grid.material;
      g.position.copy(this.grid.position);
      g.userData.n = n;
      this.grid = g;
      this.scene.add(g);
    }
  }

  _fitShadow() {
    const b = this.bounds();
    const cx = (b.minX + b.maxX) / 2, cz = (b.minY + b.maxY) / 2;
    const r = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 2 + 6;
    const s = this.sun.shadow.camera;
    s.left = -r; s.right = r; s.top = r; s.bottom = -r; s.near = 1; s.far = 60;
    s.updateProjectionMatrix();
    this.sun.target.position.set(cx, 0, cz);
    this.sun.position.set(cx - 6, 14, cz + 8);
  }

  bounds() {
    let minX = 0, maxX = 0, minY = 0, maxY = 0, any = false;
    const add = (x, y) => { if (!any) { minX = maxX = x; minY = maxY = y; any = true; } minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
    for (const k of this.tileMeshes.keys()) { const [x, y] = k.split(',').map(Number); add(x, y); }
    for (const g of this.pendingMeshes) add(g.userData.cell[0], g.userData.cell[1]);
    return { minX, maxX, minY, maxY };
  }

  /* ---------- picking ---------- */
  _ndc(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  }
  cellAt(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    this.ray.setFromCamera(this._ndc(cx, cy), this.camera);
    // Aim at tile-top height so drops feel right when the board is tilted
    const p = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -H / 2), p)) return null;
    return { x: Math.round(p.x), y: Math.round(p.z) };
  }
  pendingAt(cx, cy) {
    if (!this.pendingMeshes.length) return null;
    this.ray.setFromCamera(this._ndc(cx, cy), this.camera);
    const hits = this.ray.intersectObjects(this.pendingMeshes, true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && !this.pendingMeshes.includes(o)) o = o.parent;
    return o ? this.pendingMeshes.indexOf(o) : null;
  }
  toScreen(x, y, h = H + 0.35) {
    const v = new THREE.Vector3(x, h, y).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, behind: v.z > 1 };
  }

  /* ---------- camera ---------- */
  getView() {
    const off = this.camera.position.clone().sub(this.controls.target);
    const s = new THREE.Spherical().setFromVector3(off);
    return { polar: s.phi, azimuth: s.theta, dist: s.radius, target: this.controls.target.clone() };
  }
  _applySpherical(polar, azimuth, dist, target) {
    const off = new THREE.Vector3().setFromSpherical(new THREE.Spherical(dist, polar, azimuth));
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(off);
    this.camera.lookAt(target);
  }
  setView(v, animate = true) {
    const from = this.getView();
    const base = this._base();
    const to = { polar: v.polar ?? base.polar, azimuth: v.azimuth ?? base.azimuth, dist: v.dist ?? base.dist, target: v.target ?? base.target };
    if (!animate) { this._applySpherical(to.polar, to.azimuth, to.dist, to.target); return; }
    this.camAnim = { from, to, t0: performance.now(), dur: 450 };
  }
  // Where the camera is headed (so quick taps on the view buttons add up)
  _base() { return this.camAnim ? { ...this.camAnim.to, target: this.camAnim.to.target.clone() } : this.getView(); }
  rotate(deg) { const v = this._base(); this.setView({ azimuth: v.azimuth + deg * Math.PI / 180 }); }
  zoom(f) { const v = this._base(); this.setView({ dist: clamp(v.dist * f, this.controls.minDistance, this.controls.maxDistance) }); }
  tilt() {
    const p = this._base().polar;
    const steps = [0.02, 0.62, 1.12];
    const next = steps.find(s => s > p + 0.05) ?? steps[0];
    this.setView({ polar: next });
  }
  // Slide over to some cells, keeping the current angle
  focus(cells) {
    if (!cells.length) return;
    const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
    this.setView({ target: new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...ys) + Math.max(...ys)) / 2), dist: clamp(this._base().dist, 8, 14) });
  }
  fit() {
    const b = this.bounds();
    const w = b.maxX - b.minX + 3, h = b.maxY - b.minY + 3;
    const aspect = this.camera.aspect;
    const fov = this.camera.fov * Math.PI / 180;
    const need = Math.max(h, w / aspect) / (2 * Math.tan(fov / 2)) * 1.25;
    this.setView({ target: new THREE.Vector3((b.minX + b.maxX) / 2, 0, (b.minY + b.maxY) / 2), dist: clamp(need + 2, 10, 60) });
  }
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function lerpAngle(a, b, t) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; }
function luma(hex) { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; }
