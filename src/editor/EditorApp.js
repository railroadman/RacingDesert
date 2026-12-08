// Track editor UI (dev only, src/dev/editor.html): tools, canvas interaction, inspector, problems, files.
import { Track, du } from '../track/Track.js';
import { isValidCustomId } from '../tracks/custom.js';
import { curveInfo, uToAnchor, importTrack } from './anchors.js';
import { compileModel } from './compile.js';
import { validateTrack } from './validate.js';
import { ENVS, PICKUP_TYPES } from './envs.js';
import {
  History, insertPoint, removePoint, movePoint, reverseDirection, newOvalModel, paintSection, removeSection, setEnv, addObject,
  addProp, rotateProp, normalizeModel, PROP_REACH,
} from './model.js';
import { drawEditor, fitView, toWorld, toScreen, SECTION_BAND, SECTION_COLORS } from './view2d.js';
import { turnFit, applyTurn } from './turns.js';
import { PICKUP_NAMES } from './paletteEntries.js';
import { Palette } from './Palette.js';
import { renderThumbs } from './thumbs.js';
import { PROP_BY_ID } from '../world/props/catalogData.js';
import * as api from './api.js';

const DRAFT_KEY = 'racingdesert.editor.draft';
const TOOLS = [
  ['select', 'V', 'Выбор'], ['points', 'P', 'Точки'], ['start', 'S', 'Старт'], ['sections', 'E', 'Секции'],
];
const HIT_PX = 9;
const ROT_STEP = Math.PI / 12; // R: 15°
const deg = (r) => Math.round(r * 180 / Math.PI);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
const num = (v, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString();

export class EditorApp {
  constructor(root) {
    this.root = root;
    this.$ = (sel) => root.querySelector(sel);
    this.canvas = this.$('#ed-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.view = { cx: 0, cz: 0, scale: 1, w: 1, h: 1 };
    this.tool = 'select';
    this.placing = null;   // palette entry being placed
    this.ghost = null;     // { x, z, ok, reason, u0?, u1? } under the cursor while placing
    this.ghostRot = 0;     // rotation (rad, relative to the road) for the next prop
    this.thumbImgs = new Map();
    this.sectionType = null;
    this.sel = null;
    this.drag = null;
    this.paint = null;
    this.flash = null;
    this.spaceDown = false;
    this.tracks = [];
    this.dirty = false;

    let start = null;
    try { start = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { start = null; }
    let restored = !!(start && Array.isArray(start.points) && ENVS[start.env]);
    if (restored) { try { normalizeModel(start); new Track(compileModel(start)); } catch { restored = false; } } // stale / broken draft
    this.model = restored ? start : newOvalModel('desert');
    this.history = new History(this.model);
    this.palette = new Palette(this.$('#ed-palette'), { onPick: (entry) => this.setPlacing(entry) });
    renderThumbs(this.palette.entries).then((map) => {
      this.palette.setThumbs(map);
      for (const [key, src] of map) { const img = new Image(); img.onload = () => this.draw(); img.src = src; this.thumbImgs.set(key, img); }
    }).catch((e) => this.toast(`Картинки деталей не построились: ${e.message}`, true));
    this._buildToolbar();
    this._bindCanvas();
    this._bindKeys();
    this._bindFiles();
    this.recompute();
    this._resize();
    fitView(this.view, this.track.bounds);
    this.renderPanels();
    this.draw();
    window.addEventListener('resize', () => { this._resize(); this.draw(); });
    this.refreshList();
    if (restored) this.toast('Восстановлен черновик из прошлой сессии');
  }

  // ------------------------------------------------------------------ model
  recompute() {
    this.data = compileModel(this.model);
    this.track = new Track(this.data);
    this.info = curveInfo(this.model.points);
    this.issues = validateTrack(this.data, this.model.env);
    if (!isValidCustomId(this.model.id)) this.issues.unshift({ level: 'error', code: 'id', msg: 'Задайте id трассы (a-z, 0-9, «-», 2–24 символа; не desert/neon)', u: null });
  }

  /** Replace the model; push = new undo step (false while dragging: the drag end pushes once). */
  setModel(m, push = true) {
    this.model = m;
    this.recompute();
    if (push) { this.history.push(m); this._saveDraft(); this.dirty = true; }
    this.renderPanels();
    this.draw();
  }

  _saveDraft() { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(this.model)); } catch { /* storage full / blocked */ } }

  undo() { const m = this.history.undo(); if (m) { this.sel = null; this.setModel(m, false); this._saveDraft(); } }

  redo() { const m = this.history.redo(); if (m) { this.sel = null; this.setModel(m, false); this._saveDraft(); } }

  // ------------------------------------------------------------------ canvas
  _resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.view.w = r.width; this.view.h = r.height;
    this.canvas.width = Math.round(r.width * dpr); this.canvas.height = Math.round(r.height * dpr);
    this.canvas.style.width = `${r.width}px`; this.canvas.style.height = `${r.height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      drawEditor(this.ctx, {
        view: this.view, model: this.model, data: this.data, track: this.track, sel: this.sel, tool: this.tool, paint: this.paint, flash: this.flash,
        thumbs: this.thumbImgs, ghost: this.ghost, placing: this.placing, ghostRot: this.ghostRot,
      });
    });
  }

  _mouse(e) {
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [x, z] = toWorld(this.view, sx, sy);
    return { sx, sy, x, z };
  }

  /** What is under the cursor: point > object > start > section band. */
  _hit({ sx, sy, x, z }) {
    const near = (wx, wz, r = HIT_PX) => { const [px, py] = toScreen(this.view, wx, wz); return Math.hypot(px - sx, py - sy) <= r; };
    for (let i = this.model.points.length - 1; i >= 0; i--) if (near(...this.model.points[i])) return { kind: 'point', i };
    for (let i = this.data.props.length - 1; i >= 0; i--) {
      const o = this.data.props[i], p = this.track.pointAt(o.u, o.offset), def = PROP_BY_ID[o.type];
      if (near(p.x, p.z, Math.max(HIT_PX, (def?.r || 1) * this.view.scale))) return { kind: 'props', i };
    }
    for (const list of ['pickups', 'barrels']) {
      for (let i = this.data[list].length - 1; i >= 0; i--) {
        const o = this.data[list][i], p = this.track.pointAt(o.u, o.offset);
        if (near(p.x, p.z)) return { kind: list, i };
      }
    }
    const pr = this.track.project(x, z);
    for (let i = this.data.ramps.length - 1; i >= 0; i--) {
      const r = this.data.ramps[i];
      const along = du(pr.u, r.u) * this.track.length;
      if (along >= -1 && along <= r.length + 1 && Math.abs(pr.offset - r.offset) <= r.width / 2) return { kind: 'ramps', i };
    }
    const hw = this.track.halfWidth;
    if (Math.abs(du(pr.u, this.data.start.u)) * this.track.length < Math.max(2, 6 / this.view.scale) && pr.dist < hw) return { kind: 'start' };
    if (pr.offset < -hw - 0.5 && pr.offset > -hw - SECTION_BAND - 3) {
      const i = this.data.sections.indexOf(this.track.sectionAt(pr.u));
      if (i >= 0) return { kind: 'section', i };
    }
    return null;
  }

  _onRoad(m, extra = 4) { const pr = this.track.project(m.x, m.z); return pr.dist <= this.track.halfWidth + extra ? pr : null; }

  _bindCanvas() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.shiftKey && this._rotate((e.deltaY || e.deltaX) * 0.005, true)) return; // Shift+wheel turns the prop
      const m = this._mouse(e);
      const k = Math.exp(-e.deltaY * 0.0015);
      this.view.scale = Math.max(0.15, Math.min(40, this.view.scale * k));
      const [x2, z2] = toWorld(this.view, m.sx, m.sy);
      this.view.cx += m.x - x2; this.view.cz += m.z - z2;
      this.draw();
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', (e) => this._up(e));
    c.addEventListener('pointerleave', () => { if (this.ghost) { this.ghost = null; this.draw(); } });
  }

  /** Palette pick: entry to place (null = back to the select tool). */
  setPlacing(entry) {
    this.placing = entry;
    this.ghost = null;
    if (!entry) this.palette.select(null);
    this.setTool(entry ? 'place' : 'select');
  }

  /** Turn fit for the ghost, cached per preset / 5 m of road / model version. */
  _fit(presetId, u) {
    const key = `${presetId}:${Math.round(u * this.track.length / 5)}`;
    if (this._fitCache?.key !== key || this._fitCache.model !== this.model) this._fitCache = { key, model: this.model, fit: turnFit(this.model, presetId, u) };
    return this._fitCache.fit;
  }

  /** Ghost under the cursor while placing. */
  _hover(m) {
    const e = this.placing;
    if (!e) return;
    const pr = this.track.project(m.x, m.z);
    const hw = this.track.halfWidth;
    let g = { x: m.x, z: m.z, ok: true, reason: '' };
    if (e.kind === 'prop') {
      if (pr.dist > hw + PROP_REACH) g = { ...g, ok: false, reason: `Слишком далеко от дороги (макс. ${PROP_REACH} м от края)` };
      else { const p = this.track.pointAt(pr.u, pr.offset); g = { ...g, x: p.x, z: p.z, u: pr.u }; }
    } else if (e.kind === 'turn') {
      const f = pr.dist <= hw + 10 ? this._fit(e.ref, pr.u) : { ok: false, reason: 'Наведите на дорогу' };
      g = { ...g, ok: f.ok, reason: f.reason || '', u0: f.u0, u1: f.u1 };
    } else if (pr.dist > hw + 4) g = { ...g, ok: false, reason: 'Наведите на дорогу' };
    this.ghost = g;
    this.draw();
  }

  /** Place the picked palette entry at the cursor. */
  _place(m) {
    const e = this.placing;
    const pr = this.track.project(m.x, m.z);
    const hw = this.track.halfWidth;
    if (e.kind === 'prop') {
      if (pr.dist > hw + PROP_REACH) { this.toast(`Слишком далеко от дороги (макс. ${PROP_REACH} м от края)`, true); return; }
      const next = addProp(this.model, e.ref, pr.u, pr.offset, this.ghostRot);
      this.sel = { kind: 'props', i: next.props.length - 1 };
      this.setModel(next);
    } else if (e.kind === 'turn') {
      const f = pr.dist <= hw + 10 ? this._fit(e.ref, pr.u) : { ok: false, reason: 'Кликните по дороге' };
      if (!f.ok) { this.toast(f.reason, true); return; }
      this.sel = null;
      this.setModel(applyTurn(this.model, e.ref, pr.u));
      this.toast(`${e.name}: готово (Ctrl+Z — отменить)`);
    } else {
      if (pr.dist > hw + 4) return;
      if (e.kind === 'section') {
        this.paint = { from: pr.u, to: pr.u, u0: pr.u, type: e.ref };
        this.drag = { kind: 'paint' };
      } else {
        const list = e.kind === 'pickup' ? 'pickups' : e.kind;
        const next = addObject(this.model, list, pr.u, pr.offset, e.kind === 'pickup' ? { type: e.ref } : {});
        this.sel = { kind: list, i: next[list].length - 1 };
        this.setModel(next);
      }
    }
    this._hover(m);
  }

  /** Turn the ghost while placing a prop, else the selected prop. @returns {boolean} handled */
  _rotate(dRad, live = false) {
    if (this.placing?.kind === 'prop') { this.ghostRot = rotateProp({ props: [{ rot: this.ghostRot }] }, 0, dRad).props[0].rot; this.draw(); return true; }
    if (this.sel?.kind === 'props' && this.model.props[this.sel.i]) {
      clearTimeout(this._rotT);
      this.setModel(rotateProp(this.model, this.sel.i, dRad), !live);
      if (live) this._rotT = setTimeout(() => this.setModel(this.model, true), 400); // one undo step per wheel gesture
      return true;
    }
    return false;
  }

  _down(e) {
    const m = this._mouse(e);
    this.canvas.setPointerCapture(e.pointerId);
    this.flash = null;
    if (e.button === 1 || e.button === 2 || (e.button === 0 && this.spaceDown)) { this.drag = { kind: 'pan', sx: m.sx, sy: m.sy }; return; }
    if (e.button !== 0) return;
    const t = this.tool;
    if (t === 'place') { this._place(m); return; }
    const hit = this._hit(m);
    if (t === 'select' || t === 'points') {
      if (hit && hit.kind === 'point') return this._grab(hit, m);
      if (t === 'points') {
        const pr = this._onRoad(m, 10);
        if (!pr) { this.sel = null; this.renderPanels(); this.draw(); return; }
        const a = uToAnchor(this.info, pr.u);
        const next = insertPoint(this.model, a.seg, a.t);
        this.sel = { kind: 'point', i: a.seg + 1 };
        this.setModel(next, false);
        this.drag = { kind: 'point', i: a.seg + 1, moved: true };
        return;
      }
      if (hit) return this._grab(hit, m);
      this.sel = null; this.renderPanels();
      this.drag = { kind: 'pan', sx: m.sx, sy: m.sy };
      this.draw();
      return;
    }
    const pr = this._onRoad(m);
    if (!pr) return;
    if (t === 'start') {
      const next = clone(this.model);
      next.start = uToAnchor(this.info, pr.u);
      this.sel = { kind: 'start' };
      this.setModel(next);
    } else if (t === 'sections') {
      this.paint = { from: pr.u, to: pr.u, u0: pr.u, type: this._sectionType() };
      this.drag = { kind: 'paint' };
    }
  }

  _grab(hit, m) {
    this.sel = hit;
    this.drag = { kind: hit.kind, i: hit.i, moved: false, sx: m.sx, sy: m.sy };
    this.renderPanels();
    this.draw();
  }

  _move(e) {
    const d = this.drag;
    const m = this._mouse(e);
    if (!d) { this._hover(m); return; }
    if (d.kind === 'pan') {
      this.view.cx -= (m.sx - d.sx) / this.view.scale; this.view.cz -= (m.sy - d.sy) / this.view.scale;
      d.sx = m.sx; d.sy = m.sy;
      this.draw();
      return;
    }
    if (d.kind === 'paint') {
      const pr = this.track.project(m.x, m.z);
      const fwd = du(pr.u, this.paint.u0) >= 0;
      this.paint.from = fwd ? this.paint.u0 : pr.u;
      this.paint.to = fwd ? pr.u : this.paint.u0;
      this.draw();
      return;
    }
    if (!d.moved && Math.hypot(m.sx - d.sx, m.sy - d.sy) < 3) return;
    d.moved = true;
    if (d.kind === 'point') {
      this.setModel(movePoint(this.model, d.i, m.x, m.z), false);
    } else if (d.kind === 'start') {
      const next = clone(this.model);
      next.start = uToAnchor(this.info, this.track.project(m.x, m.z).u);
      this.setModel(next, false);
    } else if (d.kind === 'barrels' || d.kind === 'pickups' || d.kind === 'ramps') {
      const pr = this.track.project(m.x, m.z);
      const next = clone(this.model);
      const o = next[d.kind][d.i];
      const lim = next.width / 2 - 1;
      const off = d.kind === 'ramps' ? o.offset : Math.max(-lim, Math.min(lim, Math.round(pr.offset * 10) / 10));
      Object.assign(o, uToAnchor(this.info, pr.u, off));
      this.setModel(next, false);
    } else if (d.kind === 'props') {
      const pr = this.track.project(m.x, m.z);
      const next = clone(this.model);
      const lim = next.width / 2 + PROP_REACH;
      Object.assign(next.props[d.i], uToAnchor(this.info, pr.u, Math.max(-lim, Math.min(lim, Math.round(pr.offset * 10) / 10))));
      this.setModel(next, false);
    }
  }

  _up(e) {
    const d = this.drag;
    this.drag = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (d.kind === 'paint') {
      const p = this.paint;
      this.paint = null;
      if ((p.to - p.from + 1) % 1 * this.track.length >= 5) {
        const next = paintSection(this.model, p.type, p.from, p.to);
        this.sel = null;
        this.setModel(next);
      } else this.draw();
      return;
    }
    if (d.kind !== 'pan' && d.moved) this.setModel(this.model, true);
  }

  // ------------------------------------------------------------------ keys
  _bindKeys() {
    window.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); this.save(); return; }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.redo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === ' ') { this.spaceDown = true; e.preventDefault(); return; }
      const tool = TOOLS.find(([, key]) => key.toLowerCase() === k);
      if (tool) { if (this.placing) this.setPlacing(null); this.setTool(tool[0]); return; }
      if (k === 'delete' || k === 'backspace') { e.preventDefault(); this.deleteSelected(); return; }
      if (k === 'r') { this._rotate(ROT_STEP); return; }
      if (k === 'escape') { if (this.placing) this.setPlacing(null); else { this.sel = null; this.renderPanels(); this.draw(); } return; }
      if (k === 'f') { fitView(this.view, this.track.bounds); this.draw(); return; }
      if (k === '?' || k === 'h') this.$('#ed-help').classList.toggle('is-on');
    });
    window.addEventListener('keyup', (e) => { if (e.key === ' ') this.spaceDown = false; });
  }

  setTool(t) {
    this.tool = t;
    for (const b of this.root.querySelectorAll('[data-tool]')) b.classList.toggle('is-on', b.dataset.tool === t);
    this.$('#ed-sub-sections').hidden = t !== 'sections';
    this.canvas.dataset.tool = t;
    this.draw();
  }

  _sectionType() {
    const types = ENVS[this.model.env].sections;
    return types.includes(this.sectionType) ? this.sectionType : types[1] || types[0];
  }

  deleteSelected() {
    const s = this.sel;
    if (!s) return;
    let next = null;
    if (s.kind === 'point') {
      next = removePoint(this.model, s.i);
      if (next === this.model) { this.toast('Минимум 4 точки'); return; }
    } else if (s.kind === 'section') {
      next = removeSection(this.model, s.i);
      if (next === this.model) { this.toast('Последнюю секцию удалить нельзя'); return; }
    } else if (s.kind === 'ramps' || s.kind === 'barrels' || s.kind === 'pickups' || s.kind === 'props') {
      next = clone(this.model);
      next[s.kind].splice(s.i, 1);
    }
    if (!next) return;
    this.sel = null;
    this.setModel(next);
  }

  // ------------------------------------------------------------------ toolbar / panels
  _buildToolbar() {
    const tb = this.$('#ed-tools');
    tb.innerHTML = TOOLS.map(([id, key, name]) => `<button type="button" data-tool="${id}" title="${name} (${key})"><b>${key}</b><span>${name}</span></button>`).join('')
      + '<div id="ed-sub-sections" class="ed-sub" hidden></div>'
      + '<p class="ed-muted" style="margin-top:8px;font-size:11px">Детали, повороты, бочки и пикапы — в ленте снизу</p>';
    tb.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tool) { if (this.placing) this.setPlacing(null); this.setTool(b.dataset.tool); }
      if (b.dataset.sec) { this.sectionType = b.dataset.sec; this._markSub(); }
    });
    this.setTool('select');
  }

  _markSub() {
    const st = this._sectionType();
    for (const b of this.root.querySelectorAll('[data-sec]')) b.classList.toggle('is-on', b.dataset.sec === st);
  }

  renderPanels() {
    const m = this.model;
    // section type buttons follow the env
    this.$('#ed-sub-sections').innerHTML = ENVS[m.env].sections.map((t) => `<button type="button" data-sec="${t}"><i style="background:${SECTION_COLORS[t]}"></i>${t}</button>`).join('');
    this._markSub();
    this.palette.setEnv(m.env);
    this._renderTrackPanel();
    this._renderSelPanel();
    this._renderIssues();
    const id = isValidCustomId(m.id) ? m.id : '<id>';
    this.$('#ed-sim').textContent = `node scripts/race-sim.mjs 3 4 http://127.0.0.1:5173/ "track=${id}"`;
    this.$('#ed-stats').textContent = `${Math.round(this.data.length)} м · ${m.points.length} точек · ${this.data.sections.length} секций · ${this.data.pickups.length} пикапов · ${this.data.props.length} деталей`;
  }

  _renderTrackPanel() {
    const m = this.model;
    const box = this.$('#ed-track');
    if (box.contains(document.activeElement)) return; // do not clobber a field being edited
    box.innerHTML = `
      <label>id <input data-f="id" value="${esc(m.id)}" placeholder="my-track" spellcheck="false" class="${isValidCustomId(m.id) ? '' : 'is-bad'}"></label>
      <label>Название <input data-f="name" value="${esc(m.name)}" placeholder="Дюны"></label>
      <label>Подзаголовок <input data-f="subtitle" value="${esc(m.subtitle.join(', '))}" placeholder="через запятую"></label>
      <label>Окружение <select data-f="env">${Object.entries(ENVS).map(([k, e]) => `<option value="${k}"${k === m.env ? ' selected' : ''}>${e.name}</option>`).join('')}</select></label>
      <div class="ed-row">
        <label>Ширина, м <input data-f="width" type="number" min="10" max="24" step="1" value="${m.width}"></label>
        <label>Круги <input data-f="laps" type="number" min="1" max="10" step="1" value="${m.laps}"></label>
      </div>`;
    box.onchange = (e) => {
      const f = e.target.dataset.f;
      if (!f) return;
      const v = e.target.value;
      let next = clone(this.model);
      if (f === 'id') next.id = v.trim().toLowerCase();
      else if (f === 'name') next.name = v.trim();
      else if (f === 'subtitle') next.subtitle = v.split(',').map((s) => s.trim()).filter(Boolean);
      else if (f === 'env') next = setEnv(next, v);
      else if (f === 'width') next.width = Math.max(10, Math.min(24, Math.round(+v) || 16));
      else if (f === 'laps') next.laps = Math.max(1, Math.min(10, Math.round(+v) || 5));
      e.target.blur();
      this.setModel(next);
    };
  }

  _renderSelPanel() {
    const box = this.$('#ed-sel');
    const s = this.sel;
    const m = this.model;
    const del = '<button type="button" data-act="delete" class="ed-danger">Удалить (Del)</button>';
    let html = '<p class="ed-muted">Ничего не выбрано. Клик по точке, объекту, линии старта или цветной полосе секции.</p>';
    if (s?.kind === 'point') {
      const [x, z] = m.points[s.i];
      html = `<h4>Точка ${s.i}</h4><div class="ed-row"><label>x <input data-p="x" type="number" step="0.5" value="${num(x, 2)}"></label><label>z <input data-p="z" type="number" step="0.5" value="${num(z, 2)}"></label></div>${del}`;
    } else if (s?.kind === 'start') {
      html = `<h4>Старт</h4><p class="ed-muted">s = ${num(this.data.start.s)} м. Чекпоинты ставятся сами (¼, ½, ¾ круга).</p><button type="button" data-act="reverse">Развернуть направление</button>`;
    } else if (s?.kind === 'section') {
      const sec = this.data.sections[s.i], ms = m.sections[s.i];
      if (!sec) { this.sel = null; return this._renderSelPanel(); }
      const env = ENVS[m.env];
      const len = ((sec.to - sec.from + 1) % 1) * this.data.length;
      const extra = Object.entries(ms.extra || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
      html = `<h4>Секция</h4>
        <label>Тип <select data-s="type">${env.sections.map((t) => `<option${t === sec.type ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Ограждение <select data-s="kind"><option value="">по умолчанию (${env.defaultKind[sec.type] || 'concrete'})</option>${env.barrierKinds.map((k) => `<option${k === ms.kind ? ' selected' : ''}>${k}</option>`).join('')}</select></label>
        <p class="ed-muted">${num(len, 0)} м${extra ? ` · ${esc(extra)}` : ''}</p>${del}`;
    } else if (s?.kind === 'props') {
      const o = m.props[s.i];
      if (!o) { this.sel = null; return this._renderSelPanel(); }
      const lim = m.width / 2 + PROP_REACH;
      html = `<h4>${esc(PROP_BY_ID[o.type]?.name || o.type)}</h4>
        <div class="ed-row"><label>Смещение, м (+ вправо) <input data-q="offset" type="number" step="0.5" min="${-lim}" max="${lim}" value="${o.offset}"></label>
        <label>Поворот, ° <input data-q="rot" type="number" step="15" value="${deg(o.rot)}"></label></div>
        <p class="ed-muted">R — повернуть на 15°, Shift+колесо — плавно.</p>${del}`;
    } else if (s && ['ramps', 'barrels', 'pickups'].includes(s.kind)) {
      const o = m[s.kind][s.i];
      if (!o) { this.sel = null; return this._renderSelPanel(); }
      const title = { ramps: 'Рампа', barrels: 'Бочка', pickups: 'Пикап' }[s.kind];
      const lim = m.width / 2 - 1;
      let fields = `<label>Смещение, м (+ вправо) <input data-o="offset" type="number" step="0.1" min="${-lim}" max="${lim}" value="${o.offset}"></label>`;
      if (s.kind === 'pickups') fields = `<label>Тип <select data-o="type">${PICKUP_TYPES.map((t) => `<option value="${t}"${t === o.type ? ' selected' : ''}>${PICKUP_NAMES[t]}</option>`).join('')}</select></label>${fields}`;
      if (s.kind === 'ramps') fields += `<div class="ed-row"><label>Длина <input data-o="length" type="number" step="0.5" min="4" max="20" value="${o.length}"></label><label>Высота <input data-o="height" type="number" step="0.1" min="0.3" max="3" value="${o.height}"></label><label>Ширина <input data-o="width" type="number" step="0.5" min="4" max="${m.width}" value="${o.width}"></label></div>`;
      html = `<h4>${title}</h4>${fields}${del}`;
    }
    box.innerHTML = html;
    box.onclick = (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'delete') this.deleteSelected();
      if (act === 'reverse') this.setModel(reverseDirection(this.model));
    };
    box.onchange = (e) => {
      const t = e.target, next = clone(this.model);
      if (t.dataset.p) {
        const [x, z] = next.points[s.i];
        this.setModel(movePoint(next, s.i, t.dataset.p === 'x' ? +t.value : x, t.dataset.p === 'z' ? +t.value : z));
      } else if (t.dataset.s === 'type') {
        next.sections[s.i].type = t.value; next.sections[s.i].extra = {};
        this.setModel(next);
      } else if (t.dataset.s === 'kind') {
        next.sections[s.i].kind = t.value || null;
        this.setModel(next);
      } else if (t.dataset.q) {
        const o = next.props[s.i];
        if (t.dataset.q === 'offset') { const lim = next.width / 2 + PROP_REACH; o.offset = Math.max(-lim, Math.min(lim, +t.value || 0)); }
        else o.rot = rotateProp({ props: [{ rot: 0 }] }, 0, (+t.value || 0) * Math.PI / 180).props[0].rot;
        this.setModel(next);
      } else if (t.dataset.o) {
        const o = next[s.kind][s.i];
        if (t.dataset.o === 'type') o.type = t.value;
        else if (t.dataset.o === 'offset') { const lim = next.width / 2 - 1; o.offset = Math.max(-lim, Math.min(lim, +t.value || 0)); }
        else o[t.dataset.o] = +t.value || o[t.dataset.o];
        this.setModel(next);
      }
    };
  }

  _renderIssues() {
    const box = this.$('#ed-issues');
    const errs = this.issues.filter((i) => i.level === 'error').length, warns = this.issues.length - errs;
    this.$('#ed-issues-head').innerHTML = errs ? `<b class="ed-err">${errs} ошиб.</b> · ${warns} предупр.` : warns ? `${warns} предупр.` : '<b class="ed-ok">Проблем нет</b>';
    box.innerHTML = this.issues.map((i, k) => `<li class="is-${i.level}" data-k="${k}"${i.u == null ? '' : ' title="Показать на трассе"'}>${esc(i.msg)}</li>`).join('');
    box.onclick = (e) => {
      const li = e.target.closest('li');
      const issue = li && this.issues[+li.dataset.k];
      if (!issue) return;
      if (issue.code === 'id') { this.$('[data-f="id"]')?.focus(); return; }
      if (issue.u == null) return;
      const p = this.track.pointAt(issue.u, 0);
      this.view.cx = p.x; this.view.cz = p.z;
      this.view.scale = Math.max(this.view.scale, 2.5);
      this.flash = { u: issue.u, level: issue.level };
      this.draw();
    };
  }

  toast(msg, bad = false) {
    const t = this.$('#ed-toast');
    t.textContent = msg;
    t.className = bad ? 'is-on is-bad' : 'is-on';
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { t.className = ''; }, 3200);
  }

  // ------------------------------------------------------------------ files
  _bindFiles() {
    this.$('#ed-files').addEventListener('click', (e) => {
      const act = e.target.closest('[data-file]')?.dataset.file;
      if (act === 'new') this.newTrack();
      if (act === 'save') this.save();
      if (act === 'saveas') this.saveAs();
      if (act === 'drive') this.testDrive();
      if (act === 'fit') { fitView(this.view, this.track.bounds); this.draw(); }
    });
    this.$('#ed-open').addEventListener('change', (e) => { const id = e.target.value; e.target.value = ''; if (id) this.open(id); });
  }

  async refreshList() {
    try {
      this.tracks = await api.listTracks();
    } catch (e) {
      this.toast(`Нет связи с dev-сервером: ${e.message}`, true);
      return;
    }
    const opt = (t) => `<option value="${esc(t.id)}">${esc(t.name)} (${esc(t.id)})</option>`;
    this.$('#ed-open').innerHTML = '<option value="">Открыть…</option>'
      + `<optgroup label="Шаблоны (встроенные)">${this.tracks.filter((t) => t.builtin).map(opt).join('')}</optgroup>`
      + `<optgroup label="Свои трассы">${this.tracks.filter((t) => !t.builtin).map(opt).join('')}</optgroup>`;
  }

  newTrack() {
    const m = newOvalModel(this.model.env);
    this.sel = null;
    this.setModel(m);
    fitView(this.view, this.track.bounds);
    this.draw();
    this.toast('Новая трасса: овал. Задайте id и форму.');
  }

  async open(id) {
    try {
      const data = await api.loadTrack(id);
      const builtin = this.tracks.find((t) => t.id === id)?.builtin;
      const m = normalizeModel(importTrack(data, builtin ? id : undefined));
      if (builtin) { // built-in tracks are templates: saved only under a new id
        const t = this.tracks.find((x) => x.id === id);
        m.id = ''; m.name = `${t.name} (копия)`;
        m.subtitle = [];
      }
      this.sel = null;
      this.setModel(m);
      this.dirty = false;
      fitView(this.view, this.track.bounds);
      this.draw();
      this.toast(builtin ? `Шаблон «${id}»: сохраните под новым id` : `Открыта «${id}»`);
    } catch (e) {
      this.toast(`Не удалось открыть: ${e.message}`, true);
    }
  }

  /** @returns {Promise<boolean>} saved */
  async save() {
    const m = this.model;
    if (!isValidCustomId(m.id)) { this.toast('Задайте корректный id (a-z, 0-9, «-»; не desert/neon)', true); this.$('[data-f="id"]')?.focus(); return false; }
    const errs = this.issues.filter((i) => i.level === 'error');
    if (errs.length) { this.toast(`Нельзя сохранить: ${errs[0].msg}`, true); return false; }
    const exists = this.tracks.some((t) => t.id === m.id && !t.builtin);
    if (exists && this._savedId !== m.id && !window.confirm(`Трасса «${m.id}» уже есть. Перезаписать?`)) return false;
    try {
      await api.saveTrack(m.id, this.data);
      this._savedId = m.id;
      this.dirty = false;
      this.toast(`Сохранено: src/tracks/custom/${m.id}.json`);
      this.refreshList();
      return true;
    } catch (e) {
      this.toast(`Ошибка сохранения: ${e.message}`, true);
      return false;
    }
  }

  saveAs() {
    const next = clone(this.model);
    next.id = '';
    this._savedId = null;
    this.setModel(next);
    this.toast('Введите новый id и нажмите «Сохранить»');
    this.$('[data-f="id"]')?.focus();
  }

  async testDrive() {
    if (!(await this.save())) return;
    window.open(`/?track=${encodeURIComponent(this.model.id)}&autostart`, '_blank');
  }
}
