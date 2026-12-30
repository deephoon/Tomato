import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPixelatedPass } from 'three/examples/jsm/postprocessing/RenderPixelatedPass.js';
import gsap from 'gsap';

// Core
let scene, camera, renderer, composer, pixelPass;
let isReady = false;

// Layers
let monolithPivot, monolithCore, monolithWire, monolithSignal;

// State
let currentMode = 'home';
// 도형이 다 사라진 뒤에는 그리기를 멈춰 배터리를 아낌
let isVisible = true;
const SPIN = 0.0015;
// 움직임 줄이기를 켠 사람에게는 도형을 돌리지 않음
const still = window.matchMedia('(prefers-reduced-motion: reduce)');

export function init3DScene() {
  const container = document.getElementById('canvas-container');
  if (!container) { console.warn('No canvas-container'); return; }

  try {
    scene = new THREE.Scene();
    scene.background = null;

    camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, 0, 8);

    // 'low-power' keeps laptops on the integrated GPU. This ambient scene is
    // trivial to render, so forcing the discrete GPU only burned battery.
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power', alpha: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(1);
    container.appendChild(renderer.domElement);

    // Post-processing
    composer = new EffectComposer(renderer);
    pixelPass = new RenderPixelatedPass(6, scene, camera);
    pixelPass.normalEdgeStrength = 1.5;
    pixelPass.depthEdgeStrength = 0.5;
    composer.addPass(pixelPass);

    buildMonolith();

    // Very dim ambient
    scene.add(new THREE.AmbientLight(0xffffff, 0.1));

    window.addEventListener('resize', handleResize);
    window.addEventListener('mousemove', onMouseMove);
    // 처음에는 보이지 않는 곳에서 서서히 나타남
    monolithCore.material.opacity = 0;
    const { x, scale } = place();
    monolithPivot.position.x = x;
    monolithPivot.scale.setScalar(scale);

    renderer.getContext().canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      console.warn("WebGL Context Lost. Awaiting restore...");
    }, false);

    renderer.getContext().canvas.addEventListener('webglcontextrestored', () => {
      console.log("WebGL Context Restored.");
    }, false);

    isReady = true;
    animate();
  } catch (err) {
    console.error('3D Init failed:', err);
  }
}

// ==========================================
// Pixel Monolith (Icosahedron Wireframe)
// ==========================================
// 화소 처리 단계가 색을 그대로 내보내므로 #FB3640의 값을 바로 넣음
const RED = new THREE.Color(0.984, 0.212, 0.251);

function buildMonolith() {
  monolithPivot = new THREE.Group();
  scene.add(monolithPivot);

  const geo = new THREE.IcosahedronGeometry(2.2, 1);

  // Dark solid core
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true });
  monolithCore = new THREE.Mesh(geo, coreMat);
  monolithPivot.add(monolithCore);

  // Wireframe cage
  const wireGeo = new THREE.WireframeGeometry(geo);
  const wireMat = new THREE.LineBasicMaterial({
    color: RED,
    transparent: true,
    opacity: 0
  });
  monolithWire = new THREE.LineSegments(wireGeo, wireMat);
  monolithPivot.add(monolithWire);

  // Inner red signal
  const sigGeo = new THREE.IcosahedronGeometry(2.0, 0);
  const sigMat = new THREE.MeshBasicMaterial({
    color: RED,
    wireframe: true,
    transparent: true,
    opacity: 0
  });
  monolithSignal = new THREE.Mesh(sigGeo, sigMat);
  monolithPivot.add(monolithSignal);
}

// ==========================================
// ANIMATION LOOP
// ==========================================
let lastRenderTime = 0;
const FPS = 30; // The scene drifts slowly; 30fps is indistinguishable from 60+ but halves GPU cost.

function animate(currentTime) {
  requestAnimationFrame(animate);

  // Never burn the GPU while the tab is hidden or the shape is gone.
  if (document.hidden || !isVisible) return;

  if (currentTime) {
    const frameTime = 1000 / FPS;
    const elapsed = currentTime - lastRenderTime;
    if (elapsed < frameTime) return;
    lastRenderTime = currentTime - (elapsed % frameTime);
  }

  if (!still.matches) {
    monolithPivot.rotation.y += SPIN;
    monolithPivot.rotation.z += SPIN * 0.5;
  }

  composer.render();
}

let resizeTimeout;
function handleResize() {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    set3DMode(currentMode);
  }, 200);
}

// mousemove fires dozens of times per second; without throttling we spawned a
// fresh 2s GSAP tween on every event, churning allocations and jank. Throttle to
// ~10Hz — the 2s ease makes the lower sample rate imperceptible.
let lastMouseTween = 0;
function onMouseMove(e) {
  if (currentMode !== 'home' || still.matches) return;
  const now = performance.now();
  if (now - lastMouseTween < 100) return;
  lastMouseTween = now;
  const x = (e.clientX / window.innerWidth) * 2 - 1;
  const y = -(e.clientY / window.innerHeight) * 2 + 1;
  gsap.to(camera.position, { x: x * 0.5, y: y * 0.5, duration: 2, ease: 'power2.out' });
}

// ==========================================
// 화면에 맞춰 나타나고 사라짐
// ==========================================
// 오늘 화면의 글(왼쪽 640px)과 화면 오른쪽 끝 사이, 빈자리의 가운데
function place() {
  const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z * camera.aspect;
  const column = Math.min(1120, window.innerWidth - 80);
  const textEnd = ((640 - column / 2) / (window.innerWidth / 2)) * half;
  return { x: (textEnd + half) / 2, scale: Math.min(1.1, ((half - textEnd) / 2 / 2.2) * 0.72) };
}

// 오늘 화면에만 도형을 둠. 집중을 시작하면 가운데로 모이며 사라지고 시계의 오각형이 그 자리를 이어받음
export function set3DMode(mode) {
  currentMode = mode;
  if (!isReady) return; // Protect against calls before init
  const on = mode === 'home';
  const starting = mode === 'focus';
  const duration = still.matches ? 0 : on ? 1.6 : 0.9;
  const { x, scale } = place();
  isVisible = true;
  gsap.to(monolithPivot.position, { x: starting ? 0 : x, y: 0.2, duration, ease: 'power2.out' });
  const size = starting ? scale * 1.5 : scale;
  gsap.to(monolithPivot.scale, { x: size, y: size, z: size, duration });
  gsap.to(monolithCore.material, { opacity: on ? 1 : 0, duration });
  gsap.to(monolithSignal.material, { opacity: on ? 0.18 : 0, duration });
  gsap.to(monolithWire.material, {
    opacity: on ? 0.75 : 0,
    duration,
    // 마지막 한 장까지 그린 뒤 멈춤
    onComplete: () => { composer.render(); isVisible = currentMode === 'home'; }
  });
}
