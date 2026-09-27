import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from './environment.js';
import { AudioEngine } from './audio.js';
import { Profile, randomName } from './profile.js';
import { Api } from './api.js';
import { Game } from './game.js';

const params = new URLSearchParams(location.search);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(0.35);
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.01, 200);
camera.position.set(0, 1.62, 1.45);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.3, -0.8);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 0.35;
controls.maxDistance = 4;
controls.rotateSpeed = 0.6;

function fitDesktopCamera() {
  const aspect = window.innerWidth / window.innerHeight;
  camera.aspect = aspect;
  // Keep the side panels in view on narrow screens by widening the field of view.
  camera.fov = aspect < 1.2 ? 75 : 55;
  camera.updateProjectionMatrix();
}
fitDesktopCamera();

const env = new Environment(scene, renderer);
const audio = new AudioEngine();
const profile = new Profile();
const api = new Api(profile);
const game = new Game({ renderer, scene, camera, controls, audio, profile, api, env });
window.lumen = game; // handy in the console

// ------------------------------------------------------------------ overlay

const $ = (id) => document.getElementById(id);
const overlay = $('overlay');
const nameInput = $('name');
const status = $('xr-status');
const vrBtn = $('enter-vr');
const arBtn = $('enter-ar');
const reopen = $('show-overlay');

nameInput.value = profile.name;
nameInput.addEventListener('input', () => {
  profile.setName(nameInput.value);
  game.screens.menu.invalidate();
});
nameInput.addEventListener('blur', () => { nameInput.value = profile.name; });
$('reroll').addEventListener('click', () => {
  profile.setName(randomName());
  nameInput.value = profile.name;
  game.screens.menu.invalidate();
});

function hideOverlay(desktop) {
  document.activeElement?.blur(); // so Space/Enter steer the game instead of re-clicking buttons
  overlay.classList.add('hidden');
  $('desktop-hint').hidden = !desktop;
  reopen.hidden = !desktop;
}
function showOverlay() {
  overlay.classList.remove('hidden');
  $('desktop-hint').hidden = true;
  reopen.hidden = true;
}
reopen.addEventListener('click', showOverlay);

$('play-desktop').addEventListener('click', () => {
  audio.start();
  hideOverlay(true);
});

// Session state shared with the in-headset menu (enter / switch VR⇄AR / exit / edit name).
//
// A browser cannot start a new immersive session from inside another one (the second request
// lacks a user gesture), so VR⇄AR switching happens *within* one session: when the device
// supports AR we always open an 'immersive-ar' session and "VR" simply draws the opaque space
// backdrop over the passthrough. Devices without AR get a plain 'immersive-vr' session.
const xr = { support: { vr: false, ar: false }, session: null, sessionType: null, editNameAfter: false };

function focusName() {
  showOverlay();
  nameInput.focus();
  nameInput.select();
}

game.shell = {
  support: xr.support,
  enter: (mode) => startXR(mode),
  exit: () => xr.session?.end(),
  /** True when the current session can flip between passthrough and full VR instantly. */
  get canSwitch() { return xr.sessionType === 'immersive-ar'; },
  switchMode: () => {
    if (!game.shell.canSwitch) return;
    game.setViewMode(game.xrMode === 'immersive-ar' ? 'immersive-vr' : 'immersive-ar');
  },
  /** Names are typed on the page: leave the headset view and focus the name field. */
  editName: () => {
    if (xr.session) {
      xr.editNameAfter = true;
      xr.session.end();
    } else focusName();
  },
};

async function detectXR() {
  if (!('xr' in navigator)) {
    status.textContent = window.isSecureContext
      ? 'No WebXR here — open this page in the Meta Quest Browser, or play in the browser.'
      : 'WebXR needs HTTPS. Use the https:// address (accept the certificate) on your headset.';
    return;
  }
  const [vr, ar] = await Promise.all([
    navigator.xr.isSessionSupported('immersive-vr').catch(() => false),
    navigator.xr.isSessionSupported('immersive-ar').catch(() => false),
  ]);
  xr.support.vr = vr;
  xr.support.ar = ar;
  vrBtn.disabled = !(vr || ar);
  arBtn.disabled = !ar;
  status.textContent = vr || ar
    ? `Headset ready${ar ? ' · passthrough AR available' : ''}.`
    : 'No headset detected — play in the browser, or open this page on a Quest.';
  game.screens.menu.invalidate();
  game.screens.pause.invalidate();
}
detectXR();

async function startXR(mode) {
  if (xr.session) return;
  audio.start();
  const sessionType = xr.support.ar ? 'immersive-ar' : 'immersive-vr';
  try {
    const session = await navigator.xr.requestSession(sessionType, {
      optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
    });
    await renderer.xr.setSession(session);
    xr.session = session;
    xr.sessionType = sessionType;
    hideOverlay(false);
    game.onSessionStart(sessionType === 'immersive-ar' ? mode : 'immersive-vr');
    // The headset's own "reset view" (hold the Meta button) re-bases the reference space;
    // bring the cube and menus back in front of the player when it happens.
    renderer.xr.getReferenceSpace()?.addEventListener('reset', () => game.onViewReset());
    session.addEventListener('end', () => {
      xr.session = null;
      xr.sessionType = null;
      game.onSessionEnd();
      fitDesktopCamera();
      showOverlay();
      if (xr.editNameAfter) {
        xr.editNameAfter = false;
        focusName();
      }
    });
  } catch (err) {
    console.error(err);
    showOverlay();
    status.textContent = `Could not start ${mode === 'immersive-ar' ? 'AR' : 'VR'}: ${err.message}`;
  }
}
vrBtn.addEventListener('click', () => startXR('immersive-vr'));
arBtn.addEventListener('click', () => startXR('immersive-ar'));

window.addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  renderer.setSize(window.innerWidth, window.innerHeight);
  fitDesktopCamera();
});

// Deep links: ?level=12 selects a level, &play=1 starts it, &demo=1 lets the light solve it.
const deepLevel = Number(params.get('level'));
if (deepLevel >= 1) game.selectLevel(Math.floor(deepLevel));
if (params.has('play') || params.has('demo')) {
  hideOverlay(true);
  game.play(game.selectedLevel);
  if (params.has('demo')) game.demo = true;
}

// ------------------------------------------------------------------ loop

const timer = new THREE.Timer();
renderer.setAnimationLoop((time) => {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 1 / 20);
  game.update(dt, timer.getElapsed());
  renderer.render(scene, camera);
});
