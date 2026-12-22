import * as THREE from 'three';
import { HDD_CHS, simulatedAddressAt } from '../core/helpers';
import type { Vec3 } from '../core/types';
import { escapeText, tx, type UiContext } from './uiContext';

/**
 * HTML-only LBA / C / H / S readout + glowing untextured 3D data-flow packets
 * along SATA → SoC → cache → VCM/arm → head → platter track.
 * Zero text or numbers are baked into 3D geometry or textures.
 */
export class HudOverlay {
  readonly element: HTMLDivElement;
  private scene?: THREE.Scene;
  private packetGroup: THREE.Group | null = null;
  private lineMesh: THREE.Line | null = null;
  private packets: { mesh: THREE.Mesh; t: number; speed: number; phaseOffset: number }[] = [];
  private curve: THREE.CatmullRomCurve3 | null = null;
  private simClock = 12;
  private lastStepIdx = -1;
  private collapsed = false;
  private offs: (() => void)[] = [];
  private tickOff: () => void;
  private hudModeText = '';
  private lastHudUpdateMs = 0;
  private numTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private ctx: UiContext, stage: HTMLElement, scene?: THREE.Scene) {
    this.scene = scene;
    this.element = document.createElement('div');
    this.element.className = 'sim-hud-card';
    this.element.id = 'sim-hud';
    this.element.setAttribute('aria-live', 'off');
    stage.appendChild(this.element);

    this.element.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-hud-act]');
      if (!b) return;
      const act = b.dataset.hudAct;
      if (act === 'collapse') {
        this.collapsed = !this.collapsed;
        this.renderHtml(true);
      } else if (act === 'sim') {
        this.ctx.engine.toggleSimulation();
        this.renderHtml(true);
      } else if (act === 'park') {
        const cur = this.ctx.engine.getMechanismState();
        const nextRunning = false;
        this.ctx.engine.setMechanismState({
          running: nextRunning,
          seekOffset: nextRunning ? 0 : (this.ctx.engine.manifest?.simulation?.parkSeekOffset ?? -0.87),
          seekAuto: false,
          parked: !nextRunning,
        });
        void cur;
        this.renderHtml(true);
      }
    });

    this.offs.push(this.ctx.engine.events.on('manifest', () => this.onManifestChange()));
    this.offs.push(this.ctx.engine.events.on('cutawaychange', () => this.renderHtml()));
    this.offs.push(this.ctx.engine.events.on('explodechange', () => this.renderHtml()));
    this.offs.push(this.ctx.engine.events.on('mechanismchange', () => this.renderHtml()));
    this.offs.push(this.ctx.engine.events.on('languagechange', () => this.renderHtml(true)));
    this.offs.push(this.ctx.engine.lesson.onChange((s) => {
      const idx = s.active ? s.index : -1;
      if (idx !== this.lastStepIdx) {
        this.lastStepIdx = idx;
        this.renderHtml(true);
      }
    }));

    this.tickOff = this.ctx.engine.addTick((dt) => this.tick3D(dt));

    // Live clock numbers at ~5 Hz without rebuilding whole DOM (keeps mouse/click targets stable):
    this.numTimer = setInterval(() => this.updateNumbers(), 200);
    this.onManifestChange();
  }

  private isHdd(): boolean {
    const m = this.ctx.engine.manifest;
    return Boolean(m && (m.id === 'hdd-3p5-rev-c' || m.nodes.some((n) => n.builder === 'hdd/platter')));
  }

  private has3DScene(): boolean {
    return Boolean(this.scene && this.ctx.engine.getNodeLocalToWorld);
  }

  private onManifestChange(): void {
    this.destroy3DPackets();
    this.lastStepIdx = -1;
    if (this.isHdd() && this.has3DScene()) this.ensure3DPackets();
    this.renderHtml(true);
  }

  private ensure3DPackets(): void {
    if (!this.scene || this.packetGroup) return;
    const g = new THREE.Group();
    g.name = 'isomer-data-packets';
    g.renderOrder = 35;
    const geom = new THREE.SphereGeometry(0.105, 14, 14);
    const smallGeom = new THREE.SphereGeometry(0.078, 12, 12);
    for (let i = 0; i < 18; i++) {
      const outbound = i < 14;
      const color = outbound ? (i % 3 === 0 ? 0x7dd3fc : 0x38bdf8) : 0xffa36b;
      const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false, depthWrite: false });
      const mesh = new THREE.Mesh(outbound ? geom : smallGeom, mat);
      mesh.renderOrder = 35;
      mesh.frustumCulled = false;
      mesh.userData.isFx = true;
      g.add(mesh);
      this.packets.push({ mesh, t: (i % 14) / 14, speed: outbound ? 0.085 : 0.115, phaseOffset: (i * 0.137) % 1 });
    }
    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(80 * 3), 3));
    const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false });
    this.lineMesh = new THREE.Line(lineGeom, lineMat);
    this.lineMesh.frustumCulled = false;
    this.lineMesh.renderOrder = 34;
    this.lineMesh.userData.isFx = true;
    g.add(this.lineMesh);
    this.scene.add(g);
    this.packetGroup = g;
    this.curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], false, 'catmullrom', 0.25);
  }

  private destroy3DPackets(): void {
    if (!this.packetGroup) return;
    this.packetGroup.parent?.remove(this.packetGroup);
    this.packetGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine) {
        (o as THREE.Mesh).geometry.dispose();
        const mat = (o as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose()); else mat.dispose();
      }
    });
    this.packetGroup = null;
    this.lineMesh = null;
    this.packets = [];
  }

  private localPt(nodeId: string, local: Vec3): THREE.Vector3 | null {
    return this.ctx.engine.getNodeLocalToWorld?.(nodeId, local) ?? null;
  }

  private buildRoutePoints(): THREE.Vector3[] | null {
    const sata = this.localPt('logic-pcb', [0.55, 0.52, 6.38]);
    const soc = this.localPt('logic-pcb', [1.25, 0.42, 1.15]);
    const cache = this.localPt('logic-pcb', [-2.45, 0.34, 2.35]);
    const coil = this.localPt('voice-coil', [-1.48, 1.45, 0]) || this.localPt('actuator-arms', [-1.48, 1.4, 0]);
    const pivot = this.localPt('actuator-arms', [0.6, 1.55, 0]);
    const head = this.localPt('actuator-arms', [3.46, 1.555, 0]) || this.localPt('actuator-arms', [3.2, 1.5, 0]);
    if (!sata || !soc || !cache || !coil || !head) return null;
    // Lift slightly above surfaces so glowing packets ride visibly above copper/chips:
    sata.y += 0.15; soc.y += 0.12; cache.y += 0.12;
    const midRoute: THREE.Vector3[] = [sata, cache, soc];
    if (coil) midRoute.push(coil.clone().add(new THREE.Vector3(0, 0.32, 0)));
    if (pivot) midRoute.push(pivot.clone().add(new THREE.Vector3(0, 0.35, 0)));
    midRoute.push(head.clone().add(new THREE.Vector3(0, 0.1, 0)));
    return midRoute;
  }

  private tick3D(dt: number): void {
    const mech = this.ctx.engine.getMechanismState();
    const m = this.ctx.engine.manifest;
    const nominal = m?.simulation?.nominalRpm || 7200;
    const rpmRatio = Math.max(0, mech.rpm / nominal);
    const rm = this.ctx.engine.getReducedMotion();
    if (!rm) this.simClock += dt * (0.15 + rpmRatio * 4.8 + (mech.running ? 0.8 : 0));

    if (!this.packetGroup || !this.curve) return;
    const s = this.ctx.engine.lesson.getState();
    const cut = this.ctx.engine.getCutaway();
    const ex = this.ctx.engine.getExplodeState();
    const lessonActive = s.active || s.completed;
    // Data-path packets show in cutaway, exploded/radial or active simulation/lesson on HDD:
    const show = this.isHdd() && (cut.enabled || ex.target > 0.05 || mech.running || lessonActive);
    this.packetGroup.visible = show;
    if (!show) return;

    // Recompute waypoints each frame (they track exploded positions & seek motion):
    const pts = this.buildRoutePoints();
    if (!pts || pts.length < 4) { this.packetGroup.visible = false; return; }
    this.curve.points = pts;
    this.curve.updateArcLengths();

    // Update faint guide polyline (80 vertices) only when moving (or once when reduced motion):
    if (!rm || !this.lineMesh?.userData.staticDrawn) {
      const attr = this.lineMesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < 80; i++) {
        const p = this.curve.getPointAt(i / 79);
        attr.setXYZ(i, p.x, p.y, p.z);
      }
      attr.needsUpdate = true;
      this.lineMesh!.userData.staticDrawn = rm;
    }

    if (!rm) {
      const speedScale = mech.running ? 0.6 + rpmRatio * 1.4 : 0.45;
      for (let i = 0; i < this.packets.length; i++) {
        const p = this.packets[i];
        p.t = (p.t + dt * p.speed * speedScale) % 1;
      }
    }
    for (let i = 0; i < this.packets.length; i++) {
      const pk = this.packets[i];
      if (pk.t < 0.78) {
        // Outbound: SATA → cache/SoC → coil/arm → head slider.
        const u = pk.t / 0.78;
        pk.mesh.position.copy(this.curve.getPointAt(u));
      } else {
        // Last 22% of cycle: fan out along a small arc on the platter track around head slider.
        const u = (pk.t - 0.78) / 0.22;
        const end = pts[pts.length - 1].clone();
        const center = this.localPt('platter-2', [0, 0.14, 0]) || this.localPt('platter-1', [0, 0.14, 0]) || end;
        const dx = end.x - center.x, dz = end.z - center.z;
        const r = Math.max(1.2, Math.hypot(dx, dz));
        const baseAngle = Math.atan2(dz, dx);
        const spinA = baseAngle - u * 1.15;
        pk.mesh.position.set(center.x + Math.cos(spinA) * r, end.y - 0.02, center.z + Math.sin(spinA) * r);
      }
    }
  }

  private renderHtml(force = false): void {
    const m = this.ctx.engine.manifest;
    if (!m) { this.element.style.display = 'none'; return; }
    this.element.style.display = '';
    const lang = this.ctx.getLang();
    const mech = this.ctx.engine.getMechanismState();
    const hdd = this.isHdd();
    const lessonActive = this.ctx.engine.lesson.getState().active;
    const tag = hdd
      ? (mech.running ? (mech.seekAuto ? (lang === 'ta' ? 'வாசிப்பு · தேடுதல்' : 'READ · SEEKING') : (lang === 'ta' ? 'வாசிப்பு · 7,200 RPM' : 'READ · 7200 RPM')) : (lang === 'ta' ? 'நினைவக மையப்படுத்தல்' : 'LBA / C·H·S ADDRESS'))
      : (lang === 'ta' ? 'இயக்க நிலை' : 'DRIVE MECHANISM');

    const sigKey = `${m.id}|${lang}|${this.collapsed}|${mech.running}|${hdd}|${lessonActive}|${tag}`;
    if (!force && this.element.dataset.sig === sigKey) return;
    this.element.dataset.sig = sigKey;
    this.element.lang = lang;

    this.element.innerHTML = `<div class="sim-hud-head">
      <span class="sim-hud-title"><span class="sim-hud-dot ${mech.running ? 'on' : ''}"></span>${escapeText(tag)}</span>
      <button type="button" class="sim-hud-mini" data-hud-act="collapse" aria-expanded="${!this.collapsed}" aria-label="Toggle HUD">${this.collapsed ? '▸' : '▾'}</button>
    </div>
    ${this.collapsed ? '' : hdd ? `
      <div class="sim-hud-cells">
        <div class="sim-hud-cell"><span>LBA</span><strong data-hud-num="lba">—</strong></div>
        <div class="sim-hud-cell"><span>C</span><strong data-hud-num="c">—</strong></div>
        <div class="sim-hud-cell"><span>H</span><strong data-hud-num="h">—</strong></div>
        <div class="sim-hud-cell"><span>S</span><strong data-hud-num="s">—</strong></div>
      </div>
      <div class="sim-hud-flow" aria-hidden="true">
        <span class="${mech.running ? 'lit' : ''}">SATA</span><i>→</i><span class="${mech.running ? 'lit' : ''}">SoC</span><i>→</i><span class="${mech.running ? 'lit' : ''}">VCM</span><i>→</i><span class="${mech.running ? 'lit' : ''}">${lang === 'ta' ? 'ஹெட்' : 'HEAD'}</span>
      </div>
      <div class="sim-hud-foot">
        <span data-hud-meta>512 B / sector</span>
        <button type="button" class="sim-hud-link" data-hud-act="${mech.running ? 'park' : 'sim'}">${mech.running ? (lang === 'ta' ? 'நிறுத்தி பார்க்' : 'Park') : (lang === 'ta' ? 'இயக்கு' : 'Spin up')}</button>
      </div>` : `
      <div class="sim-hud-foot" style="justify-content:space-between">
        <span><b data-hud-rpm>${Math.round(mech.rpm)}</b> RPM</span>
        <button type="button" class="sim-hud-link" data-hud-act="sim">${escapeText(mech.running ? tx(this.ctx, 'mechStop') : tx(this.ctx, 'mechRun'))}</button>
      </div>`}`;
    this.updateNumbers();
  }

  private updateNumbers(): void {
    if (!this.element.isConnected || this.element.style.display === 'none') return;
    const now = performance.now();
    if (now - this.lastHudUpdateMs < 150) return;
    this.lastHudUpdateMs = now;
    const hdd = this.isHdd();
    if (!hdd) {
      const rpmEl = this.element.querySelector<HTMLElement>('[data-hud-rpm]');
      if (rpmEl) rpmEl.textContent = String(Math.round(this.ctx.engine.getMechanismState().rpm));
      return;
    }
    if (this.collapsed) return;
    const addr = simulatedAddressAt(this.simClock);
    const set = (k: string, v: string) => {
      const el = this.element.querySelector<HTMLElement>(`[data-hud-num="${k}"]`);
      if (el && el.textContent !== v) el.textContent = v;
    };
    set('lba', addr.lba.toLocaleString('en-US'));
    set('c', String(addr.c));
    set('h', String(addr.h)); // 1-based head number consistent with lbaToChs
    set('s', String(addr.s));
    void HDD_CHS;
  }

  getElement(): HTMLDivElement {
    return this.element;
  }

  dispose(): void {
    if (this.numTimer !== null) { clearInterval(this.numTimer); this.numTimer = null; }
    this.tickOff();
    for (const off of this.offs) off();
    this.destroy3DPackets();
    this.element.remove();
  }
}
