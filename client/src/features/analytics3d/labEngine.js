import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';

/**
 * TrackFit 3D Lab rendering engine.
 *
 * One renderer, one scene, three "views" (calories skyline, macro donut, weight ribbon) built from
 * plain data. Physically based materials lit by a room environment give real reflections; a soft
 * shadow floor and gentle auto-orbit make it feel like an object on a desk. Everything animates in
 * (bars grow, donut rises, ribbon draws) and the loop sleeps when the canvas is off screen.
 */

export const LAB_COLORS = Object.freeze({
  protein: '#818cf8',
  carbs: '#fbbf24',
  fat: '#fb7185',
  calories: '#34d399',
  over: '#f97316',
  weight: '#38bdf8',
  target: '#34d399',
  muted: '#64748b',
});

const MACRO_ORDER = [
  { key: 'protein', field: 'proteinG', label: 'Protein', kcalPerGram: 4 },
  { key: 'carbs', field: 'carbsG', label: 'Carbs', kcalPerGram: 4 },
  { key: 'fat', field: 'fatG', label: 'Fat', kcalPerGram: 9 },
];

const CAMERA_HOME = {
  calories: { pos: new THREE.Vector3(6.8, 5.2, 9.4), target: new THREE.Vector3(0, 1.3, 0) },
  macros: { pos: new THREE.Vector3(0.01, 6.6, 7.4), target: new THREE.Vector3(0, 0.4, 0) },
  weight: { pos: new THREE.Vector3(5.6, 4.4, 9.8), target: new THREE.Vector3(0, 1.5, 0) },
};

const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const easeOutBack = (t) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString();

function supportsWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function makeFloorTexture(isLight) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const center = size / 2;

  const glow = ctx.createRadialGradient(center, center, 0, center, center, center);
  if (isLight) {
    glow.addColorStop(0, 'rgba(255,255,255,0.95)');
    glow.addColorStop(0.6, 'rgba(226,232,240,0.55)');
    glow.addColorStop(1, 'rgba(226,232,240,0)');
  } else {
    glow.addColorStop(0, 'rgba(51,65,85,0.85)');
    glow.addColorStop(0.6, 'rgba(30,41,59,0.45)');
    glow.addColorStop(1, 'rgba(15,23,42,0)');
  }
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // Fine concentric rings and spokes, like a turntable.
  ctx.strokeStyle = isLight ? 'rgba(100,116,139,0.18)' : 'rgba(148,163,184,0.12)';
  ctx.lineWidth = 1;
  for (let r = 40; r < center; r += 40) {
    ctx.beginPath();
    ctx.arc(center, center, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(center + Math.cos(angle) * 40, center + Math.sin(angle) * 40);
    ctx.lineTo(center + Math.cos(angle) * (center - 8), center + Math.sin(angle) * (center - 8));
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function makeLabel(text, className) {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  const obj = new CSS2DObject(el);
  obj.center.set(0.5, 0.5);
  return obj;
}

function glassyMaterial(color, { emissive = 0, opacity = 1 } = {}) {
  const base = new THREE.Color(color);
  return new THREE.MeshPhysicalMaterial({
    color: base,
    metalness: 0.08,
    roughness: 0.28,
    clearcoat: 1,
    clearcoatRoughness: 0.18,
    sheen: 0.35,
    sheenColor: base.clone().lerp(new THREE.Color('#ffffff'), 0.5),
    emissive: base,
    emissiveIntensity: emissive,
    transparent: opacity < 1,
    opacity,
  });
}

function disposeTree(root) {
  root.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) {
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value && value.isTexture) value.dispose();
        }
        material.dispose();
      }
    }
    if (node.isCSS2DObject && node.element?.parentNode) {
      node.element.parentNode.removeChild(node.element);
    }
  });
}

/** Ring sector (donut slice) as an extruded, bevelled shape lying flat on the floor. */
function donutSliceGeometry(startAngle, endAngle, innerR, outerR, depth) {
  const shape = new THREE.Shape();
  const segments = Math.max(8, Math.ceil(((endAngle - startAngle) / (Math.PI * 2)) * 96));
  shape.moveTo(Math.cos(startAngle) * outerR, Math.sin(startAngle) * outerR);
  shape.absarc(0, 0, outerR, startAngle, endAngle, false);
  shape.lineTo(Math.cos(endAngle) * innerR, Math.sin(endAngle) * innerR);
  shape.absarc(0, 0, innerR, endAngle, startAngle, true);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 4,
    curveSegments: segments,
  });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export class LabEngine {
  constructor(container, { onSelect, onError } = {}) {
    this.container = container;
    this.onSelect = onSelect ?? (() => {});
    this.onError = onError ?? (() => {});
    this.animations = [];
    this.pickables = [];
    this.hovered = null;
    this.selected = null;
    this.view = null;
    this.viewGroup = null;
    this.running = false;
    this.visible = true;
    this.disposed = false;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.autoRotate = !this.reducedMotion;
    this.resumeRotateAt = 0;
    this.lastFrameAt = 0;
    this.cameraTween = null;

    if (!supportsWebGL()) {
      this.failed = true;
      queueMicrotask(() => this.onError(new Error('3D graphics (WebGL) are not available on this device.')));
      return;
    }

    try {
      this.#init();
    } catch (err) {
      this.failed = true;
      queueMicrotask(() => this.onError(err));
    }
  }

  #init() {
    const { container } = this;
    const width = Math.max(container.clientWidth, 280);
    const height = Math.max(container.clientHeight, 280);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const labelRenderer = new CSS2DRenderer();
    labelRenderer.setSize(width, height);
    Object.assign(labelRenderer.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    container.appendChild(labelRenderer.domElement);
    this.labelRenderer = labelRenderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = this.envTexture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    camera.position.copy(CAMERA_HOME.calories.pos);
    this.camera = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 6;
    controls.maxDistance = 26;
    controls.minPolarAngle = 0.15;
    controls.maxPolarAngle = Math.PI / 2.1;
    controls.rotateSpeed = 0.7;
    controls.autoRotateSpeed = 0.55;
    controls.target.copy(CAMERA_HOME.calories.target);
    controls.addEventListener('start', () => {
      this.cameraTween = null;
      this.userMoved = true;
      this.resumeRotateAt = Number.POSITIVE_INFINITY;
    });
    controls.addEventListener('end', () => {
      this.resumeRotateAt = performance.now() + 4000;
    });
    this.controls = controls;

    // Lighting: soft sky fill, a warm key that casts shadows, and a cool rim for edges.
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.55);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff7ed, 2.1);
    key.position.set(5, 9, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.radius = 6;
    key.shadow.bias = -0.0008;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x93c5fd, 0.9);
    rim.position.set(-6, 4, -7);
    scene.add(rim);

    // Floor: a turntable disc that fades to transparent, plus a shadow catcher.
    this.floorGroup = new THREE.Group();
    const floorGeometry = new THREE.CircleGeometry(9, 96);
    floorGeometry.rotateX(-Math.PI / 2);
    this.floorMaterial = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    const floor = new THREE.Mesh(floorGeometry, this.floorMaterial);
    floor.position.y = -0.002;
    this.floorGroup.add(floor);
    const shadowGeometry = new THREE.CircleGeometry(9, 96);
    shadowGeometry.rotateX(-Math.PI / 2);
    this.shadowMaterial = new THREE.ShadowMaterial({ opacity: 0.32 });
    const shadowCatcher = new THREE.Mesh(shadowGeometry, this.shadowMaterial);
    shadowCatcher.receiveShadow = true;
    this.floorGroup.add(shadowCatcher);
    scene.add(this.floorGroup);
    this.setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

    // Picking.
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.downAt = null;
    this.handlePointerMove = (event) => this.#onPointerMove(event);
    this.handlePointerDown = (event) => {
      this.downAt = { x: event.clientX, y: event.clientY };
    };
    this.handlePointerUp = (event) => this.#onPointerUp(event);
    this.handlePointerLeave = () => this.#setHovered(null);
    renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);

    this.handleContextLost = (event) => {
      event.preventDefault();
      this.stop();
      this.onError(new Error('The 3D view was paused by the device. Tap Retry to restart it.'));
    };
    renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.intersectionObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry?.isIntersecting ?? true;
      if (this.visible) this.start();
    });
    this.intersectionObserver.observe(container);
    this.handleVisibility = () => {
      if (document.visibilityState === 'visible') this.start();
    };
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.start();
  }

  setTheme(theme) {
    if (this.failed || !this.floorMaterial) return;
    this.isLight = theme === 'light';
    this.floorMaterial.map?.dispose();
    this.floorMaterial.map = makeFloorTexture(this.isLight);
    this.floorMaterial.needsUpdate = true;
    this.shadowMaterial.opacity = this.isLight ? 0.18 : 0.38;
    this.start();
  }

  setAutoRotate(enabled) {
    this.autoRotate = Boolean(enabled);
    this.resumeRotateAt = 0;
    this.start();
  }

  resetCamera() {
    if (!this.view) return;
    this.userMoved = false;
    this.#tweenCamera(CAMERA_HOME[this.view]);
    this.resumeRotateAt = performance.now() + 2500;
  }

  resize() {
    if (this.failed || this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    // Pull back a little on narrow (portrait) screens so the whole chart fits.
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.labelRenderer.setSize(width, height);
    // Re-frame for the new shape unless the user has turned the camera themselves.
    if (this.view && !this.userMoved && !this.cameraTween) this.#tweenCamera(CAMERA_HOME[this.view], true);
    this.start();
  }

  /** Builds (or rebuilds) a view from data, animating the old one out and the new one in. */
  show(view, data) {
    if (this.failed || this.disposed) return;
    const previous = this.viewGroup;
    const viewChanged = view !== this.view;
    this.view = view;
    this.pickables = [];
    this.#setHovered(null);
    this.selected = null;
    this.onSelect(null);

    if (previous) {
      // Labels disappear at once; meshes shrink away.
      previous.traverse((node) => {
        if (node.isCSS2DObject) node.element.style.opacity = '0';
      });
      const startScale = previous.scale.x;
      this.#animate({
        duration: this.reducedMotion ? 1 : 260,
        update: (t) => {
          const s = startScale * (1 - easeInOut(t) * 0.9);
          previous.scale.setScalar(Math.max(0.001, s));
          previous.position.y = -easeInOut(t) * 0.6;
        },
        done: () => {
          this.scene.remove(previous);
          disposeTree(previous);
        },
      });
    }

    const group = new THREE.Group();
    const delay = previous ? 200 : 0;
    if (view === 'calories') this.#buildCalories(group, data, delay);
    else if (view === 'macros') this.#buildMacros(group, data, delay);
    else this.#buildWeight(group, data, delay);
    this.scene.add(group);
    this.viewGroup = group;

    if (viewChanged) {
      this.userMoved = false;
      this.#tweenCamera(CAMERA_HOME[view], !previous);
    }
    this.start();
  }

  // ---------------------------------------------------------------------------------------------
  // Views

  #buildCalories(group, { days, target }, delay) {
    const count = days.length;
    const spacing = count > 10 ? 0.62 : 0.85;
    const barWidth = spacing * 0.66;
    const maxCal = Math.max(target || 0, ...days.map((d) => d.calories), 1);
    const heightScale = 3.6 / maxCal;
    const startX = -((count - 1) * spacing) / 2;

    days.forEach((day, index) => {
      const x = startX + index * spacing;
      const column = new THREE.Group();
      column.position.set(x, 0, 0);
      const totalHeight = Math.max(0.04, day.calories * heightScale);
      const macroKcal = MACRO_ORDER.map((m) => Math.max(0, Number(day[m.field]) || 0) * m.kcalPerGram);
      const macroSum = macroKcal.reduce((a, b) => a + b, 0);
      const isToday = index === count - 1;
      const isOver = target > 0 && day.calories > target * 1.1;

      const segments = [];
      if (day.calories <= 0) {
        segments.push({ color: LAB_COLORS.muted, height: 0.04, opacity: 0.45 });
      } else if (macroSum <= 0) {
        segments.push({ color: isOver ? LAB_COLORS.over : LAB_COLORS.calories, height: totalHeight });
      } else {
        MACRO_ORDER.forEach((m, i) => {
          const h = (macroKcal[i] / macroSum) * totalHeight;
          if (h > 0.005) segments.push({ color: LAB_COLORS[m.key], height: h });
        });
      }

      let y = 0;
      for (const segment of segments) {
        const geometry = new RoundedBoxGeometry(barWidth, Math.max(segment.height, 0.02), barWidth, 3, Math.min(0.06, segment.height / 2.2));
        const material = glassyMaterial(segment.color, { emissive: isToday ? 0.18 : 0.04, opacity: segment.opacity ?? 1 });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.position.y = y + segment.height / 2;
        y += segment.height;
        column.add(mesh);
      }

      const info = {
        title: `${day.weekday}, ${day.label}`,
        subtitle: isToday ? 'Today' : `${day.mealCount || 0} meals`,
        metrics: [
          { label: 'Calories', value: `${fmt(day.calories)} kcal`, tone: isOver ? 'rose' : 'emerald' },
          { label: 'Protein', value: `${fmt(day.proteinG)} g`, tone: 'indigo' },
          { label: 'Carbs', value: `${fmt(day.carbsG)} g`, tone: 'amber' },
          { label: 'Fat', value: `${fmt(day.fatG)} g`, tone: 'rose' },
          { label: 'Burned', value: `${fmt(day.activeCalories)} kcal`, tone: 'sky' },
          { label: 'vs target', value: target ? `${day.calories - target >= 0 ? '+' : ''}${fmt(day.calories - target)}` : '—', tone: 'slate' },
        ],
      };
      // Invisible, slightly larger hit box so thin bars are easy to tap.
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(spacing * 0.95, Math.max(totalHeight, 0.6), barWidth * 1.6),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.y = Math.max(totalHeight, 0.6) / 2;
      hit.userData = { info, highlight: column };
      column.add(hit);
      this.pickables.push(hit);

      const dayLabel = makeLabel(day.weekday.slice(0, 2), `lab-label lab-label--axis${isToday ? ' lab-label--today' : ''}`);
      dayLabel.position.set(0, -0.02, barWidth * 0.95);
      column.add(dayLabel);
      if (isToday || count <= 7) {
        const valueLabel = makeLabel(day.calories > 0 ? fmt(day.calories) : '–', 'lab-label lab-label--value');
        valueLabel.position.set(0, totalHeight + 0.28, 0);
        column.add(valueLabel);
        column.userData.valueLabel = valueLabel;
      }

      column.scale.y = 0.001;
      group.add(column);
      this.#animate({
        delay: delay + index * 55,
        duration: this.reducedMotion ? 1 : 900,
        update: (t) => {
          column.scale.y = Math.max(0.001, easeOutBack(t));
        },
      });
    });

    // Target: a translucent glass plane with a glowing edge line at the calorie goal.
    if (target > 0) {
      const width = count * spacing + 0.6;
      const targetY = target * heightScale;
      const plane = new THREE.Mesh(
        new THREE.BoxGeometry(width, 0.012, barWidth * 2.4),
        new THREE.MeshPhysicalMaterial({
          color: LAB_COLORS.target,
          transmission: 0.6,
          roughness: 0.15,
          thickness: 0.2,
          transparent: true,
          opacity: 0.32,
          emissive: new THREE.Color(LAB_COLORS.target),
          emissiveIntensity: 0.25,
          depthWrite: false,
        }),
      );
      plane.position.y = targetY;
      const edgeGeometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-width / 2, targetY, barWidth * 1.2),
        new THREE.Vector3(width / 2, targetY, barWidth * 1.2),
      ]);
      const edge = new THREE.Line(edgeGeometry, new THREE.LineBasicMaterial({ color: LAB_COLORS.target, transparent: true, opacity: 0.9 }));
      const targetLabel = makeLabel(`Goal ${fmt(target)}`, 'lab-label lab-label--goal');
      targetLabel.position.set(width / 2 + 0.15, targetY, 0);
      const targetGroup = new THREE.Group();
      targetGroup.add(plane, edge, targetLabel);
      targetGroup.scale.x = 0.001;
      group.add(targetGroup);
      this.#animate({
        delay: delay + 350,
        duration: this.reducedMotion ? 1 : 700,
        update: (t) => {
          targetGroup.scale.x = Math.max(0.001, easeOutCubic(t));
        },
      });
      this.pulse = { material: plane.material, base: 0.25 };
    } else {
      this.pulse = null;
    }
  }

  #buildMacros(group, { protein, carbs, fat, totalCalories, title }, delay) {
    const parts = [
      { ...MACRO_ORDER[0], grams: protein },
      { ...MACRO_ORDER[1], grams: carbs },
      { ...MACRO_ORDER[2], grams: fat },
    ].map((p) => ({ ...p, kcal: Math.max(0, Number(p.grams) || 0) * p.kcalPerGram }));
    const sum = parts.reduce((total, p) => total + p.kcal, 0);
    const inner = 1.35;
    const outer = 2.75;
    const gap = 0.045;

    if (sum <= 0) {
      const ring = new THREE.Mesh(donutSliceGeometry(0, Math.PI * 2 - 0.001, inner, outer, 0.18), glassyMaterial(LAB_COLORS.muted, { opacity: 0.5 }));
      ring.receiveShadow = true;
      group.add(ring);
    }

    let angle = Math.PI / 2;
    parts.forEach((part, index) => {
      if (part.kcal <= 0) return;
      const sweep = (part.kcal / sum) * Math.PI * 2;
      const start = angle + (sweep > gap * 3 ? gap : 0);
      const end = angle + sweep - (sweep > gap * 3 ? gap : 0);
      angle += sweep;
      const depth = 0.35 + (part.kcal / sum) * 0.9;
      const mesh = new THREE.Mesh(donutSliceGeometry(start, end, inner, outer, depth), glassyMaterial(LAB_COLORS[part.key], { emissive: 0.06 }));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const slice = new THREE.Group();
      slice.add(mesh);
      const mid = (start + end) / 2;
      slice.userData.direction = new THREE.Vector3(Math.cos(mid), 0, -Math.sin(mid));
      const pct = Math.round((part.kcal / sum) * 100);
      const label = makeLabel(`${pct}%`, 'lab-label lab-label--value');
      const labelR = (inner + outer) / 2;
      label.position.set(Math.cos(mid) * labelR, depth + 0.35, -Math.sin(mid) * labelR);
      slice.add(label);
      mesh.userData = {
        info: {
          title: part.label,
          subtitle: title,
          metrics: [
            { label: 'Grams', value: `${Math.round(part.grams * 10) / 10} g`, tone: part.key === 'protein' ? 'indigo' : part.key === 'carbs' ? 'amber' : 'rose' },
            { label: 'Calories', value: `${fmt(part.kcal)} kcal`, tone: 'slate' },
            { label: 'Share', value: `${pct}%`, tone: 'slate' },
          ],
        },
        highlight: slice,
        lift: true,
      };
      this.pickables.push(mesh);

      slice.position.y = -2;
      slice.scale.setScalar(0.6);
      group.add(slice);
      this.#animate({
        delay: delay + index * 140,
        duration: this.reducedMotion ? 1 : 1000,
        update: (t) => {
          const e = easeOutBack(t);
          slice.position.y = -2 + 2 * easeOutCubic(t);
          slice.scale.setScalar(0.6 + 0.4 * e);
        },
      });
    });

    // Centre readout floats over the hole.
    const center = makeLabel('', 'lab-label lab-label--center');
    center.element.innerHTML = `<strong>${fmt(totalCalories)}</strong><span>kcal</span>`;
    center.position.set(0, 0.9, 0);
    group.add(center);
    this.pulse = null;
    group.userData.spin = true;
  }

  #buildWeight(group, { points, targetMin, targetMax }, delay) {
    const valid = points.filter((p) => Number.isFinite(p.weightKg) && p.weightKg > 0);
    if (valid.length === 0) {
      const label = makeLabel('Log a few weigh-ins to see your weight ribbon', 'lab-label lab-label--empty');
      label.position.set(0, 1.4, 0);
      group.add(label);
      this.pulse = null;
      return;
    }

    const weights = valid.map((p) => p.weightKg);
    const lo = Math.min(...weights, Number.isFinite(targetMin) ? targetMin : Infinity) - 0.6;
    const hi = Math.max(...weights, Number.isFinite(targetMax) ? targetMax : -Infinity) + 0.6;
    const span = Math.max(hi - lo, 1);
    const width = 8.4;
    const height = 3.4;
    const toY = (kg) => 0.35 + ((kg - lo) / span) * height;
    const toX = (i) => (valid.length === 1 ? 0 : -width / 2 + (i / (valid.length - 1)) * width);

    // Target zone: a frosted slab across the chart.
    if (Number.isFinite(targetMin) && Number.isFinite(targetMax) && targetMax >= targetMin) {
      const slabHeight = Math.max(0.05, toY(targetMax) - toY(targetMin));
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.8, slabHeight, 1.4),
        new THREE.MeshPhysicalMaterial({
          color: LAB_COLORS.target,
          transmission: 0.7,
          roughness: 0.25,
          thickness: 0.4,
          transparent: true,
          opacity: 0.22,
          emissive: new THREE.Color(LAB_COLORS.target),
          emissiveIntensity: 0.18,
          depthWrite: false,
        }),
      );
      slab.position.set(0, toY(targetMin) + slabHeight / 2, 0);
      const zoneLabel = makeLabel(`Target ${targetMin}–${targetMax} kg`, 'lab-label lab-label--goal');
      zoneLabel.position.set(width / 2 + 0.5, toY(targetMax) + 0.15, 0);
      group.add(slab, zoneLabel);
      this.pulse = { material: slab.material, base: 0.18 };
    } else {
      this.pulse = null;
    }

    const curvePoints = valid.map((p, i) => new THREE.Vector3(toX(i), toY(p.weightKg), 0));
    if (curvePoints.length === 1) curvePoints.push(curvePoints[0].clone().add(new THREE.Vector3(0.01, 0, 0)));
    const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'centripetal');
    const tubularSegments = Math.max(64, valid.length * 16);
    const tubeGeometry = new THREE.TubeGeometry(curve, tubularSegments, 0.07, 16, false);
    const tube = new THREE.Mesh(tubeGeometry, glassyMaterial(LAB_COLORS.weight, { emissive: 0.35 }));
    tube.castShadow = true;
    group.add(tube);
    const indexCount = tubeGeometry.index.count;
    tubeGeometry.setDrawRange(0, 0);

    // A soft "ribbon" curtain under the line, fading to the floor.
    const curtainPositions = [];
    const curtainAlpha = [];
    const samples = curve.getPoints(tubularSegments);
    for (const point of samples) {
      curtainPositions.push(point.x, point.y, 0, point.x, 0, 0);
      curtainAlpha.push(0.35, 0);
    }
    const curtainIndex = [];
    for (let i = 0; i < samples.length - 1; i += 1) {
      const a = i * 2;
      curtainIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const curtainGeometry = new THREE.BufferGeometry();
    curtainGeometry.setAttribute('position', new THREE.Float32BufferAttribute(curtainPositions, 3));
    curtainGeometry.setAttribute('alpha', new THREE.Float32BufferAttribute(curtainAlpha, 1));
    curtainGeometry.setIndex(curtainIndex);
    const curtainMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(LAB_COLORS.weight) }, uReveal: { value: 0 }, uMinX: { value: -width / 2 }, uWidth: { value: width } },
      vertexShader: `
        attribute float alpha;
        varying float vAlpha;
        varying float vX;
        void main() {
          vAlpha = alpha;
          vX = position.x;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uReveal;
        uniform float uMinX;
        uniform float uWidth;
        varying float vAlpha;
        varying float vX;
        void main() {
          float shown = step((vX - uMinX) / max(uWidth, 0.0001), uReveal);
          gl_FragColor = vec4(uColor, vAlpha * shown);
        }`,
    });
    group.add(new THREE.Mesh(curtainGeometry, curtainMaterial));

    // Points: glossy beads with drop lines, latest one larger and glowing.
    valid.forEach((point, i) => {
      const isLatest = i === valid.length - 1;
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(isLatest ? 0.17 : 0.1, 24, 16),
        glassyMaterial(isLatest ? '#ffffff' : LAB_COLORS.weight, { emissive: isLatest ? 0.15 : 0.5 }),
      );
      bead.position.copy(new THREE.Vector3(toX(i), toY(point.weightKg), 0));
      bead.castShadow = true;
      bead.scale.setScalar(0.001);
      const dropGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(bead.position.x, 0, 0), bead.position.clone()]);
      const drop = new THREE.Line(dropGeometry, new THREE.LineDashedMaterial({ color: LAB_COLORS.weight, dashSize: 0.08, gapSize: 0.06, transparent: true, opacity: 0.35 }));
      drop.computeLineDistances();
      group.add(drop, bead);
      bead.userData = {
        info: {
          title: `${point.weightKg.toFixed(1)} kg`,
          subtitle: point.label,
          metrics: [
            { label: 'Change', value: i > 0 ? `${(point.weightKg - valid[i - 1].weightKg >= 0 ? '+' : '')}${(point.weightKg - valid[i - 1].weightKg).toFixed(1)} kg` : 'First', tone: i > 0 && point.weightKg <= valid[i - 1].weightKg ? 'emerald' : 'amber' },
            { label: 'From start', value: `${(point.weightKg - valid[0].weightKg >= 0 ? '+' : '')}${(point.weightKg - valid[0].weightKg).toFixed(1)} kg`, tone: 'slate' },
            { label: 'To target', value: Number.isFinite(targetMax) ? (point.weightKg > targetMax ? `${(point.weightKg - targetMax).toFixed(1)} kg` : 'In zone') : '—', tone: 'sky' },
          ],
        },
        highlight: bead,
      };
      this.pickables.push(bead);
      if (isLatest) {
        const latestLabel = makeLabel(`${point.weightKg.toFixed(1)} kg`, 'lab-label lab-label--value');
        latestLabel.position.set(bead.position.x, bead.position.y + 0.45, 0);
        latestLabel.element.style.opacity = '0';
        group.add(latestLabel);
        this.#animate({ delay: delay + 1300, duration: 300, update: (t) => { latestLabel.element.style.opacity = String(t); } });
      }
      const revealAt = valid.length === 1 ? 0 : i / (valid.length - 1);
      this.#animate({
        delay: delay + 150 + revealAt * 1100,
        duration: this.reducedMotion ? 1 : 420,
        update: (t) => bead.scale.setScalar(Math.max(0.001, easeOutBack(t))),
      });
    });

    // First and last date along the floor.
    const first = makeLabel(valid[0].label, 'lab-label lab-label--axis');
    first.position.set(toX(0), -0.02, 0.7);
    const last = makeLabel(valid.at(-1).label, 'lab-label lab-label--axis lab-label--today');
    last.position.set(toX(valid.length - 1), -0.02, 0.7);
    group.add(first, last);

    this.#animate({
      delay: delay + 100,
      duration: this.reducedMotion ? 1 : 1300,
      update: (t) => {
        const e = easeInOut(t);
        tubeGeometry.setDrawRange(0, Math.floor((indexCount * e) / 3) * 3);
        curtainMaterial.uniforms.uReveal.value = e;
      },
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Interaction

  #pick(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    return hits[0]?.object ?? null;
  }

  #onPointerMove(event) {
    if (event.pointerType === 'touch') return;
    const object = this.#pick(event);
    this.#setHovered(object);
    this.renderer.domElement.style.cursor = object ? 'pointer' : 'grab';
    this.start();
  }

  #onPointerUp(event) {
    if (!this.downAt) return;
    const moved = Math.hypot(event.clientX - this.downAt.x, event.clientY - this.downAt.y);
    this.downAt = null;
    if (moved > 6) return;
    const object = this.#pick(event);
    this.selected = object;
    this.onSelect(object?.userData.info ?? null);
    this.#setHovered(object);
    this.start();
  }

  #setHovered(object) {
    if (this.hovered === object) return;
    this.hovered = object;
    for (const pickable of this.pickables) {
      const target = pickable.userData.highlight;
      if (!target) continue;
      const active = pickable === object || pickable === this.selected;
      target.userData.hoverTarget = active ? 1 : 0;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Animation + loop

  #animate({ delay = 0, duration, update, done }) {
    this.animations.push({ start: performance.now() + delay, duration: Math.max(1, duration), update, done });
  }

  /** Home camera position, pulled back on tall/narrow screens so the whole chart stays in frame. */
  #framedHome(home) {
    const aspect = this.camera.aspect || 1;
    const factor = aspect < 1.25 ? Math.min(1.75, 1.25 / aspect) : 1;
    const pos = home.target.clone().add(home.pos.clone().sub(home.target).multiplyScalar(factor));
    return { pos, target: home.target.clone() };
  }

  #tweenCamera(home, instant = false) {
    if (!home) return;
    const framed = this.#framedHome(home);
    if (instant || this.reducedMotion) {
      this.camera.position.copy(framed.pos);
      this.controls.target.copy(framed.target);
      this.cameraTween = null;
      return;
    }
    this.cameraTween = {
      start: performance.now(),
      duration: 900,
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: framed.pos,
      toTarget: framed.target,
    };
  }

  start() {
    if (this.failed || this.disposed || this.running) return;
    if (!this.visible || document.visibilityState === 'hidden') return;
    this.running = true;
    this.lastFrameAt = performance.now();
    this.renderer.setAnimationLoop(() => this.#tick());
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.renderer?.setAnimationLoop(null);
  }

  #tick() {
    if (!this.visible || document.visibilityState === 'hidden') {
      this.stop();
      return;
    }
    const now = performance.now();
    const delta = Math.min((now - this.lastFrameAt) / 1000, 0.05);
    this.lastFrameAt = now;

    // Tweens.
    const pending = [];
    for (const anim of this.animations) {
      if (now < anim.start) {
        anim.update(0);
        pending.push(anim);
        continue;
      }
      const t = clamp01((now - anim.start) / anim.duration);
      anim.update(t);
      if (t < 1) pending.push(anim);
      else anim.done?.();
    }
    this.animations = pending;

    if (this.cameraTween) {
      const tw = this.cameraTween;
      const t = easeInOut(clamp01((now - tw.start) / tw.duration));
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, t);
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, t);
      if (t >= 1) this.cameraTween = null;
    }

    // Hover lift / glow, eased every frame.
    let settling = false;
    for (const pickable of this.pickables) {
      const target = pickable.userData.highlight;
      if (!target) continue;
      const goal = target.userData.hoverTarget ?? 0;
      const current = target.userData.hover ?? 0;
      const next = current + (goal - current) * Math.min(1, delta * 12);
      const changed = Math.abs(next - current) > 0.001;
      if (changed) settling = true;
      target.userData.hover = next;
      // Leave untouched objects alone so intro animations (which also scale) can play.
      if (!changed && next < 0.001 && current < 0.001) continue;
      if (pickable.userData.lift && target.userData.direction) {
        target.position.x = target.userData.direction.x * next * 0.35;
        target.position.z = target.userData.direction.z * next * 0.35;
      } else if (target.isMesh) {
        target.scale.setScalar(1 + next * 0.5);
      } else {
        target.position.y = next * 0.12;
      }
    }

    if (this.pulse) {
      this.pulse.material.emissiveIntensity = this.pulse.base + Math.sin(now / 600) * 0.08;
    }
    if (this.viewGroup?.userData.spin && !this.reducedMotion) {
      this.viewGroup.rotation.y += delta * 0.04;
    }

    const rotating = this.autoRotate && now > this.resumeRotateAt && !this.cameraTween;
    this.controls.autoRotate = rotating;
    this.controls.update(delta);
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);

    // Sleep when nothing moves: saves battery on phones.
    const busy = this.animations.length > 0 || this.cameraTween || rotating || settling || this.pulse || this.viewGroup?.userData.spin;
    if (!busy) {
      this.idleFrames = (this.idleFrames ?? 0) + 1;
      if (this.idleFrames > 30) this.stop();
    } else {
      this.idleFrames = 0;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    if (this.failed) return;
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    document.removeEventListener('visibilitychange', this.handleVisibility);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointermove', this.handlePointerMove);
    canvas.removeEventListener('pointerdown', this.handlePointerDown);
    canvas.removeEventListener('pointerup', this.handlePointerUp);
    canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.controls.dispose();
    disposeTree(this.scene);
    this.envTexture?.dispose();
    this.renderer.dispose();
    canvas.remove();
    this.labelRenderer.domElement.remove();
  }
}
