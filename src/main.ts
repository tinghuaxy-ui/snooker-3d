import './style.css';
import * as THREE from 'three';
import {
  BALL_RADIUS,
  BAULK_X,
  BallConfig,
  BallType,
  COLOR_BALL_ORDER,
  createInitialBallConfigs,
  D_RADIUS,
  HALF_L,
  HALF_W,
  MAX_SHOT_SPEED,
  POCKETS,
  TABLE_LENGTH,
  TABLE_WIDTH,
} from './constants';
import { PhysicsWorld, SimBall } from './physics';
import { SnookerRules, TurnOutcome } from './rules';
import { sound } from './audio';

interface BallEntity {
  config: BallConfig;
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  sim: SimBall;
  pocketed: boolean;
}

interface PendingShot {
  dir: THREE.Vector3;
  power: number;
  spinX: number;
  spinY: number;
}

class SnookerGame {
  private container = document.getElementById('canvas-container')!;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;

  private physics = new PhysicsWorld();
  private rules = new SnookerRules();
  private balls: BallEntity[] = [];
  private cueBall!: BallEntity;

  private cueStick!: THREE.Group;
  private lampGroup!: THREE.Group;
  private aimLine!: THREE.Line;
  private targetLine!: THREE.Line;
  private cueDeflectLine!: THREE.Line;
  private ghostBall!: THREE.Mesh;
  private impactRing!: THREE.Mesh;
  private impactRingTimer = 0;

  private aimAngle = 0;
  private camPitch = 0.34;
  private camDistance = 11.5;
  private cameraShake = 0;
  private isTopView = false;
  private isDraggingView = false;
  private isShiftDown = false;
  private keysHeld = new Set<string>();
  private lastMouseX = 0;
  private lastMouseY = 0;

  private isChargingSpace = false;
  private isDraggingPull = false;
  private pullStartY = 0;
  private isDraggingPowerBar = false;
  private chargePower = 0;
  private spinX = 0;
  private spinY = 0;
  private shotDelayTimer = 0;

  private pendingShot: PendingShot | null = null;
  private shootAnimTime = 0;
  private shootStartPullback = 0;
  private shootImpacted = false;

  private raycaster = new THREE.Raycaster();
  private mouseNDC = new THREE.Vector2();
  private tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_RADIUS);

  private elScoreP1 = document.getElementById('score-p1')!;
  private elScoreP2 = document.getElementById('score-p2')!;
  private elPlayer = document.getElementById('current-player')!;
  private elBreak = document.getElementById('current-break')!;
  private elTarget = document.getElementById('target-ball')!;
  private elToast = document.getElementById('toast-msg')!;
  private elTurnLog = document.getElementById('turn-log')!;
  private elPowerPct = document.getElementById('power-pct')!;
  private elPowerSpeed = document.getElementById('power-speed')!;
  private elPowerFill = document.getElementById('power-fill')!;
  private elPowerBar = document.querySelector('.power-bar') as HTMLElement;
  private elPullTrack = document.getElementById('cue-pull-track')!;
  private elPullFill = document.getElementById('cue-pull-fill')!;
  private elPullHandle = document.getElementById('cue-pull-handle')!;
  private elPullPct = document.getElementById('pull-pct-label')!;
  private elSpinPad = document.getElementById('spin-pad')!;
  private elSpinDot = document.getElementById('spin-dot')!;
  private elSpinX = document.getElementById('spin-x-pct')!;
  private elSpinY = document.getElementById('spin-y-pct')!;

  private lastTime = performance.now();
  private toastTimeout: number | undefined;

  constructor() {
    this.scene.background = new THREE.Color(0x110b08);

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 220);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.container.appendChild(this.renderer.domElement);

    this.physics.setOnFirstHit((type) => {
      if (this.rules.state === 'ROLLING' || this.rules.state === 'SHOOTING') {
        this.rules.recordFirstHit(type);
      }
    });

    this.setupEnvironmentAndLights();
    this.buildTableVisuals();
    this.buildCueAndAimHelpers();
    this.spawnAllBalls();
    this.bindEvents();
    this.updateHUD();

    this.animate();
  }

  private setupEnvironmentAndLights() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x1a120e);

    const panelMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xfff6e5).multiplyScalar(2.6),
    });
    for (const lx of [-9, 0, 9]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 3.0), panelMat);
      panel.position.set(lx, 12, 0);
      panel.rotation.x = Math.PI / 2;
      envScene.add(panel);
    }

    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xfff6ea, 0x2b1a14, 0.92));

    this.lampGroup = new THREE.Group();
    const shadeOuterMat = new THREE.MeshStandardMaterial({
      color: 0x104220,
      roughness: 0.35,
      metalness: 0.25,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      roughness: 0.25,
      metalness: 0.85,
    });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff8e1 });

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 22, 12), brassMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 12.2, 0);
    this.lampGroup.add(bar);

    [-8.5, 8.5].forEach((lx) => {
      const shade = new THREE.Mesh(
        new THREE.ConeGeometry(2.0, 1.2, 24, 1, true),
        shadeOuterMat
      );
      shade.position.set(lx, 11.4, 0);
      this.lampGroup.add(shade);

      const rim = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.05, 10, 28), brassMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(lx, 10.8, 0);
      this.lampGroup.add(rim);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 16), bulbMat);
      bulb.position.set(lx, 11.0, 0);
      this.lampGroup.add(bulb);

      const spot = new THREE.SpotLight(0xfff3dc, 125, 48, Math.PI / 2.4, 0.65, 1.5);
      spot.position.set(lx, 11.2, 0);
      spot.target.position.set(lx * 0.7, 0, 0);
      spot.castShadow = true;
      spot.shadow.mapSize.set(1024, 1024);
      spot.shadow.bias = -0.0004;
      this.scene.add(spot);
      this.scene.add(spot.target);
    });
    this.scene.add(this.lampGroup);

    const mainLight = new THREE.DirectionalLight(0xfff8ed, 1.45);
    mainLight.position.set(3, 24, 6);
    mainLight.castShadow = true;
    mainLight.shadow.mapSize.set(2048, 2048);
    mainLight.shadow.camera.near = 5;
    mainLight.shadow.camera.far = 48;
    mainLight.shadow.camera.left = -22;
    mainLight.shadow.camera.right = 22;
    mainLight.shadow.camera.top = 14;
    mainLight.shadow.camera.bottom = -14;
    mainLight.shadow.bias = -0.0003;
    this.scene.add(mainLight);
  }

  private createClothTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createRadialGradient(
      canvas.width / 2,
      canvas.height / 2,
      140,
      canvas.width / 2,
      canvas.height / 2,
      canvas.width * 0.62
    );
    grad.addColorStop(0, '#297a36');
    grad.addColorStop(1, '#1a5624');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < 45000; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.025)';
      ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2, 1);
    }

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 22;
    ctx.strokeRect(0, 0, canvas.width, canvas.height);

    const toPxX = (x: number) => ((x + HALF_L) / TABLE_LENGTH) * canvas.width;
    const toPxZ = (z: number) => ((z + HALF_W) / TABLE_WIDTH) * canvas.height;
    const scaleR = (r: number) => (r / TABLE_LENGTH) * canvas.width;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.lineWidth = 3;

    const bx = toPxX(BAULK_X);
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx, canvas.height);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(bx, toPxZ(0), scaleR(D_RADIUS), Math.PI / 2, (Math.PI * 3) / 2);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createWoodTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#5c1a11';
    ctx.fillRect(0, 0, 512, 512);

    for (let y = 0; y < 512; y += 2) {
      const shade = Math.sin(y * 0.08) * 14 + (Math.random() - 0.5) * 10;
      ctx.fillStyle = `rgb(${92 + shade}, ${26 + shade * 0.35}, ${17 + shade * 0.25})`;
      ctx.fillRect(0, y, 512, 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    return tex;
  }

  private createCueBallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#f5f4ea';
    ctx.fillRect(0, 0, 512, 256);

    ctx.fillStyle = '#c62828';
    const spots = [
      [64, 128],
      [192, 128],
      [320, 128],
      [448, 128],
      [256, 36],
      [256, 220],
    ];
    for (const [sx, sy] of spots) {
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createContactShadowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    g.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(canvas);
  }

  private buildTableVisuals() {
    const clothGeo = new THREE.PlaneGeometry(TABLE_LENGTH, TABLE_WIDTH);
    const clothMat = new THREE.MeshStandardMaterial({
      map: this.createClothTexture(),
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.12,
    });
    const clothMesh = new THREE.Mesh(clothGeo, clothMat);
    clothMesh.rotation.x = -Math.PI / 2;
    clothMesh.receiveShadow = true;
    this.scene.add(clothMesh);

    const woodMat = new THREE.MeshPhysicalMaterial({
      map: this.createWoodTexture(),
      roughness: 0.22,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      envMapIntensity: 0.8,
    });
    const cushionMat = new THREE.MeshStandardMaterial({
      color: 0x1d6129,
      roughness: 0.9,
      envMapIntensity: 0.12,
    });

    const frameMesh = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_LENGTH + 3.2, 1.4, TABLE_WIDTH + 3.2),
      woodMat
    );
    frameMesh.position.set(0, -0.72, 0);
    frameMesh.receiveShadow = true;
    this.scene.add(frameMesh);

    const railH = 1.05;
    const railW = 1.4;
    const addRail = (x: number, z: number, sx: number, sz: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, railH, sz), woodMat);
      m.position.set(x, 0.32, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
    };
    addRail(0, -HALF_W - railW / 2 - 0.15, TABLE_LENGTH + railW * 2 + 0.3, railW);
    addRail(0, HALF_W + railW / 2 + 0.15, TABLE_LENGTH + railW * 2 + 0.3, railW);
    addRail(-HALF_L - railW / 2 - 0.15, 0, railW, TABLE_WIDTH);
    addRail(HALF_L + railW / 2 + 0.15, 0, railW, TABLE_WIDTH);

    const cornerGap = 0.95;
    const midGap = 0.78;
    const longSegLen = (HALF_L - cornerGap - midGap) / 2;
    const shortSegLen = HALF_W - cornerGap;

    [-1, 1].forEach((sz) => {
      [-(midGap + longSegLen), midGap + longSegLen].forEach((cx) => {
        const c = new THREE.Mesh(new THREE.BoxGeometry(longSegLen * 2, 0.56, 0.35), cushionMat);
        c.position.set(cx, 0.28, sz * (HALF_W + 0.175));
        c.castShadow = true;
        c.receiveShadow = true;
        this.scene.add(c);
      });
    });

    [-1, 1].forEach((sx) => {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.56, shortSegLen * 2), cushionMat);
      c.position.set(sx * (HALF_L + 0.175), 0.28, 0);
      c.castShadow = true;
      c.receiveShadow = true;
      this.scene.add(c);
    });

    const diamondGeo = new THREE.OctahedronGeometry(0.14, 0);
    const diamondMat = new THREE.MeshStandardMaterial({
      color: 0xe6c15a,
      roughness: 0.22,
      metalness: 0.85,
    });
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      [-1, 1].forEach((sz) => {
        const d = new THREE.Mesh(diamondGeo, diamondMat);
        d.scale.set(1, 0.28, 1);
        d.position.set(i * (HALF_L / 4), 0.86, sz * (HALF_W + 0.85));
        this.scene.add(d);
      });
    }

    const pocketVoidMat = new THREE.MeshBasicMaterial({ color: 0x030303 });
    const leatherRimMat = new THREE.MeshStandardMaterial({
      color: 0x2c140c,
      roughness: 0.65,
      metalness: 0.1,
    });
    for (const p of POCKETS) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r * 0.9, 0.08, 28), pocketVoidMat);
      cup.position.set(p.x, -0.02, p.z);
      this.scene.add(cup);

      const collar = new THREE.Mesh(new THREE.TorusGeometry(p.r + 0.04, 0.06, 10, 28), leatherRimMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(p.x, 0.04, p.z);
      this.scene.add(collar);
    }

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({ color: 0x1a100c, roughness: 0.85, envMapIntensity: 0.2 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -4;
    this.scene.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e1612, roughness: 0.9 });
    const addRoomWall = (x: number, z: number, ry: number) => {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(120, 32), wallMat);
      w.position.set(x, 12, z);
      w.rotation.y = ry;
      this.scene.add(w);
    };
    addRoomWall(0, -34, 0);
    addRoomWall(0, 34, Math.PI);
    addRoomWall(-46, 0, Math.PI / 2);
    addRoomWall(46, 0, -Math.PI / 2);
  }

  private buildCueAndAimHelpers() {
    this.cueStick = new THREE.Group();

    const tip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.058, 0.14, 14),
      new THREE.MeshStandardMaterial({ color: 0x1e88e5, roughness: 0.9 })
    );
    tip.rotation.z = -Math.PI / 2;
    tip.position.x = -0.07;

    const ferrule = new THREE.Mesh(
      new THREE.CylinderGeometry(0.058, 0.062, 0.28, 14),
      new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.3 })
    );
    ferrule.rotation.z = -Math.PI / 2;
    ferrule.position.x = -0.28;

    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.11, 7.2, 16),
      new THREE.MeshStandardMaterial({ color: 0xd9ad77, roughness: 0.38 })
    );
    shaft.rotation.z = -Math.PI / 2;
    shaft.position.x = -0.42 - 3.6;
    shaft.castShadow = true;

    const butt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.165, 6.4, 16),
      new THREE.MeshPhysicalMaterial({ color: 0x2e110c, roughness: 0.2, clearcoat: 0.8 })
    );
    butt.rotation.z = -Math.PI / 2;
    butt.position.x = -0.42 - 7.2 - 3.2;
    butt.castShadow = true;

    this.cueStick.add(tip, ferrule, shaft, butt);
    this.scene.add(this.cueStick);

    const makeLine = (color: number, dash: number, gap: number, opacity: number) => {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(2, 0, 0),
      ]);
      const mat = new THREE.LineDashedMaterial({
        color,
        dashSize: dash,
        gapSize: gap,
        transparent: true,
        opacity,
      });
      const line = new THREE.Line(geo, mat);
      this.scene.add(line);
      return line;
    };

    this.aimLine = makeLine(0xff7722, 0.35, 0.2, 0.9);
    this.targetLine = makeLine(0x69f0ae, 0.25, 0.15, 0.85);
    this.cueDeflectLine = makeLine(0xffffff, 0.2, 0.16, 0.65);

    this.ghostBall = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 18, 18),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.32,
        wireframe: true,
      })
    );
    this.scene.add(this.ghostBall);

    this.impactRing = new THREE.Mesh(
      new THREE.RingGeometry(BALL_RADIUS * 0.4, BALL_RADIUS * 0.9, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
      })
    );
    this.impactRing.rotation.x = -Math.PI / 2;
    this.impactRing.visible = false;
    this.scene.add(this.impactRing);
  }

  private spawnAllBalls() {
    for (const b of this.balls) {
      this.scene.remove(b.mesh);
      this.scene.remove(b.shadow);
    }
    this.balls = [];
    this.physics.clearBalls();

    const configs = createInitialBallConfigs();
    const sphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 32, 32);
    const shadowGeo = new THREE.PlaneGeometry(BALL_RADIUS * 2.7, BALL_RADIUS * 2.7);
    const shadowTex = this.createContactShadowTexture();
    const cueTex = this.createCueBallTexture();

    for (const cfg of configs) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: cfg.type === 'CUE' ? 0xffffff : cfg.color,
        map: cfg.type === 'CUE' ? cueTex : null,
        roughness: 0.08,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 0.9,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(cfg.spot.x, BALL_RADIUS, cfg.spot.z);
      this.scene.add(mesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      });
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(cfg.spot.x, 0.005, cfg.spot.z);
      this.scene.add(shadow);

      const sim = this.physics.addBall(cfg.id, cfg.type, cfg.spot.x, cfg.spot.z);

      const entity: BallEntity = { config: cfg, mesh, shadow, sim, pocketed: false };
      if (cfg.type === 'CUE') {
        this.cueBall = entity;
      }
      this.balls.push(entity);
    }
  }

  private bindEvents() {
    const dom = this.renderer.domElement;

    window.addEventListener('resize', () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });

    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    let isRightDragging = false;
    let rightStartY = 0;

    dom.addEventListener('mousedown', (e) => {
      if (this.rules.state === 'BALL_IN_HAND' && e.button === 0) {
        this.tryPlaceCueBall();
        return;
      }

      if (e.button === 0) {
        this.isDraggingView = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else if (e.button === 2 && this.rules.state === 'AIMING') {
        isRightDragging = true;
        rightStartY = e.clientY;
        this.rules.state = 'CHARGING';
        this.setChargePower(0.08);
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.rules.state === 'BALL_IN_HAND') {
        this.previewCueBallInD(e.clientX, e.clientY);
        return;
      }

      if (this.isDraggingView) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;

        const sens = this.isShiftDown ? 0.0012 : 0.0052;
        this.aimAngle += dx * sens;
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.0038, 0.14, 1.1);
      } else if (isRightDragging) {
        const pullPx = Math.max(0, e.clientY - rightStartY);
        const ratio = THREE.MathUtils.clamp(pullPx / 180, 0, 1);
        this.setChargePower(ratio);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.isDraggingView = false;
      } else if (e.button === 2 && isRightDragging) {
        isRightDragging = false;
        if (this.chargePower >= 0.04) {
          this.fireShot(this.chargePower);
        } else {
          this.cancelCharging();
        }
      }
    });

    dom.addEventListener('wheel', (e) => {
      this.camDistance = THREE.MathUtils.clamp(this.camDistance + e.deltaY * 0.01, 5, 28);
    });

    // 右侧拉杆条
    const updatePullFromMouse = (clientY: number) => {
      const rect = this.elPullTrack.getBoundingClientRect();
      const raw = (clientY - this.pullStartY) / (rect.height * 0.78);
      const ratio = THREE.MathUtils.clamp(raw, 0, 1);
      this.setChargePower(ratio);
    };

    this.elPullTrack.addEventListener('mousedown', (e) => {
      if (this.rules.state !== 'AIMING' || e.button !== 0) return;
      this.isDraggingPull = true;
      this.rules.state = 'CHARGING';
      this.pullStartY = this.elPullTrack.getBoundingClientRect().top + 12;
      updatePullFromMouse(e.clientY);
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isDraggingPull) {
        updatePullFromMouse(e.clientY);
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.isDraggingPull) {
        this.isDraggingPull = false;
        if (this.chargePower >= 0.04) {
          this.fireShot(this.chargePower);
        } else {
          this.cancelCharging();
        }
      }
    });

    // 底部力度条
    const updatePowerFromBar = (clientX: number) => {
      const rect = this.elPowerBar.getBoundingClientRect();
      const ratio = THREE.MathUtils.clamp((clientX - rect.left) / rect.width, 0.05, 1);
      this.setChargePower(ratio);
    };

    this.elPowerBar.addEventListener('mousedown', (e) => {
      if (this.rules.state !== 'AIMING' || e.button !== 0) return;
      this.isDraggingPowerBar = true;
      this.rules.state = 'CHARGING';
      updatePowerFromBar(e.clientX);
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isDraggingPowerBar) {
        updatePowerFromBar(e.clientX);
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.isDraggingPowerBar) {
        this.isDraggingPowerBar = false;
        this.fireShot(this.chargePower);
      }
    });

    window.addEventListener('keydown', (e) => {
      this.keysHeld.add(e.code);
      if (e.key === 'Shift') this.isShiftDown = true;

      if (e.code === 'Space' && !e.repeat && this.rules.state === 'AIMING') {
        e.preventDefault();
        this.isChargingSpace = true;
        this.rules.state = 'CHARGING';
        this.setChargePower(0.06);
      } else if (e.key === 'Escape' && this.rules.state === 'CHARGING') {
        this.isChargingSpace = false;
        this.isDraggingPull = false;
        this.cancelCharging();
      } else if (e.key === 'c' || e.key === 'C') {
        this.isTopView = !this.isTopView;
      } else if (e.key === 's' || e.key === 'S') {
        this.setSpin(0, 0);
      } else if (e.key === 'r' || e.key === 'R') {
        this.restartGame();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keysHeld.delete(e.code);
      if (e.key === 'Shift') this.isShiftDown = false;

      if (e.code === 'Space' && this.isChargingSpace) {
        this.isChargingSpace = false;
        this.fireShot(this.chargePower);
      }
    });

    let draggingSpin = false;
    const updateSpinFromEvent = (clientX: number, clientY: number) => {
      const rect = this.elSpinPad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = rect.width / 2 - 6;

      let nx = (clientX - cx) / maxR;
      let ny = -(clientY - cy) / maxR;
      const len = Math.hypot(nx, ny);
      if (len > 1) {
        nx /= len;
        ny /= len;
      }
      this.setSpin(nx, ny);
    };

    this.elSpinPad.addEventListener('mousedown', (e) => {
      draggingSpin = true;
      updateSpinFromEvent(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', (e) => {
      if (draggingSpin) updateSpinFromEvent(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', () => {
      draggingSpin = false;
    });
  }

  private setSpin(sx: number, sy: number) {
    this.spinX = sx;
    this.spinY = sy;
    const maxOffset = 31;
    this.elSpinDot.style.left = `${50 + (sx * maxOffset) / 0.78}%`;
    this.elSpinDot.style.top = `${50 - (sy * maxOffset) / 0.78}%`;
    this.elSpinX.textContent = `${Math.round(sx * 100)}%`;
    this.elSpinY.textContent = `${Math.round(sy * 100)}%`;
  }

  private setChargePower(power: number) {
    this.chargePower = THREE.MathUtils.clamp(power, 0, 1);
    const pct = Math.round(this.chargePower * 100);
    const speed = (this.chargePower * (MAX_SHOT_SPEED / 10)).toFixed(1);

    this.elPowerPct.textContent = `${pct}%`;
    this.elPowerSpeed.textContent = `${speed} m/s`;
    this.elPowerFill.style.width = `${pct}%`;

    this.elPullFill.style.height = `${pct}%`;
    this.elPullHandle.style.top = `${this.chargePower * 78}%`;
    this.elPullPct.textContent = `${pct}%`;
  }

  private cancelCharging() {
    this.rules.state = 'AIMING';
    this.setChargePower(0);
    this.showToast('已取消击球');
  }

  private fireShot(power: number) {
    const finalPower = Math.max(0.05, power);
    const dir = new THREE.Vector3(Math.cos(this.aimAngle), 0, Math.sin(this.aimAngle));

    this.rules.resetTurnTracking();
    this.rules.state = 'SHOOTING';
    this.pendingShot = { dir, power: finalPower, spinX: this.spinX, spinY: this.spinY };
    this.shootAnimTime = 0;
    this.shootStartPullback = BALL_RADIUS + 0.35 + finalPower * 3.8;
    this.shootImpacted = false;

    this.setChargePower(0);
  }

  private handleShootingAnimation(dt: number) {
    if (!this.pendingShot) return;

    this.shootAnimTime += dt;
    const strikeDuration = 0.065;
    const followDuration = 0.16;

    const origin = this.cueBall.mesh.position;
    const dir = this.pendingShot.dir;

    if (!this.shootImpacted) {
      const t = Math.min(1, this.shootAnimTime / strikeDuration);
      const eased = t * t;
      const pullback = THREE.MathUtils.lerp(this.shootStartPullback, BALL_RADIUS - 0.05, eased);

      this.cueStick.position.set(
        origin.x - dir.x * pullback,
        BALL_RADIUS + 0.1,
        origin.z - dir.z * pullback
      );
      this.cueStick.rotation.set(0, -this.aimAngle, -0.05);

      if (t >= 1) {
        this.shootImpacted = true;
        const shot = this.pendingShot;
        sound.playCueHit(shot.power);
        this.physics.strikeCueBall(this.cueBall.sim, shot.dir, shot.power, shot.spinX, shot.spinY);
        this.shotDelayTimer = 0.12;

        this.cameraShake = 0.05 + shot.power * 0.16;
        this.impactRingTimer = 0.22;
        this.impactRing.visible = true;
        this.impactRing.position.set(origin.x, BALL_RADIUS * 0.3, origin.z);
        this.impactRing.scale.set(1, 1, 1);
      }
    } else {
      const followT = (this.shootAnimTime - strikeDuration) / (followDuration - strikeDuration);
      const followPos = THREE.MathUtils.lerp(BALL_RADIUS - 0.05, BALL_RADIUS - 0.45, Math.min(1, followT));
      this.cueStick.position.set(
        origin.x - dir.x * followPos,
        BALL_RADIUS + 0.1,
        origin.z - dir.z * followPos
      );

      if (this.shootAnimTime >= followDuration) {
        this.pendingShot = null;
        this.rules.state = 'ROLLING';
      }
    }
  }

  private previewCueBallInD(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouseNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouseNDC, this.camera);
    const hitPoint = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.tablePlane, hitPoint)) {
      hitPoint.x = Math.min(BAULK_X, hitPoint.x);
      const dx = hitPoint.x - BAULK_X;
      const dz = hitPoint.z;
      const dist = Math.hypot(dx, dz);
      const safeR = D_RADIUS - BALL_RADIUS * 0.5;
      if (dist > safeR) {
        hitPoint.x = BAULK_X + (dx / dist) * safeR;
        hitPoint.z = (dz / dist) * safeR;
      }

      this.cueBall.sim.pos.set(hitPoint.x, BALL_RADIUS, hitPoint.z);
      this.cueBall.mesh.position.copy(this.cueBall.sim.pos);
      this.cueBall.shadow.position.set(hitPoint.x, 0.005, hitPoint.z);
    }
  }

  private tryPlaceCueBall() {
    const cx = this.cueBall.sim.pos.x;
    const cz = this.cueBall.sim.pos.z;
    for (const b of this.balls) {
      if (!b.sim.active || b === this.cueBall) continue;
      const dist = Math.hypot(b.sim.pos.x - cx, b.sim.pos.z - cz);
      if (dist < BALL_RADIUS * 2 + 0.04) {
        this.showToast('不能与其他球重叠！');
        return;
      }
    }
    this.cueBall.sim.vel.set(0, 0, 0);
    this.cueBall.sim.omega.set(0, 0, 0);
    this.rules.state = 'AIMING';
    this.showToast('摆球完成，请击球');
  }

  private restartGame() {
    this.rules.reset();
    this.pendingShot = null;
    this.setChargePower(0);
    this.setSpin(0, 0);
    this.elTurnLog.innerHTML = '';
    this.spawnAllBalls();
    this.updateHUD();
    this.showToast('已重新开局');
  }

  private showToast(msg: string) {
    this.elToast.textContent = msg;
    this.elToast.classList.add('show');
    clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => {
      this.elToast.classList.remove('show');
    }, 2600);
  }

  // 左下角闪过记录每杆斯诺克得分情况
  private flashTurnSummary(outcome: TurnOutcome) {
    const card = document.createElement('div');
    const typeClass = outcome.foul
      ? 'foul'
      : outcome.gainedPoints > 0
      ? 'score'
      : 'miss';
    card.className = `turn-card ${typeClass}`;

    const shooterName = outcome.shooterIndex === 0 ? '选手一' : '选手二';
    const badge = outcome.foul
      ? `对手 +${outcome.foulPoints} 分`
      : outcome.gainedPoints > 0
      ? `+${outcome.gainedPoints} 分 (单杆 ${outcome.breakPoints})`
      : '换边';

    card.innerHTML = `
      <div class="turn-card-head">
        <span>${shooterName} 击球</span>
        <span>${badge}</span>
      </div>
      <div class="turn-card-body">${outcome.message}</div>
      <div class="turn-card-sub">
        比分 ${this.rules.scores[0]} : ${this.rules.scores[1]} · 下杆目标: ${outcome.nextTargetLabel}
      </div>
    `;

    this.elTurnLog.appendChild(card);

    // 最多保留最近 2 条提示卡片
    while (this.elTurnLog.children.length > 2) {
      this.elTurnLog.removeChild(this.elTurnLog.firstElementChild!);
    }

    // 4.5秒后淡出移除
    window.setTimeout(() => {
      card.classList.add('fade-out');
      window.setTimeout(() => {
        if (card.parentElement === this.elTurnLog) {
          this.elTurnLog.removeChild(card);
        }
      }, 600);
    }, 4500);
  }

  private updateHUD() {
    this.elScoreP1.textContent = String(this.rules.scores[0]);
    this.elScoreP2.textContent = String(this.rules.scores[1]);
    this.elPlayer.textContent = String(this.rules.currentPlayer + 1);
    this.elBreak.textContent = String(this.rules.currentBreak);
    this.elTarget.textContent = this.rules.getTargetLabel();
  }

  private updateAimLine() {
    const showAim =
      this.cueBall.sim.active &&
      !this.cueBall.pocketed &&
      (this.rules.state === 'AIMING' || this.rules.state === 'CHARGING');

    this.aimLine.visible = showAim;
    this.ghostBall.visible = showAim;
    this.cueStick.visible = showAim || this.rules.state === 'SHOOTING';
    if (!showAim) {
      this.targetLine.visible = false;
      this.cueDeflectLine.visible = false;
      return;
    }

    const origin = this.cueBall.mesh.position;
    const dir = new THREE.Vector3(Math.cos(this.aimAngle), 0, Math.sin(this.aimAngle)).normalize();

    let minT = Infinity;
    const maxX = HALF_L - BALL_RADIUS;
    const maxZ = HALF_W - BALL_RADIUS;
    if (dir.x > 0.0001) minT = Math.min(minT, (maxX - origin.x) / dir.x);
    if (dir.x < -0.0001) minT = Math.min(minT, (-maxX - origin.x) / dir.x);
    if (dir.z > 0.0001) minT = Math.min(minT, (maxZ - origin.z) / dir.z);
    if (dir.z < -0.0001) minT = Math.min(minT, (-maxZ - origin.z) / dir.z);

    let hitBall: BallEntity | null = null;
    const rSumSq = (BALL_RADIUS * 2) ** 2;
    for (const b of this.balls) {
      if (!b.sim.active || b.pocketed || b === this.cueBall) continue;
      const toBall = new THREE.Vector3().subVectors(b.mesh.position, origin);
      toBall.y = 0;
      const tca = toBall.dot(dir);
      if (tca <= 0) continue;

      const d2 = toBall.lengthSq() - tca * tca;
      if (d2 < rSumSq) {
        const thc = Math.sqrt(rSumSq - d2);
        const t = tca - thc;
        if (t >= 0 && t < minT) {
          minT = t;
          hitBall = b;
        }
      }
    }

    const endPoint = origin.clone().addScaledVector(dir, minT);
    const posAttr = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, origin.x, BALL_RADIUS, origin.z);
    posAttr.setXYZ(1, endPoint.x, BALL_RADIUS, endPoint.z);
    posAttr.needsUpdate = true;
    this.aimLine.computeLineDistances();

    this.ghostBall.position.set(endPoint.x, BALL_RADIUS, endPoint.z);

    if (hitBall) {
      const deflectDir = new THREE.Vector3()
        .subVectors(hitBall.mesh.position, endPoint)
        .setY(0)
        .normalize();
      const fullness = Math.max(0.15, dir.dot(deflectDir));
      const targetEnd = hitBall.mesh.position.clone().addScaledVector(deflectDir, 1.5 + fullness * 3.0);

      const tPos = this.targetLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      tPos.setXYZ(0, hitBall.mesh.position.x, BALL_RADIUS, hitBall.mesh.position.z);
      tPos.setXYZ(1, targetEnd.x, BALL_RADIUS, targetEnd.z);
      tPos.needsUpdate = true;
      this.targetLine.computeLineDistances();
      this.targetLine.visible = true;

      const cueTangent = dir.clone().addScaledVector(deflectDir, -dir.dot(deflectDir));
      if (cueTangent.lengthSq() > 0.005) {
        cueTangent.normalize();
        const cueEnd = endPoint.clone().addScaledVector(cueTangent, 2.2);
        const cPos = this.cueDeflectLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        cPos.setXYZ(0, endPoint.x, BALL_RADIUS, endPoint.z);
        cPos.setXYZ(1, cueEnd.x, BALL_RADIUS, cueEnd.z);
        cPos.needsUpdate = true;
        this.cueDeflectLine.computeLineDistances();
        this.cueDeflectLine.visible = true;
      } else {
        this.cueDeflectLine.visible = false;
      }
    } else {
      this.targetLine.visible = false;
      this.cueDeflectLine.visible = false;
    }

    const pullback = BALL_RADIUS + 0.35 + (this.rules.state === 'CHARGING' ? this.chargePower * 3.8 : 0);
    this.cueStick.position.set(
      origin.x - dir.x * pullback,
      BALL_RADIUS + 0.12,
      origin.z - dir.z * pullback
    );
    this.cueStick.rotation.set(0, -this.aimAngle, -0.06);
  }

  private updateCamera(dt: number) {
    const topDownActive = this.isTopView || this.rules.state === 'BALL_IN_HAND';
    this.lampGroup.visible = !topDownActive;

    if (topDownActive) {
      const targetPos = new THREE.Vector3(0, 34, 0.01);
      this.camera.position.lerp(targetPos, Math.min(1, dt * 8));
      this.camera.lookAt(0, 0, 0);
      return;
    }

    const focus = this.cueBall.sim.active && !this.cueBall.pocketed
      ? this.cueBall.mesh.position
      : new THREE.Vector3(0, BALL_RADIUS, 0);

    const horizDist = Math.cos(this.camPitch) * this.camDistance;
    const height = Math.sin(this.camPitch) * this.camDistance;

    const desiredPos = new THREE.Vector3(
      focus.x - Math.cos(this.aimAngle) * horizDist,
      focus.y + height,
      focus.z - Math.sin(this.aimAngle) * horizDist
    );

    this.camera.position.lerp(desiredPos, Math.min(1, dt * 12));

    if (this.cameraShake > 0.002) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake *= Math.exp(-dt * 20);
    }

    this.camera.lookAt(focus.x, focus.y + 0.3, focus.z);
  }

  private respotBall(type: BallType) {
    const entity = this.balls.find((b) => b.config.type === type);
    if (!entity) return;

    const isFree = (x: number, z: number) => {
      for (const b of this.balls) {
        if (!b.sim.active || b.pocketed || b === entity) continue;
        if (Math.hypot(b.sim.pos.x - x, b.sim.pos.z - z) < BALL_RADIUS * 2 + 0.05) {
          return false;
        }
      }
      return true;
    };

    let targetX = entity.config.spot.x;
    let targetZ = entity.config.spot.z;

    if (!isFree(targetX, targetZ)) {
      let found = false;
      for (const c of [...COLOR_BALL_ORDER].reverse()) {
        const ref = this.balls.find((b) => b.config.type === c);
        if (ref && isFree(ref.config.spot.x, ref.config.spot.z)) {
          targetX = ref.config.spot.x;
          targetZ = ref.config.spot.z;
          found = true;
          break;
        }
      }
      if (!found) {
        while (!isFree(targetX, targetZ) && targetX < HALF_L - BALL_RADIUS) {
          targetX += 0.1;
        }
      }
    }

    entity.pocketed = false;
    entity.sim.active = true;
    entity.sim.falling = false;
    entity.sim.pos.set(targetX, BALL_RADIUS, targetZ);
    entity.sim.vel.set(0, 0, 0);
    entity.sim.omega.set(0, 0, 0);
    entity.mesh.visible = true;
    entity.shadow.visible = true;
  }

  private handleRollingState(dt: number) {
    for (const b of this.balls) {
      if (!b.sim.active) continue;
      if (!b.pocketed && b.sim.falling) {
        b.pocketed = true;
        sound.playPocketDrop();
        this.rules.recordPocket(b.config);
      }
      if (b.pocketed && b.sim.pos.y < -0.55) {
        b.sim.active = false;
        b.mesh.visible = false;
        b.shadow.visible = false;
        b.sim.vel.set(0, 0, 0);
        b.sim.omega.set(0, 0, 0);
      }
    }

    if (this.shotDelayTimer > 0) {
      this.shotDelayTimer -= dt;
      return;
    }

    // 只检查线速度 + 高/低杆底部滑动速度，绝不被残余左右塞自转卡住
    const allSettled = this.balls.every((b) => {
      if (!b.sim.active) return true;
      if (b.pocketed) return false;
      const speed = Math.hypot(b.sim.vel.x, b.sim.vel.z);
      const ux = b.sim.vel.x + BALL_RADIUS * b.sim.omega.z;
      const uz = b.sim.vel.z - BALL_RADIUS * b.sim.omega.x;
      const slip = Math.hypot(ux, uz);
      return speed < 0.12 && slip < 0.25;
    });

    if (!allSettled) return;

    // 所有球完全停稳，彻底清零所有速度与自转
    for (const b of this.balls) {
      if (b.sim.active) {
        b.sim.vel.set(0, 0, 0);
        b.sim.omega.set(0, 0, 0);
      }
    }

    const remainingReds = this.balls.filter((b) => b.sim.active && b.config.type === 'RED').length;
    const remainingColors = this.balls
      .filter((b) => b.sim.active && b.config.type !== 'RED' && b.config.type !== 'CUE')
      .map((b) => b.config.type);

    const outcome = this.rules.evaluateTurn(remainingReds, remainingColors);

    for (const type of outcome.needRespotTypes) {
      this.respotBall(type);
    }

    if (outcome.cueBallInHand) {
      this.cueBall.pocketed = false;
      this.cueBall.sim.active = true;
      this.cueBall.sim.falling = false;
      this.cueBall.sim.pos.set(BAULK_X - 1.2, BALL_RADIUS, 0);
      this.cueBall.sim.vel.set(0, 0, 0);
      this.cueBall.sim.omega.set(0, 0, 0);
      this.cueBall.mesh.visible = true;
      this.cueBall.shadow.visible = true;
      this.rules.state = 'BALL_IN_HAND';
      this.showToast(`${outcome.message}（请点击 D 区放置白球）`);
    } else if (outcome.gameOver) {
      this.rules.state = 'GAME_OVER';
      this.showToast(outcome.message);
    } else {
      this.rules.state = 'AIMING';
      this.showToast(outcome.message);
    }

    this.flashTurnSummary(outcome);
    this.updateHUD();
  }

  private animate = () => {
    requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    if (this.rules.state === 'AIMING' || this.rules.state === 'CHARGING') {
      const fineSpeed = this.isShiftDown ? 0.12 : 0.45;
      if (this.keysHeld.has('ArrowLeft') || this.keysHeld.has('KeyA')) {
        this.aimAngle -= fineSpeed * dt;
      }
      if (this.keysHeld.has('ArrowRight') || this.keysHeld.has('KeyD')) {
        this.aimAngle += fineSpeed * dt;
      }
    }

    if (this.isChargingSpace) {
      this.setChargePower(this.chargePower + dt * 0.85);
    }

    if (this.rules.state === 'SHOOTING') {
      this.handleShootingAnimation(dt);
    }

    if (this.impactRingTimer > 0) {
      this.impactRingTimer -= dt;
      const p = 1 - Math.max(0, this.impactRingTimer / 0.22);
      const s = 1 + p * 3.2;
      this.impactRing.scale.set(s, s, s);
      (this.impactRing.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.7;
      if (this.impactRingTimer <= 0) {
        this.impactRing.visible = false;
      }
    }

    if (this.rules.state === 'ROLLING' || (this.rules.state === 'SHOOTING' && this.shootImpacted)) {
      this.physics.step(dt);
      for (const b of this.balls) {
        if (!b.sim.active) continue;
        b.mesh.position.copy(b.sim.pos);
        b.mesh.quaternion.copy(b.sim.quat);
        if (b.sim.falling) {
          b.shadow.visible = false;
        } else {
          b.shadow.position.set(b.sim.pos.x, 0.005, b.sim.pos.z);
        }
      }
      if (this.rules.state === 'ROLLING') {
        this.handleRollingState(dt);
      }
    }

    this.updateAimLine();
    this.updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
  };
}

new SnookerGame();