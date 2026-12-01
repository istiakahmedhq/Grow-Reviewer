(() => {
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];

// type -> [name, colour, lane]
const TYPES = {
  bar: ["Bar", "#f5b041", "text"], caption: ["Caption", "#f7dc6f", "text"], headline: ["Headline", "#f8c471", "text"],
  cut: ["Cut", "#ec7063", "cut"],
  graphic: ["Motion graphic", "#a98bf5", "graphic"], animation: ["Animation", "#bb8fce", "graphic"], panel: ["Panel", "#c39bd3", "graphic"], zoom: ["Zoom", "#d7a5e8", "graphic"],
  image: ["Image", "#5dade2", "image"], broll: ["B-roll", "#48c9b0", "image"], screenshot: ["Screenshot", "#76d7c4", "image"],
  insert: ["Insert", "#f1948a", "insert"], definition: ["Definition card", "#f9e79f", "insert"], logo: ["Logo", "#f5b7b1", "insert"],
  sfx: ["Sound effect", "#85c1e9", "audio"], music: ["Music", "#7fb3d5", "audio"] };
const LANES = [["text", "Text + captions"], ["cut", "Cuts"], ["graphic", "Graphics"], ["image", "Images + B-roll"], ["insert", "Inserts"], ["audio", "Sound"], ["ctx", "Sections"], ["note", "My notes"]];
const tinfo = k => TYPES[k] || [k ? k[0].toUpperCase() + k.slice(1) : "Edit", "#aeb6bf", "insert"];
const NAME = k => tinfo(k)[0], COL = k => tinfo(k)[1], LANE = k => tinfo(k)[2];
const TAGS = ["Wording", "Timing", "Colour", "Remove", "Add", "Image", "Design", "Audio"];
const fps = () => (S.man && +S.man.fps > 0 && +S.man.fps) || 29.97;           // the preview's frame rate (manifest "fps"), for , and .
const STATUS = { preview: "Waiting for your review", changes: "Changes sent to Claude", approved: "Approved - final rendering", final: "Final delivered" };

// Embedded in another app (Edit Studio's Preview stage): /v2/?embed=1&base=/rv&id=<project>&v=<version>. No header; the host app has the buttons.
const Q = new URLSearchParams(location.search), EMBED = Q.has("embed"), BASE = Q.get("base") || "";
const V = EMBED && Q.get("v") || null, VQ = V ? "?v=" + encodeURIComponent(V) : "";     // one trial version of the edit: its timeline and its notes
if (EMBED) document.body.classList.add("embed");
// the creator's accent colour: embedded, the Studio sets it on this page; on its own (Edit Review) it comes from /api/brand (creator setup),
// set the same way (--accent, --accent2 a touch lighter, --accentBg a 14% wash). None set: v2.css's default stays.
function applyAccent(c) {
  c = typeof c === "string" ? c.trim() : ""; if (!c || !(window.CSS && CSS.supports && CSS.supports("color", c))) return;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c); let x = m && m[1]; if (x && x.length === 3) x = [...x].map(d => d + d).join("");
  const rgb = x ? [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)) : null, de = document.documentElement.style;
  de.setProperty("--accent", c);
  de.setProperty("--accent2", rgb ? `rgb(${rgb.map(v => Math.round(v + (255 - v) * .14)).join(",")})` : `color-mix(in srgb,${c} 86%,#fff)`);
  de.setProperty("--accentBg", rgb ? `rgba(${rgb.join(",")},.14)` : `color-mix(in srgb,${c} 14%,transparent)`);
}
if (!EMBED) fetch("/api/brand").then(r => r.ok ? r.json() : null).then(b => applyAccent(b && b.accent)).catch(() => {});
// notes: the ones shown here (this version), the other versions' (kept so a whole-list save never drops them), ids deleted here but not yet saved,
// ids changed here and not yet saved (dirty: id -> the rev of its last change), ids the server has (known), a local change counter (rev) and the
// last rev the server has. merge: does the server merge by id ({notes, deleted}) or keep exactly what it gets?
let S = { id: null, man: null, notes: [], other: [], deleted: new Set(), dirty: new Map(), known: new Set(), rev: 0, savedRev: 0, merge: null, list: [], pps: 4, filter: "open", editFilter: "all", version: "edited", sel: null, tag: null, editingId: null, locked: false, evPicked: false, confirmDel: null, pf: "review" };
const video = $("#video");

const fmt = t => { t = Math.max(0, t || 0); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60); return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`; };
const fmt1 = t => { const r = Math.round(Math.max(0, t || 0) * 10) / 10, w = Math.floor(r), f = Math.round((r - w) * 10); return fmt(w) + (f ? "." + f : ""); };   // 1:30 or 1:30.5
// "1:30", "1:30.5", "90", "12.5", "1:02:03" -> seconds; "" -> null; anything else -> NaN
const parseT = v => { v = String(v || "").trim().replace(",", "."); if (!v) return null; if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(v)) return NaN; return v.split(":").map(Number).reduce((a, x) => a * 60 + x, 0); };
// the end of a note's stretch: after the start, inside the video. "1.30" with no colon is seconds, unless that's before the start and 1 min 30
// is inside the video: then 1 min 30. Anything else before the start is an error, never quietly moved.
function parseEnd(v, t) {
  let x = parseT(v); if (x === null) return { t1: null }; if (isNaN(x)) return { err: "Type the end time like 1:30" };
  const m = String(v).trim().match(/^(\d+)[.,](\d\d)$/), ms = m ? +m[1] * 60 + +m[2] : 0;
  if (m && x <= t + 0.05 && +m[2] < 60 && ms > t + 0.05 && ms <= dur() + 0.5) x = ms;
  if (x <= t + 0.05) return { err: `The end has to be after the start (${fmt1(t)})` };
  return { t1: Math.round(Math.min(x, dur()) * 100) / 100 };
}
const uid = () => "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const dur = () => (S.man && S.man.duration) || 1;
const noteEvIds = n => Array.isArray(n.eventIds) && n.eventIds.length ? n.eventIds.filter(x => typeof x === "string") : n.eventId ? [n.eventId] : [];
const openNotes = () => S.notes.filter(n => n.status !== "done");
const ago = ms => { const s = (Date.now() - ms) / 1000; if (s < 90) return "just now"; if (s < 3600) return Math.round(s / 60) + " min ago"; if (s < 86400) return Math.round(s / 3600) + " h ago"; return Math.round(s / 86400) + " d ago"; };
async function api(p, opt) {
  const r = await fetch(BASE + p, opt); let d = null; try { d = await r.json(); } catch {}
  if (!r.ok) { const e = new Error((d && d.error) || "The app answered " + r.status); e.status = r.status; throw e; }
  return d;
}
// ---------- motion: pop-ups open and close with a spring, like macOS sheets and popovers ----------
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");
function popIn(el) { clearTimeout(el._out); el.classList.remove("out", "hidden"); }
function popOut(el, ms) {
  if (el.classList.contains("hidden") || el.classList.contains("out")) return;
  if (REDUCED.matches) { el.classList.add("hidden"); return; }
  el.classList.add("out"); clearTimeout(el._out);
  el._out = setTimeout(() => { if (el.classList.contains("out")) { el.classList.remove("out"); el.classList.add("hidden"); } }, ms || 180);
}
(() => {   // every <dialog>: fade/scale out on Close, Cancel, Esc or a click on the dimmed backdrop
  const close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.close = function (v) {
    if (!this.open || this.classList.contains("out")) return;
    if (REDUCED.matches) return close.call(this, v);
    this.classList.add("out"); setTimeout(() => { this.classList.remove("out"); close.call(this, v); }, 200);
  };
  document.querySelectorAll("dialog").forEach(d => {
    d.addEventListener("cancel", e => { e.preventDefault(); d.close(); });
    d.addEventListener("mousedown", e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } });
  });
})();
function toast(msg, ms) { const t = $("#toast"); t.textContent = msg; popIn(t); t.style.animation = "none"; void t.offsetWidth; t.style.animation = ""; clearTimeout(toast.t); toast.t = setTimeout(() => popOut(t, 220), ms || 2200); }

// ---------- video picker ----------
async function refreshList() { try { S.list = ((await api("/api/projects")) || []).sort((a, b) => (b.updated || 0) - (a.updated || 0)); } catch { S.list = S.list || []; } renderPicker(); }
function renderPicker() {
  const q = $("#pickSearch").value.toLowerCase();
  const rows = S.list.filter(p => (S.pf === "all" || p.status === "preview" || p.status === "changes" || p.id === S.id) && (!q || (p.title + " " + p.id).toLowerCase().includes(q)));
  $("#pickList").innerHTML = rows.length ? rows.map(p => `<div class="pItem ${p.id === S.id ? "cur" : ""}" data-id="${p.id}"><span class="sdot ${p.status}"></span>
    <div class="pt"><div>${esc(p.title)}</div><small>${STATUS[p.status] || p.status} · ${fmt(p.duration)}${p.updated ? " · " + ago(p.updated) : ""}</small></div>
    ${p.open ? `<span class="pc">${p.open} open</span>` : ""}</div>`).join("") : `<div class="empty">Nothing waiting for review. <a href="#" id="pfAll" style="color:var(--accent)">Show all videos</a></div>`;
  $$("#pickList .pItem").forEach(el => el.onclick = () => { closePicker(); if (el.dataset.id !== S.id) { location.hash = el.dataset.id; } });
  const a = $("#pfAll"); if (a) a.onclick = e => { e.preventDefault(); setPF("all"); };
}
function setPF(f) { S.pf = f; $$(".pickFilters button").forEach(b => b.classList.toggle("on", b.dataset.pf === f)); renderPicker(); }
$$(".pickFilters button").forEach(b => b.onclick = () => setPF(b.dataset.pf));
function openPicker() {
  refreshList(); const m = $("#pickMenu"); popIn(m); $("#pickSearch").value = ""; setTimeout(() => $("#pickSearch").focus(), 20);
  m.style.top = NARROW.matches ? Math.round($("#pickBtn").getBoundingClientRect().bottom + 6) + "px" : "";   // narrow: pinned to the frame's sides, just under the button
}
function closePicker() { popOut($("#pickMenu"), 150); }
$("#pickBtn").onclick = e => { e.stopPropagation(); ($("#pickMenu").classList.contains("hidden") || $("#pickMenu").classList.contains("out")) ? openPicker() : closePicker(); };
$("#pickSearch").oninput = renderPicker;
document.addEventListener("click", e => { if (!e.target.closest(".picker")) closePicker(); });

// ---------- load ----------
async function init() {
  setInterval(pollNotes, 4000);                 // pick up Claude's replies and done marks while the page stays open
  if (EMBED) { await load(Q.get("id")); return; }
  await refreshList();
  const want = location.hash.slice(1) || (S.list.find(p => p.status === "preview" || p.status === "changes") || S.list[0] || {}).id;
  if (want) await load(want); else { $("#pickTitle").textContent = "No videos yet"; }
  window.addEventListener("hashchange", () => { const id = location.hash.slice(1); if (id && id !== S.id) load(id); });
}
async function load(id) {
  await flush(); clearTimeout(saveTimer); saveTimer = null; failed = false;     // finish saving this video's notes before switching (unsent ones stay in this browser)
  let d; try { d = await api("/api/projects/" + id + VQ); } catch (e) { toast(e.status === 404 ? "That video isn't in the app" : "Can't reach the app: is it running?", 4000); return; }
  const man = d.manifest || {}, vv = V && Array.isArray(man.versions) && man.versions.find(x => x && x.id === V);
  S.sig = manSig(man);                                                          // which preview this is (a new one from Claude changes it)
  if (vv) for (const k of ["events", "duration", "sections", "transcript", "fps", "width", "height", "aspect"]) if (vv[k] != null) man[k] = vv[k];   // this trial version's own timeline
  S.id = id; S.man = man; S.man.events = S.man.events || []; S.sel = null; S.approval = d.approval || { status: "preview" };
  S.deleted = new Set(); S.dirty = new Map(); S.rev = S.savedRev = 0; S.confirmDel = null; fromServer(d.notes); setNotes(d.notes || []); restoreStash();
  if (!EMBED && location.hash.slice(1) !== id) history.replaceState(null, "", "#" + id);
  document.title = `${S.man.title || id} · Grow Reviewer`;
  $("#pickTitle").textContent = S.man.title || id; $("#durTime").textContent = fmt(dur()); newBar(false);
  setVersion("edited", true); if (S.cmp) buildCmpOpts(); fitStage();
  buildTags(); buildEditFilters(); buildLanes(); renderStatus(); renderAll(); resetComposer(true); restoreDraft(); fit(); tellHost();
}
// a short fingerprint of the preview: Claude's "rev" (Edit Review), the video, its length and shape, and every edit on it
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const manSig = m => hash(JSON.stringify([m.rev ?? null, (m.video && m.video.edited) || null, m.duration, m.width, m.height, m.fps ?? null, !!(m.media && m.media.edited),
  (m.events || []).map(e => e && [e.id, e.t0, e.t1, e.type, e.text])]));
// the media address for this preview: a new preview gets a new address, so the browser never plays a copy it kept of the old one
const mediaQ = () => "?" + new URLSearchParams(Object.assign(V ? { v: V } : {}, { r: S.sig || "" }));
function setVersion(v, first) {
  const ok = S.man.media || {};
  $$("#versionToggle button").forEach(b => { b.classList.toggle("on", b.dataset.v === v); if (b.dataset.v === "original") { b.disabled = !ok.original; b.title = ok.original ? "Untouched footage" : "No original footage for this video"; } });
  const msg = $("#stageMsg");
  if (!ok[v]) { msg.classList.remove("hidden"); msg.textContent = v === "edited" ? "The preview is still being prepared. Reload in a minute." : "The original footage isn't ready yet."; if (!first) return; }
  else msg.classList.add("hidden");
  const t = video.currentTime || 0, playing = !video.paused;
  S.version = v; video.src = BASE + `/media/${S.id}/${v}` + mediaQ();
  video.onloadedmetadata = () => { video.currentTime = Math.min(t, video.duration || t); if (playing) video.play(); };
}
$$("#versionToggle button").forEach(b => b.onclick = () => setVersion(b.dataset.v));

// ---------- compare: two versions side by side (off by default) ----------
// Left = the version being reviewed (notes go on it, the timeline follows it); right = any other version. One play / seek / speed drives both.
const video2 = $("#video2");
function cmpOptions() {
  const vs = Array.isArray(S.man.versions) ? S.man.versions : [], ok = S.man.media || {}, o = [];
  o.push(["edited", vs.length ? `Latest (${vs[vs.length - 1].label})` : "Latest"]);
  vs.slice(0, -1).reverse().forEach(v => { if (ok[v.id]) o.push([v.id, v.label]); });
  if (ok.original) o.push(["original", "Original"]);
  return o;
}
function setRight(v) {
  $("#cmpR").value = v; video2.src = BASE + `/media/${S.id}/${v}` + mediaQ();
  video2.onloadedmetadata = () => { video2.currentTime = Math.min(video.currentTime || 0, video2.duration || 0); if (!video.paused) video2.play().catch(() => {}); };
}
function buildCmpOpts() {
  const o = cmpOptions(), html = o.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join("");
  $("#cmpL").innerHTML = html; $("#cmpR").innerHTML = html; $("#cmpL").value = S.version;
  const other = o.find(([k]) => k !== S.version); setRight(other ? other[0] : S.version);
}
function setCompare(on) {
  if (on && !S.man) return; S.cmp = !!on; $("#stageWrap").classList.toggle("cmp", S.cmp); $("#cmpBtn").classList.toggle("on", S.cmp);
  $("#stage2").classList.toggle("hidden", !S.cmp); $("#cmpL").classList.toggle("hidden", !S.cmp); $("#versionToggle").classList.toggle("hidden", S.cmp);
  if (S.cmp) buildCmpOpts(); else video2.pause();
  fitStage();
}
function syncCmp(hard) {
  if (!S.cmp || !video2.src || video2.readyState < 1) return;
  const t = Math.min(video.currentTime, video2.duration || video.currentTime);
  if (hard || Math.abs(video2.currentTime - t) > 0.12) video2.currentTime = t;
  if (video2.playbackRate !== video.playbackRate) video2.playbackRate = video.playbackRate;
  if (video.paused !== video2.paused) { if (video.paused) video2.pause(); else video2.play().catch(() => {}); }
}
["play", "pause", "seeked", "ratechange", "timeupdate"].forEach(e => video.addEventListener(e, () => syncCmp(e === "seeked" || e === "pause")));
$("#cmpBtn").onclick = () => setCompare(!S.cmp);
$("#cmpL").onchange = () => setVersion($("#cmpL").value);
$("#cmpR").onchange = () => setRight($("#cmpR").value);

// fit the video into the free space, whatever its shape
const NARROW = matchMedia("(max-width:860px)");
function fitStage() {
  if (!S.man) return; const m = S.man, ar = m.aspect || (m.width && m.height ? m.width / m.height : 16 / 9);
  const w = $("#stageWrap"), cs = getComputedStyle(w), padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom), W = w.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  // one-column layout (narrow frame): the stage is as tall as the video needs, at most ~60% of the frame
  if (NARROW.matches) { const h = Math.max(150, Math.min(Math.round(innerHeight * 0.6), Math.round(W / ar))) + padV + "px"; if (w.style.height !== h) w.style.height = h; } else if (w.style.height) w.style.height = "";
  const H = w.clientHeight - padV;
  const W1 = S.cmp ? (W - 12) / 2 : W;
  let vw = W1, vh = W1 / ar; if (vh > H) { vh = H; vw = H * ar; }
  Object.assign($("#stage").style, { width: Math.floor(vw) + "px", height: Math.floor(vh) + "px" });
  Object.assign($("#stage2").style, { width: Math.floor(vw) + "px", height: Math.floor(vh) + "px" });
}
const onResize = () => { fitStage(); lastKey = ""; if (S.man) { const fitted = S.pps <= S.fitPps + 0.001; if (fitted) fit(); else { S.fitPps = Math.max(0.01, ($("#tlScroll").clientWidth - 8) / dur()); S.pps = Math.max(S.pps, S.fitPps); renderTimeline(); } } };
const ro = new ResizeObserver(() => onResize()); ro.observe($("#stageWrap")); ro.observe($("#tlScroll"));
// a short notes panel (the Studio's Preview in a low window, a small laptop screen): the composer folds to one line until N or a click,
// so the notes and Claude's replies stay in view
new ResizeObserver(() => document.body.classList.toggle("shortPanel", !NARROW.matches && $("#panel").clientHeight < 460)).observe($("#panel"));
window.addEventListener("resize", () => { if (S.man) sizeTimeline(); });     // the frame got taller or shorter (a banner above it in the Studio): keep every lane in view

// ---------- status + approval ----------
function renderStatus() {
  const st = S.approval.status || "preview", order = ["preview", "changes", "approved", "final"], i = order.indexOf(st);
  $$("#steps li").forEach((li, k) => { li.className = k < i ? "done" : k === i ? "cur" + (k >= 2 ? " ok" : "") : ""; });
  $("#pickDot").className = "sdot " + st;
  const n = openNotes().length;
  $("#changesBtn").textContent = n ? `Send ${n} note${n > 1 ? "s" : ""} to Claude` : "Send notes to Claude";
  $("#changesBtn").disabled = !n || st === "final";
  $("#changesBtn").className = "btn" + (n ? "" : " quiet");
  $("#approveBtn").disabled = st === "final" || st === "approved";
  $("#approveBtn").textContent = st === "final" ? "Final delivered" : st === "approved" ? "Approved" : "Approve & render final";
}
// what to tell the creator after Send / Approve: who is working on it, or exactly what to do
function sentMsg(kind) {
  const c = S.approval.claude, w = S.approval.wake, fin = kind === "approved";
  if (c && c.on) return fin ? "Approved. Claude is rendering the final now." : "Sent. Claude is applying your notes now.";
  if (w && w.started) return (fin ? "Approved." : "Sent.") + " Waking up Claude's chat now: it will carry on by itself.";
  if (w && w.already) return (fin ? "Approved." : "Sent.") + " Claude's chat is already waking up.";
  return (fin ? "Approved, but " : "Sent, but ") + "Claude isn't listening right now. In the chat that made this video, say \u201c" + (fin ? "render the final" : "apply my review notes") + "\u201d." + (w && w.why ? " (" + w.why + ")" : "");
}
async function setApproval(obj) {
  await flush(); if (S.rev !== S.savedRev) { toast("Your notes aren't saved yet: is the app running?", 4000); return false; }
  try { S.approval = await api(`/api/projects/${S.id}/approval`, { method: "PUT", body: JSON.stringify(obj) }); } catch { toast("Can't reach the app: is it running?", 4000); return false; }
  renderStatus(); refreshList(); return true;
}
$("#approveBtn").onclick = () => {
  const n = openNotes().length; $("#apWarn").classList.toggle("hidden", !n);
  $("#apWarn").textContent = n ? `You still have ${n} open note${n > 1 ? "s" : ""}. Approving renders the final without them. Send them to Claude instead if they should be applied.` : "";
  $("#batchRow").classList.toggle("hidden", !S.man.batch); $("#approveDialog").showModal();
};
$("#apCancel").onclick = () => $("#approveDialog").close();
$("#apConfirm").onclick = async () => { const ok = await setApproval({ status: "approved", applyToBatch: $("#apBatch").checked }); $("#approveDialog").close(); if (ok) toast(sentMsg("approved"), 6000); };
$("#changesBtn").onclick = async () => {
  await flush(); let txt;
  try { const r = await fetch(BASE + `/api/projects/${S.id}/brief` + VQ); if (!r.ok) throw 0; txt = await r.text(); } catch { toast("Can't reach the app: is it running?", 4000); return; }
  $("#briefText").value = txt; try { await navigator.clipboard.writeText(txt); } catch {} $("#sendDialog").showModal();
};
$("#sendCancel").onclick = () => $("#sendDialog").close();
$("#sendConfirm").onclick = async () => { const ok = await setApproval({ status: "changes", openNotes: openNotes().length }); $("#sendDialog").close(); if (ok) toast(sentMsg("changes"), 6000); };

// ---------- timeline ----------
function lanesPresent() {
  const have = new Set(S.man.events.map(e => LANE(e.type))); if ((S.man.sections || []).length) have.add("ctx"); have.add("note");
  return LANES.filter(([k]) => have.has(k));
}
function buildLanes() {
  const L = lanesPresent();
  $("#tlLabels").innerHTML = L.map(([k, n]) => `<div>${n}</div>`).join("");
  $("#lanes").innerHTML = L.map(([k]) => `<div class="lane" data-lane="${k}"></div>`).join("");
  S.laneN = L.length; sizeTimeline();
  $$(".lane").forEach(l => l.addEventListener("mousedown", e => { if (e.target === l) { scrubbing = true; seek(timeAt(e)); } }));
  const types = [...new Set(S.man.events.map(e => e.type))];
  $("#legend").innerHTML = types.map(k => `<span><i class="dot" style="background:${COL(k)}"></i>${NAME(k)}</span>`).join("");
}
// timeline height: every lane (My notes is the last) when there's room, at most ~40% of the frame; recomputed when the frame resizes
function sizeTimeline() { if (USER.tlH) { document.documentElement.style.setProperty("--tlH", Math.max(90, Math.min(USER.tlH, Math.round(innerHeight * 0.75))) + "px"); return; } const need = 39 + 39 + (S.laneN || 3) * 24 + 14; document.documentElement.style.setProperty("--tlH", Math.min(need, Math.max(150, Math.round(innerHeight * 0.4))) + "px"); }
// ---------- drag to resize (like Premiere / After Effects): the timeline's height and the notes panel's width, remembered on this computer ----------
var USER = (() => { try { const u = JSON.parse(localStorage.getItem("rv-sizes") || "{}"); return { tlH: +u.tlH || 0, panelW: +u.panelW || 0 }; } catch { return { tlH: 0, panelW: 0 }; } })();
const keepSizes = () => { try { localStorage.setItem("rv-sizes", JSON.stringify(USER)); } catch {} };
function applyPanelW() { if (USER.panelW) document.documentElement.style.setProperty("--panelW", Math.max(280, Math.min(USER.panelW, Math.round(innerWidth * 0.65))) + "px"); else document.documentElement.style.removeProperty("--panelW"); }
function dragHandle(el, onMove, onReset) {
  el.addEventListener("pointerdown", e => { if (e.button) return; e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add("drag"); document.body.classList.add("resizing"); });
  el.addEventListener("pointermove", e => { if (el.hasPointerCapture(e.pointerId)) onMove(e); });
  const end = e => { if (!el.classList.contains("drag")) return; el.classList.remove("drag"); document.body.classList.remove("resizing"); try { el.releasePointerCapture(e.pointerId); } catch {} keepSizes(); };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  el.addEventListener("dblclick", () => { onReset(); keepSizes(); });
}
dragHandle($("#resH"), e => { USER.tlH = Math.max(90, Math.min(innerHeight - e.clientY, Math.round(innerHeight * 0.75))); sizeTimeline(); },
  () => { USER.tlH = 0; if (S.man) sizeTimeline(); });
dragHandle($("#resV"), e => { USER.panelW = Math.max(280, Math.min(innerWidth - e.clientX, Math.round(innerWidth * 0.65))); applyPanelW(); },
  () => { USER.panelW = 0; applyPanelW(); });
applyPanelW(); window.addEventListener("resize", applyPanelW);
$("#tlScroll").addEventListener("scroll", () => { $("#tlLabels").scrollTop = $("#tlScroll").scrollTop; });   // lane names follow the lanes
function renderTimeline() {
  const sc = $("#tlScroll"), W = Math.max(sc.clientWidth, Math.ceil(dur() * S.pps)); $("#tlInner").style.width = W + "px";
  const ruler = $("#ruler"); ruler.innerHTML = "";
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find(s => s * S.pps >= 64) || 1800;
  for (let t = 0; t <= dur(); t += step) ruler.insertAdjacentHTML("beforeend", `<div class="tick" style="left:${t * S.pps}px">${fmt(t)}</div>`);
  S.notes.filter(n => n.status !== "done").forEach(n => ruler.insertAdjacentHTML("beforeend", `<div class="rpin" style="left:${n.t * S.pps}px"></div>`));
  const lane = k => $(`.lane[data-lane="${k}"]`);
  $$(".lane").forEach(l => l.innerHTML = "");
  const frag = {};
  S.man.events.forEach(e => {
    const w = Math.max(3, (e.t1 - e.t0) * S.pps), k = LANE(e.type);
    (frag[k] = frag[k] || []).push(`<div class="ev ${S.sel === e.id ? "sel" : ""}" data-id="${e.id}" style="left:${e.t0 * S.pps}px;width:${w}px;background:${COL(e.type)}" title="${esc(NAME(e.type))} ${fmt(e.t0)}–${fmt(e.t1)}&#10;${esc(e.text)}">${w > 46 ? esc(e.text) : ""}</div>`);
  });
  (S.man.sections || []).forEach(s => { const w = Math.max(3, (s.t1 - s.t0) * S.pps); (frag.ctx = frag.ctx || []).push(`<div class="ev ctx" style="left:${s.t0 * S.pps}px;width:${w}px" title="${esc(s.label)}">${w > 90 ? esc(s.label) : ""}</div>`); });
  S.notes.forEach(n => { const w = n.t1 ? Math.max(6, (n.t1 - n.t) * S.pps) : 6; (frag.note = frag.note || []).push(`<div class="pin ${n.status === "done" ? "done" : ""}" data-nid="${n.id}" style="left:${n.t * S.pps}px;width:${w}px" title="${fmt(n.t)}: ${esc(n.text)}"></div>`); });
  for (const k in frag) { const l = lane(k); if (l) l.innerHTML = frag[k].join(""); }
  $$("#lanes .ev[data-id]").forEach(d => d.onmousedown = ev => { ev.stopPropagation(); selectEvent(d.dataset.id, true); });
  $$("#lanes .pin").forEach(d => d.onmousedown = ev => { ev.stopPropagation(); const n = S.notes.find(x => x.id === d.dataset.nid); seek(n.t); setTab("notes"); if (n.status === "done" && S.filter === "open") setFilter("all"); flash(n.id); });
  placePlayhead(); placeRange(); markRangeEvs(); placeMarker();
}
function placePlayhead() { $("#playhead").style.left = video.currentTime * S.pps + "px"; }
function follow() { const sc = $("#tlScroll"), x = video.currentTime * S.pps; if (x < sc.scrollLeft + 30 || x > sc.scrollLeft + sc.clientWidth - 60) sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.25); }
// zoom between "whole video" and 60 px/s, or 8x the whole video for short reels (so + always enlarges)
function setZoom(pps) { const sc = $("#tlScroll"), anchor = video.currentTime, off = anchor * S.pps - sc.scrollLeft; S.pps = Math.min(Math.max(60, S.fitPps * 8), Math.max(S.fitPps, pps)); renderTimeline(); sc.scrollLeft = anchor * S.pps - off; }
function fit() { const sc = $("#tlScroll"); S.fitPps = Math.max(0.01, (sc.clientWidth - 8) / dur()); S.pps = S.fitPps; renderTimeline(); sc.scrollLeft = 0; }
$("#zoomIn").onclick = () => setZoom(S.pps * 1.6); $("#zoomOut").onclick = () => setZoom(S.pps / 1.6); $("#zoomFit").onclick = fit;
$("#tlScroll").addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(S.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); } }, { passive: false });
const timeAt = e => { const r = $("#tlInner").getBoundingClientRect(); return Math.max(0, Math.min(dur(), (e.clientX - r.left) / S.pps)); };
let scrubbing = false;
$("#ruler").addEventListener("mousedown", e => { scrubbing = true; seek(timeAt(e)); });
window.addEventListener("mousemove", e => { if (scrubbing) seek(timeAt(e)); });
window.addEventListener("mouseup", () => scrubbing = false);

// ---------- A to B selection (like In / Out in Premiere) ----------
// Click the strip under the ruler: a marker drops there and splits into A and B. Drag either end, or the bar, to move it. Everything on the
// timeline that overlaps the stretch (text, graphics, B-roll...) is ticked in the note, and the note is saved with all of it.
S.rng = null; S.evIds = new Set(); S.evTouched = false;
const RMIN = 0.2;
const rangeEvents = (a, b) => S.man.events.filter(e => e.type !== "music" && e.t0 < b && e.t1 > a);
function snapT(t, e) {                                                         // stick to the edges of edits and the playhead when close (Alt: off)
  if (e && e.altKey) return t; const px = 8 / S.pps; let best = t, d = px;
  const pts = [video.currentTime, ...S.man.events.flatMap(x => [x.t0, x.t1])];
  for (const q of pts) if (Math.abs(q - t) < d) { d = Math.abs(q - t); best = q; }
  return best;
}
function placeRange() {
  const r = $("#rng"), on = !!S.rng; r.classList.toggle("hidden", !on); document.body.classList.toggle("hasRng", on);
  if (!on) return;
  r.style.left = S.rng.a * S.pps + "px"; r.style.width = Math.max(2, (S.rng.b - S.rng.a) * S.pps) + "px";
  $("#rLabel").textContent = `${fmt1(S.rng.a)} → ${fmt1(S.rng.b)}  (${(Math.round((S.rng.b - S.rng.a) * 10) / 10)}s)`;
}
function markRangeEvs() { $$("#lanes .ev[data-id]").forEach(d => d.classList.toggle("inrng", !!S.rng && S.evIds.has(d.dataset.id))); }
function renderRangeEvs() {
  const box = $("#cRangeEvs"); if (!S.rng) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  const inR = rangeEvents(S.rng.a, S.rng.b), ids = new Set(inR.map(e => e.id));
  const extra = [...S.evIds].map(id => S.man.events.find(e => e.id === id)).filter(e => e && !ids.has(e.id));   // ticked earlier, now outside the stretch
  const list = [...inR, ...extra];
  box.classList.remove("hidden");
  box.innerHTML = `<div class="reHead"><b>${list.length ? `Edit these (${S.evIds.size} of ${list.length})` : "Nothing from the edit is in this stretch"}</b>` + (list.length ? `<button type="button" data-all="1">All</button><button type="button" data-all="0">None</button>` : "") + `</div>` +
    list.map(e => `<label><input type="checkbox" data-id="${esc(e.id)}" ${S.evIds.has(e.id) ? "checked" : ""}><i class="dot" style="background:${COL(e.type)}"></i><span title="${esc(e.text || "")}">${fmt(e.t0)} · ${esc(NAME(e.type))}: ${esc((e.text || "").slice(0, 60))}</span></label>`).join("");
  $$("#cRangeEvs input").forEach(c => c.onchange = () => { S.evTouched = true; c.checked ? S.evIds.add(c.dataset.id) : S.evIds.delete(c.dataset.id); markRangeEvs(); renderRangeEvs(); saveDraft(); });
  $$("#cRangeEvs [data-all]").forEach(b => b.onclick = () => { S.evTouched = true; S.evIds = new Set(b.dataset.all === "1" ? list.map(e => e.id) : []); markRangeEvs(); renderRangeEvs(); saveDraft(); });
}
// set A and B. Opens a note at A (the video follows the handle you drag), and the "to" box shows B
function setRange(a, b, o) {
  o = o || {}; a = Math.max(0, Math.min(dur(), a)); b = Math.max(0, Math.min(dur(), b)); if (b < a) [a, b] = [b, a];
  if (b - a < RMIN) { if (a + RMIN <= dur()) b = a + RMIN; else a = Math.max(0, b - RMIN); }
  a = Math.round(a * 100) / 100; b = Math.round(b * 100) / 100;
  S.rng = { a, b };
  if (!S.locked) { S.locked = true; $("#composer").classList.add("active"); $("#cActions").classList.remove("hidden"); video.pause(); setTab("notes"); }
  S.noteT = a; $("#cTime").textContent = fmt(a); $("#cEnd").value = fmt1(b); endErr("");
  if (!S.evTouched) S.evIds = new Set(rangeEvents(a, b).map(e => e.id));
  if (!S.evPicked) { eventOptions("", a); $("#cHint").textContent = ""; }
  placeRange(); renderRangeEvs(); markRangeEvs();
  if (o.seek != null) seek(o.seek);
  saveDraft();
}
function clearRange() { S.rng = null; S.evIds = new Set(); S.evTouched = false; placeRange(); renderRangeEvs(); markRangeEvs(); }
// the "to" box or the E key changed B by hand: the bar follows
function syncRangeFromFields() {
  if (!S.locked || S.noteT == null) return;
  const r = parseEnd($("#cEnd").value, S.noteT);
  if (!$("#cEnd").value.trim()) return clearRange();
  if (!r.err && r.t1 != null) { S.rng = { a: S.noteT, b: r.t1 }; if (!S.evTouched) S.evIds = new Set(rangeEvents(S.noteT, r.t1).map(e => e.id)); placeRange(); renderRangeEvs(); markRangeEvs(); }
}
let rdrag = null;
function rStart(e, mode) {
  if (e.button) return; e.preventDefault(); e.stopPropagation();
  rdrag = { mode, x0: timeAt(e), cx: e.clientX, moved: false, a: S.rng ? S.rng.a : 0, b: S.rng ? S.rng.b : 0 };
  document.body.classList.add("resizing");
}
$("#rangeBar").addEventListener("mousedown", e => { if (e.target === $("#rangeBar") || e.target.id === "rangeHint") rStart(e, "new"); });
$("#rng .rh.a").addEventListener("mousedown", e => rStart(e, "a"));
$("#rng .rh.b").addEventListener("mousedown", e => rStart(e, "b"));
$("#rng .rbar").addEventListener("mousedown", e => { if (e.target.id !== "rClear") rStart(e, "move"); });
$("#rClear").onclick = () => { $("#cEnd").value = ""; clearRange(); saveDraft(); };
window.addEventListener("mousemove", e => {
  if (!rdrag) return; const d = rdrag, t = timeAt(e);
  if (d.mode === "new") {
    if (!d.moved && Math.abs(e.clientX - d.cx) < 4) return; d.moved = true;
    const A = snapT(d.x0, e), B = snapT(t, e); setRange(Math.min(A, B), Math.max(A, B), { seek: B });
  } else if (d.mode === "a") { const a = Math.min(snapT(t, e), d.b - RMIN); setRange(a, d.b, { seek: Math.max(0, a) }); }
  else if (d.mode === "b") { const b = Math.max(snapT(t, e), d.a + RMIN); setRange(d.a, b, { seek: Math.min(dur(), b) }); }
  else if (d.mode === "move") {
    const len = d.b - d.a; let a = d.a + (t - d.x0); a = Math.max(0, Math.min(dur() - len, a)); const s = snapT(a, e), s2 = snapT(a + len, e) - len;
    a = Math.abs(s - a) <= Math.abs(s2 - a) ? s : s2; a = Math.max(0, Math.min(dur() - len, a)); setRange(a, a + len, { seek: a });
  }
});
window.addEventListener("mouseup", e => {
  if (!rdrag) return; const d = rdrag; rdrag = null; document.body.classList.remove("resizing");
  if (d.mode === "new" && !d.moved) {                                           // a click: drop the marker, which splits into A and B (a default stretch)
    const len = Math.max(1, Math.min(5, dur() * 0.1)), a = Math.max(0, Math.min(snapT(d.x0, e), dur() - len));
    setRange(a, a + len, { seek: a });
  }
  setTimeout(() => $("#cText").focus(), 0);
});

// ---------- marker on the white cursor ----------
// Double-click the white cursor (or Command-click it): a marker (A) drops where the cursor is, and the cursor stays free to play and scrub.
// Move the cursor to where B should be and do it again: the marker becomes a stretch A to B. Doing it twice on the same spot splits B off
// ahead of A (drag it). Delete (or Backspace, or Esc) removes the marker or the stretch.
S.mk = null;
const phHit = e => { const r = $("#tlInner").getBoundingClientRect(); return Math.abs(e.clientX - r.left - video.currentTime * S.pps) <= 9; };
function placeMarker() {
  const m = $("#mk"); m.classList.toggle("hidden", S.mk == null); if (S.mk == null) return;
  m.style.left = S.mk * S.pps + "px"; $("#mkT").textContent = fmt1(S.mk);
}
function clearMarker() { S.mk = null; placeMarker(); }
function dropAtCursor() {
  if (!S.man) return; const t = Math.round(video.currentTime * 100) / 100, len = Math.max(1, Math.min(5, dur() * 0.1));
  if (S.rng) {                                                             // already a stretch: the nearer end jumps to the cursor
    const {a, b} = S.rng; if (Math.abs(t - a) <= Math.abs(t - b)) setRange(Math.min(t, b - RMIN), b); else setRange(a, Math.max(t, a + RMIN)); return;
  }
  if (S.mk == null) { S.mk = t; placeMarker(); return; }
  const a = S.mk; clearMarker();
  if (Math.abs(t - a) < RMIN) setRange(a, Math.min(dur(), a + len)); else setRange(Math.min(a, t), Math.max(a, t));
}
$("#tlInner").addEventListener("mousedown", e => {
  if (!(e.metaKey || e.ctrlKey) || e.button || !phHit(e)) return; e.preventDefault(); e.stopPropagation(); dropAtCursor();
}, true);
$("#tlInner").addEventListener("dblclick", e => { if (!phHit(e)) return; e.preventDefault(); e.stopPropagation(); dropAtCursor(); }, true);
$("#mk .mkf").addEventListener("mousedown", e => { e.stopPropagation(); e.preventDefault(); seek(S.mk); });
$("#mk .mkx").addEventListener("mousedown", e => { e.stopPropagation(); e.preventDefault(); clearMarker(); });
// remove whatever is selected: the marker, or the stretch (the note's text stays)
function removeSelection() { if (S.rng) { $("#cEnd").value = ""; clearRange(); saveDraft(); return true; } if (S.mk != null) { clearMarker(); return true; } return false; }

// ---------- playback ----------
function seek(t) { video.currentTime = Math.max(0, Math.min(dur(), t)); tick(); }
// one frame at the preview's own rate: land in the middle of the next / previous frame so no press is lost or doubled
function stepFrame(d) { video.pause(); const f = fps(), i = Math.floor(video.currentTime * f + 1e-3); seek(Math.max(0, i + d + 0.5) / f); }
const togglePlay = () => video.paused ? video.play() : video.pause();
$("#playBtn").onclick = togglePlay; video.addEventListener("click", togglePlay);
$("#back5").onclick = () => seek(video.currentTime - 5); $("#fwd5").onclick = () => seek(video.currentTime + 5);
$("#rate").onchange = e => video.playbackRate = +e.target.value;
const syncPlay = () => { const p = video.paused; $("#icPlay").classList.toggle("hidden", !p); $("#icPause").classList.toggle("hidden", p); $("#stage").classList.toggle("paused", p); };
video.addEventListener("play", syncPlay); video.addEventListener("pause", syncPlay); syncPlay();
const active = t => S.man.events.filter(e => t >= e.t0 && t < e.t1);
let lastKey = "";
function tick() {
  if (!S.man) return; const t = video.currentTime;
  $("#curTime").textContent = fmt(t); placePlayhead(); if (!video.paused) follow();
  if (!S.locked) $("#cTime").textContent = fmt(t);
  const a = active(t), key = a.map(e => e.id).join(",");
  if (key !== lastKey) {
    lastKey = key; renderNow(a); highlightEdits(a);
    if (!S.locked) {
      if (S.autoSel && !a.some(e => e.id === S.autoSel)) { S.evPicked = false; S.autoSel = null; S.sel = null; $$("#lanes .ev.sel").forEach(d => d.classList.remove("sel")); }
      pickEvent(t);
    }
  }
  const li = curLine(t); if (li !== S.curLine) { S.curLine = li; highlightLine(); }
}
(function loop() { tick(); requestAnimationFrame(loop); })();
["seeked", "timeupdate", "loadeddata"].forEach(ev => video.addEventListener(ev, tick));
// what's on screen now, as chips: only the chips that fit whole (never one cut mid-word), the rest counted in "+N"
function renderNow(a) {
  const shown = a.filter(e => e.type !== "music"), box = $("#nowTags"); let k = Math.min(4, shown.length);
  const draw = () => box.innerHTML = shown.slice(0, k).map(e => `<span class="ntag" data-id="${esc(e.id)}" title="Write a note about this ${esc(NAME(e.type))}"><i class="dot" style="background:${COL(e.type)}"></i><span>${esc(NAME(e.type))}</span></span>`).join("") + (a.length > k ? `<span class="ntag" data-more>+${a.length - k}</span>` : "");
  draw(); while (k > 0 && box.scrollWidth > box.clientWidth + 1) { k--; draw(); }
  $$("#nowTags .ntag[data-id]").forEach(c => c.onclick = () => { selectEvent(c.dataset.id, false); startNote(c.dataset.id); });
  const m = $("#nowTags [data-more]"); if (m) m.onclick = () => setTab("edits");
}
function selectEvent(id, jump) {
  S.sel = id; const e = S.man.events.find(x => x.id === id); if (jump && e) seek(e.t0 + 0.03); $$("#lanes .ev").forEach(d => d.classList.toggle("sel", d.dataset.id === id));
  // what you click is what the note is about: the "which edit" box follows (not while an existing note is being edited). It lets go by itself when the playhead leaves that edit.
  if (e && !S.editingId && e.type !== "music") { setEvent(id); S.autoSel = id; }
}

// ---------- reference attachments (images for a look, fonts for a typography style) ----------
// Uploaded the moment they're picked (to ~/edit-review/projects/<id>/attachments/), then kept on the note as {id,name,file,size,kind}.
S.att = []; S.attUp = 0;
const attURL = a => BASE + `/att/${encodeURIComponent(S.id)}/${encodeURIComponent(a.file)}`;
const fontsOn = new Set();
function loadFont(a) {
  if (a.kind !== "font" || fontsOn.has(a.file) || !window.FontFace) return; fontsOn.add(a.file);
  new FontFace("att-" + a.id, `url("${attURL(a)}")`).load().then(f => document.fonts.add(f)).catch(() => {});
}
function attHTML(list, removable) {
  return (list || []).map((a, i) => { loadFont(a);
    const face = a.kind === "image" ? `<img src="${esc(attURL(a))}" alt="" loading="lazy">` : a.kind === "video" ? `<video src="${esc(attURL(a))}#t=0.1" preload="metadata" muted></video>` : a.kind === "font" ? `<span class="aa" style="font-family:'att-${esc(a.id)}',sans-serif">Aa</span>` : a.kind === "audio" ? `<span class="aa">&#9835;</span>` : `<span class="aa">${esc(((a.name || "").split(".").pop() || "FILE").slice(0, 4).toUpperCase())}</span>`;
    const use = a.use === "exact" ? "exact" : a.use === "reference" ? "reference" : "auto", ul = { exact: "Use exactly", reference: "Reference", auto: "Auto" }[use];
    return `<span class="att${a.up ? " up" : ""}" data-i="${i}" title="${esc(a.name)}${a.up ? " (uploading…)" : ""}">${a.up ? `<span class="aa">…</span>` : face}<span class="an">${esc(a.name)}</span>${removable && !a.up ? `<button type="button" class="au ${use}" data-use="${i}" title="How should Claude use this file? Auto: Claude decides from your note. Use exactly: put THIS file in the video. Reference: only match its look.">${ul}</button><button type="button" class="ax" data-rm="${i}" title="Remove">×</button>` : (!removable && use !== "auto" ? `<span class="useTag ${use}">${ul}</span>` : "")}</span>`;
  }).join("");
}
function renderAtt() {
  $("#cAttList").innerHTML = attHTML(S.att, true);
  $$("#cAttList .att").forEach(el => el.onclick = e => { const i = +el.dataset.i;
    if (e.target.dataset.rm != null) { e.stopPropagation(); S.att.splice(i, 1); renderAtt(); saveDraft(); return; }
    if (e.target.dataset.use != null) { e.stopPropagation(); const a = S.att[i]; a.use = a.use === "exact" ? "reference" : a.use === "reference" ? "auto" : "exact"; renderAtt(); saveDraft(); return; }
    if (!S.att[i].up) viewAtt(S.att[i]); });
}
function viewAtt(a) {
  const b = $("#attViewBody");
  b.innerHTML = a.kind === "image" ? `<img src="${esc(attURL(a))}" alt="">`
    : a.kind === "font" ? `<div class="fontSample" style="font-family:'att-${esc(a.id)}',sans-serif">The quick brown fox jumps over the lazy dog<small>ABCDEFGHIJKLM nopqrstuvwxyz 0123456789 &amp; ! ?</small></div>`
    : a.kind === "video" ? `<video src="${esc(attURL(a))}" controls autoplay muted loop style="max-width:100%;max-height:60vh"></video>`
    : a.kind === "audio" ? `<audio src="${esc(attURL(a))}" controls autoplay></audio>`
    : `<p class="muted">${a.kind === "file" && !/\.pdf$/i.test(a.name || "") ? "This file is attached for Claude." : "A PDF reference."} Use “Open full size” to open it.</p>`;
  b.insertAdjacentHTML("beforeend", `<div class="attName">${esc(a.name)} · ${Math.max(1, Math.round((a.size || 0) / 1024))} KB</div>`);
  loadFont(a); $("#attViewOpen").href = attURL(a); $("#attView").showModal();
}
$("#attViewClose").onclick = () => $("#attView").close();
$("#attView").addEventListener("click", e => { if (e.target === $("#attView")) $("#attView").close(); });
async function addFiles(files) {
  files = [...(files || [])]; if (!files.length || !S.id) return;
  if (!S.locked) { lock(); $("#cTime").textContent = fmt(S.noteT); }
  setTab("notes");
  for (const f of files) {
    const ph = { id: "up" + Math.random().toString(36).slice(2), name: f.name || "pasted image.png", up: true }; S.att.push(ph); S.attUp++; renderAtt();
    try {
      const r = await fetch(BASE + `/api/projects/${encodeURIComponent(S.id)}/attachments?name=` + encodeURIComponent(ph.name), { method: "POST", body: f, headers: { "Content-Type": f.type || "application/octet-stream" } });
      let d = null; try { d = await r.json(); } catch {}
      if (!r.ok) throw new Error((d && d.error) || "The app answered " + r.status);
      const i = S.att.indexOf(ph); if (i >= 0) S.att[i] = { id: d.id, name: d.name, file: d.file, size: d.size, kind: d.kind, use: "auto" };
    } catch (e) { const i = S.att.indexOf(ph); if (i >= 0) S.att.splice(i, 1); toast(e.message && !/fetch/i.test(e.message) ? e.message : "Couldn't attach that: is the app running?", 4500); }
    finally { S.attUp--; renderAtt(); saveDraft(); }
  }
}
$("#cAttach").onclick = () => $("#cFile").click();
$("#cFile").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
["dragenter", "dragover"].forEach(ev => $("#composer").addEventListener(ev, e => { if ([...(e.dataTransfer && e.dataTransfer.types || [])].includes("Files")) { e.preventDefault(); $("#composer").classList.add("dropping"); } }));
["dragleave", "drop"].forEach(ev => $("#composer").addEventListener(ev, e => { if (ev === "dragleave" && $("#composer").contains(e.relatedTarget)) return; $("#composer").classList.remove("dropping"); }));
$("#composer").addEventListener("drop", e => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });
// drop files ANYWHERE on the page: they are attached to the note being written (a new one starts if there isn't one). The app never opens a dropped file.
(() => {
  const hasFiles = e => [...(e.dataTransfer && e.dataTransfer.types || [])].includes("Files"), over = on => $("#dropAll").classList.toggle("hidden", !on); let depth = 0;
  window.addEventListener("dragenter", e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; if (!document.querySelector("dialog[open]")) over(true); });
  window.addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener("dragleave", e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) over(false); });
  window.addEventListener("drop", e => { if (!hasFiles(e)) return; depth = 0; over(false); if (e.defaultPrevented) return; e.preventDefault(); if (!$("#lib").classList.contains("hidden") || document.querySelector("dialog[open]")) return; if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
})();
$("#cText").addEventListener("paste", e => { const fs = [...(e.clipboardData && e.clipboardData.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });


// ---------- settings: how Claude makes previews (the app decides; Claude reads it with review_spec.py) ----------
async function openSettings() {
  const box = $("#setBox"); if (!box.classList.contains("hidden") && !box.classList.contains("out")) { popOut(box); return; }
  try { const s = await (await fetch(BASE + "/api/settings")).json(); $("#setEdge").value = String(s.previewShortEdge); $("#setMbps").value = s.previewMbps; $("#setWake").checked = !!s.autoWake; } catch {}
  $("#setMsg").classList.add("hidden"); popIn(box);
}
$("#setBtn").onclick = openSettings;
if (window.gr && window.gr.openSettings) { $("#setFolders").classList.remove("hidden"); $("#setFolders").onclick = () => { popOut($("#setBox")); window.gr.openSettings(); }; }
$("#setWake").onchange = async () => {
  if (!$("#setWake").checked) return; $("#setMsg").classList.add("hidden");
  try { const w = await (await fetch(BASE + "/api/wake")).json(); if (!w.claudeFound) { $("#setMsg").textContent = "Claude Code wasn't found on this computer, so it can't wake a chat."; $("#setMsg").classList.remove("hidden"); } else if (!w.signedIn) { $("#setMsg").textContent = "Claude Code isn't signed in for background use yet. Open Terminal, type claude, and sign in once (/login). Then this works."; $("#setMsg").classList.remove("hidden"); } } catch {}
};
$("#setSave").onclick = async () => {
  try { const r = await fetch(BASE + "/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ previewShortEdge: +$("#setEdge").value, previewMbps: +$("#setMbps").value, autoWake: $("#setWake").checked }) });
    if (!r.ok) throw 0; popOut($("#setBox")); toast("Saved: new previews use these settings", 2600); } catch { $("#setMsg").textContent = "Couldn't save that."; $("#setMsg").classList.remove("hidden"); }
};
document.addEventListener("mousedown", e => { const b = $("#setBox"); if (!b.classList.contains("hidden") && !b.contains(e.target) && !e.target.closest("#setBtn")) popOut(b); });

// ---------- animation library (reference animations Claude copies) ----------
// Pick one in the note box: the note then carries {id, name}; the preset's GIF and code breakdown live in the library folder and Claude reads them.
var LIB = [], libMode = "browse", libCur = null, libCat = "all", libFrom = "pick", animCat = "all", animSrcF = "all", GLOBAL = { configured: false }, CATS = [{ id: "motion-graphics", label: "Motion graphics" }, { id: "typography", label: "Text & typography" }, { id: "b-roll", label: "B-roll (and how it appears)" }, { id: "on-screen", label: "On-screen animation" }];
const presetImg = p => BASE + "/api/presets/" + encodeURIComponent(p.id) + "/media";
const presetThumb = p => p.kind === "mp4" ? `<video src="${presetImg(p)}" muted loop autoplay playsinline></video>` : `<img src="${presetImg(p)}" alt="">`;
async function loadLib() { try { const r = await fetch(BASE + "/api/presets"); LIB = r.ok ? await r.json() : LIB; const c = await fetch(BASE + "/api/presets/categories"); if (c.ok) CATS = await c.json(); } catch {} try { const g = await fetch(BASE + "/api/global"); if (g.ok) GLOBAL = await g.json(); } catch {} try { renderAnimTab(); } catch {} return LIB; }
function libShow(mode, from) { libMode = mode; libFrom = from || "pick"; popIn($("#lib")); libList(); loadLib().then(() => { if ($("#libDetail").classList.contains("hidden")) libList(); }); }   // (don't flip back to the grid if a detail page was opened meanwhile)
function libHide() { popOut($("#lib"), 220); }
function libList() {
  libCur = null; $("#libDetail").classList.add("hidden"); $("#libGrid").classList.remove("hidden"); $("#libAdd").classList.remove("hidden"); $("#libCats").classList.remove("hidden");
  const count = c => c === "all" ? LIB.length : LIB.filter(p => (c === "none" ? !p.category : p.category === c)).length, tabs = [["all", "All"], ...CATS.map(c => [c.id, c.label]), ...(LIB.some(p => !p.category) ? [["none", "Uncategorized"]] : [])];
  $("#libCats").innerHTML = tabs.map(([id, l]) => `<button type="button" data-c="${id}" class="${id === libCat ? "on" : ""}">${esc(l)}<i>${count(id)}</i></button>`).join("");
  $$("#libCats button").forEach(b => b.onclick = () => { libCat = b.dataset.c; libList(); });
  const shown = LIB.filter(p => libCat === "all" || (libCat === "none" ? !p.category : p.category === libCat));
  $("#libTitle").textContent = libMode === "pick" ? "Pick animations" : "Animation library"; $("#libDone").classList.toggle("hidden", libMode !== "pick"); $("#libAdd").classList.toggle("hidden", false);
  $("#libSub").textContent = libMode === "pick" ? "Press as many as you like: Claude copies each exactly. What you type in the note changes them." : "Reference animations Claude can copy.";
  $("#libGrid").innerHTML = shown.length ? shown.map(p => `<button type="button" class="libTile${libMode === "pick" && S.presets.some(x => x.id === p.id) ? " sel" : ""}" data-id="${esc(p.id)}"><div class="th">${presetThumb(p)}</div><div class="tn">${esc(p.name)}</div><div class="td">${p.category ? `<span class="cat">${esc((CATS.find(c => c.id === p.category) || {}).label || "")}</span>` : ""}<span class="bd ${p.hasBreakdown ? "ok" : ""}">${p.hasBreakdown ? "code ready" : "Claude breaks it down"}</span>${p.builtin ? "<span>built-in</span>" : ""}</div></button>`).join("")
    : `<div class="libEmpty">${LIB.length ? "Nothing in this category yet." : "No animations yet."}<br>Press <b>+ Add animation</b> and drop in a GIF (or an MP4).</div>`;
  $$("#libGrid .libTile").forEach(b => b.onclick = () => { const p = LIB.find(x => x.id === b.dataset.id); if (!p) return; if (libMode === "pick") { togglePreset(p); libList(); } else libOpen(p); });
}
function libOpen(p) {
  libCur = p; $("#libCats").classList.add("hidden"); $("#libCat").innerHTML = `<option value="">Choose a category…</option>` + CATS.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join(""); $("#libCat").value = p ? (p.category || "") : (CATS.some(c => c.id === libCat) ? libCat : ""); $("#libCat").disabled = !!(p && p.builtin);
  $("#libGrid").classList.add("hidden"); $("#libAdd").classList.add("hidden"); $("#libDetail").classList.remove("hidden"); libMsg("");
  $("#libTitle").textContent = p ? p.name : "Add an animation"; $("#libSub").textContent = p ? (p.source === "team" ? "Team animation: you can use it, not change it. The owner of the team folder changes these." : p.builtin ? "Starter animation: you can read it and use it, not change it." : p.shared ? "Shared with your team." : "") : "A GIF is best. An MP4 works too.";
  { const sh = $("#libShare"); sh.classList.toggle("hidden", !(p && p.source === "mine" && GLOBAL.configured && !p.shared)); sh.disabled = !GLOBAL.writable || GLOBAL.reachable === false; sh.title = sh.disabled ? "The team folder is read-only for you or not reachable right now." : "Copy this animation into your team folder so everyone can use it"; }
  $("#libPrev").innerHTML = p ? presetThumb(p) : `<span class="muted small">Preview shows here</span>`;
  $("#libName").value = p ? p.name : ""; $("#libDesc").value = p ? p.description : ""; $("#libBreak").value = p ? p.breakdown : ""; $("#libFile").value = "";
  const ro = !!(p && p.builtin); ["#libName", "#libDesc", "#libBreak"].forEach(s => $(s).readOnly = ro);
  $("#libFileRow").classList.toggle("hidden", !!p); $("#libDel").classList.toggle("hidden", !p || ro); $("#libSave").classList.toggle("hidden", ro);
}
function libMsg(t) { $("#libMsg").textContent = t; $("#libMsg").classList.toggle("hidden", !t); }
$("#libFile").onchange = () => { const f = $("#libFile").files[0]; if (!f) return; $("#libPrev").innerHTML = f.type === "video/mp4" ? `<video src="${URL.createObjectURL(f)}" muted loop autoplay playsinline></video>` : `<img src="${URL.createObjectURL(f)}" alt="">`; if (!$("#libName").value) $("#libName").value = f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "); };
$("#libSave").onclick = async () => {
  const name = $("#libName").value.trim(), desc = $("#libDesc").value.trim(), br = $("#libBreak").value, cat = $("#libCat").value; libMsg("");
  if (!name) { libMsg("Give it a name."); return; }
  if (!cat) { libMsg("Choose a category."); return; }
  try {
    if (!libCur) {
      const f = $("#libFile").files[0]; if (!f) { libMsg("Choose a GIF (or an MP4)."); return; }
      const r = await fetch(BASE + `/api/presets?name=${encodeURIComponent(name)}&file=${encodeURIComponent(f.name)}&description=${encodeURIComponent(desc)}&category=${encodeURIComponent(cat)}`, { method: "POST", body: f, headers: { "Content-Type": f.type || "application/octet-stream" } });
      const j = await r.json().catch(() => ({})); if (!r.ok) { libMsg(j.error || "Couldn't add that."); return; }
      if (br.trim()) await fetch(BASE + "/api/presets/" + j.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ breakdown: br }) });
      toast("Animation added", 2200);
    } else {
      const r = await fetch(BASE + "/api/presets/" + libCur.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description: desc, category: cat, breakdown: br }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) { libMsg(j.error || "Couldn't save that."); return; }
      toast("Saved", 1800);
    }
    await loadLib(); if (libFrom === "tab") libHide(); else libList(); renderPresetChip(); renderNotes && renderNotes();
  } catch { libMsg("Couldn't reach the app."); }
};
$("#libDel").onclick = async () => { if (!libCur || !confirm(`Delete "${libCur.name}" from the library? Notes that used it keep their text.`)) return; try { await fetch(BASE + "/api/presets/" + libCur.id, { method: "DELETE" }); } catch {} await loadLib(); if (libFrom === "tab") libHide(); else libList(); };
$("#libShare").onclick = async () => {
  if (!libCur) return; $("#libShare").disabled = true; libMsg("");
  try { const r = await fetch(BASE + "/api/presets/" + libCur.id + "/share", { method: "POST" }), j = await r.json().catch(() => ({})); if (!r.ok) { libMsg(j.error || "Couldn't share that."); $("#libShare").disabled = false; return; }
    toast("Shared with your team: everyone sees it after their next sync", 3200); await loadLib(); libHide(); } catch { libMsg("Couldn't reach the app."); $("#libShare").disabled = false; }
};
$("#libAdd").onclick = () => libOpen(null); $("#libBack").onclick = () => libFrom === "tab" ? libHide() : libList(); $("#libClose").onclick = libHide; $("#libDone").onclick = libHide;
$("#lib").addEventListener("mousedown", e => { if (e.target === $("#lib")) libHide(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#lib").classList.contains("hidden") && !$("#lib").classList.contains("out")) { e.stopPropagation(); libHide(); } }, true);
$("#cAnim").onclick = () => libShow("pick");
S.presets = S.presets || [];
const notePresets = n => Array.isArray(n && n.presets) ? n.presets : n && n.preset && n.preset.id ? [n.preset] : [];
function hasPreset(id) { return S.presets.some(x => x.id === id); }
function addPreset(p) {   // a note at the playhead (a new one starts if none is being written), with this animation on it
  if (!S.id || hasPreset(p.id)) return false;
  if (!S.locked) { lock(); $("#cTime").textContent = fmt(S.noteT); }
  S.presets.push({ id: p.id, name: p.name }); renderPresetChip(); renderAnimTab(); saveDraft(); return true;
}
function removePreset(id) { S.presets = S.presets.filter(x => x.id !== id); renderPresetChip(); renderAnimTab(); saveDraft(); }
function togglePreset(p) { if (hasPreset(p.id)) removePreset(p.id); else addPreset(p); }
function renderPresetChip() {
  const el = $("#cAnimChip"); if (!S.presets.length) { el.classList.add("hidden"); el.innerHTML = ""; return; }
  el.classList.remove("hidden");
  el.innerHTML = S.presets.map(p => { const full = LIB.find(x => x.id === p.id); return `<span class="achip" data-id="${esc(p.id)}">${full ? presetThumb(full) : ""}<span>${esc(p.name)}</span><button type="button" title="Remove this animation" data-x="${esc(p.id)}">&times;</button></span>`; }).join("");
  $$("#cAnimChip [data-x]").forEach(b => b.onclick = () => removePreset(b.dataset.x));
}
const presetNoteHTML = n => { const L = notePresets(n).filter(p => p && p.id); return L.length ? `<div class="nAnims">${L.map(p => { const full = LIB.find(x => x.id === p.id); return `<div class="nAnim">${full ? presetThumb(full) : ""}<span>Animation: ${esc(full ? full.name : p.name || p.id)}</span></div>`; }).join("")}</div>` : ""; };
loadLib().then(() => { renderPresetChip(); if (typeof renderNotes === "function" && S.man) renderNotes(); });


// ---------- the Animations tab: hover to preview, + puts it on the note at the timeline cursor ----------
let animIO = null;
function renderAnimTab() {
  const grid = $("#animGrid"); if (!grid) return;
  const count = c => c === "all" ? LIB.length : LIB.filter(p => (c === "none" ? !p.category : p.category === c)).length, tabs = [["all", "All"], ...CATS.map(c => [c.id, c.label.replace(" (and how it appears)", "")]), ...(LIB.some(p => !p.category) ? [["none", "Other"]] : [])];
  $("#animCats").innerHTML = tabs.map(([id, l]) => `<button type="button" data-c="${id}" class="${id === animCat ? "on" : ""}">${esc(l)}<i>${count(id)}</i></button>`).join("");
  $$("#animCats button").forEach(b => b.onclick = () => { animCat = b.dataset.c; renderAnimTab(); });
  const isTeam = p => p.source === "team" || p.source === "builtin", hasTeam = GLOBAL.configured || LIB.some(isTeam);
  const srcTabs = [["all", "All"], ["team", "Team"], ["mine", "Mine"]], inSrc = (p, f) => f === "all" || (f === "team" ? isTeam(p) : !isTeam(p));
  const sEl = $("#animSrc"); sEl.classList.toggle("hidden", !hasTeam); sEl.innerHTML = srcTabs.map(([id, l]) => `<button type="button" data-s="${id}" class="${id === animSrcF ? "on" : ""}">${l}<i>${LIB.filter(p => inSrc(p, id)).length}</i></button>`).join("");
  $$("#animSrc button").forEach(b => b.onclick = () => { animSrcF = b.dataset.s; renderAnimTab(); });
  const bn = $("#animBanner"); bn.classList.add("hidden"); bn.classList.remove("warn");
  if (window.gr && !GLOBAL.configured) { bn.classList.remove("hidden"); bn.innerHTML = `Share animations with your team: choose a team folder (for example on your NAS). <button type="button" class="btn sm" id="animSet">Set up…</button>`; $("#animSet").onclick = () => window.gr.openSettings(); }
  else if (GLOBAL.configured && GLOBAL.reachable === false) { bn.classList.remove("hidden"); bn.classList.add("warn"); bn.textContent = "The team folder can't be reached right now (is the NAS connected?). Showing the last copy."; }
  const shown = LIB.filter(p => (animCat === "all" || (animCat === "none" ? !p.category : p.category === animCat)) && inSrc(p, animSrcF));
  grid.innerHTML = shown.length ? shown.map(p => `<div class="at${hasPreset(p.id) ? " on" : ""}" data-id="${esc(p.id)}" title="${esc(p.description || p.name)}">
      <div class="th">${isTeam(p) ? `<span class="src">${p.source === "builtin" ? "Starter" : "Team"}</span>` : p.shared ? `<span class="src shared">Shared</span>` : ""}${p.kind === "mp4" ? `<video class="live still" src="${presetImg(p)}#t=0.1" muted loop playsinline preload="auto"></video>` : `<canvas></canvas><img class="live" alt="" data-src="${presetImg(p)}">`}
      <button type="button" class="plus" title="${hasPreset(p.id) ? "On your note: press to take it off" : "Put this animation on your note"}">${hasPreset(p.id) ? "&#10003;" : "+"}</button></div>
      <div class="an2">${esc(p.name)}${p.category ? `<small>${esc((CATS.find(c => c.id === p.category) || {}).label || "").replace(" (and how it appears)", "")}</small>` : ""}</div></div>`).join("")
    : `<p class="muted small">${LIB.length ? "Nothing in this category yet." : "No animations yet."} Press <b>+ Add</b> to add a GIF or MP4.</p>`;
  // hover = play: a still first frame until the mouse is over it (GIFs are drawn to a canvas, loaded only when the tile scrolls into view)
  if (animIO) animIO.disconnect();
  animIO = new IntersectionObserver(es => es.forEach(en => { if (!en.isIntersecting) return; animIO.unobserve(en.target); const img = en.target.querySelector("img.live"), cv = en.target.querySelector("canvas"); if (!img) return;
    const im = new Image(); im.onload = () => { try { cv.width = im.naturalWidth; cv.height = im.naturalHeight; cv.getContext("2d").drawImage(im, 0, 0); cv.dataset.ok = "1"; } catch {} }; im.src = img.dataset.src; }), { root: $("#tab-animations"), rootMargin: "120px" });
  $$("#animGrid .at").forEach(t => {
    const p = LIB.find(x => x.id === t.dataset.id); if (!p) return; animIO.observe(t);
    t.onmouseenter = () => { const v = t.querySelector("video.live"), im = t.querySelector("img.live"); if (v) v.play().catch(() => {}); if (im && !im.src) im.src = im.dataset.src; else if (im) { const s0 = im.src; im.src = ""; im.src = s0; } };   // a GIF restarts from its first frame
    t.onmouseleave = () => { const v = t.querySelector("video.live"); if (v) { v.pause(); v.currentTime = 0; } };
    t.querySelector(".plus").onclick = e => { e.stopPropagation(); const had = hasPreset(p.id); togglePreset(p); if (!had) toast(`Added “${p.name}” to your note at ${fmt(S.noteT != null ? S.noteT : video.currentTime)}`, 2200); };
    t.onclick = () => { libShow("browse", "tab"); libOpen(p); };   // the picture itself opens its details (edit, code breakdown, delete)
  });
  // what is on the note being written
  const tray = $("#animTray"); tray.classList.toggle("hidden", !S.presets.length);
  if (S.presets.length) { $("#trayT").textContent = fmt(S.locked && S.noteT != null ? S.noteT : video.currentTime);
    $("#trayChips").innerHTML = S.presets.map(p => `<span>${esc(p.name)}<button type="button" data-x="${esc(p.id)}" title="Take it off">&times;</button></span>`).join(""); $$("#trayChips [data-x]").forEach(b => b.onclick = () => removePreset(b.dataset.x)); }
}
document.querySelector('#tabs button[data-tab="animations"]').addEventListener("click", () => { if (GLOBAL.configured) fetch(BASE + "/api/global?sync=1").then(r => r.json()).then(g => { GLOBAL = g; return loadLib(); }).catch(() => {}); });
$("#trayGo").onclick = () => { setTab("notes"); setTimeout(() => $("#cText").focus(), 30); };
$("#animAdd").onclick = () => { libShow("browse", "tab"); libOpen(null); };

// ---------- composer (always open) ----------
function buildTags() { $("#cTags").innerHTML = TAGS.map(t => `<button type="button" data-t="${t}" class="${t === S.tag ? "on" : ""}">${t}</button>`).join(""); $$("#cTags button").forEach(b => b.onclick = () => { S.tag = S.tag === b.dataset.t ? null : b.dataset.t; buildTags(); saveDraft(); }); }
const onScreen = t => active(t).filter(e => e.type !== "music");
const optRow = e => `<option value="${esc(e.id)}">${fmt(e.t0)} · ${esc(NAME(e.type))}: ${esc((e.text || "").slice(0, 46))}</option>`;
// the "which edit" list: what's on screen at the note's time first, then everything else
function eventOptions(sel, t) {
  const sl = $("#cEvent"); if (document.activeElement === sl) return;          // never rebuild it under the creator's hand
  const a = t == null ? [] : onScreen(t), ids = new Set(a.map(e => e.id)), rest = S.man.events.filter(e => !ids.has(e.id));
  sl.innerHTML = `<option value="">General note (not about one edit)</option>` + (a.length ? `<optgroup label="On screen at ${fmt(t)}">${a.map(optRow).join("")}</optgroup><optgroup label="Everything else">${rest.map(optRow).join("")}</optgroup>` : rest.map(optRow).join(""));
  sl.value = sel || ""; if (sl.value !== (sel || "")) sl.value = "";
}
// a note is only tied to one edit when the creator picks it, or when exactly one edit is on screen; the hint says which
function pickEvent(t) {
  if (S.evPicked) return; const a = onScreen(t);
  eventOptions("", t);
  $("#cHint").textContent = a.length ? "General note at this time. Click an edit on the timeline to attach the note to it." : "";
}
function setEvent(id) { S.evPicked = true; eventOptions(id, S.locked ? S.noteT : video.currentTime); $("#cHint").textContent = ""; }
$("#cEvent").onchange = () => { S.evPicked = true; S.autoSel = null; $("#cHint").textContent = ""; saveDraft(); };
function lock() { if (S.locked) return; S.locked = true; S.noteT = video.currentTime; video.pause(); $("#composer").classList.add("active"); $("#cActions").classList.remove("hidden"); }
function resetComposer(keepDraft) {
  S.locked = false; S.editingId = null; S.tag = null; S.evPicked = false; S.autoSel = null; S.noteT = null; buildTags();
  $("#cText").value = ""; $("#cEnd").value = ""; endErr(""); $("#composer").classList.remove("active"); $("#cActions").classList.add("hidden"); clearRange();
  S.att = []; renderAtt(); S.presets = []; renderPresetChip(); renderAnimTab();
  pickEvent(video.currentTime); $("#cTime").textContent = fmt(video.currentTime); autosize(); if (!keepDraft) clearDraft();
  if (window.INK) INK.reset();
}
// the note being written is kept in this browser (per video and version) until it is saved or cancelled, so a reload (the Studio redrawing
// the Preview, a new preview from Claude, the page closed by mistake) brings it back
const draftKey = () => "rv-draft:" + BASE + ":" + S.id + ":" + (V || "");
function saveDraft() {
  if (!S.id) return;
  try { if (!S.locked || composerEmpty()) return clearDraft();
    localStorage.setItem(draftKey(), JSON.stringify({ text: $("#cText").value, t: S.noteT, end: $("#cEnd").value, evIds: [...S.evIds], evTouched: S.evTouched, tag: S.tag, eventId: $("#cEvent").value || null, picked: S.evPicked, editingId: S.editingId, att: S.att.filter(a => !a.up), presets: S.presets, at: Date.now() })); } catch {}
}
function clearDraft() { try { if (S.id) localStorage.removeItem(draftKey()); } catch {} }
function restoreDraft() {
  let d = null; try { d = JSON.parse(localStorage.getItem(draftKey()) || "null"); } catch {}
  if (!d || typeof d !== "object" || (!String(d.text || "").trim() && !String(d.end || "").trim() && !(Array.isArray(d.att) && d.att.length) && !(d.presets && d.presets.length) && !d.preset) || Date.now() - (+d.at || 0) > 7 * 864e5) { if (d) clearDraft(); return; }
  const note = d.editingId && S.notes.find(n => n.id === d.editingId);       // the note being edited (gone since: it comes back as a new note)
  S.locked = false; lock(); S.noteT = Math.max(0, Math.min(dur(), +d.t || 0)); S.editingId = note ? note.id : null;
  $("#cText").value = String(d.text || ""); $("#cEnd").value = String(d.end || ""); S.tag = TAGS.includes(d.tag) ? d.tag : null; buildTags();
  S.evTouched = !!d.evTouched; S.evIds = new Set(Array.isArray(d.evIds) ? d.evIds : []); syncRangeFromFields(); if (S.rng && !S.evTouched) S.evIds = new Set(rangeEvents(S.rng.a, S.rng.b).map(e => e.id));
  S.evPicked = !!d.picked; eventOptions(d.eventId || "", S.noteT); if (!S.evPicked) pickEvent(S.noteT); else $("#cHint").textContent = "";
  S.att = Array.isArray(d.att) ? d.att.filter(a => a && a.file) : []; renderAtt(); S.presets = notePresets(d).filter(p => p && p.id).map(p => ({ id: p.id, name: p.name })); renderPresetChip(); renderAnimTab();
  $("#cTime").textContent = fmt(S.noteT); setTab("notes"); autosize(); saveDraft();
  const go = () => { video.currentTime = S.noteT; };                           // back to the frame the note is about
  if (video.readyState >= 1) go(); else video.addEventListener("loadedmetadata", () => setTimeout(go, 0), { once: true });
  toast("Your unfinished note is back", 3000);
}
const composerEmpty = () => !S.editingId && !$("#cText").value.trim() && !$("#cEnd").value.trim() && !S.tag && !S.evPicked && !S.att.length && !S.presets.length;
function startNote(eventId, note) {
  setTab("notes");
  if (note) {
    S.locked = false; lock(); S.editingId = note.id; S.noteT = note.t; $("#cText").value = note.text; $("#cEnd").value = note.t1 ? fmt1(note.t1) : ""; endErr("");
    S.evIds = new Set(noteEvIds(note)); S.evTouched = true; syncRangeFromFields();
    S.tag = note.tag && TAGS.includes(note.tag) ? note.tag : null; buildTags(); S.evPicked = true; eventOptions(note.eventId || "", note.t); $("#cHint").textContent = "";
    if (window.INK) INK.load(note.drawing);
    S.att = Array.isArray(note.attachments) ? note.attachments.map(a => ({ ...a })) : []; renderAtt(); S.presets = notePresets(note).filter(p => p && p.id).map(p => ({ ...p })); renderPresetChip(); renderAnimTab();
  } else {
    // a new note starts where the video is now (unless one is already being written)
    if (!S.editingId && !$("#cText").value.trim()) { const keep = S.evPicked ? ($("#cEvent").value || "") : null; S.locked = false; S.evPicked = false; lock(); if (keep !== null) setEvent(keep); else pickEvent(S.noteT); }
    else lock();
    if (eventId) setEvent(eventId);
  }
  $("#cTime").textContent = fmt(S.noteT); setTimeout(() => { $("#cText").focus(); autosize(); }, 20); saveDraft();
}
const autosize = () => { const t = $("#cText"); t.style.height = "auto"; t.style.height = Math.min(220, t.scrollHeight) + "px"; };
$("#cText").addEventListener("focus", () => video.pause());                     // keep the frame; the time is pinned on the first keystroke
$("#cText").addEventListener("input", () => { autosize(); if (!S.locked && $("#cText").value.trim()) { lock(); $("#cTime").textContent = fmt(S.noteT); } saveDraft(); });
// clicked into the box and away again without writing anything: let the time follow the video again
let cDown = 0; $("#composer").addEventListener("mousedown", () => cDown = Date.now());
$("#composer").addEventListener("focusout", () => setTimeout(() => {
  if ($("#composer").contains(document.activeElement) || Date.now() - cDown < 400) return;
  if (S.locked && composerEmpty()) resetComposer();
}, 0));
$("#cText").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#composer").requestSubmit(); }
  else if (e.key === "Escape") { e.preventDefault(); resetComposer(); $("#cText").blur(); }
});
$("#cTime").onclick = () => { S.locked = false; lock(); $("#cTime").textContent = fmt(S.noteT); if (!S.evPicked) pickEvent(S.noteT); saveDraft(); };
$("#cCancel").onclick = () => resetComposer();
// end of the stretch: typed (1:30, 90, 1:30.5), or "now" / E at the video's current time
function endErr(m) { $("#cEndErr").textContent = m; $("#cEndErr").classList.toggle("hidden", !m); $("#cEnd").classList.toggle("bad", !!m); }
function endNow() {
  if (!S.locked) { toast("Press N at the start of the stretch first"); return; }
  const x = video.currentTime;                                                  // a time, not typing: never read as minutes.seconds
  if (x < S.noteT + 0.1) { endErr(`The end has to be after the start (${fmt1(S.noteT)}): play on a little, then press now`); return; }
  $("#cEnd").value = fmt1(Math.min(x, dur())); endErr(""); syncRangeFromFields(); saveDraft();
}
$("#cEndNow").onclick = endNow;
$("#cEnd").addEventListener("change", () => { const r = parseEnd($("#cEnd").value, S.locked && S.noteT != null ? S.noteT : video.currentTime); endErr(r.err || ""); if (!r.err && r.t1 != null) $("#cEnd").value = fmt1(r.t1); syncRangeFromFields(); saveDraft(); });
$("#cEnd").addEventListener("input", () => saveDraft());
$("#composer").onsubmit = e => {
  e.preventDefault(); const dr = window.INK ? INK.get() : null; let text = $("#cText").value.trim();
  if (S.attUp) { toast("Wait a moment: a file is still attaching"); return; }
  const att = S.att.filter(a => a && a.file && !a.up).map(({ id, name, file, size, kind, use }) => ({ id, name, file, size, kind, use: use === "exact" || use === "reference" ? use : "auto" }));
  if (!text && dr) text = "(see drawing)";
  if (!text && att.length) text = "(see attached reference)";
  const pre = S.presets.map(p => ({ id: p.id, name: p.name }));
  if (!text && pre.length) text = pre.length === 1 ? `(use the \u201c${pre[0].name}\u201d animation exactly as in the library)` : `(use these animations exactly as in the library: ${pre.map(p => "\u201c" + p.name + "\u201d").join(", ")})`;
  if (!text) { $("#cText").focus(); return; }
  const t = S.locked && S.noteT != null ? S.noteT : video.currentTime, end = parseEnd($("#cEnd").value, t);
  if (end.err) { endErr(end.err); $("#cEnd").focus(); return; }
  const ids = S.rng ? [...S.evIds].filter(id => S.man.events.some(e => e.id === id)) : [], ev = ids.length ? ids[0] : ($("#cEvent").value || null), tag = S.tag || "Other", now = new Date().toISOString();
  let n = S.editingId && S.notes.find(x => x.id === S.editingId), reopened = false;
  if (n) {
    // a note Claude already finished, now asking for something else: it goes back to Claude as open (its old reply stays, marked as before the change)
    const moved = n.text !== text || Math.abs((+n.t || 0) - t) > 0.001 || (n.t1 || null) !== (end.t1 || null) || (n.tag || "Other") !== tag || (n.eventId || null) !== ev || noteEvIds(n).join("+") !== ids.join("+") || notePresets(n).map(p => p.id).join("+") !== pre.map(p => p.id).join("+");
    const drMoved = JSON.stringify(n.drawing || null) !== JSON.stringify(dr) || JSON.stringify((n.attachments || []).map(a => a.file + "|" + (a.use || "auto"))) !== JSON.stringify(att.map(a => a.file + "|" + a.use));
    reopened = (moved || drMoved) && n.status === "done"; Object.assign(n, { t, t1: end.t1, text, tag, eventId: ev, eventIds: ids, updatedAt: now, drawing: dr, attachments: att, presets: pre, preset: null }, reopened ? { status: "open" } : {});
  }
  else S.notes.push(n = Object.assign({ id: S.editingId || uid(), t, t1: end.t1, text, tag, eventId: ev, eventIds: ids, status: "open", created: now, updatedAt: now, drawing: dr, attachments: att, presets: pre }, V ? { version: V } : {}));
  const wasEdit = !!S.editingId; resetComposer(); $("#cText").blur(); changed(reopened ? "Note updated: open again for Claude" : wasEdit ? "Note updated" : "Note saved", n.id); renderAll();
};

// ---------- saving notes ----------
// Every change gets updatedAt, bumps S.rev and marks that note dirty. Only dirty notes are sent: a note the creator didn't touch here is never sent
// back, so Claude's replies and done marks on it can't be undone by a save. The server merges by id when it can (PUT {notes, deleted} -> {ok, notes});
// an older one keeps exactly the list it gets, so then the file is read first and only the dirty notes are merged into it. "Saved" only shows once
// the server said ok; dirty notes are kept in this browser and sent again until they land. Polls never replace notes that aren't saved yet.
const ts = s => Date.parse(s || "") || 0, CLIENT = ["text", "t", "t1", "tag", "eventId", "eventIds", "version", "status", "updatedAt", "drawing", "attachments", "preset", "presets"];
const own = n => !V || !n.version || n.version === V;
function setNotes(list) { list = (list || []).filter(n => n && n.id && !S.deleted.has(n.id)); S.notes = list.filter(own); S.other = list.filter(n => !own(n)); }
const allNotes = () => [...S.notes, ...S.other], dirtyNotes = () => allNotes().filter(n => S.dirty.has(n.id));
const fromServer = list => { S.known = new Set((list || []).filter(n => n && n.id).map(n => n.id)); };       // the ids the server has
// the same merge the server does: disk = the server's list, mine = the notes changed here (only those)
function mergeNotes(disk, mine, deleted) {
  const out = [], byId = new Map(mine.map(n => [n.id, n]));
  for (const d of disk || []) {
    if (!d || !d.id || deleted.has(d.id)) continue; const m = byId.get(d.id); byId.delete(d.id);
    if (!m) { out.push(d); continue; }
    const n = Object.assign({}, d); if (ts(m.updatedAt) >= ts(d.updatedAt)) for (const k of CLIENT) if (k in m) n[k] = m[k];
    if (ts(d.repliedAt) > ts(m.updatedAt)) n.status = d.status;                 // Claude marked it after this change
    out.push(n);
  }
  for (const m of byId.values()) if (!deleted.has(m.id)) out.push(m);
  return out;
}
const touch = n => n.updatedAt = new Date().toISOString();
// the browser copy: only the dirty notes (and whether the server already had each one) and the deletions not yet saved
const stashKey = () => "rv-unsaved:" + BASE + ":" + S.id + ":" + (V || "");
function stash() {
  try { const mine = dirtyNotes(); if (!mine.length && !S.deleted.size) return clearStash();
    localStorage.setItem(stashKey(), JSON.stringify({ v: 2, notes: mine, known: mine.filter(n => S.known.has(n.id)).map(n => n.id), deleted: [...S.deleted], at: Date.now() })); } catch {}
}
function clearStash() { try { localStorage.removeItem(stashKey()); } catch {} }
// changes that didn't reach the server last time (app stopped, page closed mid-save): put back only what's still newer than the server's copy
function restoreStash() {
  let st = null; try { st = JSON.parse(localStorage.getItem(stashKey()) || "null"); } catch {}
  if (!st || st.v !== 2 || !Array.isArray(st.notes)) { if (st) clearStash(); return; }
  const disk = new Map(allNotes().map(n => [n.id, n])), known = new Set(st.known || []), at = +st.at || 0, back = [], del = [];
  for (const n of st.notes) {
    if (!n || !n.id) continue; const d = disk.get(n.id);
    if (d ? ts(n.updatedAt) > ts(d.updatedAt) : !known.has(n.id)) back.push(n);   // newer than the server's copy; or made here and never saved (not removed since)
  }
  for (const i of st.deleted || []) { const d = disk.get(i); if (d && ts(d.updatedAt) <= at && ts(d.repliedAt) <= at) del.push(i); }   // still there, untouched since
  if (!back.length && !del.length) { clearStash(); return; }
  del.forEach(i => S.deleted.add(i)); setNotes(mergeNotes(allNotes(), back, S.deleted));
  S.rev++; back.forEach(n => S.dirty.set(n.id, S.rev)); stash(); saveNotes(); toast("Sending notes that hadn't saved yet", 3000);
}
let saveTimer = null, saving = false, retryMs = 0, okMsg = null, failed = false;
function changed(msg, id) { S.rev++; if (id) S.dirty.set(id, S.rev); if (msg) okMsg = msg; stash(); saveNotes(); }
function saveNotes(wait) { syncState("saving"); clearTimeout(saveTimer); saveTimer = setTimeout(doSave, wait ?? 250); }
async function doSave() {
  saveTimer = null; if (saving) { saveNotes(150); return; }
  if (!S.id) return; saving = true;
  const id = S.id, rev = S.rev, del = [...S.deleted], mine = dirtyNotes(), url = `/api/projects/${id}/notes` + VQ, newShape = S.merge === true;
  let again = false;
  try {
    let body;
    if (newShape) body = { notes: mine, deleted: del };
    else {                                                                        // keeps what it gets: the file as it is now, plus the changes made here
      let disk = null; try { disk = (await api("/api/projects/" + id + VQ)).notes; } catch {}
      body = Array.isArray(disk) ? mergeNotes(disk, mine, S.deleted) : allNotes();
    }
    const r = await api(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (S.id !== id) return;
    for (const [i, k] of [...S.dirty]) if (k <= rev) S.dirty.delete(i);          // the server has these now (later changes stay dirty)
    let list = null;
    if (r && Array.isArray(r.notes)) {                                            // the server merged: its list is the truth
      S.merge = true; list = r.notes; if (newShape) del.forEach(i => S.deleted.delete(i)); else again = del.length > 0;   // a bare list carries no deletions: send them now
    } else {                                                                      // it kept exactly what we sent
      S.merge = false; del.forEach(i => S.deleted.delete(i)); if (Array.isArray(body)) list = body;
    }
    if (list) { fromServer(list); setNotes(mergeNotes(list, dirtyNotes(), S.deleted)); }
    if (S.rev === rev && !again) { S.savedRev = rev; clearStash(); } else stash();
    retryMs = 0; renderNotes(); renderTimeline(); tellHost();
    if (S.rev === rev && !again) { syncState("saved"); if (okMsg || failed) toast(failed ? "Saved: the app is back" : okMsg); okMsg = null; failed = false; }
    else saveNotes(again ? 0 : undefined);
  } catch (e) {
    if (S.id !== id) return;
    if (newShape && (e.status === 400 || e.status === 500)) S.merge = null;      // not a merging server after all: send the plain list next time
    failed = true; okMsg = null; retryMs = Math.min(30000, (retryMs || 1000) * 2); syncState("failed"); clearTimeout(saveTimer); saveTimer = setTimeout(doSave, retryMs);
  } finally { saving = false; }
}
async function flush() {
  if (saveTimer && S.rev !== S.savedRev) { clearTimeout(saveTimer); saveTimer = null; await doSave(); }
  for (let i = 0; saving && i < 100; i++) await new Promise(r => setTimeout(r, 50));
}
// closing the page (or the Studio redrawing the Preview) mid-save: send it anyway, the same dirty-only way; the copy in this browser covers the rest.
// An older server can't be read first here, so it gets the list as last read from it plus the changes made here (the same thing, a moment older).
window.addEventListener("pagehide", () => {
  if (!S.id || S.rev === S.savedRev) return; stash();
  try { fetch(BASE + `/api/projects/${S.id}/notes` + VQ, { method: "PUT", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(S.merge ? { notes: dirtyNotes(), deleted: [...S.deleted] } : allNotes()) }); } catch {}
});
function syncState(st) {
  $("#saveState").textContent = st === "saving" ? "Saving…" : st === "saved" ? "All changes saved" : "Not saved: is the app running?";
  if (st === "failed") $("#syncBar").innerHTML = `<span>Your notes aren't saved yet: the app isn't answering. They're kept in this browser and sent as soon as it's back.</span><button type="button" class="btn sm" id="syncRetry">Try again</button>`;
  $("#syncBar").classList.toggle("hidden", st !== "failed" && !(st === "saving" && failed));
  const b = $("#syncRetry"); if (b) b.onclick = () => { retryMs = 0; saveNotes(0); };
}
// embedded: tell the host how many notes are open (once they're saved), and pick up Claude's replies / done marks while the page stays open
function tellHost() { if (EMBED && parent !== window) parent.postMessage({ type: "rv-notes", open: openNotes().length, total: S.notes.length }, "*"); }
async function pollNotes() {
  if (!S.id || document.hidden || saveTimer || saving || S.rev !== S.savedRev || S.reloading) return;
  const id = S.id, rev = S.rev;
  try { const d = await api("/api/projects/" + id + VQ), fresh = d.notes || [];
    if (S.id !== id || saveTimer || saving || S.rev !== rev || S.reloading) return;   // a change was made while we asked: never overwrite it
    // Claude registered a new preview (re-render after notes): load it here, with its timeline and status. Not while a note is being
    // written: then a bar offers it, and it loads by itself once the note is saved or cancelled.
    if (manSig(d.manifest || {}) !== S.sig) {
      if (S.locked && !composerEmpty()) newBar(true);
      else { S.reloading = true; try { await load(id); } finally { S.reloading = false; } if (S.id === id) toast("Claude made a new preview: it's loaded", 4000); refreshList(); return; }
    }
    if (d.approval && (d.approval.status || "preview") !== ((S.approval || {}).status || "preview")) { S.approval = d.approval; renderStatus(); if (!EMBED) refreshList(); }   // e.g. the final is delivered
    fromServer(fresh);
    const sig = a => JSON.stringify(a.map(n => [n.id, n.status, n.reply || "", n.text, n.t, n.t1, n.tag, n.eventId, noteEvIds(n).join("+"), n.updatedAt || "", (n.attachments || []).length, notePresets(n).map(p => p.id).join("+")]));
    if (sig(fresh.filter(own)) !== sig(S.notes)) { setNotes(fresh); renderNotes(); renderTimeline(); tellHost(); }
  } catch {}
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) pollNotes(); });   // back from the Claude chat: show Claude's marks straight away
function newBar(on) {
  const b = $("#newBar"); b.classList.toggle("hidden", !on); if (!on || b.dataset.on) { if (!on) delete b.dataset.on; return; }
  b.dataset.on = 1; b.innerHTML = `<span>Claude made a new preview. It loads when you save or cancel this note.</span><button type="button" class="btn sm" id="newLoad">Load it now</button>`;
  $("#newLoad").onclick = async () => { saveDraft(); S.reloading = true; try { await load(S.id); } finally { S.reloading = false; } };   // the note comes back after the load
}
function setFilter(f) { S.filter = f; $$("#noteFilters button").forEach(x => x.classList.toggle("on", x.dataset.f === f)); renderNotes(); }
$$("#noteFilters button").forEach(b => b.onclick = () => setFilter(b.dataset.f));
function renderNotes() {
  const n = openNotes().length; $("#noteCount").textContent = n; $("#noteCount").classList.toggle("hot", n > 0);
  const list = S.notes.filter(x => S.filter === "all" || (S.filter === "open" ? x.status !== "done" : x.status === "done")).sort((a, b) => a.t - b.t);
  $("#noteList").innerHTML = list.length ? list.map(x => {
    const evs = noteEvIds(x).map(i => S.man.events.find(y => y.id === i)).filter(Boolean), ask = S.confirmDel === x.id;
    const before = x.status !== "done" && ts(x.repliedAt) && ts(x.repliedAt) < ts(x.updatedAt);   // Claude's reply came before the creator changed the note
    const fresh = !(renderNotes.seen || (renderNotes.seen = new Set())).has(x.id + S.filter); renderNotes.seen.add(x.id + S.filter);   // only new notes slide in
    return `<div class="note ${fresh ? "enter" : ""} ${x.status === "done" ? "done" : ""} ${ask ? "asking" : ""}" data-id="${esc(x.id)}">
      <div class="nTop"><button class="timePill" data-seek="${x.t}">${!x.t1 ? fmt(x.t) : fmt(x.t) === fmt(x.t1) ? fmt1(x.t) + "–" + fmt1(x.t1) : fmt(x.t) + "–" + fmt(x.t1)}</button>${x.tag && x.tag !== "Other" ? `<span class="nTag">${esc(x.tag)}</span>` : ""}${x.status === "done" ? `<span class="nTag" style="color:var(--ok)">Done</span>` : ""}${x.drawing ? `<button class="nDraw" data-draw="${esc(x.id)}" title="Show the drawing on the frame">✎ drawing</button>` : ""}</div>
      ${evs.slice(0, 6).map(e => `<div class="nOn"><i class="dot" style="background:${COL(e.type)}"></i>${esc(NAME(e.type))}: ${esc((e.text || "").slice(0, 60))}</div>`).join("")}${evs.length > 6 ? `<div class="nOn">+ ${evs.length - 6} more</div>` : ""}
      <div class="nTxt">${esc(x.text)}</div>${presetNoteHTML(x)}${Array.isArray(x.attachments) && x.attachments.length ? `<div class="attList">${attHTML(x.attachments, false)}</div>` : ""}${x.reply ? `<div class="reply ${before ? "old" : ""}"><b>${before ? "Claude, before your change:" : "Claude:"}</b> ${esc(x.reply)}</div>` : ""}
      ${ask ? `<div class="nAsk"><span>Delete this note?</span><button data-act="delYes" class="danger">Delete</button><button data-act="delNo">Keep it</button></div>`
        : `<div class="nActs"><button data-act="done">${x.status === "done" ? "Reopen" : "Done"}</button><button data-act="edit">Edit</button><button data-act="del">Delete</button></div>`}</div>`;
  }).join("") : `<div class="empty">${S.filter === "done" ? "No finished notes yet." : S.notes.length && S.filter === "open" ? "No open notes. If it looks right, approve it." : "No notes yet.<br><br>Watch it through and press <kbd>N</kbd> whenever something should change."}</div>`;
  $$("#noteList [data-seek]").forEach(el => el.onclick = () => { seek(+el.dataset.seek); const nn = S.notes.find(y => y.id === el.closest(".note").dataset.id); if (nn && nn.drawing && window.INK) INK.show(nn); });
  $$("#noteList .note .att").forEach(el => el.onclick = () => { const nn = S.notes.find(y => y.id === el.closest(".note").dataset.id), a = nn && (nn.attachments || [])[+el.dataset.i]; if (a) viewAtt(a); });
  $$("#noteList [data-draw]").forEach(el => el.onclick = () => { const nn = S.notes.find(y => y.id === el.dataset.draw); if (nn) { seek(nn.t); if (window.INK) INK.show(nn); } });
  $$("#noteList .note").forEach(el => el.querySelectorAll("[data-act]").forEach(b => b.onclick = () => {
    const x = S.notes.find(y => y.id === el.dataset.id), a = b.dataset.act; if (!x) return;
    if (a === "edit") return startNote(null, x);
    if (a === "del") {                                                            // asked in the card: window.confirm() doesn't show in every browser pane
      S.confirmDel = x.id; renderNotes(); const q = $(`.note[data-id="${CSS.escape(x.id)}"] .nAsk`);
      if (q) { q.scrollIntoView({ block: "nearest" }); q.querySelector("[data-act=delNo]").focus({ preventScroll: true }); }   // never below the fold
      return;
    }
    if (a === "delNo") { S.confirmDel = null; return renderNotes(); }
    if (a === "done") { x.status = x.status === "done" ? "open" : "done"; touch(x); changed(null, x.id); }
    if (a === "delYes") { S.confirmDel = null; S.notes = S.notes.filter(y => y !== x); S.dirty.delete(x.id); S.deleted.add(x.id); if (S.editingId === x.id) resetComposer(); changed("Note deleted"); }
    renderAll();
  }));
  renderStatus();
}
function flash(id) { const el = $(`.note[data-id="${id}"]`); if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1400); } }

// ---------- edits + transcript ----------
function buildEditFilters() {
  const types = ["all", ...new Set(S.man.events.map(e => e.type))]; if (!types.includes(S.editFilter)) S.editFilter = "all";
  $("#editFilters").innerHTML = types.map(t => `<button data-e="${t}" class="${t === S.editFilter ? "on" : ""}">${t === "all" ? "Everything" : NAME(t)}</button>`).join("");
  $$("#editFilters button").forEach(b => b.onclick = () => { S.editFilter = b.dataset.e; buildEditFilters(); renderEdits(); });
}
function renderEdits() {
  $("#editCount").textContent = S.man.events.length;
  const ev = S.man.events.filter(e => S.editFilter === "all" || e.type === S.editFilter);
  $("#editList").innerHTML = ev.length ? ev.map(e => `<div class="erow" data-id="${e.id}"><div class="t">${fmt(e.t0)}</div><i class="dot" style="background:${COL(e.type)}"></i><div class="x"><b>${esc(NAME(e.type))} · ${(e.t1 - e.t0).toFixed(1)} s</b><div>${esc(e.text)}</div></div><button>Note</button></div>`).join("") : `<div class="empty">Claude didn't list the edits for this video.</div>`;
  $$("#editList .erow").forEach(r => { r.onclick = () => selectEvent(r.dataset.id, true); r.querySelector("button").onclick = ev => { ev.stopPropagation(); selectEvent(r.dataset.id, true); startNote(r.dataset.id); }; });
  lastKey = "";
}
function highlightEdits(a) {
  const ids = new Set(a.map(e => e.id)); let first = null;
  $$("#editList .erow").forEach(r => { const on = ids.has(r.dataset.id); r.classList.toggle("active", on); if (on && !first) first = r; });
  if (first && !$("#tab-edits").classList.contains("hidden") && !video.paused) first.scrollIntoView({ block: "nearest" });
}
function renderTranscript() {
  const q = $("#tSearch").value.trim().toLowerCase(), L = S.man.transcript || [];
  if (!L.length) { $("#tList").innerHTML = `<div class="empty">No transcript for this video.</div>`; return; }
  const hl = s => { const e = esc(s); if (!q) return e; const i = e.toLowerCase().indexOf(esc(q)); return i < 0 ? e : e.slice(0, i) + "<mark>" + e.slice(i, i + esc(q).length) + "</mark>" + e.slice(i + esc(q).length); };
  $("#tList").innerHTML = L.map((l, i) => ({ l, i })).filter(({ l }) => !q || l.text.toLowerCase().includes(q)).map(({ l, i }) => `<div class="line ${l.who ? "s1" : ""}" data-i="${i}" data-t="${l.t}"><span class="t">${fmt(l.t)}</span><span>${hl(l.text)}</span></div>`).join("");
  $$("#tList .line").forEach(el => el.onclick = () => seek(+el.dataset.t));
}
function curLine(t) { const L = (S.man && S.man.transcript) || []; let lo = 0, hi = L.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (L[m].t <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
function highlightLine() { $$("#tList .line").forEach(el => el.classList.toggle("active", +el.dataset.i === S.curLine)); const a = $("#tList .line.active"); if (a && !$("#tab-transcript").classList.contains("hidden") && !$("#tSearch").value) a.scrollIntoView({ block: "center" }); }
$("#tSearch").oninput = renderTranscript;
function setTab(t) { $$("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t)); $$(".tab").forEach(x => x.classList.toggle("hidden", x.id !== "tab-" + t)); if (t === "transcript") highlightLine(); }
$$("#tabs button").forEach(b => b.onclick = () => setTab(b.dataset.tab));
function renderAll() { renderTimeline(); renderNotes(); renderEdits(); renderTranscript(); }

// ---------- keys ----------
$("#keysBtn").onclick = () => $("#keysDialog").showModal(); $("#keysClose").onclick = () => $("#keysDialog").close();
window.addEventListener("keydown", e => {
  if (document.querySelector("dialog[open]")) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (typing) {
    const ae = document.activeElement;
    if ((e.key === "Delete" || e.key === "Backspace") && ae.id === "cText" && !ae.value && (S.rng || S.mk != null)) { e.preventDefault(); removeSelection(); return; }
    if (e.key === "Escape") { if (ae.id === "cText" && !ae.value && S.mk != null) clearMarker(); ae.blur(); } return;
  }
  if (e.key === "Delete" || e.key === "Backspace") { if (removeSelection()) { e.preventDefault(); return; } }
  if (e.key === "Escape" && S.mk != null) { clearMarker(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && window.INK && INK.on) { e.preventDefault(); INK.undo(); return; }
  if (e.metaKey || e.ctrlKey) return;
  if (e.key.toLowerCase() === "d" && window.INK) { e.preventDefault(); INK.toggle(); return; }
  const step = e.altKey ? 30 : e.shiftKey ? 1 : 5, k = e.key.toLowerCase();
  if (e.code === "Space" || k === "k") { e.preventDefault(); k === "k" ? video.pause() : togglePlay(); }
  else if (k === "l") video.play(); else if (k === "j") seek(video.currentTime - 5);
  else if (e.key === "ArrowLeft") { e.preventDefault(); seek(video.currentTime - step); } else if (e.key === "ArrowRight") { e.preventDefault(); seek(video.currentTime + step); }
  else if (e.key === ",") stepFrame(-1); else if (e.key === ".") stepFrame(1);
  else if (k === "n") { e.preventDefault(); startNote(); }
  else if (k === "e") { e.preventDefault(); endNow(); }
  else if (k === "i") { e.preventDefault(); const a = video.currentTime, len = Math.max(1, Math.min(5, dur() * 0.1)); setRange(a, Math.min(dur(), a + len)); $("#cText").focus(); }
  else if (k === "c") setCompare(!S.cmp);
  else if (k === "o") { const ok = S.man.media || {}; const v = S.version === "edited" ? "original" : "edited"; if (ok[v]) setVersion(v); }
  else if (e.key === "[") { const p = [...S.man.events].reverse().find(x => x.t0 < video.currentTime - 0.4); if (p) selectEvent(p.id, true); }
  else if (e.key === "]") { const n = S.man.events.find(x => x.t0 > video.currentTime + 0.1); if (n) selectEvent(n.id, true); }
  else if (e.key === "=" || e.key === "+") setZoom(S.pps * 1.6); else if (e.key === "-") setZoom(S.pps / 1.6); else if (e.key === "0") fit();
  else if (e.key === "?") $("#keysDialog").showModal();
});
// is Claude listening (review_wait.py running)? then Approve / Send reach it straight away
(function claudeLight() {
  if (typeof EMBED !== "undefined" && EMBED) return;
  const el = document.createElement("span"); el.id = "claudeSt"; el.className = "claudeSt"; $("#saveState").before(el);
  const tick = async () => { try { const r = await (await fetch("/api/status" + (S.id ? "?project=" + encodeURIComponent(S.id) : ""))).json(), on = r.claude && r.claude.on, bound = r.claude && r.claude.bound;
    el.className = "claudeSt" + (on ? " on" : ""); if (!on && r.wakeFailed) { el.textContent = "Couldn't wake Claude"; el.title = r.wakeFailed; return; } el.textContent = on ? (bound ? "Claude is listening in this video's chat" : "Claude is listening") : (bound ? "Claude isn't listening in this video's chat" : "Claude isn't listening"); el.title = el.textContent;
    el.title = on ? "Approve and Send go straight to the Claude chat that made this video" : bound ? "Your notes are saved. In the Claude chat that made this video, say \u201capply my review notes\u201d" : "Claude only sees your approval or notes when you tell it in Claude Code"; } catch {} };
  tick(); setInterval(tick, 5000);
})();
// ---------- pen: draw on the paused frame; the drawing is saved with the note (normalised 0..1 frame coordinates) ----------
window.INK = (() => {
  const cv = $("#ink"), cx = cv.getContext("2d"), bar = $("#inkBar"), btn = $("#penBtn");
  const st = { on: false, strokes: [], cur: null, color: "#FF3B30", arrow: false, viewing: null };
  const W = 0.0045;                                                         // line width as a share of the frame width
  function size() { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } }
  function drawStroke(s) {
    const w = cv.width, h = cv.height, lw = Math.max(2, W * w);
    cx.strokeStyle = s.c; cx.fillStyle = s.c; cx.lineWidth = lw; cx.lineCap = "round"; cx.lineJoin = "round";
    cx.shadowColor = "rgba(0,0,0,.45)"; cx.shadowBlur = lw * 0.8;
    const P = s.p.map(([x, y]) => [x * w, y * h]); if (!P.length) return;
    cx.beginPath(); cx.moveTo(P[0][0], P[0][1]);
    if (s.k === "arrow" && P.length > 1) {
      const a = P[0], b = P[P.length - 1]; cx.lineTo(b[0], b[1]); cx.stroke();
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = lw * 4.5;
      cx.beginPath(); cx.moveTo(b[0], b[1]); cx.lineTo(b[0] - L * Math.cos(ang - 0.45), b[1] - L * Math.sin(ang - 0.45));
      cx.lineTo(b[0] - L * Math.cos(ang + 0.45), b[1] - L * Math.sin(ang + 0.45)); cx.closePath(); cx.fill(); return;
    }
    if (P.length === 1) { cx.arc(P[0][0], P[0][1], lw / 2, 0, 7); cx.fill(); return; }
    for (let i = 1; i < P.length - 1; i++) { const mx = (P[i][0] + P[i + 1][0]) / 2, my = (P[i][1] + P[i + 1][1]) / 2; cx.quadraticCurveTo(P[i][0], P[i][1], mx, my); }
    cx.lineTo(P[P.length - 1][0], P[P.length - 1][1]); cx.stroke();
  }
  function redraw() {
    size(); cx.clearRect(0, 0, cv.width, cv.height);
    const atNote = st.strokes.length && S.locked && video.paused && Math.abs(video.currentTime - (S.noteT == null ? -9 : S.noteT)) < 0.08;
    const list = st.on || atNote ? st.strokes.concat(st.cur ? [st.cur] : []) : st.viewing ? st.viewing.strokes : [];
    list.forEach(drawStroke);
    cv.classList.toggle("hidden", !(st.on || atNote || st.viewing)); cv.classList.toggle("view", !st.on);
  }
  const pt = e => { const r = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))].map(v => Math.round(v * 10000) / 10000); };
  cv.addEventListener("pointerdown", e => { if (!st.on) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); st.cur = { c: st.color, k: st.arrow ? "arrow" : "pen", p: [pt(e)] }; redraw(); });
  cv.addEventListener("pointermove", e => {
    if (!st.on || !st.cur) return; const q = pt(e);
    if (st.cur.k === "arrow") st.cur.p = [st.cur.p[0], q];
    else { const l = st.cur.p[st.cur.p.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.002) st.cur.p.push(q); }
    redraw();
  });
  const up = () => { if (!st.cur) return; if (st.cur.p.length > 1 || st.cur.k === "pen") st.strokes.push(st.cur); st.cur = null; redraw(); };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  function setOn(v) {
    st.on = v; btn.classList.toggle("on", v); bar.classList.toggle("hidden", !v); st.viewing = null;
    if (v) { video.pause(); if (!S.locked) startNote(); else setTimeout(() => { if (S.noteT != null) video.currentTime = S.noteT; }, 0); }
    redraw();
  }
  btn.onclick = () => setOn(!st.on);
  $$("#inkBar .sw").forEach(b => b.onclick = () => { st.color = b.dataset.c; $$("#inkBar .sw").forEach(x => x.classList.toggle("on", x === b)); });
  $$("#inkBar .inkAct").forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === "arrow") { st.arrow = !st.arrow; b.classList.toggle("on", st.arrow); }
    if (a === "undo") st.strokes.pop();
    if (a === "clear") st.strokes = [];
    redraw();
  });
  video.addEventListener("play", () => { st.viewing = null; if (st.on) setOn(false); redraw(); });
  ["seeked", "pause"].forEach(ev => video.addEventListener(ev, () => { if (st.viewing && Math.abs(video.currentTime - st.viewing.t) > 0.3) st.viewing = null; redraw(); }));
  new ResizeObserver(redraw).observe(cv);
  return {
    get on() { return st.on; },
    toggle: () => setOn(!st.on),
    undo: () => { st.strokes.pop(); redraw(); },
    get: () => st.strokes.length ? { strokes: st.strokes.map(s => ({ c: s.c, k: s.k, p: s.p.slice() })) } : null,
    load: d => { st.strokes = d && Array.isArray(d.strokes) ? d.strokes.map(s => ({ c: s.c, k: s.k, p: s.p.slice() })) : []; st.viewing = null; redraw(); },
    reset: () => { st.strokes = []; st.cur = null; st.viewing = null; if (st.on) { st.on = false; btn.classList.remove("on"); bar.classList.add("hidden"); } redraw(); },
    show: n => { if (!n || !n.drawing || st.on) return; video.pause(); st.viewing = { t: n.t, strokes: n.drawing.strokes || [] }; redraw(); },
  };
})();

init();
})();
