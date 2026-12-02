"use strict";
/* =========================================================
   💓💓게시판 관리💓💓 — 풍경채 그랑퍼스트
   실시간 다중 사용자 게시판 (Firebase Realtime Database / Spark 무료)
   프로세스: 1 등록(관리자) → 2 게시 체크 → 3 제거 체크 → 4 보관함
   ========================================================= */
var FIREBASE_CONFIG = {
  apiKey: "AIzaSyDl9QEY_NSwR4CB4ln71m9vfbF9pbbN7uI",
  authDomain: "grandfirst-board.firebaseapp.com",
  databaseURL: "https://grandfirst-board-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "grandfirst-board",
  storageBucket: "grandfirst-board.firebasestorage.app",
  messagingSenderId: "411291957122",
  appId: "1:411291957122:web:7d1f75d58719c447aa019b"
};
/* ---------- 실행 환경 ----------
   원본은 이 파일 하나를 그대로 씁니다 (DB_ROOT="board").
   테스트용 카피본(sandbox/)은 sandbox/env.js 가 window.GF_ENV 를 먼저 채워
   DB_ROOT 를 "board/sandbox" 로, SANDBOX=true 로 넘겨 자동 Admin 권한으로 동작합니다.
   원본 Firebase /board 데이터는 카피본에서 읽기만 하고 쓰지 않습니다. */
var GF_ENV = (typeof window !== "undefined" && window.GF_ENV) ? window.GF_ENV : {};
var DB_ROOT = GF_ENV.dbRoot || "board";
var SANDBOX = !!GF_ENV.sandbox;
var ADMIN_LABEL = GF_ENV.adminLabel || "Admin";
/* 저장 키 접두어 — 카피본은 원본과 기기 저장(session·글자크기)도 섞이지 않게 따로 쓴다 */
var LS_PREFIX = GF_ENV.lsPrefix || "gf.";
var ADMIN_PW_SALT = "grandfirst-board|";
/* 관리자 암호의 SHA-256 (평문은 소스에도 DB에도 두지 않는다)
   2026-11-28 — 4자리 숫자 PIN 을 관리자 암호(문자·기호 포함)로 바꿨다. */
var DEFAULT_PIN_HASH = "36c3d0d67a8be4415b438ec9121fade6f2fdb8e5ea4d79df4560dadcf9458fdb";

/* 화면 링크(카카오톡 복사 문구에 넣는 게시판 주소)
   · 지금 열려 있는 화면 기준 — 원본 …/grandfirst-board/ , 카피본 …/grandfirst-board/sandbox/
   · location 이 없는 테스트·미리보기에서는 저장소 기본 주소로 대체 */
var BOARD_HOME = "https://kchkim7554-debug.github.io/grandfirst-board/";
function boardUrl(hash) {
  var base = "";
  try {
    var loc = (typeof location !== "undefined") ? location : null;
    if (loc && loc.protocol && loc.protocol !== "file:" && loc.origin && loc.origin !== "null" && loc.pathname) {
      base = loc.origin + String(loc.pathname).replace(/index\.html$/, "");
    }
  } catch (e) { base = ""; }
  if (!base) base = BOARD_HOME + (SANDBOX ? "sandbox/" : "");
  if (base.charAt(base.length - 1) !== "/") base += "/";
  return base + (hash || "");
}
function boardLink() { return "👉 제거 체크하기: " + boardUrl("#/deploy"); }

var DEFAULT_CONFIG = {
  admins: ["Admin", "관리사무소"],
  pinHash: DEFAULT_PIN_HASH,
  teams: {
    A: { label: "A조", zones: { front: "염일엽", backA: "성연무", backB: "윤주한" } },
    B: { label: "B조", zones: { front: "황보선희", backA: "김기춘", backB: "조명수" } }
  }
};

var App = (function () {
  /* ---------- state ---------- */
  var FAC = null;                       // 시설 데이터 (data.json): 동/코어/게시판
  var CFG = null;                       // 담당자·관리자 암호 설정 (Firebase board/config)
  var NOTICES = [];                     // 게시물 배열 (Firebase board/notices)
  var ALERTS = [];                      // 07시 제거 알림 (Firebase board/daily_alerts), 최신순
  var WEEKLY = [];                      // 주간일정 알림 (Firebase board/weekly_schedule), 최신 주 먼저
  var MONTHLY = [];                     // 월간일정 알림 (Firebase board/monthly_schedule), 최신 달 먼저
  var ANNUAL = null;                    // 1-2 연간 주요일정표 (annual_plan.json) — 월간알림·주간일정 참고 기준표
  var BYID = {};                        // id → notice
  var INDEX = {}, PLACE = {}, BSTAT = {};   // 게시판 인덱스
  var TODAY = "";
  var VIEW = { name: "home", no: null, core: null, loc: null, slot: null };
  var ZONE = "all";
  var FONT_LG = false;
  var SESSION = { role: null, team: "A", zone: "front", name: "", admin: "" };
  /* 실제 작업자(대행) — 2026-11-29 관리자 요청.
     담당자가 쉬거나 다른 사람이 대신 게시·제거할 수 있어, 체크할 때 실제 작업자를 고른다.
     WSEL: 게시물+종류별 선택(비어 있으면 「담당자 그대로」), LAST_WORKER: 이 기기에서 마지막으로 고른 사람. */
  var WSEL = {};
  var LAST_WORKER = "";   /* 칩 순서를 위한 「최근 고른 사람」 */
  var DAY_WORKER = "";    /* 「오늘 작업자 일괄 지정」으로 정한 오늘의 기본 작업자 */
  var LAST_DAY = "";
  try {
    LAST_WORKER = localStorage.getItem(LS_PREFIX + "lastWorker") || "";
    DAY_WORKER = localStorage.getItem(LS_PREFIX + "dayWorker") || "";
    LAST_DAY = localStorage.getItem(LS_PREFIX + "lastWorkerDay") || "";
  } catch (e) {}
  var ARCH_FILTER = { date: "all", slot: "all", q: "" };
  /* 게시물 이력 및 통계 화면 탭 상태 (누적조회 · 년월별 · 처리 이력) */
  var HIST = { tab: "cum", from: "", to: "", month: "", day: "" };
  var CONNECTED = false;
  var LOADED = false;
  var NOTICES_READY = false;            // 게시물 응답이 한 번이라도 왔는지
  var db = null;
  var lastRenderKey = "";

  var STATUS_LABEL = {
    overdue: "기한 경과", today: "오늘 제거", tomorrow: "내일 제거",
    soon: "기한 임박", active: "게시 중", permanent: "상시", removed: "제거 완료"
  };
  var STATUS_RANK = { overdue: 0, today: 1, tomorrow: 2, soon: 3, permanent: 4, active: 5 };
  var CATEGORIES = ["안내문", "공고문", "홍보물", "기타"];

  /* ---------- basics ---------- */
  function pad2(v) { return String(v).padStart(2, "0"); }
  /* 개인 닉네임은 화면 어디에도 나오지 않게 — 저장된 옛 기록(DB의 등록자·메모)까지
     표시 단계에서 「Admin」으로 바꿔 보여 준다 (DB 원본은 건드리지 않음).
     닉네임 글자는 소스에도 남기지 않도록 유니코드 이스케이프로 적는다. */
  var OLD_NICK = new RegExp("\uCE74\uC77C", "g");
  function scrubName(s) {
    return String(s == null ? "" : s).replace(OLD_NICK, ADMIN_LABEL);
  }
  function esc(s) {
    return scrubName(s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function ymd(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function todayStr() { return ymd(new Date()); }
  function toUTC(s) {
    if (!s) return 0;
    var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
    return Date.UTC(y, m - 1, d);
  }
  function diffDays(from, to) {
    if (!from || !to) return null;
    return Math.round((toUTC(to) - toUTC(from)) / 86400000);
  }
  function dotDate(s) { return s ? s.replace(/-/g, ".") : ""; }
  function mmdd(s) { return s ? s.slice(5, 7) + "/" + s.slice(8, 10) : ""; }
  function korDate(s) {
    if (!s) return "";
    return +s.slice(0, 4) + "년 " + (+s.slice(5, 7)) + "월 " + (+s.slice(8, 10)) + "일";
  }
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];
  function weekday(s) { return WEEK[new Date(toUTC(s)).getUTCDay()]; }
  function num(n) { return (n || 0).toLocaleString("ko-KR"); }
  function tsText(ms) {
    if (!ms) return "";
    var d = new Date(ms);
    return pad2(d.getMonth() + 1) + "/" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function nowTs() { return Date.now(); }
  function newId() {
    return "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function sortByDeadline(a, b) {
    return (a.deadline || "9999-12-31") < (b.deadline || "9999-12-31") ? -1 : 1;
  }
  function byName(a, b) { return a.localeCompare(b); }

  /* ---------- facility helpers ---------- */
  function zoneById(id) {
    if (!FAC) return null;
    for (var i = 0; i < FAC.zones.length; i++) if (FAC.zones[i].id === id) return FAC.zones[i];
    return null;
  }
  function zoneOfBuilding(no) {
    for (var i = 0; i < FAC.buildings.length; i++) if (FAC.buildings[i].no === Number(no)) return FAC.buildings[i].zone;
    return null;
  }
  function buildingByNo(no) {
    for (var i = 0; i < FAC.buildings.length; i++) if (FAC.buildings[i].no === Number(no)) return FAC.buildings[i];
    return null;
  }
  function zoneName(id) { var z = zoneById(id); return z ? z.name : id; }
  function zoneShort(id) { var z = zoneById(id); return z ? (z.short || z.name) : id; }
  function guardName(team, zone) {
    /* 설정(Firebase config)을 아직 못 받았을 때는 기본 담당자 표로 대신한다 */
    try { return ((CFG || DEFAULT_CONFIG).teams[team].zones[zone] || "").trim(); } catch (e) { return ""; }
  }

  /* ---------- notice helpers ---------- */
  function getNotice(id) { return BYID[id] || null; }
  function isArchived(n) { return n.status === "archived" || !!n.archivedAt; }
  function targetsOf(n) { return n.targets || []; }
  function buildingsOfTarget(t) {
    if (t.buildings === "all" || !t.buildings) return FAC.buildings.map(function (b) { return b.no; });
    return t.buildings.map(Number);
  }
  function applicableZones(n) {
    var set = {};
    targetsOf(n).forEach(function (t) {
      buildingsOfTarget(t).forEach(function (no) {
        var z = zoneOfBuilding(no);
        if (z) set[z] = true;
      });
    });
    return FAC.zones.map(function (z) { return z.id; }).filter(function (id) { return set[id]; });
  }
  function zoneCheck(n, kind, zone) { return (n[kind] || {})[zone] || null; }
  function attachedZones(n) { return Object.keys(n.attach || {}); }
  function allAttached(n) {
    var zs = applicableZones(n);
    return zs.length > 0 && zs.every(function (z) { return !!zoneCheck(n, "attach", z); });
  }
  function someAttached(n) { return attachedZones(n).length > 0; }
  function allDetached(n) {
    var zs = applicableZones(n);
    return zs.length > 0 && zs.every(function (z) { return !!zoneCheck(n, "detach", z); });
  }
  function needsRemove(n) {
    if (isArchived(n)) return false;
    if (n.permanent || !n.deadline) return false;
    return n.deadline <= TODAY;
  }
  function flowOf(n) {
    if (isArchived(n)) return "archived";
    if (!allAttached(n)) return someAttached(n) ? "attaching" : "pending";
    if (needsRemove(n)) return "removing";
    return "posted";
  }
  function statusOf(n) {
    if (isArchived(n)) return { key: "removed", label: STATUS_LABEL.removed, days: null };
    if (n.permanent || !n.deadline) return { key: "permanent", label: STATUS_LABEL.permanent, days: null };
    var d = diffDays(TODAY, n.deadline);
    if (d < 0) return { key: "overdue", label: STATUS_LABEL.overdue, days: -d };
    if (d === 0) return { key: "today", label: STATUS_LABEL.today, days: 0 };
    if (d === 1) return { key: "tomorrow", label: STATUS_LABEL.tomorrow, days: 1 };
    if (d <= 7) return { key: "soon", label: STATUS_LABEL.soon, days: d };
    return { key: "active", label: STATUS_LABEL.active, days: d };
  }
  function statusText(n) {
    var st = statusOf(n);
    if (st.key === "permanent") return "상시 (별도 지시 전까지 유지)";
    if (st.key === "removed") return "제거 완료 " + dotDate(n.archivedAt || "");
    if (st.key === "overdue") return "기한 " + dotDate(n.deadline) + " · " + st.days + "일 경과";
    if (st.key === "today") return "기한 " + dotDate(n.deadline) + " · 오늘 제거";
    if (st.key === "tomorrow") return "기한 " + dotDate(n.deadline) + " · 내일 제거";
    return "기한 " + dotDate(n.deadline) + " · D-" + st.days;
  }
  function worstStatus(list) {
    var best = null;
    list.forEach(function (it) {
      var k = statusOf(it.notice).key;
      if (k === "removed") return;
      if (best === null || STATUS_RANK[k] < STATUS_RANK[best]) best = k;
    });
    return best || "empty";
  }

  /* ---------- board index (게시된 구역만 노출) ---------- */
  function floorKey(f) { return f === "1층" ? "f1" : f === "지하1층" ? "fb1" : "fb2"; }
  function locLabel(locKey) { return ({ f1: "1층", fb1: "지하1층", fb2: "지하2층" })[locKey] || locKey; }
  function boardKey(no, core, loc, slot) { return no + "|" + core + "|" + loc + "|" + pad2(slot); }

  function buildIndex() {
    INDEX = Object.create(null);
    PLACE = Object.create(null);
    BSTAT = {};
    if (!FAC) return;                    // 시설 데이터 도착 전에는 도면 인덱스를 만들지 않는다
    FAC.buildings.forEach(function (b) { BSTAT[b.no] = { ids: {}, urgent: {}, sheets: 0, pending: 0 }; });

    NOTICES.forEach(function (n) {
      PLACE[n.id] = PLACE[n.id] || [];
      // 게시 대기 집계 (도면에는 표시하지 않음)
      if (!isArchived(n) && !allAttached(n)) {
        var zs = applicableZones(n);
        targetsOf(n).forEach(function (t) {
          buildingsOfTarget(t).forEach(function (no) {
            var z = zoneOfBuilding(no);
            if (BSTAT[no] && zs.indexOf(z) >= 0 && !zoneCheck(n, "attach", z)) {
              BSTAT[no].pending += 1;
            }
          });
        });
      }
      if (isArchived(n)) return;
      var placedZones = attachedZones(n);

      targetsOf(n).forEach(function (t) {
        var nos = buildingsOfTarget(t);
        nos.forEach(function (no) {
          var b = buildingByNo(no);
          if (!b) return;
          if (placedZones.indexOf(b.zone) < 0) return;  // 게시 완료된 구역만 도면 표시
          var coreSel = (t.cores && t.cores !== "all") ? t.cores.map(String) : null;
          b.cores.forEach(function (core) {
            if (coreSel && coreSel.indexOf(String(core.key)) < 0) return;   // 고른 라인만 도면에 표시
            var locs = [];
            if (t.board === "lobby") {
              var floors = (t.floors && t.floors.length) ? t.floors : FAC.boards.lobby.floors;
              floors.forEach(function (f) { locs.push({ key: floorKey(f), label: f, kind: "lobby", elevator: null }); });
            } else {
              core.elevators.forEach(function (e) {
                if (t.elevators && t.elevators !== "all" && (t.elevators || []).map(String).indexOf(String(e.key)) < 0) return;
                locs.push({ key: "e" + e.key, label: "엘리베이터 " + e.name, kind: "elevator", elevator: e });
              });
            }
            locs.forEach(function (loc) {
              var slot = pad2(t.slot);
              var key = boardKey(b.no, core.key, loc.key, slot);
              (INDEX[key] = INDEX[key] || []).push({ notice: n, order: t.order || 1 });
              PLACE[n.id].push({
                building: b.no, zone: b.zone, coreKey: core.key, coreName: core.name,
                locKey: loc.key, locLabel: loc.label, kind: loc.kind, elevator: loc.elevator,
                slot: slot, order: t.order || 1, key: key
              });
            });
          });
        });
      });
    });

    Object.keys(INDEX).forEach(function (k) {
      INDEX[k].sort(function (a, b) { return a.order - b.order; });
    });

    NOTICES.forEach(function (n) {
      if (isArchived(n)) return;
      var st = statusOf(n);
      var urgent = (st.key === "overdue" || st.key === "today" || st.key === "tomorrow");
      (PLACE[n.id] || []).forEach(function (p) {
        var s = BSTAT[p.building];
        if (!s) return;
        s.ids[n.id] = true;
        s.sheets++;
        if (urgent) s.urgent[n.id] = true;
      });
    });
  }

  function slotItems(no, coreKey, locKey, slot) { return INDEX[boardKey(no, coreKey, locKey, slot)] || []; }
  function placementsOf(id) { return PLACE[id] || []; }

  /* ---------- 겹침 순번(order) 자동 관리 ----------
     order 1 = 맨 앞(가장 나중에 게시한 것), 숫자가 클수록 뒤(아래)로 밀린 것.
     신규 게시물은 1번째로 들어가고, 같은 자리에 이미 게시되어 있는 게시물은 한 칸씩 뒤로 밀린다.
     같은 자리 = 같은 게시판(board) + 같은 번호(slot) + 겹치는 층(공동현관)/호기(엘리베이터) + 겹치는 동 */
  var ELEV_KEYS_CACHE = null;
  function allElevKeys() {
    if (ELEV_KEYS_CACHE) return ELEV_KEYS_CACHE;
    var keys = [];
    (FAC && FAC.buildings ? FAC.buildings : []).forEach(function (b) {
      (b.cores || []).forEach(function (c) {
        (c.elevators || []).forEach(function (e) {
          var k = String(e.key);
          if (keys.indexOf(k) < 0) keys.push(k);
        });
      });
    });
    ELEV_KEYS_CACHE = keys.length ? keys : ["1", "2"];
    return ELEV_KEYS_CACHE;
  }
  function lobbyFloorsOf(t) {
    return (t.floors && t.floors.length) ? t.floors.slice() : FAC.boards.lobby.floors.slice();
  }
  function elevKeysOf(t) {
    if (t.elevators && t.elevators !== "all") return (t.elevators || []).map(String);
    return allElevKeys().slice();
  }
  function targetOverlaps(a, b) {
    if (!a || !b) return false;
    var ba = a.board || "lobby", bb = b.board || "lobby";
    if (ba !== bb) return false;
    if (!a.slot || !b.slot || pad2(a.slot) !== pad2(b.slot)) return false;
    // 동이 하나도 겹치지 않으면 서로 다른 게시판이므로 밀지 않는다
    var na = buildingsOfTarget(a), nb = buildingsOfTarget(b);
    var sameBuilding = na.some(function (no) { return nb.indexOf(no) >= 0; });
    if (!sameBuilding) return false;
    if (ba === "lobby") {
      var fa = lobbyFloorsOf(a), fb = lobbyFloorsOf(b);
      return fa.some(function (f) { return fb.indexOf(f) >= 0; });
    }
    var ea = elevKeysOf(a), eb = elevKeysOf(b);
    return ea.some(function (k) { return eb.indexOf(k) >= 0; });
  }
  function orderNum(v) {
    var n = Number(v);
    return (isFinite(n) && n >= 1) ? Math.floor(n) : 1;
  }
  /* 두 대상이 게시판·번호·층/호기·동·순번까지 같은 자리인지 */
  function sameTarget(a, b) {
    if ((a.board || "lobby") !== (b.board || "lobby")) return false;
    if (pad2(a.slot) !== pad2(b.slot)) return false;
    if (orderNum(a.order) !== orderNum(b.order)) return false;
    if ((b.board || "lobby") === "lobby") {
      var fa = lobbyFloorsOf(a), fb = lobbyFloorsOf(b);
      if (fa.length !== fb.length || !fa.every(function (f) { return fb.indexOf(f) >= 0; })) return false;
    } else {
      var ea = elevKeysOf(a), eb = elevKeysOf(b);
      if (ea.length !== eb.length || !ea.every(function (k) { return eb.indexOf(k) >= 0; })) return false;
    }
    var ba = buildingsOfTarget(a), bb = buildingsOfTarget(b);
    return ba.length === bb.length && ba.every(function (no) { return bb.indexOf(no) >= 0; });
  }

  /* 신규 게시물의 대상(newTargets)과 겹치는 활성 게시물의 order 를 +1 씩 올린다.
     반환 { updates: {경로: 값}, pushed: [{id,title,from,to}] } — 한 번의 update()로 함께 저장한다. */
  function pushOrdersForNew(newTargets, excludeId) {
    var updates = {}, pushed = [];
    NOTICES.forEach(function (n) {
      if (n.id === excludeId || isArchived(n)) return;
      var moved = false;
      targetsOf(n).forEach(function (t, i) {
        var hit = newTargets.some(function (nt) { return targetOverlaps(nt, t); });
        if (!hit) return;
        var from = orderNum(t.order), to = from + 1;
        updates[DB_ROOT + "/notices/" + n.id + "/targets/" + i + "/order"] = to;
        if (!moved) { pushed.push({ id: n.id, title: n.title, from: from, to: to }); moved = true; }
      });
    });
    return { updates: updates, pushed: pushed };
  }

  /* 제거·삭제로 자리가 비었을 때 남은 활성 게시물의 순번을 1,2,3… 으로 다시 이어 붙인다.
     반환 { updates: {경로: 값}, changed: [{id,title,from,to}] } */
  function compactOrders(removedTargets, excludeIds) {
    var skip = {};
    (excludeIds || []).forEach(function (id) { skip[id] = true; });
    var cands = [];
    NOTICES.forEach(function (n) {
      if (skip[n.id] || isArchived(n)) return;
      targetsOf(n).forEach(function (t, i) {
        var hit = (removedTargets || []).some(function (rt) { return targetOverlaps(rt, t); });
        if (!hit) return;
        cands.push({ id: n.id, idx: i, order: orderNum(t.order), createdAt: n.createdAt || 0, title: n.title });
      });
    });
    cands.sort(function (a, b) {
      if (a.order !== b.order) return a.order - b.order;
      if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;  // 같은 순번이면 최근 등록이 앞
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    var updates = {}, changed = [];
    cands.forEach(function (c, i) {
      var want = i + 1;
      if (c.order === want) return;
      updates[DB_ROOT + "/notices/" + c.id + "/targets/" + c.idx + "/order"] = want;
      changed.push({ id: c.id, title: c.title, from: c.order, to: want });
    });
    return { updates: updates, changed: changed };
  }

  /* 지금 이 자리에 몇 장이 어떤 순번으로 게시되어 있는지 (등록 화면 안내용) */
  function stackedHere(t, excludeId) {
    var out = [];
    NOTICES.forEach(function (n) {
      if (n.id === excludeId || isArchived(n)) return;
      var best = null;
      targetsOf(n).forEach(function (tt) {
        if (!targetOverlaps(t, tt)) return;
        var o = orderNum(tt.order);
        if (best === null || o < best) best = o;
      });
      if (best !== null) out.push({ notice: n, order: best });
    });
    out.sort(function (a, b) { return a.order - b.order; });
    return out;
  }

  /* ---------- summary ---------- */
  function summary() {
    var s = { overdue: 0, today: 0, tomorrow: 0, soon: 0, active: 0, permanent: 0, removed: 0 };
    var sheets = 0, posted = 0, pending = 0, removing = 0;
    NOTICES.forEach(function (n) {
      var k = statusOf(n).key;
      if (k === "removed") { s.removed++; return; }
      s[k] = (s[k] || 0) + 1;
      var fl = flowOf(n);
      if (fl === "posted") posted++;
      if (fl === "pending" || fl === "attaching") pending++;
      if (fl === "removing") removing++;
      sheets += (PLACE[n.id] || []).length;
    });
    return {
      counts: s, sheetsTotal: sheets, posted: posted, pending: pending, removing: removing,
      action: s.overdue + s.today
    };
  }

  /* ---------- texts ---------- */
  function floorsText(floors) { return floors.join("·"); }
  function buildingListText(list) {
    if (!list || !list.length) return "";
    if (list.length <= 3) return list.map(function (n) { return n + "동"; }).join("·");
    return list.slice(0, 3).map(function (n) { return n + "동"; }).join("·") + " 외 " + (list.length - 3) + "개동";
  }
  function slotPos(board, slot) {
    slot = pad2(slot);
    if (board === "elevator") {
      if (slot === "05") return "정면(거울 아래)";
      if (slot === "06") return "좌측";
      if (slot === "04") return "우측 액자 위";
      return "우측 액자";
    }
    return "";
  }
  function orderText(o) { return (!o || o === 1) ? "" : " (" + o + "번째)"; }
  function targetText(t) {
    var b = (t.buildings === "all" || !t.buildings)
      ? "전체 " + FAC.buildings.length + "개동"
      : buildingListText(t.buildings);
    if (t.board === "lobby") {
      var floors = (t.floors && t.floors.length) ? t.floors : FAC.boards.lobby.floors;
      return b + " · 공동현관 " + floorsText(floors) + " " + pad2(t.slot) + "번" + orderText(t.order);
    }
    var e = (t.elevators && t.elevators !== "all") ? (t.elevators.length + "개 호기") : "엘리베이터 전체";
    return b + " · " + e + " · " + slotPos("elevator", t.slot) + " " + pad2(t.slot) + "번" + orderText(t.order);
  }
  function targetShort(t) {
    if (t.board === "lobby") return "공동현관 " + pad2(t.slot) + "번" + orderText(t.order);
    return "엘리베 " + pad2(t.slot) + "번" + orderText(t.order);
  }
  function targetsText(n) { return targetsOf(n).map(targetText).join(" / "); }
  function targetsShort(n) { return targetsOf(n).map(targetShort).join(" / "); }

  /* ---------- toast / sheet ---------- */
  var toastTimer = null;
  function toast(msg) {
    var t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on"); }, 2600);
  }
  function openSheet(opts) {
    var root = document.getElementById("overlayRoot");
    root.innerHTML = '<div class="backdrop" data-act="close-sheet"></div>' +
      '<div class="sheet" id="sheet" data-form="' + (opts.form ? "1" : "0") + '">' +
      '<div class="sheet-grip"></div>' +
      '<div class="sheet-head"><div><div class="sheet-title">' + (opts.titleHtml || esc(opts.title || "")) + "</div>" +
      (opts.sub ? '<div class="sheet-sub">' + esc(opts.sub) + "</div>" : "") + "</div>" +
      '<button class="sheet-close" data-act="close-sheet" aria-label="닫기">×</button></div>' +
      '<div class="sheet-body">' + (opts.html || "") + "</div></div>";
    var bd = root.querySelector(".backdrop"), sh = root.querySelector(".sheet");
    requestAnimationFrame(function () {
      if (bd) bd.classList.add("on");
      if (sh) sh.classList.add("on");
    });
    if (opts.onMount) opts.onMount(sh);
    syncScrollLock();
    return sh;
  }
  function closeSheet() {
    var root = document.getElementById("overlayRoot");
    var sh = root.querySelector(".sheet");
    if (!sh) { root.innerHTML = ""; return; }
    var wasForm = sh.dataset.form === "1";
    sh.classList.remove("on");
    var bd = root.querySelector(".backdrop");
    if (bd) bd.classList.remove("on");
    setTimeout(function () {
      if (root.querySelector(".sheet") === sh) root.innerHTML = "";
      syncScrollLock();
    }, 200);
    syncScrollLock();
    if (VIEW.slot) go("#/b/" + VIEW.no + "/" + VIEW.core + "/" + VIEW.loc);
    else if (LOADED && wasForm) render();   // 폼에서 저장·삭제 후 목록을 즉시 반영
  }

  /* ---------- 모달 스크롤 잠금 (2026-11-28) ----------
     바텀시트·첫 진입 팝업·라이트박스·더보기/설정 시트 중 하나라도 열려 있으면
     뒤 화면(body)을 붙잡아 둔다. 모바일 크롬에서 팝업 안을 위아래로 밀 때
     뒤 화면이 따라 밀리는 scroll-chaining 을 막고, 닫으면 원래 위치로 되돌린다.
     잠금 여부는 열린 모달을 DOM 에서 그대로 보고 판단한다 — 모달마다
     잠금·해제를 따로 부르지 않아도 빠뜨리지 않는다(MutationObserver + 각 열기·닫기 지점). */
  var SLOCK = { on: false, y: 0, raf: 0 };
  var MODAL_SEL = "#overlayRoot .sheet, #overlayRoot .backdrop, .popwrap, .lightbox, .copyfallback, .moreWrap:not([hidden])";
  function modalShown(doc) {
    doc = doc || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.querySelector !== "function") return false;
    return !!doc.querySelector(MODAL_SEL);
  }
  function applyScrollLock() {
    SLOCK.raf = 0;
    if (typeof document === "undefined" || !document.body || !document.documentElement) return;
    var body = document.body, html = document.documentElement;
    var want = modalShown(document);
    if (want === SLOCK.on) return;
    if (want) {
      SLOCK.y = window.pageYOffset || html.scrollTop || 0;
      body.style.top = (-SLOCK.y) + "px";
      html.classList.add("lock");
      body.classList.add("lock");
      SLOCK.on = true;
    } else {
      html.classList.remove("lock");
      body.classList.remove("lock");
      body.style.top = "";
      SLOCK.on = false;
      if (typeof window.scrollTo === "function") window.scrollTo(0, SLOCK.y);
    }
  }
  function syncScrollLock() {
    if (SLOCK.raf) return;
    var raf = (typeof window !== "undefined" && window.requestAnimationFrame) ||
      function (f) { return setTimeout(f, 16); };
    SLOCK.raf = raf(applyScrollLock) || 1;
  }
  function watchModals() {
    applyScrollLock();
    if (typeof MutationObserver === "undefined" || !document.body) return;
    new MutationObserver(syncScrollLock).observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden"]
    });
  }

  function openLightbox(src, cap, dl) {
    var lb = document.createElement("div");
    lb.className = "lightbox" + (dl ? " with-dl" : "");
    lb.innerHTML = '<button class="lb-close" aria-label="닫기">×</button><img src="' + esc(src) + '" alt="">' +
      '<div class="lb-cap">' + esc(cap || "") + "</div>" +
      (dl ? '<div class="lb-actions"><a class="lb-dl" href="' + esc(src) + '" download="' + esc(dl) + '">이미지 저장</a></div>' : "");
    lb.addEventListener("click", function (e) {
      if (e.target === lb || e.target.classList.contains("lb-close")) { lb.remove(); syncScrollLock(); }
    });
    document.body.appendChild(lb);
    syncScrollLock();
  }

  /* ---------- session / identity ---------- */
  function loadSession() {
    try {
      var raw = localStorage.getItem(LS_PREFIX + "session");
      if (raw) {
        var s = JSON.parse(raw);
        SESSION.role = s.role || null;
        SESSION.team = s.team || "A";
        SESSION.zone = s.zone || "front";
        SESSION.name = s.name || "";
        SESSION.admin = s.admin || "";
      }
    } catch (e) {}
    try { FONT_LG = localStorage.getItem(LS_PREFIX + "fontLg") === "1"; } catch (e) {}
    /* 테스트용 카피본은 암호 없이 항상 Admin — 눌러 보는 사람이 바로 모든 기능을 쓸 수 있다 */
    if (SANDBOX) {
      SESSION.role = "admin";
      SESSION.admin = ADMIN_LABEL;
      SESSION.name = "";
    }
  }
  function saveSession() {
    try { localStorage.setItem(LS_PREFIX + "session", JSON.stringify(SESSION)); } catch (e) {}
    syncWho();
  }
  /* 상단 역할 칩 — 관리자는 개인 이름 대신 「Admin」으로 표시한다 (동료와 같이 쓰는 화면) */
  var WHO_ICON = '<svg class="wico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5.6c0 4.4-7 8.4-7 8.4s-7-4-7-8.4V6z"/></svg>';
  function syncWho() {
    var btn = document.getElementById("whoBtn");
    if (!btn) return;
    if (SESSION.role === "admin") {
      btn.innerHTML = WHO_ICON + "<span>Admin</span>";
      btn.classList.add("admin");
    } else if (SESSION.role === "guard" && SESSION.name) {
      btn.textContent = SESSION.team + "조 " + zoneShort(SESSION.zone) + " " + SESSION.name;
      btn.classList.remove("admin");
    } else {
      btn.textContent = "조회 중";
      btn.classList.remove("admin");
    }
  }
  function actor() {
    if (SESSION.role === "admin") return { name: SESSION.admin, team: "관리" };
    if (SESSION.role === "guard" && SESSION.name) return { name: SESSION.name, team: SESSION.team };
    return null;
  }
  function requireGuard(cb) {
    var a = actor();
    if (a) { cb(a); return; }
    openWhoSheet(function () { var a2 = actor(); if (a2) cb(a2); });
  }
  function requireAdmin(cb) {
    if (SESSION.role === "admin") { cb(); return; }
    if (SANDBOX) { SESSION.role = "admin"; SESSION.admin = ADMIN_LABEL; saveSession(); render(); cb(); return; }
    openAdminLogin(cb);
  }
  /* C.R.U.D·관리 기능은 전부 관리자 전용 — 저장 직전에 한 번 더 막는다
     (버튼을 숨겨 두어도 화면·기기 저장이 남아 있는 경우가 있어 실행 지점에서 확인) */
  function isAdmin() { return SESSION.role === "admin"; }
  function adminOnly(what) {
    if (isAdmin()) return true;
    toast(what + " — 관리자 인증 후 사용할 수 있습니다");
    return false;
  }
  function openWhoSheet(onDone) {
    var html = '<p class="f-hint" style="margin:0 2px 10px">일반 화면은 <b>조회 전용</b>입니다. 내 조·구역을 고르면 화면에 이름만 표시되고, 게시·제거 체크는 관리자 인증 후에 쓸 수 있습니다. (이 기기에 기억됩니다)</p>';
    html += '<div class="pick">';
    ["A", "B"].forEach(function (t) {
      html += '<div class="pick-row"><div class="pick-head">' + t + "조</div>";
      FAC.zones.forEach(function (z) {
        var nm = guardName(t, z.id);
        html += '<button class="pick-btn" data-act="pick-guard" data-team="' + t + '" data-zone="' + z.id + '">' +
          '<span style="display:block;font-size:.6rem;color:var(--muted);font-weight:700">' + esc(z.name) + "</span>" +
          esc(nm || "미지정") + "</button>";
      });
      html += "</div>";
    });
    html += "</div>";
    html += '<div style="display:flex;gap:8px;margin-top:14px">' +
      '<button class="btn line" data-act="who-logout" style="flex:1">선택 해제</button>' +
      '<button class="btn soft" data-act="admin-login" style="flex:1">관리자</button></div>';
    openSheet({ title: "담당자 선택", sub: "조회 전용 · 체크는 관리자 인증 후", html: html });
    pendingWhoCb = onDone || null;
  }
  var pendingWhoCb = null;

  function pickGuard(team, zone) {
    SESSION.role = "guard";
    SESSION.team = team;
    SESSION.zone = zone;
    SESSION.name = guardName(team, zone) || (team + "조 " + zoneShort(zone));
    saveSession();
    toast(SESSION.team + "조 " + zoneShort(zone) + " " + SESSION.name + " 님으로 기록합니다");
    closeSheet();
    var cb = pendingWhoCb; pendingWhoCb = null;
    if (cb) setTimeout(cb, 60);
    else render();
  }

  async function hashPin(pin) {
    if (!window.crypto || !crypto.subtle) return null;
    var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ADMIN_PW_SALT + pin));
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
  }

  function openAdminLogin(onDone) {
    openSheet({ title: "관리자 인증", sub: "관리자 암호", html: adminLoginHtml(), form: true });
    if (!SESSION.admin) SESSION.admin = ((CFG && CFG.admins) || [])[0] || "";
    pendingAdminCb = onDone || null;
    pwTry = 0;
    setTimeout(function () {
      var el = document.getElementById("pwView");
      if (el) el.focus();
    }, 260);
  }
  /* 관리자 암호 입력 — 2026-11-28 부터 4자리 숫자가 아니라 문자·기호가 섞인 암호를 받는다 */
  function adminLoginHtml() {
    var html = '<p class="f-hint" style="margin:0 2px 6px">게시물 등록·수정·삭제·이동과 구역별 게시·제거 체크는 관리자만 할 수 있습니다. 관리자 암호를 입력하세요.</p>';
    html += '<div class="f-chips" style="margin:8px 0 6px">';
    ((CFG && CFG.admins) || []).forEach(function (a) {
      html += '<button class="f-chip' + (a === SESSION.admin ? " on" : "") + '" data-act="pick-admin" data-name="' + esc(a) + '">' + esc(a) + "</button>";
    });
    html += "</div>";
    html += '<input type="password" class="f-in" id="pwView" value="" autocomplete="current-password" ' +
      'placeholder="관리자 암호" aria-label="관리자 암호" ' +
      'style="width:100%;text-align:center;font-size:1rem;letter-spacing:2px;padding:12px 14px">';
    html += '<div class="f-hint" style="margin:6px 2px 0">영문·숫자·기호를 그대로 입력합니다. (기기에 저장하지 않습니다)</div>';
    html += '<button class="btn solid wide" data-act="pw-submit" style="margin-top:10px">확인</button>';
    return html;
  }
  var pwTry = 0;
  var pendingAdminCb = null;

  async function pwSubmit() {
    var el = document.getElementById("pwView");
    var pw = el ? String(el.value || "") : "";
    if (!pw) { toast("관리자 암호를 입력하세요"); return; }
    var h = await hashPin(pw);
    if (!h) { toast("이 브라우저에서는 관리자 인증을 할 수 없습니다 (보안 연결 확인)"); return; }
    var ok = (h === (((CFG && CFG.pinHash) || DEFAULT_PIN_HASH)));
    if (!ok) {
      pwTry++;
      if (el) { el.value = ""; el.focus(); }
      toast(pwTry >= 3 ? "암호가 맞지 않습니다 (" + pwTry + "회)" : "암호가 맞지 않습니다");
      return;
    }
    SESSION.role = "admin";
    if (!SESSION.admin) SESSION.admin = ((CFG && CFG.admins) || [])[0] || "관리자";
    saveSession();
    pwTry = 0;
    toast("관리자로 인증되었습니다");
    closeSheet();
    var cb = pendingAdminCb; pendingAdminCb = null;
    if (cb) setTimeout(cb, 60);
    else render();
  }

  /* ---------- firebase write helpers ---------- */
  function fbUpdate(obj) {
    return db.ref().update(obj).then(function () { return true; })
      .catch(function (e) { toast("저장 실패: " + (e && e.message ? e.message : e)); return false; });
  }
  function fbSet(path, val) {
    return db.ref(path).set(val).then(function () { return true; })
      .catch(function (e) { toast("저장 실패: " + (e && e.message ? e.message : e)); return false; });
  }
  function fbRemove(path) {
    return db.ref(path).remove().then(function () { return true; })
      .catch(function (e) { toast("저장 실패: " + (e && e.message ? e.message : e)); return false; });
  }
  function writeLog(entry) {
    try { db.ref(DB_ROOT + "/logs").push(entry); } catch (e) {}
  }

  /* ---------- zone check actions ---------- */
  /* 외부업체가 직접 거는 게시물(1층 게시판 5·6번 등) — 담당자 대신 「외부업체」로 기록한다 */
  var EXT_TEAM = "EXT";
  var EXT_LABEL = "외부업체";
  function isExtRec(st) { return !!st && (st.team === EXT_TEAM || st.team === "외부" || st.by === EXT_LABEL); }
  function checkTeamOf(n, zone, st) {
    if (!st) return "";
    if (isExtRec(st)) return EXT_TEAM;
    if (st.team === "A" || st.team === "B") return st.team;
    if (st.by && guardName("A", zone) === st.by) return "A";
    if (st.by && guardName("B", zone) === st.by) return "B";
    return "";
  }

  /* ---------- 실제 작업자(대행) ----------
     저장 구조: { by: 배정 담당자, team, at, worker?: 실제 작업자, proxy?: true }
     · 실제 작업자가 담당자와 같으면 기존과 똑같이 { by, team, at } 만 저장한다.
     · 다른 사람이 했을 때만 worker(실제 작업자)와 proxy 를 덧붙인다 → 옛 기록도 그대로 읽힌다. */
  function wKey(id, kind) { return id + "|" + kind; }
  function workerPickExplicit(id, kind) { return Object.prototype.hasOwnProperty.call(WSEL, wKey(id, kind)); }
  function workerPick(id, kind) {
    var k = wKey(id, kind);
    if (Object.prototype.hasOwnProperty.call(WSEL, k)) return WSEL[k];
    /* 오늘 일괄 지정한 작업자가 있으면 새 카드도 그 사람을 기본으로 (다음 날은 담당자로 돌아간다) */
    return (DAY_WORKER && LAST_DAY && LAST_DAY === TODAY) ? DAY_WORKER : "";
  }
  /* 카드 하나에만 적용 — 다른 카드에는 번지지 않는다(2026-11-29) */
  function setWorkerPick(id, kind, name) {
    var k = wKey(id, kind), v = String(name || "").trim();
    WSEL[k] = v;                       /* 「담당자」도 명시적으로 기억한다(오늘 기본값보다 우선) */
    if (v) {
      LAST_WORKER = v;
      try { localStorage.setItem(LS_PREFIX + "lastWorker", v); } catch (e) {}
    }
  }
  /* 「오늘 작업자 일괄 지정」 — 오늘 카드 전체와, 오늘 새로 보이는 카드의 기본값 */
  function setDayWorker(name) {
    var v = String(name || "").trim();
    DAY_WORKER = v;
    LAST_DAY = v ? TODAY : "";
    if (v) LAST_WORKER = v;
    try {
      localStorage.setItem(LS_PREFIX + "dayWorker", v);
      localStorage.setItem(LS_PREFIX + "lastWorkerDay", LAST_DAY);
      if (v) localStorage.setItem(LS_PREFIX + "lastWorker", v);
    } catch (e) {}
  }
  /* 작업자 후보 — 조·구역 담당자 이름(중복 제거, 최근 고른 사람을 맨 앞으로) */
  function guardNames() {
    var out = [];
    ["A", "B"].forEach(function (t) {
      FAC.zones.forEach(function (z) {
        var nm = String(guardName(t, z.id) || "").trim();
        if (nm && out.indexOf(nm) < 0) out.push(nm);
      });
    });
    if (LAST_WORKER) {
      var i = out.indexOf(LAST_WORKER);
      if (i > 0) { out.splice(i, 1); out.unshift(LAST_WORKER); }
      else if (i < 0) out.unshift(LAST_WORKER);
    }
    return out;
  }
  /* 실제 작업자 — 새 기록은 worker, 옛 기록은 by 가 곧 작업자다 */
  function workerOf(rec) { return rec ? String(rec.worker || rec.by || "").trim() : ""; }
  function proxyOf(rec) {
    if (!rec) return false;
    var w = String(rec.worker || "").trim(), b = String(rec.by || "").trim();
    return !!(w && b && w !== b);
  }
  /* 화면 표기 — 「김기춘 대행」, 대행이 아니면 이름만 */
  function workerLabel(rec) {
    var w = workerOf(rec);
    if (!w) return "";
    return proxyOf(rec) ? w + " 대행" : w;
  }
  /* 저장 레코드 — 실제 작업자가 담당자와 다를 때만 worker·proxy 를 넣는다(하위 호환) */
  function buildZoneRec(by, team, at, worker) {
    var rec = { by: by, team: team, at: at };
    var w = String(worker || "").trim(), b = String(by || "").trim();
    if (w && w !== b) { rec.worker = w; rec.proxy = true; }
    return rec;
  }
  /* 이력(logs) 한 줄 — 실제 작업자를 함께 남긴다 */
  function zoneLogEntry(n, kind, zone, rec) {
    var e = { noticeId: n.id, type: kind, zone: zone, by: rec.by, team: rec.team, at: rec.at, title: n.title };
    if (rec.worker) { e.worker = rec.worker; e.proxy = !!rec.proxy; }
    return e;
  }
  /* 체크 직전 실제 작업자 — 관리자가 고른 값이 있으면 그것, 없으면 배정 담당자 */
  function resolveWorker(id, kind, assigned) {
    var pick = workerPick(id, kind);
    return (isAdmin() && pick) ? pick : assigned;
  }
  /* 체크 완료 안내 — 대행이면 누가 했는지 함께 */
  function checkedToast(verb, zone, rec) {
    var s = verb + " 완료 · " + zoneName(zone) + " (" + rec.team + "조 " + rec.by;
    if (proxyOf(rec)) s += " → " + rec.worker + " 대행";
    return s + ")";
  }
  function toggleZoneCheck(id, kind, zone, team) {
    /* 2026-11-28 — 구역별 게시·제거 체크는 관리자 전용 (저장 직전 이중 차단) */
    if (!adminOnly("게시·제거 체크")) return false;
    var n = getNotice(id);
    if (!n) return;
    var existing = zoneCheck(n, kind, zone);
    var existingTeam = checkTeamOf(n, zone, existing);
    if (existing && (!team || existingTeam === team)) {
      if (SESSION.role !== "admin") {
        toast(kind === "attach"
          ? "이미 " + (existing.by || "담당자") + " 님이 게시 완료했습니다 (해제는 관리자만)"
          : "이미 " + (existing.by || "담당자") + " 님이 제거 완료했습니다 (해제는 관리자만)");
        return;
      }
      var path = DB_ROOT + "/notices/" + id + "/" + kind + "/" + zone;
      fbUpdate({}).then(function () {});
      db.ref(path).remove().then(function () {
        writeLog({ noticeId: id, type: kind + "_undo", zone: zone, by: actor() ? actor().name : "", at: nowTs(), title: n.title });
        toast((kind === "attach" ? "게시" : "제거") + " 체크를 해제했습니다");
        afterZoneChange(id);
      }).catch(function (e) { toast("저장 실패: " + e.message); });
      return;
    }
    if (existing && team && existingTeam && existingTeam !== team && SESSION.role !== "admin") {
      toast("이미 " + existingTeam + "조(" + (existing.by || "담당자") + ")에서 " + (kind === "attach" ? "게시" : "제거") + " 완료했습니다 (변경은 관리자만)");
      return;
    }
    requireGuard(function (a) {
      var recTeam = (SESSION.role === "admin" && (team === "A" || team === "B")) ? team : (a.team || team);
      var recBy = (SESSION.role === "admin" && (team === "A" || team === "B")) ? (guardName(team, zone) || a.name) : a.name;
      /* 실제 작업자 — 관리자가 카드에서 다른 사람을 골랐으면 그 이름으로(대행) 기록 */
      var rec = buildZoneRec(recBy, recTeam, nowTs(), resolveWorker(id, kind, recBy));
      var updates = {};
      updates[DB_ROOT + "/notices/" + id + "/" + kind + "/" + zone] = rec;
      var attachState = Object.assign({}, n.attach || {});
      var detachState = Object.assign({}, n.detach || {});
      if (kind === "attach") {
        attachState[zone] = rec;
        updates[DB_ROOT + "/notices/" + id + "/status"] = "posted";
      } else {
        detachState[zone] = rec;
        var zs = applicableZones(n);
        var allDone = zs.every(function (z) { return !!detachState[z]; });
        if (allDone) {
          updates[DB_ROOT + "/notices/" + id + "/status"] = "archived";
          updates[DB_ROOT + "/notices/" + id + "/archivedAt"] = TODAY;
        }
      }
      updates[DB_ROOT + "/notices/" + id + "/updatedAt"] = nowTs();
      // 제거 완료로 보관함에 들어가면 남은 게시물의 순번을 1,2,3… 으로 이어 붙인다
      if (updates[DB_ROOT + "/notices/" + id + "/status"] === "archived") {
        var comp = compactOrders(targetsOf(n), [id]);
        Object.keys(comp.updates).forEach(function (k) { updates[k] = comp.updates[k]; });
      }
      fbUpdate(updates).then(function (ok) {
        if (!ok) return;
        writeLog(zoneLogEntry(n, kind, zone, rec));
        toast(checkedToast(kind === "attach" ? "게시" : "제거", zone, rec));
      });
    });
  }
  function afterZoneChange(id) { /* 리스너가 갱신하므로 화면은 자동 반영 */ }

  /* 외부업체 게시 체크 (담당자 선택 없이 바로 기록 · 해제는 관리자만) */
  function toggleExternalCheck(id, kind, zone) {
    /* 2026-11-28 — 외부업체 체크도 관리자 전용 */
    if (!adminOnly(EXT_LABEL + " 체크")) return false;
    var n = getNotice(id);
    if (!n) return;
    var st = zoneCheck(n, kind, zone);
    var label = kind === "attach" ? "게시" : "제거";
    if (st && !isExtRec(st)) {
      toast("이미 " + (st.by || "담당자") + " 님이 " + label + " 완료했습니다 (" + EXT_LABEL + "로 바꾸려면 관리자 해제 후)");
      return;
    }
    if (st && isExtRec(st)) {
      if (SESSION.role !== "admin") { toast(EXT_LABEL + " " + label + " 기록 해제는 관리자만 가능합니다"); return; }
      db.ref(DB_ROOT + "/notices/" + id + "/" + kind + "/" + zone).remove().then(function () {
        writeLog({ noticeId: id, type: kind + "_undo", zone: zone, by: SESSION.admin || "관리자", at: nowTs(), title: n.title });
        toast(EXT_LABEL + " " + label + " 기록을 해제했습니다");
        afterZoneChange(id);
      }).catch(function (e) { toast("저장 실패: " + e.message); });
      return;
    }
    var updates = {};
    var rec = { by: EXT_LABEL, team: EXT_TEAM, at: nowTs() };
    updates[DB_ROOT + "/notices/" + id + "/" + kind + "/" + zone] = rec;
    if (kind === "attach") {
      updates[DB_ROOT + "/notices/" + id + "/status"] = "posted";
    } else {
      var zs = applicableZones(n);
      var allDone = zs.every(function (z) { return z === zone || !!zoneCheck(n, "detach", z); });
      if (allDone) {
        updates[DB_ROOT + "/notices/" + id + "/status"] = "archived";
        updates[DB_ROOT + "/notices/" + id + "/archivedAt"] = TODAY;
        var comp = compactOrders(targetsOf(n), [id]);
        Object.keys(comp.updates).forEach(function (k) { updates[k] = comp.updates[k]; });
      }
    }
    updates[DB_ROOT + "/notices/" + id + "/updatedAt"] = nowTs();
    fbUpdate(updates).then(function (ok) {
      if (!ok) return;
      writeLog({ noticeId: id, type: kind, zone: zone, by: EXT_LABEL, team: EXT_TEAM, at: nowTs(), title: n.title });
      toast(EXT_LABEL + " " + label + " 완료 · " + zoneName(zone) + " (" + EXT_LABEL + ")");
    });
  }

  /* ---------- 실제 작업자 고르기 (직접 입력 · 카드 밖 인원) ---------- */
  var pendingWorker = null;
  function openWorkerSheet(id, kind) {
    var n = getNotice(id);
    if (!n) return;
    pendingWorker = { id: id, kind: kind, pick: workerPick(id, kind) };
    var names = guardNames();
    var html = '<p class="f-hint" style="margin:0 2px 10px">이 카드에서 실제로 게시·제거하는 사람을 고르세요. 담당자와 다르면 <b>대행</b>으로 기록됩니다. (구역을 누를 때 적용)</p>';
    html += '<div class="f-chips" id="workerChips">';
    html += '<button class="f-chip' + (pendingWorker.pick ? "" : " on") + '" data-act="w-pick" data-w="">담당자 그대로</button>';
    names.forEach(function (nm) {
      html += '<button class="f-chip' + (pendingWorker.pick === nm ? " on" : "") + '" data-act="w-pick" data-w="' + esc(nm) + '">' + esc(nm) + "</button>";
    });
    html += "</div>";
    html += '<div class="fld" style="margin-top:12px"><label>다른 이름 직접 입력</label>' +
      '<input class="f-in" id="wName" maxlength="20" value="' + esc(pendingWorker.pick && names.indexOf(pendingWorker.pick) < 0 ? pendingWorker.pick : "") + '" placeholder="예: 대행 온 사람 이름"></div>';
    html += '<div class="form-actions"><button class="btn line" data-act="close-sheet" style="flex:1">취소</button>' +
      '<button class="btn solid" data-act="w-save" style="flex:1.2">이 작업자로 지정</button></div>';
    openSheet({ title: "실제 작업자", sub: n.title, html: html, form: true });
  }

  /* ---------- deadline change ---------- */
  function openDeadlineSheet(id) {
    var n = getNotice(id);
    if (!n) return;
    var html = '<p class="f-hint" style="margin:0 2px 8px">현장 상황에 따라 기한을 조정합니다. 변경 사유는 기록에 남습니다.</p>';
    html += '<div class="fld"><label>현재 기한</label><div class="f-in" style="background:#f7f9fb">' +
      (n.permanent ? "상시" : dotDate(n.deadline)) + "</div></div>";
    html += '<div class="fld"><label>새 기한 <span class="req">*</span></label>' +
      '<input type="date" class="f-in" id="dlNew" value="' + (n.deadline || TODAY) + '"></div>';
    html += '<div class="fld"><label>변경 사유 (선택)</label>' +
      '<input class="f-in" id="dlNote" placeholder="예: 공사 지연으로 2일 연장"></div>';
    html += '<div class="form-actions"><button class="btn line" data-act="close-sheet" style="flex:1">취소</button>' +
      '<button class="btn solid" data-act="dl-save" data-id="' + esc(id) + '" style="flex:1">기한 변경</button></div>';
    openSheet({ title: "기한 변경", sub: n.title, html: html, form: true });
  }
  function saveDeadline(id) {
    var n = getNotice(id);
    if (!n) return;
    var val = (document.getElementById("dlNew") || {}).value;
    var note = ((document.getElementById("dlNote") || {}).value || "").trim();
    if (!val) { toast("새 기한을 선택하세요"); return; }
    requireAdmin(function () {
      var updates = {};
      updates[DB_ROOT + "/notices/" + id + "/deadline"] = val;
      updates[DB_ROOT + "/notices/" + id + "/permanent"] = false;
      updates[DB_ROOT + "/notices/" + id + "/updatedAt"] = nowTs();
      updates[DB_ROOT + "/notices/" + id + "/deadlineChanged"] = { by: SESSION.admin || "관리자", at: nowTs(), from: n.deadline || "", to: val, note: note };
      fbUpdate(updates).then(function (ok) {
        if (!ok) return;
        writeLog({ noticeId: id, type: "deadline", by: SESSION.admin || "관리자", team: "관리", at: nowTs(), note: note, from: n.deadline, to: val, title: n.title });
        closeSheet();
        toast("기한을 " + dotDate(val) + "로 변경했습니다");
      });
    });
  }

  /* ---------- notice sheet ---------- */
  function openNoticeSheet(id) {
    var n = getNotice(id);
    if (!n) return;
    openSheet({ title: "게시물 상세", sub: mmdd(n.postedAt) + " 게시", html: noticeSheetHtml(id) });
  }
  /* 상세 모달 내용 — 관리 기능(기한 변경·수정·제거 완료 처리·삭제·재등록)은 관리자에게만 보인다 */
  /* ---------- 이미 체크된 구역 — 실제 작업자 사후 수정 (관리자 전용 · 2026-11-29) ----------
     저장 구조 { by(배정 담당자), team, at, worker?, proxy? } 에서 worker·proxy 만 다시 계산한다.
     · 체크 시각(at)·조(team)·배정 담당자(by)는 손대지 않는다 — 체크 해제·재체크와 다르다.
     · 실제 작업자가 담당자와 같아지면 worker·proxy 를 지워 원래 기록 모양으로 되돌린다. */
  function rebuildZoneWorker(rec, worker) {
    if (!rec) return null;
    var out = { by: rec.by, team: rec.team, at: rec.at };
    var w = String(worker == null ? "" : worker).trim(), b = String(rec.by || "").trim();
    if (w && w !== b) { out.worker = w; out.proxy = true; }
    return out;
  }
  /* 작업자 변경 이력(logs) 한 줄 — 누가 무엇을 어떤 값에서 어떤 값으로 */
  function zoneWorkerLog(n, kind, zone, before, after) {
    return {
      noticeId: n.id, type: kind + "_worker", zone: zone,
      by: after ? after.by : "", team: after ? after.team : "", at: nowTs(), title: n.title,
      from: workerOf(before), to: workerOf(after),
      actor: SESSION.role === "admin" ? (SESSION.admin || ADMIN_LABEL) : ""
    };
  }
  /* 저장 내용 계산(순수) — 레코드 · 갱신 경로 · 이력 · 실제로 바뀌었는지 */
  function zoneWorkerUpdates(n, kind, zone, worker) {
    if (!n) return null;
    var before = zoneCheck(n, kind, zone);
    if (!before) return null;
    var after = rebuildZoneWorker(before, worker);
    var updates = {};
    updates[DB_ROOT + "/notices/" + n.id + "/" + kind + "/" + zone] = after;
    updates[DB_ROOT + "/notices/" + n.id + "/updatedAt"] = nowTs();
    return {
      before: before, after: after, updates: updates,
      log: zoneWorkerLog(n, kind, zone, before, after),
      changed: workerOf(before) !== workerOf(after),
      keptAt: Number(before.at) === Number(after.at),
      keptBy: before.by === after.by && before.team === after.team
    };
  }
  /* 상세 「구역별 기록」 한 칸 — 실제 작업자 · 대행이면 담당자 이름도 */
  function recCellHtml(rec, id, kind, zone) {
    if (!rec) return "☐";
    var w = workerOf(rec);
    var h = "☑ " + esc(w || "담당");
    if (proxyOf(rec)) {
      h += ' <span style="color:var(--violet);font-weight:800">대행</span>' +
        '<br><span style="color:var(--muted)">담당 ' + esc(rec.by) + "</span>";
    }
    h += "<br><span style='color:var(--muted)'>" + tsText(rec.at) + "</span>";
    h += zoneWorkerBtnHtml(id, kind, zone);
    return h;
  }
  /* 체크된 칸 옆 [✏️ 작업자 변경] — 관리자에게만 */
  function zoneWorkerBtnHtml(id, kind, zone) {
    if (!id || !zone || !isAdmin()) return "";
    var verb = kind === "attach" ? "게시" : "제거";
    return '<br><button class="zwedit" data-act="zw-open" data-id="' + esc(id) + '" data-kind="' + esc(kind) +
      '" data-zone="' + esc(zone) + '" aria-label="' + esc(zoneName(zone) + " " + verb + " 작업자 변경") + '">✏️ 작업자 변경</button>';
  }
  /* 작업자 변경 시트 내용 — 이미 체크된 구역의 실제 작업자만 고른다 */
  var pendingZoneWorker = null;
  function zoneWorkerSheetHtml(id, kind, zone) {
    var n = getNotice(id);
    if (!n) return "";
    var rec = zoneCheck(n, kind, zone);
    if (!rec) return "";
    var names = guardNames();
    var verb = kind === "attach" ? "게시" : "제거";
    var by = String(rec.by || "").trim(), curW = workerOf(rec);
    var pick = pendingZoneWorker ? pendingZoneWorker.pick : (curW && curW !== by ? curW : "");
    var h = '<p class="f-hint" style="margin:0 2px 10px">이미 체크된 <b>' + esc(zoneName(zone)) + " " + verb +
      '</b> 기록입니다. 실제로 ' + verb + "한 사람만 바꿉니다.<br>" +
      "체크 시각 <b>" + esc(tsText(rec.at)) + "</b> · 배정 담당자 <b>" + esc(by || "-") + "</b>" +
      (rec.team ? " (" + esc(rec.team === EXT_TEAM ? EXT_LABEL : rec.team + "조") + ")" : "") +
      " — 이 값과 조는 그대로 남습니다.</p>";
    h += '<div class="wcur" style="margin:0 2px 12px">지금 기록 · <b>' + esc(workerLabel(rec) || by || "-") + "</b></div>";
    h += '<div class="f-chips" id="zwChips">';
    h += '<button class="f-chip' + (pick ? "" : " on") + '" data-act="zw-pick" data-w="">담당자 그대로' +
      (by ? " (" + esc(by) + ")" : "") + "</button>";
    names.forEach(function (nm) {
      h += '<button class="f-chip' + (pick === nm ? " on" : "") + '" data-act="zw-pick" data-w="' + esc(nm) + '">' + esc(nm) + "</button>";
    });
    h += "</div>";
    h += '<div class="fld" style="margin-top:12px"><label>다른 이름 직접 입력</label>' +
      '<input class="f-in" id="zwName" maxlength="20" value="' + esc(pick && names.indexOf(pick) < 0 ? pick : "") + '" placeholder="예: 대행 온 사람 이름"></div>';
    h += '<div class="form-actions"><button class="btn line" data-act="close-sheet" style="flex:1">취소</button>' +
      '<button class="btn solid" data-act="zw-save" style="flex:1.3">이 작업자로 고치기</button></div>';
    return h;
  }
  function openZoneWorkerSheet(id, kind, zone) {
    var n = getNotice(id);
    if (!n) return;
    if (!zoneCheck(n, kind, zone)) { toast("아직 체크되지 않은 구역입니다"); return; }
    pendingZoneWorker = { id: id, kind: kind, zone: zone, pick: "" };
    var rec = zoneCheck(n, kind, zone);
    var by = String(rec.by || "").trim(), curW = workerOf(rec);
    pendingZoneWorker.pick = (curW && curW !== by) ? curW : "";
    openSheet({ title: "작업자 변경", sub: n.title + " · " + zoneName(zone), html: zoneWorkerSheetHtml(id, kind, zone), form: true });
  }
  /* 저장 — 체크 시각·담당자·조는 그대로, 실제 작업자만 바꾼다 */
  function saveZoneWorker() {
    if (!pendingZoneWorker) return;
    if (!adminOnly("작업자 변경")) return;
    var it = pendingZoneWorker;
    var n = getNotice(it.id);
    if (!n) { pendingZoneWorker = null; closeSheet(); return; }
    var typed = (((document.getElementById("zwName") || {}).value) || "").trim();
    var val = typed || it.pick || "";
    var plan = zoneWorkerUpdates(n, it.kind, it.zone, val);
    if (!plan) { pendingZoneWorker = null; closeSheet(); toast("체크 기록이 없습니다"); return; }
    var verb = it.kind === "attach" ? "게시" : "제거";
    if (!plan.changed) {
      pendingZoneWorker = null; closeSheet();
      toast(zoneName(it.zone) + " " + verb + " 작업자가 이미 그대로입니다");
      return;
    }
    pendingZoneWorker = null;
    fbUpdate(plan.updates).then(function (ok) {
      if (!ok) return;
      writeLog(plan.log);
      /* 리스너 반영을 기다리지 않고 화면부터 바로 고친다(저장값은 위에서 이미 씀) */
      var tgt = getNotice(n.id);
      if (tgt) {
        tgt[it.kind] = Object.assign({}, tgt[it.kind] || {});
        tgt[it.kind][it.zone] = plan.after;
      }
      closeSheet();
      setTimeout(function () { openNoticeSheet(n.id); }, 200);
      toast(zoneName(it.zone) + " " + verb + " 작업자를 " +
        (plan.after.proxy ? plan.after.worker + " 님(대행)" : plan.after.by + " 님") + "으로 바꿨습니다 · 체크 시각 그대로");
    });
  }
  function noticeSheetHtml(id) {
    var n = getNotice(id);
    if (!n) return "";
    var fl = flowOf(n);
    var flowPill = fl === "pending" ? '<span class="pill pending">게시 대기</span>'
      : fl === "attaching" ? '<span class="pill pending">게시 진행</span>'
        : fl === "removing" ? '<span class="pill overdue">제거 필요</span>'
          : fl === "archived" ? '<span class="pill removed">보관함</span>'
            : '<span class="pill active">게시 중</span>';
    var html = '<div style="display:flex;gap:12px">' +
      '<div style="flex:1 1 auto;min-width:0">' +
      '<div style="font-size:1rem;font-weight:800;line-height:1.35;word-break:keep-all">' + esc(n.title) + "</div>" +
      '<div class="notice-meta" style="margin-top:8px">' + flowPill + testTag(n) + "</div>" +
      '<div class="notice-date" style="margin-top:8px">' + esc(statusText(n)) + "</div>" +
      '<div class="notice-date" style="margin-top:2px">게시 ' + dotDate(n.postedAt) + " · " + esc(n.category || "안내문") + "</div>" +
      (n.memo ? '<div class="notice-memo">' + esc(n.memo) + "</div>" : "") +
      "</div>" +
      (n.photo ? '<button class="thumb" data-act="zoom" data-src="' + esc(n.photo) + '" data-cap="' + esc(n.title) + '"><img src="' + esc(n.photo) + '" alt=""></button>' : '<div class="thumb noimg">사진<br>없음</div>') +
      "</div>";
    html += '<div style="margin-top:14px;font-size:.74rem;color:var(--ink-2);line-height:1.7">' +
      "<b>게시 위치</b> " + esc(targetsText(n)) + "<br>" +
      "<b>대상 구역</b> " + applicableZones(n).map(function (z) { return esc(zoneName(z)); }).join("·") + "</div>";

    // 구역별 게시/제거 기록 — 실제로 한 사람(대행)을 함께 보여 준다
    html += '<div style="margin-top:12px"><div class="sec-h" style="margin:0 0 6px"><h3>구역별 기록</h3>' +
      '<span class="count">실제 작업자</span></div>' +
      '<table style="width:100%;border-collapse:collapse;font-size:.7rem">' +
      '<tr style="color:var(--muted)"><th style="text-align:left;padding:3px 2px">구역</th><th style="padding:3px 2px">게시</th><th style="padding:3px 2px">제거</th></tr>';
    applicableZones(n).forEach(function (z) {
      var a = zoneCheck(n, "attach", z), d = zoneCheck(n, "detach", z);
      html += "<tr><td style='padding:4px 2px;font-weight:700'>" + esc(zoneName(z)) + "</td>" +
        "<td style='text-align:center'>" + recCellHtml(a, id, "attach", z) + "</td>" +
        "<td style='text-align:center'>" + recCellHtml(d, id, "detach", z) + "</td></tr>";
    });
    html += "</table>";
    if (isAdmin() && (attachedZones(n).length || Object.keys(n.detach || {}).length)) {
      html += '<div class="f-hint" style="margin-top:7px">체크된 칸의 <b>✏️ 작업자 변경</b>으로 실제 작업자만 나중에 고칠 수 있습니다. ' +
        "체크 시각·담당자·조는 그대로 남습니다.</div>";
    }
    html += "</div>";

    var btns = "";
    btns += '<div class="form-actions" style="flex-wrap:wrap">';
    if (isAdmin()) {
      btns += '<button class="btn line" data-act="dl-open" data-id="' + esc(id) + '">기한 변경</button>';
      btns += '<button class="btn soft" data-act="edit-notice" data-id="' + esc(id) + '">수정</button>';
      if (!isArchived(n)) {
        btns += '<button class="btn line" data-act="force-archive" data-id="' + esc(id) + '">제거 완료 처리</button>';
      }
      btns += '<button class="btn danger" data-act="del-notice" data-id="' + esc(id) + '">삭제</button>';
    } else {
      btns += '<div class="f-hint" style="width:100%;margin:0 2px 4px">기한 변경·수정·제거 완료 처리·삭제는 관리자 인증 후 사용할 수 있습니다.</div>' +
        '<button class="btn solid wide" data-act="ask-admin" data-id="' + esc(id) + '">관리자 인증 (암호)</button>';
    }
    btns += "</div>";
    if (isArchived(n) && isAdmin()) {
      btns += '<div class="form-actions"><button class="btn solid" data-act="repost" data-id="' + esc(id) + '">신규 게시로 재등록</button></div>';
    }
    html += btns;
    return html;
  }
  function statusPill(n) {
    var st = statusOf(n);
    var extra = "";
    if (st.key === "overdue") extra = " " + st.days + "일";
    else if (st.key === "soon") extra = " D-" + st.days;
    return '<span class="pill ' + st.key + '">' + esc(st.label + extra) + "</span>";
  }
  /* 게시 전 게시물은 '게시 중' 대신 '게시 전'으로 표시 */
  function statusPillFor(n) {
    var fl = flowOf(n);
    if (fl === "pending" || fl === "attaching") {
      return '<span class="pill pending">' + (n.permanent ? "상시 · 게시 전" : "게시 전") + "</span>";
    }
    return statusPill(n);
  }
  function testTag(n) { return n.isTest ? '<span class="pill test">테스트</span>' : ""; }

  /* =========================================================
     VIEWS
     ========================================================= */
  function renderStats(s) {
    return '<div class="stats">' +
      '<div class="stat danger"><span class="stat-num">' + s.counts.overdue + '</span><span class="stat-label">기한 경과</span></div>' +
      '<div class="stat warn"><span class="stat-num">' + s.counts.today + '</span><span class="stat-label">오늘 제거</span></div>' +
      '<div class="stat info"><span class="stat-num">' + s.pending + '</span><span class="stat-label">게시 대기</span></div>' +
      '<div class="stat ok"><span class="stat-num">' + s.posted + '</span><span class="stat-label">게시 중</span></div>' +
      "</div>";
  }
  function renderHero(s) {
    var cls, title, sub;
    if (s.counts.overdue > 0) {
      cls = "danger";
      title = "오늘 제거 대상 " + (s.counts.overdue + s.counts.today) + "건";
      sub = "기한이 지난 게시물이 " + s.counts.overdue + "건 그대로 게시되어 있습니다." +
        (s.counts.today ? " 오늘 기한 도래 " + s.counts.today + "건." : "") + " 근무 중 바로 제거해 주세요.";
    } else if (s.counts.today > 0) {
      cls = "warn";
      title = "오늘 제거 대상 " + s.counts.today + "건";
      sub = "오늘 기한이 끝나는 게시물입니다. 퇴근 전 제거 확인해 주세요.";
    } else if (s.pending > 0) {
      cls = "warn";
      title = "게시할 게시물 " + s.pending + "건";
      sub = "관리자가 등록한 게시물이 게시를 기다리고 있습니다." + (isAdmin() ? " 게시 체크 후 게시판에 반영됩니다." : "");
    } else {
      cls = "ok";
      title = "오늘 제거 대상 없음";
      sub = "기한이 지났거나 오늘 끝나는 게시물이 없습니다.";
    }
    var extra = s.counts.tomorrow > 0 ? " 내일 제거 예정 " + s.counts.tomorrow + "건." : "";
    return '<section class="hero ' + cls + '">' +
      '<div class="hero-kicker">' + korDate(TODAY) + " (" + weekday(TODAY) + ") 기준 · 게시판 " + num(s.sheetsTotal) + "장 게시 중</div>" +
      '<div class="hero-title">' + esc(title) + "</div>" +
      '<div class="hero-sub">' + esc(sub + extra) + "</div>" +
      '<div class="hero-actions">' +
      '<button class="btn primary" data-act="copy" data-kind="today">' +
      '<svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/></svg>' +
      "오늘 제거 목록 복사</button>" +
      '<button class="btn ghost" data-act="go" data-go="#/deploy">' + (isAdmin() ? "체크하러 가기" : "현황 보기") + "</button>" +
      "</div></section>";
  }
  function renderZones() {
    var counts = {};
    FAC.buildings.forEach(function (b) { counts[b.zone] = (counts[b.zone] || 0) + 1; });
    var h = '<div class="chips chip-zone" role="tablist" aria-label="담당 구역">';
    h += '<button class="chip ' + (ZONE === "all" ? "on" : "") + '" data-act="zone" data-zone="all">전체<span class="n">' + FAC.buildings.length + "</span></button>";
    FAC.zones.forEach(function (z) {
      h += '<button class="chip ' + (ZONE === z.id ? "on" : "") + '" data-act="zone" data-zone="' + z.id + '">' +
        esc(z.name) + '<span class="n">' + (counts[z.id] || 0) + "</span></button>";
    });
    return h + "</div>";
  }
  function renderBuildingGrid() {
    var list = FAC.buildings.filter(function (b) { return ZONE === "all" || b.zone === ZONE; });
    var h = '<div class="bgrid">';
    list.forEach(function (b) {
      var st = BSTAT[b.no] || { ids: {}, urgent: {}, sheets: 0, pending: 0 };
      var ids = Object.keys(st.ids).length;
      var urgent = Object.keys(st.urgent).length;
      h += '<button class="btile' + (urgent ? " has-urgent" : "") + '" data-act="building" data-no="' + b.no + '">' +
        (urgent ? '<span class="btile-dot">' + urgent + "</span>" : "") +
        '<span class="btile-no">' + b.no + "<small>동</small></span>" +
        '<span class="btile-meta">게시 ' + ids + " · " + num(st.sheets) + "장</span>" +
        (st.pending ? '<span class="btile-pending">게시 ' + st.pending + "</span>" : "") +
        "</button>";
    });
    h += "</div>";
    h += '<p class="note">동을 누르면 라인·층·엘리베이터별 게시판 그림이 열립니다. 빨간 숫자는 오늘 제거할 게시물 수입니다. 게시 완료 전 게시물은 그림에 나타나지 않습니다.</p>';
    return h;
  }
  function renderFacility() {
    var rows = FAC.zones.map(function (z) {
      var bs = FAC.buildings.filter(function (b) { return b.zone === z.id; });
      var cores = bs.reduce(function (a, b) { return a + b.cores.length; }, 0);
      var els = bs.reduce(function (a, b) { return a + b.cores.reduce(function (c, cc) { return c + cc.elevators.length; }, 0); }, 0);
      var who = "A " + (guardName("A", z.id) || "-") + " · B " + (guardName("B", z.id) || "-");
      return "<tr><th>" + esc(z.name) + "</th><td>" + bs.length + "개동 · " + cores + "코어 · 공동현관 " + (cores * 3) + "게시판 · 엘리베이터 " + els + "대<br><span style='color:var(--muted)'>" + esc(who) + "</span></td></tr>";
    }).join("");
    return '<details class="facility"><summary>단지 시설·담당 현황 보기</summary><div class="fbody">' +
      "<table>" + rows + "</table>" +
      '<p style="margin-top:8px">공동현관 홀은 01~12번(2줄 × 6칸), 엘리베이터는 01~06번입니다. 한 번호에 게시물이 여러 장 겹치면 순번(1번째·2번째)으로 구분합니다.</p>' +
      "</div></details>";
  }
  function syncBar() {
    return '<div style="display:flex;align-items:center;gap:8px;margin:0 2px 8px">' +
      '<span class="sync"><i class="dot ' + (CONNECTED ? "on" : "off") + '"></i>' + (CONNECTED ? "실시간 연결됨" : "연결 중…") + "</span>" +
      '<span style="flex:1"></span>' +
      '<button class="mini-btn" data-act="go" data-go="#/deploy">게시·제거 ' + (summary().pending + summary().removing) + "건</button>" +
      "</div>";
  }

  /* ========================================================
     첫 화면 — 오늘 요약 · 빠른 메뉴 · 처리할 일 (시안 A)
     ======================================================== */
  function todayAlert() {
    var t = null;
    ALERTS.forEach(function (a) { if (a.date === TODAY) t = a; });
    return t;
  }

  /* ---------- 첫 화면 숫자 ---------- */
  /* 게시 중(건) · 만료 임박(7일 이내와 기한 경과) — 홈 오늘 요약과 탭 배지가 함께 쓴다 */
  function portalStats() {
    var s = summary();
    var out = {
      removeToday: s.counts.overdue + s.counts.today,
      overdue: s.counts.overdue,
      posted: s.posted,
      pending: s.pending,
      removing: s.removing,
      soon: 0
    };
    NOTICES.forEach(function (n) {
      if (isArchived(n)) return;
      var k = statusOf(n).key;
      if (k === "overdue" || k === "today" || k === "tomorrow" || k === "soon") out.soon++;
    });
    return out;
  }

  /* 빠른 메뉴 아이콘 (시안 A · 24px 선 아이콘) */
  var QICON = {
    create: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>',
    deploy: '<path d="M3.5 12.5 20 5l-6 15-3.4-5.6z"/>',
    status: '<rect x="3.5" y="4.5" width="17" height="6" rx="1.6"/><rect x="3.5" y="13.5" width="7.5" height="6" rx="1.6"/><rect x="14" y="13.5" width="6.5" height="6" rx="1.6"/>',
    history: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
    alerts: '<path d="M18 9.5a6 6 0 1 0-12 0c0 4.6-2 5.9-2 5.9h16s-2-1.3-2-5.9"/><path d="M10.2 19.5a2 2 0 0 0 3.6 0"/>',
    admin: '<path d="M12 3l7 3v5.6c0 4.4-7 8.4-7 8.4s-7-4-7-8.4V6z"/><path d="M9.3 12l1.9 1.9 3.5-3.6"/>',
    info: '<path d="M4 20V7.5L12 4l8 3.5V20"/><path d="M9 20v-5h6v5"/><path d="M8.5 10.5h1M11.5 10.5h1M14.5 10.5h1"/>',
    font: '<path d="M4 18 9.5 6.5 15 18"/><path d="M6 14h7"/><path d="M16.5 10v8M13.5 11h6"/>'
  };
  function qCell(icon, label, go, badge, badgeId) {
    var b = badge ? '<span class="bg"' + (badgeId ? ' id="' + badgeId + '"' : "") + '>' + (badge > 99 ? "99+" : badge) + "</span>" : "";
    return '<button class="q ' + (icon === "font" ? "ghost" : icon === "status" || icon === "admin" ? "b2" : icon === "history" || icon === "info" ? "b4" : icon === "alerts" ? "b3" : "b1") + '"' +
      (go ? ' data-act="go" data-go="' + esc(go) + '"' : ' data-act="font"') + '>' + b +
      '<span class="ib"><svg viewBox="0 0 24 24">' + QICON[icon] + "</svg></span>" +
      '<span class="lb">' + esc(label) + "</span></button>";
  }

  /* ---------- 지금 처리할 일 (홈 미리보기) ---------- */
  /* 구역별 상태 — 한 구역은 한 번만 체크하면 끝난다. 완료 (A조/ B조) · 외부업체 · 미완료/대기 */
  function zoneStateLabel(n, kind, zone) {
    if (applicableZones(n).indexOf(zone) < 0) return null;
    var st = zoneCheck(n, kind, zone);
    if (!st) return { txt: kind === "attach" ? "대기" : "미완료", cls: "" };
    var team = checkTeamOf(n, zone, st);
    if (team === EXT_TEAM) return { txt: EXT_LABEL, cls: "ext" };
    /* 실제 작업자가 배정 담당자와 다르면 「완료 (김기춘 대행)」 */
    if (proxyOf(st)) return { txt: "완료 (" + workerOf(st) + " 대행)", cls: "done" };
    return { txt: "완료 (" + (team || "A") + "조)", cls: "done" };
  }
  function portalTasks() {
    var out = [];
    NOTICES.forEach(function (n) {
      if (isArchived(n)) return;
      if (someAttached(n) && needsRemove(n)) out.push({ n: n, kind: "detach" });
      else if (!allAttached(n)) out.push({ n: n, kind: "attach" });
    });
    out.sort(function (a, b) {
      if (a.kind !== b.kind) return a.kind === "detach" ? -1 : 1;
      var da = a.n.deadline || "9999-12-31", db = b.n.deadline || "9999-12-31";
      return da < db ? -1 : da > db ? 1 : 0;
    });
    return out;
  }
  function portalTaskHtml(t) {
    var n = t.n, kind = t.kind;
    var st = statusOf(n);
    var pill, cls = "";
    if (kind === "attach") {
      var doneA = attachedZones(n).length, allA = applicableZones(n).length;
      pill = someAttached(n) ? "게시 진행 " + doneA + "/" + allA : "게시 대기";
      cls = "soon";
    } else {
      pill = st.key === "overdue" ? "기한 " + st.days + "일 경과" : "오늘 제거";
      cls = "";
    }
    var dl = n.permanent ? "상시" : "기한 " + dotDate(n.deadline);
    var bld = targetsText(n).split(" · ")[0];
    var h = '<button class="ptask' + (cls ? " " + cls : "") + '" data-act="go" data-go="#/deploy" aria-label="' + esc(n.title) + ' 배포·제거 화면에서 체크">' +
      '<span class="pt-h"><span class="pt-date">' + mmdd(n.postedAt) + ' 게시</span>' +
      '<span class="pt-pill">' + esc(pill) + "</span></span>" +
      '<span class="pt-title">' + esc(n.title) + "</span>" +
      '<span class="pt-meta">' + esc(bld + " · " + dl + " · " + targetsShort(n)) + "</span>" +
      '<span class="pt-zones">';
    FAC.zones.forEach(function (z) {
      var zs = zoneStateLabel(n, kind, z.id);
      if (!zs) {
        h += '<span class="zc na"><span class="z">' + esc(zoneShort(z.id)) + '</span><span class="s">–</span></span>';
      } else {
        h += '<span class="zc' + (zs.cls ? " " + zs.cls : "") + '"><span class="z">' + esc(zoneShort(z.id)) +
          '</span><span class="s">' + esc(zs.txt) + "</span></span>";
      }
    });
    h += "</span></button>";
    return h;
  }

  function renderPortal() {
    var p = portalStats();
    var al = todayAlert();
    var nAlert = al ? alertItems(al).length : 0;
    var removeToday = p.removeToday;
    var h = '<section class="daysum">' +
      '<div class="t-date">' + (+TODAY.slice(5, 7)) + "월 " + (+TODAY.slice(8, 10)) + "일 <span class=\"wk\">" + weekday(TODAY) + "요일</span></div>" +
      '<div class="t-head">' + (removeToday ? "오늘 제거할 게시물 <b>" + removeToday + "</b>건" : "오늘 제거할 게시물 없음") + "</div>" +
      '<div class="t-sub">' + esc(FAC.zones.map(function (z) { return zoneShort(z.id); }).join(" · ") + " " + FAC.zones.length + "곳 · 담당 " + (FAC.zones.length * 2) + "명이 함께 확인합니다") + "</div>" +
      '<div class="t-stats">' +
      '<div class="t-stat urgent"><span class="n">' + removeToday + '</span><span class="l">오늘 제거</span></div>' +
      '<div class="t-stat"><span class="n">' + p.posted + '</span><span class="l">게시 중</span></div>' +
      '<div class="t-stat soon"><span class="n">' + p.soon + '</span><span class="l">만료 임박</span></div>' +
      "</div>" +
      '<button class="t-cta" data-act="go" data-go="#/deploy">' +
      (removeToday ? '<span class="k">' + removeToday + "건</span> " : "") +
      (isAdmin()
        ? (removeToday ? "제거 체크 하러 가기" : "게시·제거 체크 하러 가기")
        : (removeToday ? "제거 현황 보기" : "게시·제거 현황 보기")) +
      '<span class="arw">›</span></button></section>';

    /* 2026-11-26 사용자 요청 — 빠른 메뉴를 한 단 내려 '오늘 요약 → 지금 처리할 일 → 빠른 메뉴' 순서로 */
    var tasks = portalTasks();
    h += '<section><div class="sh"><h2>지금 처리할 일</h2><span class="cnt">' + tasks.length + "건</span>" +
      (tasks.length > 3 ? '<button class="more" data-act="go" data-go="#/deploy">전체 보기 ›</button>' : "") + "</div>";
    if (!tasks.length) {
      h += '<div class="empty-box" style="border-style:solid;background:var(--green-bg);color:var(--green);border-color:var(--green-line);font-weight:700">지금 처리할 게시물이 없습니다.<br><span style="font-size:.76rem;font-weight:600;opacity:.85">게시·제거가 모두 끝났습니다.</span></div>';
    } else {
      h += '<div class="ptasks">' + tasks.slice(0, 3).map(portalTaskHtml).join("") + "</div>";
      h += '<p class="pt-legend">' + (isAdmin()
        ? "구역마다 A조·B조·외부업체 중 <b>한 곳만 체크하면 그 구역은 완료</b>입니다."
        : "일반 화면은 <b>조회 전용</b>입니다 (체크·관리는 관리자 인증 후 가능).") + "</p>";
    }
    h += "</section>";

    h += '<section><div class="sh"><h2>빠른 메뉴</h2><span class="cnt">핵심 5개</span></div><div class="qgrid">';
    h += qCell("create", "게시물 생성", "#/create", 0);
    h += qCell("deploy", "게시물 배포·제거", "#/deploy", p.pending + p.removing, "menuDeployBadge");
    h += qCell("status", "게시 상태", "#/status", removeToday);
    h += qCell("history", "이력·통계", "#/history", 0);
    h += qCell("alerts", "일일 알림", "#/alerts", nAlert, "menuAlertBadge");
    h += qCell("font", "글자 크게", "", 0);
    h += "</div></section>";

    /* 2026-11-27 사용자 요청 — 홈 화면 하단 Firebase 안내 문구 삭제 */
    if (hasTest()) {
      h += '<p class="note"><b>테스트 데이터가 포함되어 있습니다.</b> 시스템 권한 관리 → 데이터에서 지울 수 있습니다.</p>';
    }
    return h;
  }
  /* 3. 현재 게시물 게시 상태 조회 (동별 현황) */
  function renderStatus() {
    var s = summary();
    var h = '<div class="sec-title"><h2>현재 게시물 게시 상태 조회</h2><span class="hint">' + korDate(TODAY) + " (" + weekday(TODAY) + ")</span></div>";
    h += syncBar();
    h += renderHero(s);
    h += renderStats(s);
    h += '<div class="sec-title"><h2>동별 게시판</h2><span class="hint">' + (ZONE === "all" ? "전체 구역" : zoneName(ZONE)) + "</span></div>";
    h += renderZones();
    h += renderBuildingGrid();
    h += renderFacility();
    h += '<p class="note">게시물·담당자 정보는 Firebase에 실시간 저장됩니다. 경비원 8명이 같은 화면을 함께 봅니다.' +
      (hasTest() ? "<br><b>테스트 데이터가 포함되어 있습니다.</b> 시스템 권한 관리 → 데이터에서 지울 수 있습니다." : "") + "</p>";
    return h;
  }
  function hasTest() { return NOTICES.some(function (n) { return n.isTest; }); }

  /* ========================================================
     첫 진입 팝업 — ① 동·층별 게시판 현황 → ② 오늘 일일 알림
     · 홈(첫 화면)으로 들어올 때 세션당 1회만
     · #/deploy 처럼 특정 화면으로 바로 들어온 딥링크는 제외
     ======================================================== */
  var WEL = { on: false, step: 1, no: null, core: null, loc: "f1" };
  function welcomeSeen() {
    try { return sessionStorage.getItem(LS_PREFIX + "welcome") === "1"; } catch (e) { return false; }
  }
  function markWelcomeSeen() {
    try { sessionStorage.setItem(LS_PREFIX + "welcome", "1"); } catch (e) {}
  }
  function maybeWelcome() {
    if (WEL.on || !LOADED || VIEW.name !== "home") return;
    var raw = "";
    try { raw = String(location.hash || "").replace(/^#\/?/, ""); } catch (e) { raw = ""; }
    if (raw) return;              // 딥링크로 특정 화면에 바로 들어온 경우는 띄우지 않는다
    if (welcomeSeen()) return;
    WEL.on = true; WEL.step = 1;
    var b = buildingByNo(VIEW.no) || FAC.buildings[0];
    WEL.no = b.no;
    WEL.core = b.cores[0].key;
    WEL.loc = "f1";
    markWelcomeSeen();
    renderWelcome();
  }
  function welCoreOf() {
    var b = buildingByNo(WEL.no) || FAC.buildings[0];
    var core = b.cores.filter(function (c) { return c.key === WEL.core; })[0] || b.cores[0];
    WEL.core = core.key;
    return { b: b, core: core };
  }
  function welSlotCell(no, coreKey, locKey, slot) {
    var items = slotItems(no, coreKey, locKey, slot);
    var first = items.length ? items[0].notice : null;
    var st = items.length ? worstStatus(items) : "";
    return '<button class="wslot' + (items.length ? " st-" + st : " empty") + '" data-act="wel-slot" data-slot="' + slot + '" aria-label="' + slot + "번 " + (first ? esc(first.title) : "빈 게시판") + '">' +
      (items.length > 1 ? '<span class="wslot-b">' + items.length + "</span>" : "") +
      '<span class="wslot-no">' + slot + "</span>" +
      (first ? '<span class="wslot-t">' + esc(first.title) + "</span>" : '<span class="wslot-e">빈 게시판</span>') +
      "</button>";
  }
  function welBoardHtml() {
    var ref = welCoreOf(), b = ref.b, core = ref.core;
    var isElev = String(WEL.loc).charAt(0) === "e";
    var elevKey = isElev ? String(WEL.loc).slice(1) : "";
    if (isElev && !core.elevators.some(function (e) { return e.key === elevKey; })) WEL.loc = "e" + core.elevators[0].key;
    var locKey = WEL.loc;
    var isElev2 = String(locKey).charAt(0) === "e";
    var bs = boardStats(b.no, core.key, locKey);
    var elev = isElev2 ? core.elevators.filter(function (e) { return "e" + e.key === locKey; })[0] : null;
    var slots = isElev2 ? FAC.boards.elevator.slots : FAC.boards.lobby.slots;
    var h = '<div class="pophead"><div><div class="popt">동·층별 게시판 현황</div>' +
      '<div class="pops">' + esc(zoneName(b.zone)) + " · " + b.no + "동 " + esc(core.name) + "</div></div>" +
      '<button class="popx" data-act="wel-next" aria-label="닫기">닫기</button></div>';
    h += '<div class="popbody">';
    h += '<div class="welrow"><label class="wellab" for="welNo">동</label>' +
      '<select class="f-sel" id="welNo" aria-label="동 선택">' +
      FAC.buildings.map(function (x) {
        return '<option value="' + x.no + '"' + (x.no === b.no ? " selected" : "") + ">" + x.no + "동 · " + esc(zoneName(x.zone)) + "</option>";
      }).join("") + "</select></div>";
    if (b.cores.length > 1) {
      h += '<div class="welrow"><span class="wellab">라인</span><div class="chips welchips">' +
        b.cores.map(function (c) {
          return '<button class="chip' + (c.key === core.key ? " on" : "") + '" data-act="wel-core" data-v="' + esc(c.key) + '">' + esc(c.name) + "</button>";
        }).join("") + "</div></div>";
    }
    h += '<div class="welrow"><span class="wellab">위치</span><div class="chips welchips">' +
      FAC.boards.lobby.floors.map(function (f) {
        var k = floorKey(f);
        return '<button class="chip' + (k === locKey ? " on" : "") + '" data-act="wel-loc" data-v="' + k + '">' + f + "</button>";
      }).join("") +
      '<button class="chip' + (isElev2 ? " on" : "") + '" data-act="wel-loc" data-v="e1">엘리베이터</button></div></div>';
    if (isElev2 && core.elevators.length > 1) {
      h += '<div class="welrow"><span class="wellab">호기</span><div class="chips welchips">' +
        core.elevators.map(function (e) {
          return '<button class="chip' + ("e" + e.key === locKey ? " on" : "") + '" data-act="wel-loc" data-v="e' + esc(e.key) + '">' + esc(e.name) + "</button>";
        }).join("") + "</div></div>";
    }
    h += '<div class="welboard"><div class="welboard-h"><div class="welboard-t">' +
      (isElev2 ? "엘리베이터 " + esc(elev ? elev.name : "") + " 내 게시판" : "공동현관 홀 · " + locLabel(locKey)) + "</div>" +
      '<div class="welboard-s">게시 ' + bs.total + "장<br>" + (bs.urgent ? "제거 " + bs.urgent + "칸" : "제거 0칸") + "</div></div>" +
      '<div class="welgrid">' + slots.map(function (s) { return welSlotCell(b.no, core.key, locKey, s); }).join("") + "</div>" +
      '<p class="welnone">칸을 누르면 그 자리에 게시된 게시물을 바로 볼 수 있습니다.</p></div>';
    h += '<div class="popfoot"><button class="btn line wide" data-act="wel-next">닫기 · 오늘 일일 알림 보기</button></div>';
    return h + "</div>";
  }
  function welAlertHtml() {
    var a = todayAlert();
    var items = a ? alertItems(a) : [];
    var h = '<div class="pophead"><div><div class="popt">오늘의 일일 알림</div>' +
      '<div class="pops">' + esc(korDate(TODAY)) + " (" + weekday(TODAY) + ")" +
      (a && shiftLabel(a) ? " · " + esc(shiftLabel(a)) : "") + (a ? " · 제거 대상 " + items.length + "건" : "") + "</div></div>" +
      '<button class="popx" data-act="wel-close" aria-label="닫기">닫기</button></div>';
    h += '<div class="popbody">';
    if (!a) {
      h += '<div class="empty-box">오늘 07시 알림 기록이 없습니다.<br>알림은 매일 07:00에 쌓입니다.</div>';
    } else {
      h += alertEventsHtml(a);
      h += '<div class="asec aremsec"><div class="asec-h"><span class="asec-t">🗑️ 오늘 제거대상 게시물</span><span class="asec-s">' + items.length + "건</span></div>" +
        '<div class="adetail aview">' + alertDetailBodyHtml(a) + "</div></div>";
    }
    h += '<div class="popfoot"><button class="mini-btn" data-act="wel-alerts">일일 알림 전체 보기</button>' +
      '<button class="btn solid" data-act="wel-close" style="flex:1">닫기</button></div>';
    return h + "</div>";
  }
  function renderWelcome() {
    var root = document.getElementById("welRoot");
    if (!root) {
      if (!document.body) return;
      root = document.createElement("div");
      root.id = "welRoot";
      document.body.appendChild(root);
    }
    if (!WEL.on) { root.innerHTML = ""; syncScrollLock(); return; }
    root.innerHTML = '<div class="popwrap" id="welcomePop">' +
      '<div class="popback" data-act="' + (WEL.step === 1 ? "wel-next" : "wel-close") + '"></div>' +
      '<div class="popcard" role="dialog" aria-modal="true" aria-label="' +
      (WEL.step === 1 ? "동·층별 게시판 현황" : "오늘의 일일 알림") + '">' +
      (WEL.step === 1 ? welBoardHtml() : welAlertHtml()) +
      "</div></div>";
    syncScrollLock();
  }
  function welClose() {
    if (WEL.step === 1) { WEL.step = 2; renderWelcome(); return; }
    WEL.on = false; renderWelcome();
  }
  function welOpenSlot(slot) {
    var ref = welCoreOf(), b = ref.b, core = ref.core;
    var locKey = WEL.loc;
    var items = slotItems(b.no, core.key, locKey, slot);
    if (!items.length) { toast(slot + "번은 빈 게시판입니다"); return; }
    if (items.length === 1) { closeSheet(); setTimeout(function () { openNoticeSheet(items[0].notice.id); }, 200); return; }
    var isElev = String(locKey).charAt(0) === "e";
    var html = '<p class="f-hint" style="margin:0 2px 9px">' + b.no + "동 " + esc(core.name) + " · " +
      (isElev ? "엘리베이터" : locLabel(locKey)) + " " + slot + "번에 게시물 " + items.length + "장이 겹쳐 있습니다.</p>";
    items.forEach(function (it) {
      var n = it.notice;
      html += '<article class="notice"><div class="notice-order">' + orderNum(it.order) + "번째</div>" +
        '<div class="notice-main"><div class="notice-title">' + esc(n.title) + "</div>" +
        '<div class="notice-meta">' + statusPill(n) + "</div>" +
        '<button class="mini-btn" style="margin-top:7px" data-act="open-notice" data-id="' + esc(n.id) + '">상세 보기</button></div></article>';
    });
    openSheet({ title: slot + "번 게시물", sub: b.no + "동 " + core.name, html: html });
  }

  /* ---------- building view ---------- */
  function renderSlotCell(no, coreKey, locKey, slot) {
    var items = slotItems(no, coreKey, locKey, slot);
    var isElev = String(locKey).charAt(0) === "e";
    var cls = "slot" + (isElev ? " mini" : "");
    if (isElev && slot === "04") cls += " above";
    if (isElev && (slot === "05" || slot === "06")) cls += " tall";
    if (!items.length) {
      return '<div class="' + cls + ' empty" aria-label="' + slot + '번 빈 게시판">' +
        '<span class="slot-no">' + slot + "</span>" +
        '<span class="slot-empty">' + (isElev && slot === "04" ? "여유 공간" : "빈 게시판") + "</span></div>";
    }
    var st = worstStatus(items);
    var first = items[0].notice;
    var st2 = statusOf(first);
    var meta = st2.key === "permanent" ? "상시" : (st2.key === "overdue" ? st2.days + "일 경과" : "기한 " + dotDate(first.deadline).slice(5));
    if (items.length > 1) meta = items.length + "장 겹침";
    return '<button class="' + cls + ' st-' + st + '" data-act="slot" data-slot="' + slot + '">' +
      (items.length > 1 ? '<span class="slot-badge">' + items.length + "</span>" : "") +
      '<span class="slot-no">' + slot + "</span>" +
      '<span class="slot-title">' + esc(first.title) + "</span>" +
      '<span class="slot-meta">' + esc(meta) + "</span></button>";
  }
  function renderLobbyBoard(no, coreKey, locKey) {
    var h = '<div class="board">';
    FAC.boards.lobby.rows.forEach(function (row) {
      row.forEach(function (slot) { h += renderSlotCell(no, coreKey, locKey, slot); });
    });
    return h + "</div>";
  }
  function renderElevBoard(no, coreKey, locKey) {
    var L = FAC.boards.elevator.layout;
    var right = L.right.frames.map(function (s) { return renderSlotCell(no, coreKey, locKey, s); }).join("");
    return '<div class="elev">' +
      '<div class="elev-side"><div class="elev-cap">우측<small>액자 3칸 · 위 공간</small></div>' +
      renderSlotCell(no, coreKey, locKey, L.right.above) +
      '<div class="elev-frames">' + right + "</div></div>" +
      '<div class="elev-side"><div class="elev-cap">정면<small>거울 아래</small></div>' + renderSlotCell(no, coreKey, locKey, "05") + "</div>" +
      '<div class="elev-side"><div class="elev-cap">좌측<small>출입구 옆</small></div>' + renderSlotCell(no, coreKey, locKey, "06") + "</div>" +
      "</div>";
  }
  function renderLegend() {
    return '<div class="legend">' +
      '<span><i class="sw empty"></i>빈 게시판</span>' +
      '<span><i class="sw active"></i>게시 중</span>' +
      '<span><i class="sw soon"></i>7일 이내</span>' +
      '<span><i class="sw tomorrow"></i>내일 제거</span>' +
      '<span><i class="sw today"></i>오늘 제거</span>' +
      '<span><i class="sw overdue"></i>기한 경과</span>' +
      '<span><i class="sw permanent"></i>상시</span>' +
      "</div>";
  }
  function boardStats(no, coreKey, locKey) {
    var slots = (String(locKey).charAt(0) === "e") ? FAC.boards.elevator.slots : FAC.boards.lobby.slots;
    var total = 0, urgent = 0;
    slots.forEach(function (s) {
      var items = slotItems(no, coreKey, locKey, s);
      total += items.length;
      if (items.some(function (it) {
        var k = statusOf(it.notice).key;
        return k === "overdue" || k === "today" || k === "tomorrow";
      })) urgent++;
    });
    return { total: total, urgent: urgent };
  }
  function renderBuilding() {
    var b = buildingByNo(VIEW.no);
    if (!b) { location.hash = "#/"; return ""; }
    var core = b.cores.filter(function (c) { return c.key === VIEW.core; })[0] || b.cores[0];
    VIEW.core = core.key;
    var locKey = VIEW.loc || "f1";
    var isElev = String(locKey).charAt(0) === "e";
    var elevKey = isElev ? String(locKey).slice(1) : null;
    var elev = isElev ? (core.elevators.filter(function (e) { return e.key === elevKey; })[0] || core.elevators[0]) : null;
    if (isElev && elev && locKey !== "e" + elev.key) locKey = "e" + elev.key;
    VIEW.loc = locKey;

    var zone = zoneById(b.zone);
    var h = '<div class="crumb">' +
      '<button class="back" data-act="back" aria-label="뒤로"><svg viewBox="0 0 24 24"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg></button>' +
      '<div><div class="crumb-t">' + b.no + "동</div>" +
      '<div class="crumb-s">' + esc(zone ? zone.name : "") + " · " + esc(b.typeLabel) + "</div></div></div>";

    if (b.cores.length > 1) {
      h += '<div class="seg"><div class="seg-label">라인(코어) 선택</div><div class="chips">';
      b.cores.forEach(function (c) {
        h += '<button class="chip ' + (c.key === core.key ? "on" : "") + '" data-act="core" data-core="' + c.key + '">' + esc(c.name) + "</button>";
      });
      h += "</div></div>";
    }
    h += '<div class="seg"><div class="seg-label">게시판 위치</div><div class="chips">';
    FAC.boards.lobby.floors.forEach(function (f) {
      var k = floorKey(f);
      h += '<button class="chip ' + (k === locKey ? "on" : "") + '" data-act="loc" data-loc="' + k + '">' + f + "</button>";
    });
    h += '<button class="chip ' + (isElev ? "on" : "") + '" data-act="loc" data-loc="e1">엘리베이터</button>';
    h += "</div></div>";
    if (isElev && core.elevators.length > 1) {
      h += '<div class="seg"><div class="seg-label">호기 선택</div><div class="chips">';
      core.elevators.forEach(function (e) {
        h += '<button class="chip ' + ("e" + e.key === locKey ? "on" : "") + '" data-act="loc" data-loc="e' + e.key + '">' +
          esc(e.name + (e.side ? " (" + e.side + ")" : "")) + "</button>";
      });
      h += "</div></div>";
    }
    var bs = boardStats(b.no, core.key, locKey);
    var title = isElev ? "엘리베이터 " + (elev ? elev.name : "") + " 내 게시판" : "공동현관 홀 · " + locLabel(locKey);
    h += '<div class="card board-card"><div class="board-head"><div>' +
      '<div class="board-title">' + esc(title) + "</div>" +
      '<div class="board-sub">' + b.no + "동 " + esc(core.name) + "</div></div>" +
      '<div class="board-sum">게시 ' + bs.total + "장<br>" + (bs.urgent ? "<b>제거 " + bs.urgent + "칸</b>" : "제거 0칸") + "</div></div>";
    h += isElev ? renderElevBoard(b.no, core.key, locKey) : renderLobbyBoard(b.no, core.key, locKey);
    h += renderLegend() + "</div>";

    var slots = isElev ? FAC.boards.elevator.slots : FAC.boards.lobby.slots;
    var rows = "";
    slots.forEach(function (s) {
      var its = slotItems(b.no, core.key, locKey, s);
      its.forEach(function (it) {
        var n = it.notice;
        rows += '<button class="row" data-act="slot" data-slot="' + s + '">' +
          '<span class="row-slot">' + s + "번" + (its.length > 1 || orderNum(it.order) > 1 ? " " + orderNum(it.order) + "번째" : "") + "</span>" +
          '<span class="row-main"><span class="row-title">' + esc(n.title) + "</span>" +
          '<span class="row-sub">게시 ' + dotDate(n.postedAt) + (n.permanent ? " · 상시" : " · 기한 " + dotDate(n.deadline)) + "</span></span>" +
          statusPill(n) + "</button>";
      });
    });
    h += '<div class="blist-h">이 게시판의 게시물</div>';
    h += rows ? '<div class="list">' + rows + "</div>" : '<div class="empty-box">이 게시판에는 게시물이 없습니다.</div>';
    return h;
  }

  /* ---------- tasks view (게시·제거 체크) ---------- */
  /* 2026-11-28 사용자 요청 — 구역별 게시·제거 체크도 관리자 전용으로 잠갔다.
     비관리자(경비원·조회) 화면에서는 기록 상태만 그대로 보여 주고,
     누르면 저장하지 않고 관리자 인증 안내만 띄운다. */
  function chkLocked(n, kind, zone, team, cls, glyph, nameText, tip, tmText) {
    return '<button class="chk ' + cls + ' lock" data-act="chk-lock"' +
      ' data-id="' + esc(n.id) + '" data-kind="' + kind + '" data-zone="' + zone + '" data-team="' + team + '"' +
      ' aria-label="' + esc(zoneShort(zone) + " " + tip + " · 관리자 전용") + '">' +
      '<span class="box">' + glyph + '</span><span class="zn">🔒 ' + esc(zoneShort(zone)) + '</span>' +
      '<span class="nm">' + esc(nameText) + "</span>" +
      (tmText ? '<span class="tm">' + esc(tmText) + "</span>" : "") + "</button>";
  }
  function chkCell(n, kind, zone, team) {
    var zs = applicableZones(n);
    if (zs.indexOf(zone) < 0) {
      return '<div class="chk na" aria-label="대상 아님"><span class="box">–</span><span class="zn">' + esc(zoneShort(zone)) + '</span><span class="nm">대상 아님</span></div>';
    }
    var st = zoneCheck(n, kind, zone);
    var checkedTeam = checkTeamOf(n, zone, st);
    var gname = guardName(team, zone);
    if (checkedTeam === EXT_TEAM) {   // 외부업체 기록은 A·B조 칸에 체크로 켜지 않는다 — 흐린 안내만
      return '<div class="chk hold" aria-label="' + esc(zoneShort(zone) + " " + EXT_LABEL + " 처리") + '">' +
        '<span class="box">–</span><span class="zn">' + esc(zoneShort(zone)) + "</span>" +
        '<span class="nm">' + esc(EXT_LABEL) + "</span></div>";
    }
    if (st && (checkedTeam === team || (!checkedTeam && team === "A"))) {
      /* 실제 작업자가 담당자와 다르면 「김기춘 대행」으로 보인다 (2026-11-29) — 이름과 시각은 두 줄 */
      var who = workerLabel(st) || gname;
      var when = tsText(st.at).slice(-5);
      if (!isAdmin()) return chkLocked(n, kind, zone, team, "on", "☑", who, who + " " + (kind === "attach" ? "게시" : "제거") + " 완료", when);
      return '<button class="chk on" data-act="chk-undo" data-id="' + esc(n.id) + '" data-kind="' + kind + '" data-zone="' + zone + '" data-team="' + team + '">' +
        '<span class="box">☑</span><span class="zn">' + esc(zoneShort(zone)) + "</span>" +
        '<span class="nm">' + esc(who) + '</span><span class="tm">' + when + "</span></button>";
    }
    if (!isAdmin()) return chkLocked(n, kind, zone, team, "off", "☐", gname || "-", kind === "attach" ? "게시 체크" : "제거 체크");
    return '<button class="chk off" data-act="chk" data-id="' + esc(n.id) + '" data-kind="' + kind + '" data-zone="' + zone + '" data-team="' + team + '">' +
      '<span class="box">☐</span><span class="zn">' + esc(zoneShort(zone)) + "</span>" +
      '<span class="nm">' + esc(gname || "-") + "</span></button>";
  }
  /* 외부업체 칸 — 아직 체크가 없으면 바로 「외부업체 게시/제거」로 기록 */
  function extCell(n, kind, zone) {
    var zs = applicableZones(n);
    var verb = kind === "attach" ? "게시" : "제거";
    if (zs.indexOf(zone) < 0) {
      return '<div class="chk na"><span class="box">–</span><span class="zn">' + esc(zoneShort(zone)) + '</span><span class="nm">대상 아님</span></div>';
    }
    var st = zoneCheck(n, kind, zone);
    var on = isExtRec(st);
    var other = !!st && !on;
    /* 제거 카드: 이 구역 게시도 외부업체였다면 테두리로 알려 준다 (게시 상태를 제거 카드에서도 보이게) */
    var postedExt = kind === "detach" && isExtRec(zoneCheck(n, "attach", zone));
    var cls = on ? "ext" : other ? "na" : (postedExt ? "off posted-ext" : "off");
    var tip = on ? EXT_LABEL + " " + verb + " 완료"
      : other ? (workerLabel(st) || "담당") + " " + verb + " 완료"
        : (postedExt ? "게시도 " + EXT_LABEL + " · 누르면 " + EXT_LABEL + " " + verb : EXT_LABEL + "로 " + verb);
    if (!isAdmin()) {
      return chkLocked(n, kind, zone, "EXT", cls, (on || other ? "☑" : "☐"),
        (on ? EXT_LABEL : other ? (workerLabel(st) || "담당자") : EXT_LABEL), tip);
    }
    return '<button class="chk ' + cls + '" data-act="chk-ext"' +
      ' data-id="' + esc(n.id) + '" data-kind="' + kind + '" data-zone="' + zone + '"' +
      ' aria-label="' + esc(zoneShort(zone) + " " + tip) + '">' +
      '<span class="box">' + (on || other ? "☑" : "☐") + '</span><span class="zn">' + esc(zoneShort(zone)) + "</span>" +
      '<span class="nm">' + esc(on ? EXT_LABEL : other ? (workerLabel(st) || "담당자") : EXT_LABEL) + "</span></button>";
  }
  /* ---------- 실제 작업자 지정 줄 (관리자 카드 전용) ----------
     카드에서 「작업자」를 한 명 고르면 그 카드의 구역 체크가 그 사람 이름(대행)으로 기록된다.
     구역마다 다른 사람이 했으면, 고르는 사람을 바꿔 가며 구역을 누르면 된다.
     (2026-11-29 관리자 요청 — 게시·제거하는 사람이 달라질 수 있는 경우 반영) */
  function wchipHtml(act, id, kind, val, label, on) {
    return '<button class="wchip' + (on ? " on" : "") + '" data-act="' + act + '" data-id="' + esc(id) +
      '" data-kind="' + (kind || "") + '" data-w="' + esc(val) + '" aria-pressed="' + (on ? "true" : "false") + '">' +
      esc(label) + "</button>";
  }
  function workerChipsHtml(act, id, kind, pick, cls) {
    var h = '<div class="wrow' + (cls ? " " + cls : "") + '" role="group" aria-label="실제 게시·제거 작업자">' +
      '<span class="wlab">작업자</span>';
    h += wchipHtml(act, id, kind, "", "담당자", !pick);
    guardNames().forEach(function (nm) { h += wchipHtml(act, id, kind, nm, nm, pick === nm); });
    if (act !== "w-bulk") h += '<button class="wchip more" data-act="w-other" data-id="' + esc(id) + '" data-kind="' + kind + '">＋직접</button>';
    return h + "</div>";
  }
  function workerRowHtml(n, kind) {
    if (!isAdmin()) return "";
    var pick = workerPick(n.id, kind);
    var h = workerChipsHtml("w-set", n.id, kind, pick);
    if (pick) {
      h += '<div class="wcur">이 카드는 <b>' + esc(pick) + '</b> 님으로 기록 — 담당자와 다르면 「대행」.' +
        (workerPickExplicit(n.id, kind) ? "" : " <span style=\"opacity:.75\">(오늘 기본 · 「담당자」를 누르면 이 카드만 되돌림)</span>") +
        "</div>";
    }
    return h;
  }
  /* 배포·제거 맨 위 — 오늘 카드 전체에 같은 작업자를 한 번에 지정 */
  var BULK_PAIRS = [];
  function bulkWorkerHtml(pairs) {
    if (!isAdmin() || !pairs || !pairs.length) return "";
    BULK_PAIRS = pairs;
    var counts = {}, cur = null, mixed = false;
    pairs.forEach(function (p) {
      var w = workerPick(p.id, p.kind);
      counts[w] = (counts[w] || 0) + 1;
      if (cur === null) cur = w; else if (cur !== w) mixed = true;
    });
    var pick = mixed ? "" : (cur || "");
    var parts = [];
    Object.keys(counts).forEach(function (k) { parts.push((k ? esc(k) : "담당자") + " <b>" + counts[k] + "</b>건"); });
    var h = '<div class="wbulk"><div class="wbulk-h">오늘 작업자 일괄 지정 <span>카드마다 따로 바꿀 수 있습니다</span></div>';
    h += workerChipsHtml("w-bulk", "", "", pick, "bulk");
    h += '<div class="wcur">현재 ' + parts.join(" · ") + "</div></div>";
    return h;
  }
  function taskCard(n, kind) {
    var st = statusOf(n);
    var pill = kind === "attach"
      ? '<span class="pill pending">' + (someAttached(n) ? "게시 진행 " + attachedZones(n).length + "/" + applicableZones(n).length : "게시 대기") + "</span>"
      : statusPill(n);
    var dl = n.permanent ? "상시" : "기한 " + dotDate(n.deadline) + (st.key === "overdue" ? " (" + st.days + "일 경과)" : "");
    var h = '<div class="task' + (kind === "attach" ? " is-attach" : "") + '">';
    h += '<div class="task-h"><div class="task-t">' +
      '<div class="task-date">' + mmdd(n.postedAt) + "</div>" +
      '<div class="task-title">' + esc(n.title) + "</div>" +
      '<div class="task-meta">' + esc(targetsShort(n)) + " · " + esc(dl) + " · " + esc(targetsText(n).split(" · ")[0]) + "</div>" +
      "</div><div class=\"task-side\">" + pill + testTag(n) + "</div></div>";
    h += workerRowHtml(n, kind);
    h += '<div class="task-row"><div class="team-tag">A조</div>' + FAC.zones.map(function (z) { return chkCell(n, kind, z.id, "A"); }).join("") + "</div>";
    h += '<div class="task-row"><div class="team-tag">B조</div>' + FAC.zones.map(function (z) { return chkCell(n, kind, z.id, "B"); }).join("") + "</div>";
    /* 게시·제거 카드 모두 A·B조 아래에 외부업체 줄 */
    h += '<div class="task-row"><div class="team-tag ext">외부업체</div>' + FAC.zones.map(function (z) { return extCell(n, kind, z.id); }).join("") + "</div>";
    /* 2026-11-28 — 기한 변경은 관리자 전용 (경비원은 상세만) */
    h += '<div class="task-foot">' +
      '<button class="mini-btn" data-act="open-notice" data-id="' + esc(n.id) + '">상세</button>' +
      (isAdmin() ? '<button class="mini-btn" data-act="dl-open" data-id="' + esc(n.id) + '">기한 변경</button>' : "") +
      "</div>";
    h += "</div>";
    return h;
  }
  function renderTasks() {
    var attachList = NOTICES.filter(function (n) { return !isArchived(n) && !allAttached(n); });
    var detachList = NOTICES.filter(function (n) { return !isArchived(n) && someAttached(n) && needsRemove(n); });
    attachList.sort(sortByDeadline);
    detachList.sort(sortByDeadline);

    var h = '<div class="sec-title"><h2>게시물 배포·제거</h2><span class="hint">' + (isAdmin() ? "게시·제거 체크" : "조회 전용") + ' · ' + korDate(TODAY) + " (" + weekday(TODAY) + ")</span></div>";
    h += '<div class="dsum">' +
      '<span class="' + (attachList.length ? "warn" : "") + '">오늘 게시 대상 <b>' + attachList.length + "</b>건</span>" +
      '<span class="' + (detachList.length ? "warn" : "") + '">오늘 제거 대상 <b>' + detachList.length + "</b>건</span>" +
      '<span>구역 <b>' + FAC.zones.length + "</b>곳 · 담당 <b>" + (FAC.zones.length * 2) + "</b>명</span>" +
      "</div>";
    h += isAdmin()
      ? '<div class="warnbox">게시 완료를 체크하면 그 구역 <b>도면에 바로 게시</b>됩니다. 제거는 모든 대상 구역이 체크되면 자동으로 <b>보관함</b>으로 이동합니다.</div>'
      : '<div class="warnbox">일반 화면은 <b>조회 전용</b>입니다 (체크·관리 기능은 관리자 인증 후 가능). 구역별 게시·제거 체크는 관리자가 직접 합니다.</div>';
    h += bulkWorkerHtml(attachList.map(function (n) { return { id: n.id, kind: "attach" }; })
      .concat(detachList.map(function (n) { return { id: n.id, kind: "detach" }; })));

    h += '<div class="sec-h"><h3>② 게시 필요</h3><span class="count">' + attachList.length + "건</span></div>";
    if (!attachList.length) {
      h += '<div class="empty-box" style="border-style:solid;background:var(--green-bg);color:var(--green);border-color:var(--green-line);font-weight:700">게시할 게시물이 없습니다.</div>';
    } else {
      h += attachList.map(function (n) { return taskCard(n, "attach"); }).join("");
    }

    h += '<div class="sec-h"><h3>③ 제거 필요</h3><span class="count">' + detachList.length + "건</span></div>";
    if (!detachList.length) {
      h += '<div class="empty-box" style="border-style:solid;background:var(--green-bg);color:var(--green);border-color:var(--green-line);font-weight:700">오늘 제거할 게시물이 없습니다.</div>';
    } else {
      h += detachList.map(function (n) { return taskCard(n, "detach"); }).join("");
    }

    /* 2026-11-27 — 이동 탭에서 등록한 이동은 배포·제거에서 [이동 확정]을 눌러야 실제로 반영된다 */
    h += '<div id="depPending">' + pendingSectionHtml() + "</div>";

    var postedAll = postedAllList();
    var upcoming = postedAll.slice(0, 6);
    h += '<div class="sec-h"><h3>게시 중 (제거 예정)</h3><span class="count">' + postedAll.length + "건</span>" +
      '<span class="spacer"></span><button class="mini-btn" data-act="deploy-all">전체보기</button></div>';
    if (!upcoming.length) {
      h += '<div class="empty-box">게시 중인 게시물이 없습니다.</div>';
    } else {
      h += '<div class="list">' + upcoming.map(function (n) {
        return '<button class="row" data-act="open-notice" data-id="' + esc(n.id) + '">' +
          '<span class="row-main"><span class="row-title">' + esc(n.title) + "</span>" +
          '<span class="row-sub">' + esc(targetsShort(n)) + " · " + (n.permanent ? "상시" : "기한 " + dotDate(n.deadline)) + "</span></span>" +
          statusPill(n) + "</button>";
      }).join("") + "</div>";
    }
    return h;
  }
  function renderDeploy() { return renderTasks(); }

  /* =========================================================
     1. 게시물 생성 및 이동 ([생성] / [이동])
     ========================================================= */

  function flowBadge(n) {
    var fl = flowOf(n);
    if (fl === "pending") return '<span class="pill pending">게시 대기</span>';
    if (fl === "attaching") return '<span class="pill pending">게시 ' + attachedZones(n).length + "/" + applicableZones(n).length + "</span>";
    if (fl === "removing") return '<span class="pill overdue">제거 필요</span>';
    return '<span class="pill active">게시 중</span>';
  }
  function lockCardHtml(title, desc) {
    return '<div class="lockcard"><div style="font-size:1.35rem">🔒</div>' +
      '<div class="lk-t">' + esc(title) + "</div>" +
      '<div class="lk-s">' + desc + "</div>" +
      '<button class="btn solid wide lk-b" data-act="admin-login">관리자 인증 (암호)</button></div>';
  }
  function renderCreate(tab) {
    var isA = SESSION.role === "admin";
    var h = '<div class="sec-title"><h2>게시물 생성 및 이동</h2><span class="hint">' + (isA ? "관리자 권한" : "관리자 인증 필요") + "</span></div>";
    h += '<div class="seg-tabs" role="tablist" aria-label="생성·이동">' +
      '<button class="seg-tab' + (tab === "move" ? "" : " on") + '" data-act="create-tab" data-v="new" role="tab" aria-selected="' + (tab !== "move") + '">생성</button>' +
      '<button class="seg-tab' + (tab === "move" ? " on" : "") + '" data-act="create-tab" data-v="move" role="tab" aria-selected="' + (tab === "move") + '">이동</button>' +
      "</div>";
    h += (tab === "move") ? moveTabHtml(isA) : newTabHtml(isA);
    return h;
  }
  /* ---------- 게시장소 선택 (생성·이동 공용) ----------
     동(전체/복수) · 라인(전체/복수) · 게시판(전체/1층·지하1층·지하2층 + 번호 01~12) · E/V(전체/호기 + 번호 01~06) */
  function dup(o) { return JSON.parse(JSON.stringify(o)); }
  function lineList() {
    var out = [];
    (FAC && FAC.buildings ? FAC.buildings : []).forEach(function (b) {
      (b.cores || []).forEach(function (c) {
        var k = String(c.key), hit = false;
        for (var i = 0; i < out.length; i++) if (out[i].key === k) hit = true;
        if (!hit) out.push({ key: k, name: c.name });
      });
    });
    return out;
  }
  function lineLabel(k) {
    var list = lineList();
    for (var i = 0; i < list.length; i++) if (list[i].key === String(k)) return list[i].name;
    return k + "라인";
  }
  function allBuildingNos() { return FAC.buildings.map(function (b) { return b.no; }); }
  function allFloorNames() { return FAC.boards.lobby.floors.slice(); }
  function allLineKeys() { return lineList().map(function (l) { return l.key; }); }
  /* "전체" | 배열 — 전체를 누르면 전체, 처음 하나를 누르면 그것만, 이어서 누르면 더하기/빼기 */
  function togglePick(cur, allVals, v) {
    if (String(v) === "all") return "all";
    var arr = (cur === "all") ? [] : cur.slice();
    var i = arr.indexOf(v);
    if (i >= 0) arr.splice(i, 1); else arr.push(v);
    if (!arr.length) return "all";
    if (arr.length === allVals.length && allVals.every(function (x) { return arr.indexOf(x) >= 0; })) return "all";
    return arr;
  }
  /* 선택 상태 → 저장용 대상(target) */
  function specTarget(spec) {
    var t = { board: spec.type === "elevator" ? "elevator" : "lobby", slot: pad2(spec.slot), order: 1 };
    t.buildings = spec.buildings === "all" ? "all" : spec.buildings.map(Number).sort(function (a, b) { return a - b; });
    if (spec.lines && spec.lines !== "all") t.cores = spec.lines.map(String);
    if (t.board === "lobby") t.floors = (spec.floors === "all" || !spec.floors || !spec.floors.length) ? allFloorNames() : spec.floors.slice();
    else t.elevators = (spec.elevators === "all" || !spec.elevators || !spec.elevators.length) ? "all" : spec.elevators.map(String);
    return t;
  }
  /* 선택 상태 → 사람이 읽는 위치 문구 */
  function specPlaceText(spec) {
    var b = spec.buildings === "all" ? "전체 " + FAC.buildings.length + "개동" : buildingListText(spec.buildings.map(Number));
    var l = (!spec.lines || spec.lines === "all") ? "전체 라인" : spec.lines.map(lineLabel).join("·");
    if (spec.type === "elevator") {
      var e = (!spec.elevators || spec.elevators === "all") ? "전체 호기" : spec.elevators.map(function (k) { return k + "호기"; }).join("·");
      return b + " · " + l + " · E/V " + e + " " + pad2(spec.slot) + "번";
    }
    var f = (!spec.floors || spec.floors === "all" || spec.floors.length === allFloorNames().length) ? "전체 층" : spec.floors.join("·");
    return b + " · " + l + " · 게시판 " + f + " " + pad2(spec.slot) + "번";
  }
  /* 게시물의 대상이 이 위치에 걸리는지 (이동 원본 찾기) */
  function specHitsTarget(spec, t) {
    if ((t.board || "lobby") !== spec.type) return false;
    if (pad2(t.slot) !== pad2(spec.slot)) return false;
    var nb = buildingsOfTarget(t);
    if (spec.buildings !== "all" && !spec.buildings.some(function (no) { return nb.indexOf(Number(no)) >= 0; })) return false;
    if (spec.lines && spec.lines !== "all") {
      var tc = (t.cores && t.cores !== "all") ? t.cores.map(String) : null;
      if (tc && !tc.some(function (k) { return spec.lines.indexOf(k) >= 0; })) return false;
    }
    if (spec.type === "lobby") {
      if (spec.floors && spec.floors !== "all" && spec.floors.length < allFloorNames().length) {
        var tf = (t.floors && t.floors.length) ? t.floors : allFloorNames();
        if (!spec.floors.some(function (f) { return tf.indexOf(f) >= 0; })) return false;
      }
    } else if (spec.elevators && spec.elevators !== "all" && spec.elevators.length < allElevKeys().length) {
      var te = (t.elevators && t.elevators !== "all") ? t.elevators.map(String) : allElevKeys();
      if (!spec.elevators.some(function (k) { return te.indexOf(String(k)) >= 0; })) return false;
    }
    return true;
  }
  function sameSpec(a, b) {
    return a.type === b.type && pad2(a.slot) === pad2(b.slot) &&
      JSON.stringify(a.buildings) === JSON.stringify(b.buildings) &&
      JSON.stringify(a.lines) === JSON.stringify(b.lines) &&
      JSON.stringify(a.floors || null) === JSON.stringify(b.floors || null) &&
      JSON.stringify(a.elevators || null) === JSON.stringify(b.elevators || null);
  }
  function targetKinds(n) {
    var lobby = false, elev = false;
    targetsOf(n).forEach(function (t) { if ((t.board || "lobby") === "elevator") elev = true; else lobby = true; });
    return lobby && elev ? "게시판·E/V" : elev ? "E/V" : "게시판";
  }
  function targetsPlaceText(n) {
    return targetsOf(n).map(function (t) {
      var b = (t.buildings === "all" || !t.buildings) ? "전체동" : buildingListText(t.buildings);
      var where;
      if (t.board === "elevator") {
        where = (t.elevators && t.elevators !== "all") ? "E/V " + t.elevators.join("·") + "호기" : "E/V 전체";
      } else {
        var fl = (t.floors && t.floors.length) ? t.floors : allFloorNames();
        where = fl.length === allFloorNames().length ? "전체층" : fl.join("·");
      }
      var line = (t.cores && t.cores !== "all") ? " " + t.cores.map(lineLabel).join("·") : "";
      return b + line + " " + where + " " + pad2(t.slot) + "번" + orderText(t.order);
    }).join(" / ");
  }

  /* ---------- [생성] 탭 ---------- */
  var NF = null;
  function nfReset() {
    if (typeof ocrSeq === "number") ocrSeq++;   // 이전 사진의 OCR 결과가 새 폼에 들어오지 않게
    NF = {
      photo: null, ocrImg: "", title: "",
      ocrState: "idle", ocrTitle: "", ocrApplied: false, ocrStage: "", ocrPct: 0,
      scope: "all", buildings: [],
      lines: "all",
      lobbyOn: true, floors: "all", lobbySlot: "01",
      evOn: false, elevators: "all", evSlot: "01",
      deadline: "", noDeadline: false,
      picked: {}
    };
    return NF;
  }
  function nfEnsure() { if (!NF) nfReset(); return NF; }

  /* 업로드한 사진 미리보기 — 누르면 원본 크기로 확대(라이트박스) */
  function nfPhotoPrevHtml() {
    nfEnsure();
    if (!NF.photo) return '<div class="photo-prev" id="nfPhotoPrev">사진<br>없음</div>';
    return '<button class="photo-prev z" id="nfPhotoPrev" data-act="zoom" data-src="' + esc(NF.photo) +
      '" data-cap="게시물 사진 미리보기"><img src="' + esc(NF.photo) + '" alt="게시물 사진 미리보기">' +
      '<span class="z-tag">확대</span></button>';
  }
  function nfPhotoHtml() {
    nfEnsure();
    return '<div class="nf-shot">' +
      nfPhotoPrevHtml() +
      '<div class="photo-ctl">' +
      '<input type="file" accept="image/*" id="nfPhoto" style="display:none">' +
      '<input type="file" accept="image/*" capture="environment" id="nfCam" style="display:none">' +
      '<div class="f-row"><button class="btn line" data-act="nf-photo">사진 선택</button>' +
      '<button class="btn line" data-act="nf-cam">카메라</button></div>' +
      '<button class="mini-btn" data-act="nf-photo-clear">사진 지우기</button>' +
      '<div class="f-hint" id="nfPhotoInfo">' + (NF.photo ? "첫 장만 저장합니다 · 사진을 누르면 크게 보기" : "촬영하거나 앨범에서 · 자동 축소(900px) · 올리면 제목을 자동으로 읽습니다") + "</div>" +
      "</div></div>";
  }
  function nfPlaceHtml() {
    nfEnsure();
    var h = "";
    /* 동 */
    h += '<div class="nf-row"><div class="nf-lab">동</div><div class="nf-chips">' +
      '<button class="f-chip' + (NF.scope === "all" ? " on" : "") + '" data-act="nf-bld" data-v="all">전체 ' + FAC.buildings.length + "동</button>" +
      FAC.buildings.map(function (b) {
        var on = NF.scope === "pick" && NF.buildings.indexOf(b.no) >= 0;
        return '<button class="f-chip' + (on ? " on" : "") + '" data-act="nf-bld" data-v="' + b.no + '">' + b.no + "</button>";
      }).join("") + "</div></div>";
    /* 라인 */
    h += '<div class="nf-row"><div class="nf-lab">라인</div><div class="nf-chips">' +
      '<button class="f-chip' + (NF.lines === "all" ? " on" : "") + '" data-act="nf-line" data-v="all">전체</button>' +
      lineList().map(function (l) {
        var on = NF.lines !== "all" && NF.lines.indexOf(l.key) >= 0;
        return '<button class="f-chip' + (on ? " on" : "") + '" data-act="nf-line" data-v="' + esc(l.key) + '">' + esc(l.name) + "</button>";
      }).join("") + "</div></div>";
    /* 게시판 */
    h += '<div class="nf-row' + (NF.lobbyOn ? " on" : " off") + '"><div class="nf-lab">게시판</div><div class="nf-body">' +
      '<div class="nf-line"><button class="f-chip sm' + (NF.lobbyOn ? " on" : "") + '" data-act="nf-lobby-on">' + (NF.lobbyOn ? "게시 ✓" : "넣기") + "</button>" +
      (NF.lobbyOn ? '<div class="nf-chips">' +
        '<button class="f-chip' + (NF.floors === "all" ? " on" : "") + '" data-act="nf-floor" data-v="all">전체</button>' +
        allFloorNames().map(function (f) {
          var on = NF.floors !== "all" && NF.floors.indexOf(f) >= 0;
          return '<button class="f-chip' + (on ? " on" : "") + '" data-act="nf-floor" data-v="' + esc(f) + '">' + esc(f) + "</button>";
        }).join("") + "</div>" : "") + "</div>" +
      (NF.lobbyOn ? '<div class="nf-numrow"><span class="nf-numlab">번호</span><div class="f-grid nf-num">' + slotChipsHtml("nf-lslot", NF.lobbySlot, 12) + "</div></div>" : "") +
      "</div></div>";
    /* E/V */
    h += '<div class="nf-row' + (NF.evOn ? " on" : " off") + '"><div class="nf-lab">E/V</div><div class="nf-body">' +
      '<div class="nf-line"><button class="f-chip sm' + (NF.evOn ? " on" : "") + '" data-act="nf-ev-on">' + (NF.evOn ? "게시 ✓" : "넣기") + "</button>" +
      (NF.evOn ? '<div class="nf-chips">' +
        '<button class="f-chip' + (NF.elevators === "all" ? " on" : "") + '" data-act="nf-elev" data-v="all">전체</button>' +
        allElevKeys().map(function (k) {
          var on = NF.elevators !== "all" && NF.elevators.indexOf(String(k)) >= 0;
          return '<button class="f-chip' + (on ? " on" : "") + '" data-act="nf-elev" data-v="' + esc(k) + '">' + esc(k) + "호기</button>";
        }).join("") + "</div>" : "") + "</div>" +
      (NF.evOn ? '<div class="nf-numrow"><span class="nf-numlab">번호</span><div class="f-grid nf-num">' + slotChipsHtml("nf-eslot", NF.evSlot, 6) + "</div></div>" : "") +
      "</div></div>";
    return h;
  }
  function slotChipsHtml(act, val, max) {
    var out = "";
    for (var i = 1; i <= max; i++) {
      var s = pad2(i);
      out += '<button class="f-chip' + (pad2(val) === s ? " on" : "") + '" data-act="' + act + '" data-v="' + s + '">' + s + "</button>";
    }
    return out;
  }
  /* 화면 전체를 다시 그리지 않고 폼/목록만 갱신 — 칩을 눌러도 스크롤·입력한 제목이 유지된다.
     2026-11-28: 20261127a 개편에서 이 두 함수가 빠져, 칩·선택을 누를 때마다
     ReferenceError 로 멈춰 화면이 전혀 반응하지 않았다(저장이 안 되는 것처럼 보임). */
  function refreshCreateList() {
    var l = document.getElementById("nfList");
    if (!l) { render(); return; }
    l.innerHTML = createListHtml(SESSION.role === "admin");
  }
  function refreshCreate() {
    var b = document.getElementById("nfBody");
    if (!b) { render(); return; }
    b.innerHTML = nfFormHtml();
  }
  /* 저장이 막힌 이유를 폼 안(저장 버튼 위)에 남긴다 — 화면 아래 토스트만으로는
     키보드·안내 배너에 가려 못 보고 "저장이 안 된다"고 느끼기 쉽다 */
  function nfShowError(msg, targetId) {
    var box = document.getElementById("nfErr");
    if (document.querySelectorAll) {
      document.querySelectorAll(".nf-err-field").forEach(function (el) { el.classList.remove("nf-err-field"); });
    }
    if (!box) { if (msg) toast(msg); return; }
    if (!msg) {
      box.textContent = "";
      box.classList.remove("on");
      return;
    }
    box.textContent = "⚠ " + msg;
    box.classList.add("on");
    var t = targetId ? document.getElementById(targetId) : null;
    var row = (t && t.closest) ? t.closest(".nf-row") : null;
    var card = (t && t.closest) ? t.closest(".nf") : null;
    if (row) row.classList.add("nf-err-field");
    else if (card) card.classList.add("nf-err-field");
    var near = row || card || box;
    try { near.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
    toast(msg);
  }
  function nfFormHtml() {
    nfEnsure();
    var h = "";
    h += '<div class="nf"><div class="nf-h"><h3>① 게시물 사진</h3><span class="nf-tag">여러 page면 첫 page만</span></div>' + nfPhotoHtml() +
      '<div class="fld" style="margin:11px 0 0"><label>게시물 제목 <span class="req">*</span></label>' +
      '<input class="f-in" id="nfTitle" value="' + esc(NF.title) + '" placeholder="예: 승강기 정기 점검 안내">' +
      nfNoteHtml() + '</div></div>';
    h += '<div class="nf" id="nfPlace"><div class="nf-h"><h3>② 게시장소</h3><span class="nf-tag">동 · 라인 · 게시판 / E/V</span></div>' + nfPlaceHtml() + "</div>";
    h += '<div class="nf"><div class="nf-h"><h3>③ 생성일자 · 게시 기한</h3></div>' +
      '<div class="nf-row"><div class="nf-lab">생성일자</div><div class="nf-body"><span class="nf-fixed">' + esc(dotDate(TODAY)) +
      " (" + esc(weekday(TODAY)) + ")</span><span class=\"f-hint\" style=\"display:block\">사진을 올린 날로 자동 기록됩니다</span></div></div>" +
      '<div class="nf-row" id="nfDeadlineRow"><div class="nf-lab">게시 기한 <span class="req">*</span></div><div class="nf-body"><div class="f-row">' +
      '<input type="date" class="f-in" id="nfDeadline" value="' + esc(NF.deadline) + '"' + (NF.noDeadline ? " disabled" : "") + ">" +
      '<button class="btn line" data-act="nf-nodeadline" style="flex:0 0 auto">' + (NF.noDeadline ? "기한 없음 ✓" : "기한 없음") + "</button>" +
      "</div><div class=\"f-hint\">달력에서 기한을 고르거나, 상시 게시면 <b>기한 없음</b>을 누르세요. (둘 중 하나는 꼭 필요합니다)</div>" +
      "</div></div></div>";
    h += '<div class="nf-err" id="nfErr" role="alert"></div>';
    h += '<div class="nf-save"><button class="btn solid wide" data-act="nf-save">저장</button></div>';
    return h;
  }
  /* 목록 정렬 — 제거 필요 → 게시 중 → 게시 대기 순, 같으면 기한 순 */
  function activeSorted() {
    var live = NOTICES.filter(function (n) { return !isArchived(n); });
    live.sort(function (a, b) {
      var fa = flowOf(a), fb = flowOf(b);
      var rank = { removing: 0, attaching: 1, pending: 2, posted: 3 };
      if (rank[fa] !== rank[fb]) return rank[fa] - rank[fb];
      return sortByDeadline(a, b);
    });
    return live;
  }
  function createListHtml(isA) {
    nfEnsure();
    var list = activeSorted();
    var h = '<div class="sec-h"><h3>게시물 목록</h3><span class="count">' + list.length + "건</span>";
    if (isA) {
      h += '<span class="spacer"></span><button class="mini-btn" data-act="nf-pick-all">전체 선택</button>' +
        '<button class="mini-btn danger" data-act="nf-delete">선택 삭제</button>';
    }
    h += "</div>";
    if (!list.length) return h + '<div class="empty-box">등록된 게시물이 없습니다.</div>';
    h += '<div class="statcard" style="padding:2px"><div class="tscroll"><table class="ctable"><thead><tr>' +
      (isA ? '<th class="ck">선택</th>' : "") +
      "<th>구분</th><th>게시물</th><th>생성일자</th><th>게시장소</th><th>게시 기한</th></tr></thead><tbody>";
    list.forEach(function (n) {
      var gen = n.postedAt || ymdOfTs(n.createdAt) || "";
      var dl = (n.permanent || !n.deadline) ? "기한 없음" : dotDate(n.deadline);
      var on = !!(isA && NF.picked[n.id]);
      h += '<tr class="' + (on ? "sel" : "") + '">' +
        (isA ? '<td class="ck"><button class="ckbox' + (on ? " on" : "") + '" data-act="nf-pick" data-id="' + esc(n.id) + '" aria-label="선택">' + (on ? "✓" : "") + "</button></td>" : "") +
        '<td class="ct">' + esc(targetKinds(n)) + "</td>" +
        '<td class="cn"><button class="clink" data-act="open-notice" data-id="' + esc(n.id) + '">' + esc(n.title) + "</button></td>" +
        '<td class="cd">' + esc(dotDate(gen)) + "</td>" +
        '<td class="cp">' + esc(targetsPlaceText(n)) + "</td>" +
        '<td class="cd">' + esc(dl) + "</td></tr>";
    });
    h += "</tbody></table></div></div>";
    h += '<p class="note">줄의 <b>게시물 이름</b>을 누르면 관리자 화면에서 내용을 확인·수정·이동할 수 있습니다. ' +
      "<b>선택 삭제</b>는 고른 게시물을 완전히 지웁니다(보관함 기록도 사라짐).</p>";
    return h;
  }
  function newTabHtml(isA) {
    var h = "";
    if (!isA) {
      h += lockCardHtml("게시물 등록은 관리자 인증이 필요합니다",
        "새 게시물 등록·수정·삭제·기한 변경은 관리자(" + esc(((CFG && CFG.admins) || []).join("·")) + ")가 암호로 인증한 뒤 사용합니다.<br>일반 화면(경비원·조회)은 <b>조회 전용</b>이고, 구역별 게시·제거 체크도 관리자 인증 후에 쓸 수 있습니다.");
      return h + createListHtml(false);
    }
    h += '<div class="warnbox">사진을 올리고 <b>동·라인·게시판/E/V·번호</b>와 <b>게시 기한</b>을 고른 뒤 저장하면 <b>게시 대기</b>로 등록됩니다. ' +
      "같은 자리에 이미 있는 게시물은 한 칸씩 뒤로 밀립니다. 배포·제거에서 게시 체크를 해야 도면에 나타납니다.</div>";
    h += '<div id="nfBody">' + nfFormHtml() + "</div>";
    h += '<div id="nfList">' + createListHtml(true) + "</div>";
    return h;
  }
  /* 작성 상태 → 저장할 대상(target) 목록 */
  function nfBuildTargets(st) {
    var s = st || NF;
    var base = { buildings: s.scope === "all" ? "all" : s.buildings.slice(), lines: s.lines };
    var out = [];
    if (s.lobbyOn) out.push(specTarget(Object.assign({}, base, { type: "lobby", floors: s.floors, slot: s.lobbySlot })));
    if (s.evOn) out.push(specTarget(Object.assign({}, base, { type: "elevator", elevators: s.elevators, slot: s.evSlot })));
    return out;
  }
  function saveNewNotice() {
    nfEnsure();
    nfShowError("");
    var titleEl = document.getElementById("nfTitle");
    NF.title = titleEl ? titleEl.value : NF.title;
    var title = (NF.title || "").trim();
    if (!title) { nfShowError("게시물 제목을 입력하세요", "nfTitle"); return; }
    if (!NF.lobbyOn && !NF.evOn) { nfShowError("게시할 곳(게시판 또는 E/V)을 하나 이상 고르세요", "nfPlace"); return; }
    if (NF.scope !== "all" && !NF.buildings.length) { nfShowError("게시할 동을 하나 이상 고르세요", "nfPlace"); return; }
    if (NF.lines !== "all" && !NF.lines.length) { nfShowError("게시할 라인을 하나 이상 고르세요", "nfPlace"); return; }
    if (!NF.noDeadline) {
      var dlEl = document.getElementById("nfDeadline");
      if (dlEl) NF.deadline = dlEl.value || NF.deadline;
      if (!NF.deadline) { nfShowError("게시 기한을 고르거나 '기한 없음'을 선택하세요", "nfDeadline"); return; }
    }
    var targets = nfBuildTargets(NF);
    var id = newId();
    var payload = {
      id: id, title: title, category: "안내문", memo: "",
      postedAt: TODAY, deadline: NF.noDeadline ? null : NF.deadline, permanent: !!NF.noDeadline,
      targets: targets, photo: NF.photo || null, updatedAt: nowTs(),
      status: "pending_attach", createdAt: nowTs(), createdBy: SESSION.admin || "관리자",
      attach: null, detach: null, archivedAt: null, isTest: false
    };
    var placeTxt = targetsPlaceText({ targets: targets });
    var push = pushOrdersForNew(targets, id);
    var updates = push.updates;
    updates[DB_ROOT + "/notices/" + id] = payload;
    var btn = document.querySelector('[data-act="nf-save"]');
    if (btn) { btn.disabled = true; btn.textContent = "저장 중…"; }
    fbUpdate(updates).then(function (ok) {
      if (!ok) { if (btn) { btn.disabled = false; btn.textContent = "다시 저장"; } return; }
      writeLog({
        noticeId: id, type: "create", by: SESSION.admin || "관리자", at: nowTs(), title: title,
        place: placeTxt, pushed: push.pushed.length
      });
      var picked = NF.picked;
      nfReset();
      NF.picked = picked;
      refreshCreate();          // 저장한 폼을 바로 비운다(같은 내용으로 또 저장하는 실수 방지)
      refreshCreateList();
      toast("등록했습니다 · " + placeTxt + (push.pushed.length ? " (기존 " + push.pushed.length + "건 뒤로 밀림)" : ""));
    });
  }
  function deleteSelected() {
    nfEnsure();
    var ids = Object.keys(NF.picked).filter(function (k) { return NF.picked[k] && getNotice(k); });
    if (!ids.length) { toast("삭제할 게시물을 선택하세요"); return; }
    var names = ids.map(function (id) { return getNotice(id).title; });
    if (!confirm("선택한 " + ids.length + "건을 완전히 삭제할까요?\n· " + names.slice(0, 5).join("\n· ") +
      (names.length > 5 ? "\n· 외 " + (names.length - 5) + "건" : "") + "\n\n보관함 기록도 사라집니다.")) return;
    var updates = {}, removed = [];
    ids.forEach(function (id) {
      var n = getNotice(id);
      updates[DB_ROOT + "/notices/" + id] = null;
      targetsOf(n).forEach(function (t) { removed.push(t); });
    });
    var comp = compactOrders(removed, ids);
    Object.keys(comp.updates).forEach(function (k) { updates[k] = comp.updates[k]; });
    requireAdmin(function () {
      fbUpdate(updates).then(function (ok) {
        if (!ok) return;
        writeLog({ type: "delete", count: ids.length, by: SESSION.admin || "관리자", at: nowTs(), ids: ids, titles: names });
        NF.picked = {};
        toast(ids.length + "건을 삭제했습니다");
      });
    });
  }

  /* ---------- [이동] 탭 (2026-11-27 전면 개편) ----------
     흐름: ① 이동대상(현재 게시된 게시물) → ② 이동전 게시장소(자동 기록) → ③ 이동후 게시장소(칸 선택)
           → 정합성 확인(이동전 개수 = 이동후 개수) → [이동실행] 확인 팝업 → 이동목록(대기) 등록
           → [배포·제거] 탭에서 [이동 확정]을 눌러야 실제 게시 위치가 바뀐다.
     이동 등록만으로는 도면·게시 위치가 바뀌지 않는다. */
  var MVSEL = null;        // 이번에 옮길 대상 선택 상태
  var MVPICK = {};         // 이동목록에서 취소할 항목 체크
  var MOVES = [];          // 이동 대기 목록 (board/moves · status=pending)

  function mvSelReset() {
    MVSEL = { noticeId: "", srcIdx: 0, board: "lobby", floors: "all", elevators: "all", slot: "" };
    return MVSEL;
  }
  function mvSelEnsure() { if (!MVSEL) mvSelReset(); return MVSEL; }
  /* 현재 게시된(게시 완료·기한 전) 게시물 — 이동대상 후보 */
  function postedForMove() {
    return NOTICES.filter(function (n) { return !isArchived(n) && flowOf(n) === "posted"; })
      .sort(function (a, b) {
        var da = a.deadline || "9999-12-31", db = b.deadline || "9999-12-31";
        if (da !== db) return da < db ? -1 : 1;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });
  }
  function selectedMoveNotice() { return (MVSEL && MVSEL.noticeId) ? getNotice(MVSEL.noticeId) : null; }
  function selectedSrcTarget() {
    var n = selectedMoveNotice();
    if (!n) return null;
    return targetsOf(n)[MVSEL.srcIdx] || null;
  }
  /* 두 게시장소가 같은 자리인지 (순번은 보지 않는다) */
  function mvSamePlace(a, b) {
    if (!a || !b) return false;
    if ((a.board || "lobby") !== (b.board || "lobby")) return false;
    if (pad2(a.slot) !== pad2(b.slot)) return false;
    var na = buildingsOfTarget(a), nb = buildingsOfTarget(b);
    if (na.length !== nb.length || !na.every(function (no) { return nb.indexOf(no) >= 0; })) return false;
    if ((a.board || "lobby") === "lobby") {
      var fa = lobbyFloorsOf(a), fb = lobbyFloorsOf(b);
      if (fa.length !== fb.length || !fa.every(function (f) { return fb.indexOf(f) >= 0; })) return false;
    } else {
      var ea = elevKeysOf(a), eb = elevKeysOf(b);
      if (ea.length !== eb.length || !ea.every(function (k) { return eb.indexOf(k) >= 0; })) return false;
    }
    return true;
  }
  /* 이동후 대상 — 이동전 대상의 동·라인 범위는 그대로, 게시판 종류·층/호기·번호만 바꾼다 */
  function mvDestTarget() {
    var src = selectedSrcTarget();
    if (!src) return null;
    var sel = mvSelEnsure();
    var t = {
      board: sel.board,
      slot: pad2(sel.slot || "01"),
      order: 1,
      buildings: (src.buildings === "all" || !src.buildings) ? "all" : src.buildings.slice()
    };
    if (src.cores) t.cores = (src.cores === "all") ? "all" : src.cores.slice();
    if (sel.board === "lobby") {
      t.floors = (sel.floors === "all" || !sel.floors || !sel.floors.length) ? allFloorNames() : sel.floors.slice();
    } else {
      t.elevators = (sel.elevators === "all" || !sel.elevators || !sel.elevators.length) ? "all" : sel.elevators.slice();
    }
    return t;
  }
  /* 정합성 — 이동전 개수와 이동후 개수가 같아야 실행할 수 있다 */
  function mvCheck() {
    mvSelEnsure();
    var n = selectedMoveNotice();
    if (!n) return { ok: false, srcCount: 0, dstCount: 0, msg: "이동대상을 먼저 고르세요." };
    var src = selectedSrcTarget();
    if (!src) return { ok: false, srcCount: 0, dstCount: 0, msg: "이동전 게시장소를 확인할 수 없습니다 · 게시물을 다시 고르세요." };
    var srcCount = 1;
    var dstCount = MVSEL.slot ? 1 : 0;
    if (!dstCount) {
      return { ok: false, srcCount: srcCount, dstCount: 0, msg: "이동전 " + srcCount + "곳 · 이동후 0곳 — 개수가 달라 실행할 수 없습니다." };
    }
    var dest = mvDestTarget();
    if (mvSamePlace(src, dest)) {
      return { ok: false, srcCount: srcCount, dstCount: dstCount, msg: "이동전과 이동후가 같은 자리입니다 · 다른 번호나 층을 고르세요." };
    }
    /* 같은 게시물의 다른 게시장소가 이미 그 자리에 있으면 겹치므로 막는다 */
    var dupHere = targetsOf(n).some(function (t, i) { return i !== MVSEL.srcIdx && mvSamePlace(t, dest); });
    if (dupHere) {
      return { ok: false, srcCount: srcCount, dstCount: dstCount, msg: "이 게시물이 이미 그 자리에 게시되어 있습니다 · 다른 번호를 고르세요." };
    }
    return { ok: true, srcCount: srcCount, dstCount: dstCount, dest: dest, msg: "이동전 " + srcCount + "곳 · 이동후 " + dstCount + "곳 — 일치" };
  }

  /* ---------- 이동 대기 목록 (board/moves) ---------- */
  function setMoves(val) {
    MOVES = [];
    if (val && typeof val === "object") {
      Object.keys(val).forEach(function (k) {
        var m = val[k];
        if (!m || typeof m !== "object") return;
        if (m.status && m.status !== "pending") return;
        if (!m.noticeId || !m.src || !m.dst) return;
        m.id = m.id || k;
        MOVES.push(m);
      });
    }
    MOVES.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    var keep = {};
    MOVES.forEach(function (m) { if (MVPICK[m.id]) keep[m.id] = true; });
    MVPICK = keep;
  }
  function pendingById(id) {
    for (var i = 0; i < MOVES.length; i++) if (MOVES[i].id === id) return MOVES[i];
    return null;
  }
  function mvBox() { return "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function mvEntryFromSel() {
    var chk = mvCheck();
    if (!chk.ok) return null;
    var n = selectedMoveNotice(), src = selectedSrcTarget();
    if (!n || !src) return null;
    return {
      id: mvBox(), at: nowTs(), date: TODAY,
      by: SESSION.role === "admin" ? (SESSION.admin || "관리자") : (SESSION.name || ""),
      noticeId: n.id, title: n.title,
      src: dup(src), dst: dup(chk.dest),
      fromText: targetText(src), toText: targetText(chk.dest),
      status: "pending"
    };
  }
  /* [이동실행] 확정 — 실제 이동이 아니라 이동목록(이동 대기)에 등록만 한다 */
  function registerPendingMove() {
    var e = mvEntryFromSel();
    if (!e) { toast(mvCheck().msg); return; }
    requireAdmin(function () {
      var updates = {};
      updates[DB_ROOT + "/moves/" + e.id] = e;
      fbUpdate(updates).then(function (ok) {
        if (!ok) return;
        closeSheet();
        mvSelReset();
        toast("이동목록에 등록했습니다 · 배포·제거에서 확정하면 실제로 이동합니다");
        render();
      });
    });
  }
  function cancelPendingMoves(ids) {
    ids = (ids || []).filter(function (id) { return pendingById(id); });
    if (!ids.length) { toast("취소할 이동을 선택하세요"); return; }
    requireAdmin(function () {
      var updates = {};
      ids.forEach(function (id) { updates[DB_ROOT + "/moves/" + id] = null; });
      fbUpdate(updates).then(function (ok) {
        if (!ok) return;
        ids.forEach(function (id) { delete MVPICK[id]; });
        toast(ids.length + "건의 이동 등록을 취소했습니다");
        render();
      });
    });
  }
  /* 이동 확정 — 이동목록의 이동전 → 이동후를 실제 게시 위치에 반영한다 */
  function pendingMoveUpdates(mv) {
    var n = getNotice(mv.noticeId);
    if (!n || isArchived(n)) return { error: "게시물을 찾을 수 없습니다" };
    var arr = targetsOf(n).slice();
    var idx = -1;
    for (var i = 0; i < arr.length; i++) {
      if (mvSamePlace(arr[i], mv.src)) { idx = i; break; }
    }
    if (idx < 0) return { error: "이미 게시 위치가 바뀌었습니다" };
    var dest = dup(mv.dst);
    var destCount = 0;
    NOTICES.forEach(function (x) {
      if (x.id === mv.noticeId || isArchived(x)) return;
      targetsOf(x).forEach(function (t) { if (targetOverlaps(dest, t)) destCount++; });
    });
    dest.order = destCount + 1;
    arr[idx] = dest;
    var updates = {};
    updates[DB_ROOT + "/notices/" + mv.noticeId + "/targets"] = arr;
    updates[DB_ROOT + "/notices/" + mv.noticeId + "/updatedAt"] = nowTs();
    updates[DB_ROOT + "/moves/" + mv.id] = null;      // 확정한 이동은 대기 목록에서 빠진다
    var comp = compactOrders([mv.src], [mv.noticeId]);
    Object.keys(comp.updates).forEach(function (k) { updates[k] = comp.updates[k]; });
    return { updates: updates, dest: dest, from: mv.src };
  }
  function applyPendingMove(id) {
    var mv = pendingById(id);
    if (!mv) return;
    requireAdmin(function () {
      var res = pendingMoveUpdates(mv);
      if (res.error) { toast(res.error + " — 취소하고 다시 등록하세요"); return; }
      var updates = res.updates;
      fbUpdate(updates).then(function (ok) {
        if (!ok) return;
        writeLog({
          noticeId: mv.noticeId, type: "move", by: SESSION.admin || "관리자", team: "관리",
          at: nowTs(), date: TODAY, title: mv.title,
          from: mv.fromText, to: targetText(res.dest), count: 1, via: "deploy"
        });
        toast("이동 확정 · " + mv.title + " → " + targetText(res.dest));
      });
    });
  }

  /* ---------- [이동] 화면 ---------- */
  function mvNoticeRowHtml(n) {
    var on = MVSEL.noticeId === n.id;
    return '<button class="mvpick' + (on ? " on" : "") + '" data-act="mv-target" data-id="' + esc(n.id) + '">' +
      '<span class="mvpick-main"><span class="mvpick-t">' + esc(n.title) + "</span>" +
      '<span class="mvpick-s">' + esc(targetsShort(n)) + " · " + (n.permanent ? "상시" : "기한 " + dotDate(n.deadline)) + "</span></span>" +
      statusPill(n) + '<span class="mvpick-ck" aria-hidden="true">' + (on ? "✓" : "") + "</span></button>";
  }
  function mvFloorChipsHtml() {
    mvSelEnsure();
    var out = "";
    if (MVSEL.board === "elevator") {
      out += '<button class="f-chip' + (MVSEL.elevators === "all" ? " on" : "") + '" data-act="mv-dest-elev" data-v="all">전체 호기</button>';
      allElevKeys().forEach(function (k) {
        var on = MVSEL.elevators !== "all" && MVSEL.elevators.indexOf(String(k)) >= 0;
        out += '<button class="f-chip' + (on ? " on" : "") + '" data-act="mv-dest-elev" data-v="' + esc(k) + '">' + esc(k) + "호기</button>";
      });
      return out;
    }
    out += '<button class="f-chip' + (MVSEL.floors === "all" ? " on" : "") + '" data-act="mv-dest-floor" data-v="all">전체층</button>';
    allFloorNames().forEach(function (f) {
      var on = MVSEL.floors !== "all" && MVSEL.floors.indexOf(f) >= 0;
      out += '<button class="f-chip' + (on ? " on" : "") + '" data-act="mv-dest-floor" data-v="' + esc(f) + '">' + esc(f) + "</button>";
    });
    return out;
  }
  function mvSlotGridHtml() {
    mvSelEnsure();
    var max = MVSEL.board === "elevator" ? 6 : 12, out = "";
    for (var i = 1; i <= max; i++) {
      var s = pad2(i);
      out += '<button class="mvslot' + (MVSEL.slot === s ? " on" : "") + '" data-act="mv-dest-slot" data-v="' + s + '">' + s + "</button>";
    }
    return out;
  }
  function mvDestPanelHtml() {
    mvSelEnsure();
    var h = '<div class="nf-row"><div class="nf-lab">게시판</div><div class="nf-chips">' +
      '<button class="f-chip' + (MVSEL.board === "lobby" ? " on" : "") + '" data-act="mv-dest-board" data-v="lobby">공동현관 홀</button>' +
      '<button class="f-chip' + (MVSEL.board === "elevator" ? " on" : "") + '" data-act="mv-dest-board" data-v="elevator">엘리베이터</button>' +
      "</div></div>";
    h += '<div class="nf-row"><div class="nf-lab">' + (MVSEL.board === "elevator" ? "호기" : "층") + '</div><div class="nf-chips">' + mvFloorChipsHtml() + "</div></div>";
    h += '<div class="nf-row"><div class="nf-lab">번호</div><div class="f-grid mvslots">' + mvSlotGridHtml() + "</div></div>";
    var chk = mvCheck();
    h += '<div class="mvchk ' + (chk.ok ? "ok" : "no") + '">' + esc(chk.msg) + "</div>";
    h += '<button class="btn solid wide mvrun" data-act="mv-run"' + (chk.ok ? "" : " disabled") + ">이동실행</button>";
    return h;
  }
  function moveTabHtml(isA) {
    mvSelEnsure();
    var h = "";
    if (!isA) {
      h += lockCardHtml("게시물 이동은 관리자 인증이 필요합니다",
        "게시판 위치·번호를 바꾸면 현장 게시판 전체에 영향을 주므로 관리자만 등록할 수 있습니다. 아래 이동목록은 조회용입니다.");
    }
    var posted = postedForMove();
    var n = selectedMoveNotice(), src = selectedSrcTarget();
    /* ① 이동대상 */
    h += '<div class="mvbox"><div class="mvbox-h"><span class="mvno">1</span>이동대상</div>' +
      '<div class="mvbox-s">현재 게시된 게시물 중에서 옮길 것을 하나 고르세요 · ' + posted.length + "건</div>";
    if (!posted.length) {
      h += '<div class="empty-box">현재 게시된 게시물이 없습니다.<br>배포·제거에서 게시 체크가 끝난 게시물만 이동할 수 있습니다.</div>';
    } else {
      h += '<div class="mvpicklist" id="mvPickList">' + posted.map(mvNoticeRowHtml).join("") + "</div>";
    }
    h += "</div>";
    /* ② 이동전 게시장소 */
    h += '<div class="mvbox"><div class="mvbox-h"><span class="mvno">2</span>이동전 게시장소</div>';
    if (!n || !src) {
      h += '<div class="mvbox-none">이동대상을 고르면 그 게시물의 현재 게시장소가 자동으로 기록됩니다.</div>';
    } else {
      if (targetsOf(n).length > 1) {
        h += '<div class="mvbox-s">이 게시물은 게시장소가 ' + targetsOf(n).length + "곳입니다 · 옮길 곳을 고르세요.</div>" +
          '<div class="f-chips mvsrcchips">' + targetsOf(n).map(function (t, i) {
            return '<button class="f-chip' + (MVSEL.srcIdx === i ? " on" : "") + '" data-act="mv-src" data-i="' + i + '">' + (i + 1) + "번째</button>";
          }).join("") + "</div>" +
          '<div class="mvfromlist">' + targetsOf(n).map(function (t, i) {
            return '<div class="mvfromrow' + (MVSEL.srcIdx === i ? " on" : "") + '"><span class="mvfromno">' + (i + 1) + "</span><span>" + esc(targetText(t)) + "</span></div>";
          }).join("") + "</div>";
      } else {
        h += '<div class="mvfrom" id="mvFrom">' + esc(targetText(src)) + "</div>";
      }
      h += '<div class="mvbox-s" style="margin-top:7px;margin-bottom:0">' + esc(n.title) + "</div>";
    }
    h += "</div>";
    /* ③ 이동후 게시장소 */
    h += '<div class="mvbox"><div class="mvbox-h"><span class="mvno">3</span>이동후 게시장소</div>' +
      '<div id="mvDest">' + mvDestPanelHtml() + "</div></div>";
    h += '<div id="mvPendingBox">' + pendingListHtml(isA) + "</div>";
    return h;
  }
  function pendingListHtml(isA) {
    var list = MOVES;
    var picked = list.filter(function (m) { return !!MVPICK[m.id]; });
    var h = '<div class="sec-h"><h3>이동목록</h3><span class="count">' + list.length + "건" +
      (picked.length ? " · 선택 " + picked.length + "건" : "") + "</span>";
    if (isA && list.length) {
      h += '<span class="spacer"></span>' +
        '<button class="mini-btn" data-act="mv-pick-all">' + (picked.length === list.length ? "전체 해제" : "전체 선택") + "</button>";
    }
    h += "</div>";
    if (!list.length) {
      h += '<div class="empty-box">이동 대기 중인 목록이 없습니다.<br>[이동실행]을 하면 이곳에 등록되고, <b>배포·제거</b>에서 확정해야 실제로 이동합니다.</div>';
      return h;
    }
    h += '<div class="statcard" style="padding:2px"><div class="tscroll"><table class="ctable mtable"><thead><tr>' +
      '<th class="ck">선택</th><th>변경일</th><th>이동대상</th><th>이동전 게시장소</th><th>이동후 게시장소</th>' +
      "</tr></thead><tbody>";
    list.forEach(function (m) {
      var on = !!MVPICK[m.id];
      h += '<tr class="' + (on ? "sel" : "") + '">' +
        '<td class="ck"><button class="ckbox' + (on ? " on" : "") + '" data-act="mv-pick" data-id="' + esc(m.id) + '" aria-label="선택">' + (on ? "✓" : "") + "</button></td>" +
        '<td class="cd">' + esc(dotDate(m.date || ymdOfTs(m.at) || "")) + "</td>" +
        '<td class="cn">' + esc(m.title) + "</td>" +
        '<td class="cp">' + esc(m.fromText || "") + "</td>" +
        '<td class="cp">' + esc(m.toText || "") + "</td></tr>";
    });
    h += "</tbody></table></div></div>";
    h += '<p class="note">등록만으로는 게시 위치가 바뀌지 않습니다. <b>배포·제거</b> 탭의 <b>이동 대기</b>에서 [이동 확정]을 눌러야 도면·게시 위치가 바뀝니다.</p>';
    if (isA) {
      h += '<div style="display:flex;gap:7px;margin:8px 0 12px">' +
        '<button class="btn danger" data-act="mv-pending-cancel-picked" style="flex:1">선택 후 이동 취소</button></div>';
    }
    return h;
  }
  /* 이동 실행 확인 팝업 (다시 한번 확인 바랍니다 · 대상 / 이동전 / 이동후) */
  function mvConfirmHtml() {
    var n = selectedMoveNotice(), src = selectedSrcTarget();
    var chk = mvCheck();
    var dest = chk.dest || null;
    var h = '<div class="cfm">' +
      '<div class="cfm-t">다시 한번 확인 바랍니다</div>' +
      '<table class="cfm-tb">' +
      "<tr><th>대상</th><td>" + esc(n ? n.title : "-") + "</td></tr>" +
      "<tr><th>이동전</th><td>" + esc(src ? targetText(src) : "-") + "</td></tr>" +
      "<tr><th>이동후</th><td>" + esc(dest ? targetText(dest) : "-") + "</td></tr>" +
      "</table>" +
      '<div class="cfm-n">이동은 곧바로 반영되지 않습니다. <b>이동목록</b>에 등록되고, <b>배포·제거</b>에서 [이동 확정]을 눌러야 실제 게시 위치가 바뀝니다.</div>' +
      '<div class="form-actions"><button class="btn line" data-act="close-sheet" style="flex:1">취소</button>' +
      '<button class="btn solid" data-act="mv-confirm" style="flex:1.3">이동실행</button></div></div>';
    return h;
  }
  function openMoveConfirm() {
    var chk = mvCheck();
    if (!chk.ok) { toast(chk.msg); return; }
    openSheet({ title: "게시물 이동", sub: "이동목록에 등록합니다", html: mvConfirmHtml() });
  }
  function refreshPendingLists() {
    var mv = document.getElementById("mvPendingBox");
    if (mv) mv.innerHTML = pendingListHtml(SESSION.role === "admin");
    var dp = document.getElementById("depPending");
    if (dp) dp.innerHTML = pendingSectionHtml();
    else if (LOADED && VIEW.name === "deploy") render();
  }

  /* ---------- [배포·제거] 이동 대기 확정 ---------- */
  function pendingSectionHtml() {
    if (!MOVES.length) return "";
    var h = '<div class="sec-h"><h3>이동 대기</h3><span class="count">' + MOVES.length + "건</span>" +
      '<span class="spacer"></span><span class="mvhint">이동 탭에서 등록 · 확정해야 반영</span></div>' +
      '<div class="mvpendlist">';
    MOVES.forEach(function (m) {
      h += '<div class="mvpend">' +
        '<div class="mvpend-h"><span class="mvpend-t">' + esc(m.title) + "</span>" +
        '<span class="mvpend-when">' + esc(tsText(m.at)) + (m.by ? " · " + esc(m.by) : "") + "</span></div>" +
        '<div class="mvpend-body"><span class="mvpend-from">' + esc(m.fromText || "") + "</span>" +
        '<span class="mvpend-ar">→</span><span class="mvpend-to">' + esc(m.toText || "") + "</span></div>" +
        '<div class="mvpend-acts">' +
        (isAdmin()
          ? '<button class="mini-btn" data-act="mv-pending-cancel" data-id="' + esc(m.id) + '">취소</button>' +
            '<button class="mini-btn primary" data-act="mv-pending-apply" data-id="' + esc(m.id) + '">이동 확정</button>'
          : '<span class="mvhint">이동 확정·제거 취소는 관리자 인증 후 가능</span>') +
        "</div></div>";
    });
    return h + "</div>";
  }

  /* ---------- 게시 중 전체보기 (배포·제거 탭) ---------- */
  function postedAllList() {
    return NOTICES.filter(function (n) { return !isArchived(n) && allAttached(n) && !needsRemove(n); })
      .sort(function (a, b) {
        if (!!a.permanent !== !!b.permanent) return a.permanent ? 1 : -1;
        return sortByDeadline(a, b);
      });
  }
  function deployAllHtml() {
    var list = postedAllList();
    var h = '<div class="dall-h">게시 중 게시물 <b>' + list.length + "</b>건</div>" +
      '<p class="f-hint" style="margin:0 2px 9px">게시판·E/V에 지금 걸려 있는 게시물 전체입니다. 줄을 누르면 상세로 들어갑니다.</p>';
    if (!list.length) return h + '<div class="empty-box">게시 중인 게시물이 없습니다.</div>';
    h += '<div class="dall-list">';
    list.forEach(function (n) {
      h += '<button class="dall-row" data-act="open-notice" data-id="' + esc(n.id) + '">' +
        '<span class="dall-main"><span class="dall-t">' + esc(n.title) + "</span>" +
        '<span class="dall-s">' + esc(targetsShort(n)) + " · " + (n.permanent ? "상시" : "기한 " + dotDate(n.deadline)) + "</span></span>" +
        statusPill(n) + '<span class="dall-ar" aria-hidden="true">›</span></button>';
    });
    return h + "</div>";
  }
  function openDeployAll() {
    openSheet({ title: "게시 중 전체 보기", sub: "게시 중 (제거 예정) 전체 List", html: deployAllHtml() });
  }

  /* 이동 저장 맵 — 같은 자리면 1..N 재배열, 다른 자리면 새 자리에 순번 삽입 + 원래 자리 순번 압축
     (게시물 상세의 단건 이동·겹침 순번 검증에서 함께 쓴다) */
  function buildMoveUpdates(id, n, oldTargets, newTarget) {
    var olds = oldTargets || [];
    if (olds.length === 1 && sameTarget(olds[0], newTarget)) return { updates: {}, changed: false, needsAttach: false };
    var updates = {};
    var sameArea = olds.some(function (o) { return targetOverlaps(o, newTarget); });
    var dest = [];
    NOTICES.forEach(function (x) {
      if (x.id === id || isArchived(x)) return;
      targetsOf(x).forEach(function (tt, i) {
        if (!targetOverlaps(newTarget, tt)) return;
        dest.push({ id: x.id, idx: i, order: orderNum(tt.order), createdAt: x.createdAt || 0 });
      });
    });
    dest.sort(function (a, b) { return a.order - b.order || b.createdAt - a.createdAt; });
    var want = orderNum(newTarget.order);
    var selfTarget = Object.assign({}, newTarget, { order: want });
    if (sameArea) {
      var self = { id: id, self: true, order: orderNum(olds[0].order), createdAt: n.createdAt || 0 };
      var list = dest.slice();
      var at = Math.min(Math.max(1, want), list.length + 1);
      list.splice(at - 1, 0, self);
      list.forEach(function (d, i) {
        var to = i + 1;
        if (d.self) { selfTarget.order = to; updates[DB_ROOT + "/notices/" + id + "/targets"] = [selfTarget]; }
        else if (orderNum(d.order) !== to) updates[DB_ROOT + "/notices/" + d.id + "/targets/" + d.idx + "/order"] = to;
      });
    } else {
      var at2 = Math.min(Math.max(1, want), dest.length + 1);
      dest.forEach(function (d, i) {
        if (i + 1 >= at2) updates[DB_ROOT + "/notices/" + d.id + "/targets/" + d.idx + "/order"] = orderNum(d.order) + 1;
      });
      selfTarget.order = at2;
      updates[DB_ROOT + "/notices/" + id + "/targets"] = [selfTarget];
      var comp = compactOrders(olds, [id]);
      Object.keys(comp.updates).forEach(function (k) { if (!(k in updates)) updates[k] = comp.updates[k]; });
    }
    updates[DB_ROOT + "/notices/" + id + "/updatedAt"] = nowTs();
    var newZones = [];
    buildingsOfTarget(newTarget).forEach(function (no) {
      var z = zoneOfBuilding(no);
      if (z && newZones.indexOf(z) < 0) newZones.push(z);
    });
    var att = attachedZones(n);
    var needsAttach = newZones.some(function (z) { return att.indexOf(z) < 0; });
    return { updates: updates, changed: true, needsAttach: needsAttach };
  }

  /* ---------- 시스템 권한 관리 ---------- */
  function whoText() {
    if (SESSION.role === "admin") return "관리자 " + (SESSION.admin || "");
    if (SESSION.role === "guard" && SESSION.name) return SESSION.team + "조 " + zoneShort(SESSION.zone) + " " + SESSION.name;
    return "조회 중 (권한 없음)";
  }
  function renderAdmin() {
    var isAdmin = SESSION.role === "admin";
    var h = '<div class="sec-title"><h2>시스템 권한 관리</h2><span class="hint">관리자 · 경비원 · 조회</span></div>';
    h += '<div class="lockcard" style="text-align:left">' +
      '<div style="font-size:.7rem;font-weight:800;color:var(--muted)">현재 접속</div>' +
      '<div style="font-size:1rem;font-weight:800;margin-top:4px">' + esc(whoText()) + "</div>" +
      '<div class="lk-s" style="text-align:left">' +
      (isAdmin ? "관리자 권한 · 등록·수정·삭제·이동·권한 설정과 구역별 게시·제거 체크를 쓸 수 있습니다."
        : SESSION.role === "guard" ? "경비원 권한 · 조회 전용입니다. 게시·제거 체크·등록·이동은 관리자 인증 후 사용합니다."
          : "조회 전용 화면입니다. 게시·제거 체크·관리는 관리자 인증 후 사용할 수 있습니다.") + "</div>" +
      '<div style="display:flex;gap:7px;margin-top:11px;flex-wrap:wrap">' +
      '<button class="btn soft" data-act="who" style="flex:1 1 46%">내 조·구역 선택</button>' +
      (isAdmin
        ? '<button class="btn line" data-act="admin-logout" style="flex:1 1 46%">관리자 해제</button>'
        : '<button class="btn solid" data-act="admin-login" style="flex:1 1 46%">관리자 인증</button>') +
      "</div></div>";

    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 8px"><h3>권한 구조</h3></div>' +
      '<table class="itable">' +
      '<tr><th>관리자</th><td>구역별 게시·제거 체크(외부업체 포함), 게시물 등록·수정·삭제·이동, 기한 변경, 담당자·암호 설정, 데이터 관리<br><span style="color:var(--muted);font-weight:600">관리자 암호 인증 · ' + esc((CFG.admins || []).join(" · ")) + "</span></td></tr>" +
      '<tr><th>경비원</th><td>조회 전용 (읽기만)<br><span style="color:var(--muted);font-weight:600">구역별 게시·제거 체크는 관리자 인증 후 · A·B조 × 정문/후문A/후문B 담당자 이름으로 기록</span></td></tr>' +
      '<tr><th>조회</th><td>누구나 읽기 가능 (체크·기록·수정 불가)</td></tr>' +
      "</table></div>";

    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 8px"><h3>조·구역 담당자</h3>' +
      '<span class="spacer"></span>' +
      (isAdmin ? '<button class="mini-btn" data-act="settings">설정</button>' : "") + "</div>" +
      '<table class="itable">' +
      FAC.zones.map(function (z) {
        return "<tr><th>" + esc(z.name) + "</th><td>" + z.buildings.length + "개동<br><span style='color:var(--muted);font-weight:600'>A조 " +
          esc(guardName("A", z.id) || "미지정") + " · B조 " + esc(guardName("B", z.id) || "미지정") + "</span></td></tr>";
      }).join("") +
      "</table>" +
      (isAdmin ? "" : '<div class="f-hint" style="margin-top:8px">담당자·암호 변경은 관리자 인증 후 가능합니다.</div>') + "</div>";

    if (isAdmin) {
      h += '<div class="statcard"><div class="sec-h" style="margin:0 0 8px"><h3>데이터 관리</h3></div>' +
        '<button class="btn line wide" data-act="export-json" style="margin-bottom:7px">전체 데이터 내보내기 (JSON 복사)</button>' +
        '<button class="btn line wide" data-act="go" data-go="#/history" style="margin-bottom:7px">게시물 이력 및 통계 열기</button>' +
        '<button class="btn danger wide" data-act="del-test">테스트 데이터 일괄 삭제</button>' +
        '<div class="f-hint" style="margin-top:7px">Database: grandfirst-board-default-rtdb (asia-southeast1) · Spark 무료 요금제</div></div>';
    }
    return h;
  }

  /* =========================================================
     5. 게시물 제거 대상 일일 알림 (매일 07:00 · Firebase board/daily_alerts)
     [알림]     년월일 | 내용 | 제거건수 | 담당(A조/B조) 표 — 최신순/역순 — 행을 누르면 아래에 상세
     [선택조회] from 년월 ~ to 년월 + 담당(전체/A조/B조) + [조회] → 같은 표 → 행을 누르면 상세
     데이터는 매일 07:00 쌓이는 board/daily_alerts(날짜 키) 를 그대로 읽는다.
     ========================================================= */
  function ymdUTC(d) { return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate()); }
  function addDays(s, n) { var d = new Date(toUTC(s)); d.setUTCDate(d.getUTCDate() + n); return ymdUTC(d); }

  /* 화면 상태 (탭 · 정렬 · 조회 기간 · 담당 · 펼친 날짜 · 고른 주)
     2026-12-02 개편 — 탭이 셋으로 늘었다: list(일일알림) · weekly(주간알림) · query(선택조회)
     · rangeSet — 사용자가 기간을 직접 고른 적이 있는지. false 면 기록이 있는 첫달~끝달을 따른다. */
  var AZ = { tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "", week: "", month: "", rangeSet: false };

  function alertItems(a) {
    if (!a || !a.items) return [];
    if (Array.isArray(a.items)) return a.items.filter(Boolean);
    return Object.keys(a.items).map(function (k) { return a.items[k]; }).filter(Boolean);
  }
  function setAlerts(val) {
    ALERTS = [];
    if (val && typeof val === "object") {
      Object.keys(val).forEach(function (k) {
        var a = val[k];
        if (!a || typeof a !== "object") return;
        a.date = a.date || k;
        ALERTS.push(a);
      });
    }
    ALERTS.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  }
  function shiftLabel(a) {
    var s = (a && a.shift) || "";
    return s && s.indexOf("조") < 0 ? s + "조" : s;
  }
  function alertTeamKey(a) {
    var s = shiftLabel(a);
    return s === "A조" ? "A" : s === "B조" ? "B" : "";
  }
  function alertYm(a) { return a && a.date ? String(a.date).slice(0, 7) : ""; }
  function alertCount(a) { return alertItems(a).length; }
  /* 내용 칸 — 그날 제거 대상 게시물 이름(최대 2건 + 외 N건), 없으면 기록 문구 */
  function alertContent(a) {
    var items = alertItems(a);
    if (!items.length) return (a && a.summary) || "제거 대상 없음";
    var names = items.map(function (it) { return it.title || it.name || "제거 대상"; });
    if (names.length <= 2) return names.join(" · ");
    return names.slice(0, 2).join(" · ") + " 외 " + (names.length - 2) + "건";
  }
  /* 최신순(desc) / 역순(asc) 정렬 */
  function alertSortRows(list) {
    var out = (list || []).slice();
    out.sort(function (a, b) {
      var d = a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
      return AZ.sort === "asc" ? d : -d;
    });
    return out;
  }
  function alertMonthBounds() {
    var lo = "", hi = "";
    ALERTS.forEach(function (a) {
      var ym = alertYm(a);
      if (!ym) return;
      if (!lo || ym < lo) lo = ym;
      if (!hi || ym > hi) hi = ym;
    });
    return { lo: lo, hi: hi };
  }
  /* 조회 기간 기본값 = 기록이 있는 첫 년월 ~ 마지막 년월
     2026-12-02 — 앱을 열자마자 알림 화면을 그리면 기록을 읽기 전이라 기간이 이번 달로 굳어
     지난달 기록이 아예 사라져 보였다(‘전체 1일’). 사용자가 기간을 고르기 전에는
     기록이 들어오는 대로 기간도 같이 넓힌다. */
  function alertEnsureRange() {
    var b = alertMonthBounds();
    var now = (TODAY || todayStr()).slice(0, 7);
    if (!AZ.rangeSet) {
      AZ.from = b.lo || now;
      AZ.to = b.hi || now;
    }
    if (!AZ.from) AZ.from = now;
    if (!AZ.to) AZ.to = now;
    if (AZ.to < AZ.from) AZ.to = AZ.from;
  }
  function alertHit(a) {
    var ym = alertYm(a);
    if (AZ.from && ym < AZ.from) return false;
    if (AZ.to && ym > AZ.to) return false;
    if (AZ.shift !== "all" && alertTeamKey(a) !== AZ.shift) return false;
    return true;
  }
  function alertFiltered() {
    alertEnsureRange();
    return alertSortRows(ALERTS.filter(alertHit));
  }
  function alertCountText(days) {
    var n = 0;
    (days || []).forEach(function (a) { n += alertCount(a); });
    return "<b>" + (days || []).length + "일</b> · <b>" + n + "건</b>";
  }
  function alertItemHtml(a, it, i) {
    var title = it.title || it.name || "제거 대상";
    var loc = it.location || it.loc || it.place || "";
    var msg = it.message || it.desc || it.text || "";
    var img = it.cardImage || it.image || it.img || "";
    img = img ? esc(img) : "";
    var fname = img ? img.split("/").pop() : "";
    var h = '<div class="aitem">' +
      '<div class="aitem-h"><span class="aitem-no">' + (i + 1) + "</span>" +
      '<span class="aitem-title">' + esc(title) + "</span></div>";
    if (loc) h += '<div class="aitem-loc">위치 · ' + esc(loc) + "</div>";
    if (img) {
      h += '<button class="acard" data-act="zoom" data-src="' + img + '" data-dl="' + esc(fname) + '" data-cap="' +
        esc(a.date + " " + (shiftLabel(a) ? shiftLabel(a) + " " : "") + title) + '">' +
        '<img src="' + img + '" alt="' + esc(title) + '">' +
        '<span class="acard-tag">눌러서 크게 보기</span></button>';
    }
    if (msg) h += '<div class="aitem-msg">' + esc(msg) + "</div>";
    /* 실제로 게시·제거한 사람 — 같은 게시물이 아직 DB에 있으면 구역별 기록을 붙인다 (2026-11-29) */
    var nid = it.noticeId || it.id || "";
    var wn = nid ? getNotice(nid) : null;
    var wl = wn ? noticeWorkersHtml(wn) : "";
    if (wl) h += '<div class="aitem-w">' + wl + "</div>";
    h += "</div>";        /* 2026-11-27 — 안내 문구 복사 · 카드 저장 버튼 삭제 */
    return h;
  }
  /* 게시물의 실제 작업자 요약 — 「게시 정문 김기춘 대행 · 제거 후문B 김기춘 대행」 */
  function noticeWorkersHtml(n) {
    var zs = applicableZones(n);
    var parts = [];
    [["attach", "게시"], ["detach", "제거"]].forEach(function (kd) {
      var list = [];
      zs.forEach(function (z) {
        var r = zoneCheck(n, kd[0], z);
        if (!r) return;
        list.push(zoneShort(z) + " " + (workerLabel(r) || "담당"));
      });
      if (list.length) parts.push(kd[1] + " " + list.join(" · "));
    });
    return parts.length ? "작업자 · " + parts.join(" / ") : "";
  }
  /* 표 — 년월일 | 내용 | 제거건수 | 담당 | (바로가기 화살표) */
  function alertTableHead() {
    return "<thead><tr>" +
      "<th>년월일</th><th>내용</th><th class=\"ac\">제거건수</th><th class=\"ac\">담당</th><th class=\"ac ago\"><span class=\"sr\">보기</span></th>" +
      "</tr></thead>";
  }
  function alertTableHtml(rows) {
    var none = "";
    if (!rows || !rows.length) {
      none = ALERTS.length
        ? "조건에 맞는 알림이 없습니다.<br>조회 기간을 넓히거나 담당을 <b>전체</b>로 바꿔 보세요."
        : "아직 07시 알림 기록이 없습니다.<br>매일 07:00 제거 알림이 날짜별로 이곳에 쌓입니다.";
    }
    /* 날짜 줄이 없는 첫 화면은 예전 그대로 안내 상자만 */
    if (none) return '<div class="empty-box">' + none + "</div>";
    var cur = VIEW.date || "";
    var h = '<div class="statcard" style="padding:2px 2px 4px"><div class="tscroll">' +
      '<table class="ptable atable">' + alertTableHead() + "<tbody>";
    (rows || []).forEach(function (a) {
      var n = alertCount(a);
      var on = cur === a.date ? " sel" : "";
      h += '<tr class="atr' + on + '" data-act="alert-open" data-date="' + esc(a.date) + '" tabindex="0" role="link" aria-label="' +
        esc(dotDate(a.date) + " (" + (a.weekday || weekday(a.date)) + ") 일일 알림 상세 보기") + '">' +
        '<th scope="row">' + esc(dotDate(a.date)) + ' <small>(' + esc(a.weekday || weekday(a.date)) + ")</small></th>" +
        '<td class="al">' + esc(alertContent(a)) + "</td>" +
        '<td class="ac' + (n ? "" : " z") + '">' + (n ? n + "건" : "-") + "</td>" +
        '<td class="ac">' + esc(shiftLabel(a) || "-") + "</td>" +
        '<td class="ac ago" aria-hidden="true">›</td></tr>';
    });
    if (none) h += '<tr class="atr-none"><td colspan="5">' + none + "</td></tr>";
    return h + "</tbody></table></div></div>";
  }
  function alertByDate(date) {
    var a = null;
    ALERTS.forEach(function (x) { if (x.date === date) a = x; });
    return a;
  }
  /* 상세 본문 — 카드 이미지 · 안내 문구 · 내려받기 (머리글 없이) */
  function alertDetailBodyHtml(a) {
    var items = alertItems(a);
    var h = "";
    if (!items.length) {
      /* 제거 대상이 없는 날은 요약 한 줄만 — 같은 말을 두 번 쓰지 않는다 (2026-11-27) */
      return '<div class="adetail-none">' +
        esc(a.summary || "이 날은 제거 대상 게시물이 없었습니다.") +
        (a.memo ? '<br><span style="font-size:.72rem;font-weight:600">' + esc(a.memo) + "</span>" : "") + "</div>";
    }
    if (a.summary) h += '<div class="aday-sum">' + esc(a.summary) + "</div>";
    if (a.memo) h += '<div class="aday-sum">' + esc(a.memo) + "</div>";
    h += '<div>' + items.map(function (it, i) { return alertItemHtml(a, it, i); }).join("") + "</div>";
    return h;
  }
  /* 상세 — 기존 카드 이미지 · 안내 문구 · 내려받기 그대로 */
  function alertDetailHtml(date) {
    var a = alertByDate(date);
    if (!a) return "";
    var items = alertItems(a);
    return '<div class="adetail" id="alertDetail">' +
      '<div class="adetail-h"><div class="adetail-t">' + calIcon(a.date) + esc(korDate(a.date)) +
      " (" + esc(a.weekday || weekday(a.date)) + ")" +
      (shiftLabel(a) ? ' <span class="pill soon">' + esc(shiftLabel(a)) + "</span>" : "") +
      ' <span class="pill ' + (items.length ? "overdue" : "removed") + '">제거 대상 ' + items.length + "건</span></div>" +
      "</div>" + alertDetailBodyHtml(a) + "</div>";
  }
  /* 그날 제거 목록 복사 문구 — 게시물별 안내 문구 + 게시판 바로가기 링크 */
  function alertDayCopyText(date) {
    var a = alertByDate(date);
    if (!a) return "";
    var items = alertItems(a);
    var s = shiftLabel(a);
    var lines = [];
    lines.push("[제일풍경채 그랑퍼스트 1단지] " + korDate(a.date) + " (" + (a.weekday || weekday(a.date)) + ")" +
      (s ? " " + s : "") + " 제거 대상 " + items.length + "건");
    lines.push("");
    if (!items.length) lines.push("- 제거 대상 없음");
    items.forEach(function (it, i) {
      lines.push((i + 1) + ". " + (it.message || it.desc || it.text ||
        ((it.location ? it.location + " " : "") + "게시판 게시물 [" + (it.title || it.name || "") + "] 오늘 제거 바랍니다.")));
    });
    lines.push("");
    lines.push(boardLink());
    return lines.join("\n");
  }
  /* 날짜 숫자가 들어가는 커스텀 달력 아이콘 (2026-11-27 — 고정 📅 이모지 대체) */
  function calIcon(date) {
    return CAlicON(String(date || "").slice(8, 10));
  }
  function CAlicON(day) {
    return '<svg class="calico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<rect x="3" y="4.6" width="18" height="16.4" rx="3.4" fill="#fff" stroke="#123a63" stroke-width="1.6"/>' +
      '<path d="M4.1 6.1h15.8a1.1 1.1 0 0 1 1.1 1.1v1.3H3v-1.3a1.1 1.1 0 0 1 1.1-1.1z" fill="#123a63"/>' +
      '<path d="M7.8 2.9v3.2M16.2 2.9v3.2" stroke="#123a63" stroke-width="1.9" stroke-linecap="round"/>' +
      '<text class="calnum" x="12" y="18.1" text-anchor="middle">' + esc(day) + "</text></svg>";
  }
  /* 「주의할 내용」 제목 옆 아이콘 — 주의(경고) 표시 (고정 📅 이모지 대체) */
  function warnIcon() {
    return '<svg class="warnico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<path d="M12 3.1 21.3 19.2a1.15 1.15 0 0 1-1 1.75H3.7a1.15 1.15 0 0 1-1-1.75z" ' +
      'fill="#fff5e6" stroke="#b26a00" stroke-width="1.7" stroke-linejoin="round"/>' +
      '<path d="M12 8.9v4.7" stroke="#b26a00" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="12" cy="17.3" r="1.15" fill="#b26a00"/></svg>';
  }

  /* 그날의 주요 일정(events) — 배열·Firebase 객체·문자열 모두 받는다 */
  function alertEvents(a) {
    var src = a && a.events;
    if (!src) return [];
    var list = [];
    if (typeof src === "string") { if (src.trim()) list.push(src); }
    else if (Object.prototype.toString.call(src) === "[object Array]") list = src;
    else if (typeof src === "object") Object.keys(src).forEach(function (k) { list.push(src[k]); });
    var out = [];
    list.forEach(function (e) {
      if (e === null || e === undefined) return;
      if (typeof e === "string") { if (e.trim()) out.push({ title: e.trim(), time: "", detail: "" }); return; }
      if (typeof e !== "object") return;
      var time = e.time || e.when || "";
      if (!time && e.start) time = String(e.start) + (e.end ? "~" + e.end : "");
      var title = e.title || e.name || e.text || e.summary || "";
      var detail = e.detail || e.desc || e.message || e.memo || "";
      if (!title && !time && !detail) return;
      out.push({ title: title, time: time, detail: detail, noticeId: e.noticeId || e.id || "" });
    });
    return out;
  }
  /* 1) 게시물 주요 일정 섹션 — 오늘 일어날 일을 먼저 보여 준다 */
  function alertEventsHtml(a) {
    var evs = alertEvents(a);
    var isToday = !!(a && a.date === TODAY);
    var h = '<div class="asec aevsec">' +
      '<div class="asec-h"><span class="asec-t">' + warnIcon() + (isToday ? "오늘" : "그날") + ' 주의할 내용</span>' +
      '<span class="asec-s">(게시물 주요 일정)</span></div>';
    if (!evs.length) {
      return h + '<div class="asec-none">등록된 주요 일정 없음<br>' +
        '<span>07:00 알림이 게시물에서 확인한 주요 일정이 생기면 이곳에 표시됩니다.</span></div></div>';
    }
    h += '<div class="evlist">';
    evs.forEach(function (e) {
      h += '<div class="ev">' +
        (e.time ? '<div class="ev-time">' + esc(e.time) + "</div>" : "") +
        '<div class="ev-main">' +
        '<div class="ev-title">' + esc(e.title || "주요 일정") + "</div>" +
        (e.detail ? '<div class="ev-detail">' + esc(e.detail) + "</div>" : "") +
        "</div></div>";
    });
    return h + "</div></div>";
  }
  /* 별도 화면 — 일일 알림 날짜 상세 (목록을 가리고 이 화면만 보인다)
     ① 오늘 일어날 일(게시물 주요 일정) → ② 오늘 제거 대상 순서 */
  function alertDetailScreenHtml(date) {
    var a = alertByDate(date);
    var wd = (a && a.weekday) || weekday(date);
    /* 상단은 한 줄로 — 목록으로 / 날짜(달력 아이콘) / 닫기 (2026-11-27 사용자 요청) */
    var h = '<div class="aview-top" id="alertDetail">' +
      '<div class="aview-head">' +
      '<button class="alist acrumb-back" data-act="alert-list" aria-label="일일 알림 목록으로 돌아가기">‹ 목록</button>' +
      '<div class="aview-date">' + (a ? calIcon(a.date) : "") +
      '<span>' + esc(dotDate(date)) + " (" + esc(wd) + ")</span></div>" +
      '<button class="aview-x" data-act="alert-list" aria-label="닫기">닫기</button>' +
      "</div>";
    if (!a) {
      return h + "</div>" + '<div class="empty-box">이 날짜의 07시 알림 기록이 없습니다.<br>' +
        "목록으로 돌아가 다른 날짜를 눌러 주세요.</div>";
    }
    var items = alertItems(a);
    var s = shiftLabel(a);
    var isToday = a.date === TODAY;
    var meta = [];
    if (s) meta.push(esc(s));
    meta.push("제거 대상 " + items.length + "건");
    h += '<div class="aview-meta aview-metarow">' + meta.join(" · ") + "</div></div>";
    /* ① 오늘 주의할 내용 (게시물 주요 일정) */
    h += alertEventsHtml(a);
    /* ② 오늘 제거대상 게시물 */
    h += '<div class="asec aremsec">' +
      '<div class="asec-h"><span class="asec-t">🗑️ ' + (isToday ? "오늘" : "그날") + ' 제거대상 게시물</span>' +
      '<span class="asec-s">' + items.length + "건</span></div>" +
      '<div class="adetail aview">' + alertDetailBodyHtml(a) + "</div></div>";
    return h;
  }
  function alertQueryHtml() {
    alertEnsureRange();
    var h = '<div class="card filtercard">';
    h += '<div class="fld" style="margin-bottom:9px"><label>기간 (년월)</label><div class="f-daterow">' +
      '<input class="f-in" type="month" id="alertFromM" value="' + esc(AZ.from) + '" aria-label="시작 년월">' +
      '<span class="tilde">~</span>' +
      '<input class="f-in" type="month" id="alertToM" value="' + esc(AZ.to) + '" aria-label="끝 년월">' +
      "</div></div>";
    h += '<div class="fld" style="margin-bottom:10px"><label>담당</label><div class="f-chips" id="alertShift">' +
      [["all", "전체"], ["A", "A조"], ["B", "B조"]].map(function (o) {
        return '<button class="f-chip' + (AZ.shift === o[0] ? " on" : "") + '" data-act="alert-shift" data-v="' + o[0] + '">' + o[1] + "</button>";
      }).join("") + "</div></div>";
    h += '<div class="qrow"><button class="mini-btn" data-act="alert-range-reset">초기화</button>' +
      '<button class="btn solid qbtn" data-act="alert-query">조회</button></div>';
    return h + "</div>";
  }
  /* =========================================================
     5-1. 주간일정 알림 (Firebase board/weekly_schedule)
     · 한 주에 한 건 — 키는 그 주 월요일(YYYY-MM-DD). 주간 공지 일정을 그대로 옮겨 적는다.
     · 2026-11-29 — 알림 탭 위를 차지하던 큰 카드를 없애고 「일일 알림」 표의 맨 위 한 줄로 넣었다.
     · 2026-12-02 개편 (사용자 요청 · 스크린샷) — 표 머리에 섞여 있던 그 한 줄을 떼어
       「주간알림」 서브탭으로 옮겼다. 일일알림 탭에는 날짜별 제거 알림만 남는다.
       주간알림 탭에서는 고른 주(기본: 이번 주)의 카드에 1·2·3번 일정 제목·시간이 펼쳐지고,
       카드를 누르면 예전 그대로 상세 시트(날짜·시간·동별 대상까지)가 열린다.
     · 조회자도 바로 보고, 관리자는 DB에서 고쳐 올린다(화면은 읽기 전용).
     ========================================================= */

  function weeklyList(w) {
    var src = w && w.items;
    if (!src) return [];
    if (Object.prototype.toString.call(src) === "[object Array]") return src.filter(Boolean);
    if (typeof src === "object") {
      return Object.keys(src).map(function (k) { return src[k]; }).filter(Boolean);
    }
    return [];
  }
  function weeklyDays(it) {
    var src = it && it.days;
    if (!src) return [];
    var list = Object.prototype.toString.call(src) === "[object Array]" ? src :
      (typeof src === "object" ? Object.keys(src).map(function (k) { return src[k]; }) : []);
    var out = [];
    list.forEach(function (d) {
      if (d === null || d === undefined) return;
      if (typeof d === "string") { if (d.trim()) out.push({ date: "", label: d.trim(), target: "", badge: "" }); return; }
      if (typeof d !== "object") return;
      var date = /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") ? d.date : "";
      var label = d.label || (date ? mmdd(date) + " (" + weekday(date) + ")" : "");
      var target = d.target || d.text || d.desc || d.place || "";
      if (!label && !target) return;
      out.push({ date: date, label: label, target: target,
        badge: d.badge || (d.shift ? "근무일" : "") });
    });
    return out;
  }
  /* Firebase 응답을 주 단위 배열로 — 키·기간이 빠져 있으면 키(날짜)로 채운다 */
  function setWeekly(val) {
    WEEKLY = [];
    if (val && typeof val === "object") {
      Object.keys(val).forEach(function (k) {
        var w = val[k];
        if (!w || typeof w !== "object") return;
        if (!w.key) w.key = k;
        if (!w.start && /^\d{4}-\d{2}-\d{2}$/.test(k)) w.start = k;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(w.start || "")) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(w.end || "")) w.end = addDays(w.start, 6);
        WEEKLY.push(w);
      });
    }
    WEEKLY.sort(function (a, b) { return a.start < b.start ? 1 : a.start > b.start ? -1 : 0; });
  }
  /* 지금 보여 줄 한 주 — ① 이번 주가 있으면 이번 주 ② 없으면 다음 주 ③ 그것도 없으면 가장 최근 주 */
  function weeklyCurrent(date) {
    var t = date || TODAY || todayStr();
    var cur = null, next = null;
    WEEKLY.forEach(function (w) {
      if (w.start <= t && w.end >= t) { if (!cur || w.start > cur.start) cur = w; }
      else if (w.start > t) { if (!next || w.start < next.start) next = w; }
    });
    return cur || next || WEEKLY[0] || null;
  }
  /* 카드 머리의 주 표시 — 일요일에 받은 「이번 주(11/30~)」 일정을 그대로 부르도록,
     내일 시작하는 주도 「이번 주」로 적는다(기간이 바로 아래에 있어 햇갈리지 않는다) */
  function weeklyTag(w, t) {
    if (!w) return "";
    if (t < w.start) return diffDays(t, w.start) <= 1 ? "이번 주" : "다음 주";
    if (t > w.end) return "지난 주";
    return "이번 주";
  }
  function weeklyItemHtml(it, i, t) {
    var days = weeklyDays(it);
    var title = it.title || it.name || "일정";
    var time = it.time || it.when || "";
    if (!time && it.start) time = String(it.start) + (it.end ? " ~ " + it.end : "");
    var note = it.note || it.detail || it.desc || it.memo || "";
    var foot = it.footnote || it.etc || "";
    var h = '<div class="wk-item">' +
      '<div class="wk-item-h"><span class="wk-no">' + (i + 1) + "</span>" +
      '<span class="wk-title">' + esc(title) + "</span>" +
      (time ? '<span class="wk-time">' + esc(time) + "</span>" : "") + "</div>";
    if (note) h += '<div class="wk-note">' + esc(note) + "</div>";
    if (days.length) {
      h += '<div class="wk-days">';
      days.forEach(function (d) {
        var isToday = !!(d.date && d.date === t);
        h += '<div class="wk-day' + (isToday ? " today" : "") + (d.date && d.date < t ? " past" : "") + '">' +
          '<span class="wk-d">' + esc(d.label) +
          (isToday ? '<i class="wk-today">오늘</i>' : "") +
          (d.badge ? '<i class="wk-badge">' + esc(d.badge) + "</i>" : "") + "</span>" +
          '<span class="wk-tg">' + esc(d.target) + "</span></div>";
      });
      h += "</div>";
    }
    if (foot) h += '<div class="wk-foot">참고 · ' + esc(foot) + "</div>";
    return h + "</div>";
  }
  /* 날짜 숫자가 없는 달력 아이콘 (2026-11-29 사용자 요청 "아이콘 내부 17 숫자")
     안드로이드·안드로이드웹뷰의 이모지 📅 · 🗓️ 는 「JUL 17」처럼 날짜 숫자가 찍혀 나온다.
     폰의 글꼴에 상관없이 늘 같은 모양이 되도록 SVG 로 직접 그린다 — 숫자는 넣지 않고
     달력 칸 자리에 점 5개만 찍어 「달력」임을 알아보게 한다. */
  function wkCalIcon(cls) {
    return '<svg class="calico wkin' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" ' +
      'aria-hidden="true" focusable="false">' +
      '<rect x="3.2" y="4.7" width="17.6" height="15.9" rx="3.4" fill="#fff" ' +
      'stroke="#123a63" stroke-width="1.7"/>' +
      '<path d="M4.3 6.4h15.4c.68 0 1.1.46 1.1 1.1v1.2H3.2V7.5c0-.64.42-1.1 1.1-1.1z" fill="#123a63"/>' +
      '<path d="M7.9 2.9v3.1M16.1 2.9v3.1" stroke="#123a63" stroke-width="1.9" stroke-linecap="round"/>' +
      '<circle cx="8.5" cy="12.8" r="1" fill="#8aa3bd"/>' +
      '<circle cx="12" cy="12.8" r="1" fill="#8aa3bd"/>' +
      '<circle cx="15.5" cy="12.8" r="1" fill="#8aa3bd"/>' +
      '<circle cx="8.5" cy="16.6" r="1" fill="#8aa3bd"/>' +
      '<circle cx="12" cy="16.6" r="1" fill="#8aa3bd"/>' +
      "</svg>";
  }
  /* 목록 한 줄에 넣을 짧은 내용 — 「2026 소방시설 종합점검 외 2건」 */
  function weeklySummary(w) {
    var items = weeklyList(w);
    if (!items.length) return "이번 주에 등록된 일정이 없습니다";
    var first = items[0].title || items[0].name || "일정";
    return first + (items.length > 1 ? " 외 " + (items.length - 1) + "건" : "");
  }
  /* 「주간알림」 탭 — 카드 한 장에 고른 주 일정의 제목·시간을 펼치고, 누르면 상세 시트.
     주가 여러 개 쌓이면 카드 위 주 칩(.wkweek)으로 골라 본다(최신 주부터). */
  function weeklyRangeText(w) { return mmdd(w.start) + "~" + mmdd(w.end); }
  function weeklyKeyOf(w) { return w ? (w.key || w.start || "") : ""; }
  function weeklyByKey(k) {
    if (!k) return null;
    for (var i = 0; i < WEEKLY.length; i++) {
      if (weeklyKeyOf(WEEKLY[i]) === k) return WEEKLY[i];
    }
    return null;
  }
  /* 지금 이 탭에서 보여 줄 한 주 — 칩으로 고른 주 → 없으면 이번 주 */
  function weeklyPick() { return weeklyByKey(AZ.week) || weeklyCurrent(); }
  function weeklyChipsHtml(w) {
    if (WEEKLY.length < 2) return "";       /* 한 주뿐이면 칩이 필요 없다 */
    var t = TODAY || todayStr();
    var k = weeklyKeyOf(w);
    return '<div class="wkweeks" role="tablist" aria-label="주 선택">' +
      WEEKLY.map(function (x) {
        var kk = weeklyKeyOf(x), on = kk === k;
        return '<button class="wkweek' + (on ? " on" : "") + '" data-act="wk-week" data-v="' + esc(kk) +
          '" role="tab" aria-selected="' + on + '">' + esc(weeklyRangeText(x)) +
          "<small>" + esc(weeklyTag(x, t)) + "</small></button>";
      }).join("") + "</div>";
  }
  function weeklyTabHtml() {
    var w = weeklyPick();
    if (!w) {
      return '<div class="empty-box">아직 올라온 주간일정이 없습니다.<br>' +
        "관리사무소가 이번 주 일정을 내려 주면 이곳에 표시됩니다.</div>";
    }
    var t = TODAY || todayStr();
    var items = weeklyList(w);
    var rng = weeklyRangeText(w);
    var h = weeklyChipsHtml(w);
    h += '<div class="wkcard" data-act="wk-open" data-wk="' + esc(weeklyKeyOf(w)) + '" tabindex="0" role="button" aria-label="' +
      esc("주간일정 " + rng + " " + weeklySummary(w) + " — 눌러서 자세히 보기") + '">' +
      '<div class="wkcard-h"><span class="wkrow-t">' + wkCalIcon() + "주간일정</span>" +
      '<span class="wkrow-tag">' + esc(weeklyTag(w, t)) + "</span>" +
      '<span class="wkcard-go" aria-hidden="true">›</span></div>' +
      '<div class="wkcard-r">' + esc(rng) + " · 일정 <b>" + items.length + "건</b></div>";
    if (!items.length) h += '<div class="wkcard-none">이번 주에 등록된 일정이 없습니다.</div>';
    else {
      h += '<div class="wkcard-ls">' + items.map(function (it, i) {
        var title = it.title || it.name || "일정";
        var time = it.time || it.when || "";
        if (!time && it.start) time = String(it.start) + (it.end ? " ~ " + it.end : "");
        return '<div class="wkcard-li"><span class="wk-no">' + (i + 1) + "</span>" +
          '<span class="wkcard-lt">' + esc(title) + "</span>" +
          (time ? '<span class="wkcard-lg">' + esc(time) + "</span>" : "") + "</div>";
      }).join("") + "</div>";
    }
    h += '<div class="wkcard-more">눌러서 날짜·시간·동별 대상까지 보기</div></div>';
    /* 2026-12-02 — 주간일정을 쓸 때 참고하도록, 이 주가 속한 달의 「1-2 연간 주요일정표」로 가는 줄.
       달을 걸친 주(11/30~12/06)는 한 주의 가운데(목요일)가 속한 달을 그 주의 달로 본다. */
    var wMidDay = addDays(w.start, 3);
    var wmKey = String(wMidDay || "").slice(0, 7);
    var wmm = +String(wMidDay || "").slice(5, 7);
    if (isMonthKey(wmKey) && wmm >= 1 && wmm <= 12) {
      var pc = annualMonthItems(wmm).length;
      h += '<div class="mo-link"><button class="mini-btn" data-act="mo-jump" data-v="' + esc(wmKey) + '">📋 ' +
        wmm + "월 연간 주요일정 " + (annualReady() ? pc + "건" : "기준표") + " — 월간알림에서 보기</button></div>";
    }
    return h;
  }
  /* 눌렀을 때 열리는 상세 시트 본문 — 1·2·3번 일정을 날짜·시간·동/장소까지 그대로 */
  function weeklySheetHtml(w) {
    w = w || weeklyPick();
    if (!w) return "";
    var t = TODAY || todayStr();
    var items = weeklyList(w);
    var h = '<div class="wksheet">';
    if (!items.length) h += '<div class="wk-none">이번 주에 등록된 일정이 없습니다.</div>';
    items.forEach(function (it, i) { h += weeklyItemHtml(it, i, t); });
    return h + "</div>";
  }
  function openWeeklySheet(w) {
    w = w || weeklyPick();
    if (!w) return;
    var t = TODAY || todayStr();
    var items = weeklyList(w);
    openSheet({
      titleHtml: wkCalIcon("wkin-sheet") + "주간일정 알림",
      sub: mmdd(w.start) + " (" + weekday(w.start) + ") ~ " +
        mmdd(w.end) + " (" + weekday(w.end) + ")" +
        (items.length ? " · 일정 " + items.length + "건" : "") + " · " + weeklyTag(w, t),
      html: weeklySheetHtml(w)
    });
  }

  /* =========================================================
     5-2. 월간일정 알림 (Firebase board/monthly_schedule)
     · 한 달에 한 건 — 키는 「YYYY-MM」. 주간일정(/weekly_schedule)과 같은 모양이다.
     · 2026-12-02 사용자 요청(2027년도 사업계획서 「1-2. 연간 주요일정표」 참조) —
       「월간알림」 탭에서 달 칩으로 달을 골라 보고, 카드를 누르면
       분류(관리·용역관리·자체점검·단지공지)·비고·세부내용이 크게 열린다.
       그 달 기록이 DB에 아직 없으면 내장 기준표(annual_plan.json)의 그 달 항목을
       「연간 주요일정표 기준」으로 대신 보여 준다.
     · 주간일정을 쓸 때 참고하도록 「주간알림」 탭 아래에 그 주가 속한 달의
       연간계획 건수와 「월간알림에서 보기」 줄을 둔다.
     ========================================================= */
  function monthlyList(m) {
    var src = m && m.items;
    if (!src) return [];
    if (Object.prototype.toString.call(src) === "[object Array]") return src.filter(Boolean);
    if (typeof src === "object") return Object.keys(src).map(function (k) { return src[k]; }).filter(Boolean);
    return [];
  }
  /* Firebase 응답을 달 단위 배열로 — 키·달이 빠져 있으면 키(YYYY-MM)로 채운다 */
  function setMonthly(val) {
    MONTHLY = [];
    if (val && typeof val === "object") {
      Object.keys(val).forEach(function (k) {
        var m = val[k];
        if (!m || typeof m !== "object") return;
        if (!m.key) m.key = k;
        if (!/^\d{4}-\d{2}$/.test(m.month || "") && /^\d{4}-\d{2}/.test(k)) m.month = k.slice(0, 7);
        if (!isMonthKey(m.month)) return;
        MONTHLY.push(m);
      });
    }
    MONTHLY.sort(function (a, b) {
      var x = monthKeyOf(a), y = monthKeyOf(b);
      return x < y ? 1 : x > y ? -1 : 0;
    });
  }
  /* 1-2 연간 주요일정표(annual_plan.json)를 기준표로 삼는다 */
  function setAnnual(val) {
    ANNUAL = (val && val.groups && val.groups.length) ? val : null;
    return ANNUAL;
  }
  function annualReady() { return !!(ANNUAL && ANNUAL.groups && ANNUAL.groups.length); }
  /* 그 달(1~12)의 연간계획 항목 — ■ 확정(fixed) · □ 예정(plan) */
  function annualMonthItems(mm) {
    var out = [];
    if (!annualReady()) return out;
    ANNUAL.groups.forEach(function (g) {
      (g.items || []).forEach(function (it) {
        var fixed = (it.fixed || []).indexOf(mm) >= 0;
        var plan = (it.plan || []).indexOf(mm) >= 0;
        if (!fixed && !plan) return;
        out.push({ id: it.id || it.title, title: it.title || "일정", group: g.name || "",
          mark: fixed ? "fixed" : "plan", note: it.note || "" });
      });
    });
    return out;
  }
  function monthKeyOf(m) { return m ? (m.month || m.key || "") : ""; }
  /* 달 키 검사 — 「2026-13」 같은 값은 달이 아니다 */
  function isMonthKey(k) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(k || ""); }
  function monthKeyNow(t) { return String(t || TODAY || todayStr()).slice(0, 7); }
  function monthShift(key, n) {
    if (!/^\d{4}-\d{2}$/.test(key || "")) return key || "";
    var y = +key.slice(0, 4), mo = +key.slice(5, 7) + n;
    y += Math.floor((mo - 1) / 12);
    mo = ((mo - 1) % 12 + 12) % 12 + 1;
    return y + "-" + pad2(mo);
  }
  function monthText(key) {
    if (!/^\d{4}-\d{2}$/.test(key || "")) return key || "";
    return +key.slice(0, 4) + "년 " + (+key.slice(5, 7)) + "월";
  }
  function monthlyByKey(k) {
    if (!k) return null;
    for (var i = 0; i < MONTHLY.length; i++) {
      if (monthKeyOf(MONTHLY[i]) === k) return MONTHLY[i];
    }
    return null;
  }
  /* 이번 달 → 없으면 다음 달 → 그것도 없으면 가장 최근 달 */
  function monthlyCurrent() {
    var now = monthKeyNow(), cur = null, next = null;
    MONTHLY.forEach(function (m) {
      var k = monthKeyOf(m);
      if (!k) return;
      if (k === now) cur = m;
      else if (k > now && (!next || k < monthKeyOf(next))) next = m;
    });
    return cur || next || MONTHLY[0] || null;
  }
  function monthlyKey() {
    if (isMonthKey(AZ.month)) return AZ.month;
    var c = monthlyCurrent();
    return c ? monthKeyOf(c) : monthKeyNow();
  }
  /* 달 이름표 — 이번 달 · 다음 달 · 지난 달 */
  function monthlyTagOf(key) {
    var now = monthKeyNow();
    if (!key) return "";
    if (key === now) return "이번 달";
    if (key === monthShift(now, 1)) return "다음 달";
    if (key === monthShift(now, -1)) return "지난 달";
    return "";
  }
  /* 달 칩에 세울 달 — DB에 올라온 달 + 이번 달 + 다음 달 */
  function monthlyChipKeys() {
    var now = monthKeyNow(), set = {};
    MONTHLY.forEach(function (m) { var k = monthKeyOf(m); if (k) set[k] = 1; });
    set[now] = 1;
    set[monthShift(now, 1)] = 1;
    return Object.keys(set).sort().reverse();
  }
  /* 이 탭에서 그릴 한 달 — 카드·시트가 함께 쓰는 묶음 */
  function monthlyView() {
    var key = monthlyKey();
    var rec = monthlyByKey(key);
    var mm = +(String(key).slice(5, 7) || 0);
    return { key: key, rec: rec, month: mm, fallback: !rec,
      items: rec ? monthlyList(rec) : [], plan: annualMonthItems(mm) };
  }
  function monthlySummary(m) {
    var items = monthlyList(m);
    if (!items.length) return "이 달에 등록된 일정이 없습니다";
    var first = items[0].title || items[0].name || "일정";
    return first + (items.length > 1 ? " 외 " + (items.length - 1) + "건" : "");
  }
  function monthlyChipsHtml(key) {
    var keys = monthlyChipKeys();
    if (keys.length < 2) return "";
    return '<div class="wkweeks moweeks" role="tablist" aria-label="달 선택">' +
      keys.map(function (k) {
        var on = k === key, tag = monthlyTagOf(k);
        return '<button class="wkweek moweek' + (on ? " on" : "") + '" data-act="mo-month" data-v="' + esc(k) +
          '" role="tab" aria-selected="' + on + '">' + esc(k) +
          (tag ? "<small>" + esc(tag) + "</small>" : "") + "</button>";
      }).join("") + "</div>";
  }
  /* 분류 이름 → 색 구분 키 (관리·용역관리·자체점검·단지공지) */
  function moCatKey(cat) {
    if (cat === "관리") return "admin";
    if (cat === "용역관리") return "svc";
    if (cat === "자체점검") return "self";
    return "notice";
  }
  function monthlyItemHtml(it, i) {
    var title = it.title || it.name || "일정";
    var cat = it.category || "";
    var date = it.date || "";
    var time = it.time || "";
    var note = it.note || it.detail || it.desc || it.memo || "";
    var status = it.status || "";
    var src = it.src || "";
    var h = '<div class="mo-item">' +
      '<div class="mo-item-h"><span class="wk-no">' + (i + 1) + "</span>" +
      '<span class="wk-title">' + esc(title) + "</span>" +
      (cat ? '<span class="mo-cat c-' + moCatKey(cat) + '">' + esc(cat) + "</span>" : "") + "</div>";
    if (date || time || status) {
      h += '<div class="mo-meta">' +
        (date ? '<span class="mo-date">' + esc(date) + "</span>" : "") +
        (time ? '<span class="wk-time">' + esc(time) + "</span>" : "") +
        (status ? '<span class="mo-st">' + esc(status) + "</span>" : "") + "</div>";
    }
    if (note) h += '<div class="wk-note">' + esc(note) + "</div>";
    if (src) h += '<div class="mo-src">출처 · ' + esc(src) + "</div>";
    return h + "</div>";
  }
  function annualRowHtml(it) {
    var fixed = it.mark === "fixed";
    return '<div class="mo-plan-row">' +
      '<span class="mo-mark' + (fixed ? "" : " plan") + '" aria-label="' + (fixed ? "확정" : "예정") + '">' +
      (fixed ? "■" : "□") + "</span>" +
      '<span class="mo-plan-t">' + esc(it.title) + "</span>" +
      (it.note ? '<span class="mo-plan-n">' + esc(it.note) + "</span>" : "") + "</div>";
  }
  /* 「월간알림」 탭 — 달 칩 + 그 달 일정 카드 한 장 (누르면 상세 시트) */
  function monthlyTabHtml() {
    var v = monthlyView();
    var rows = v.fallback ? v.plan : v.items;
    var n = rows.length;
    var tag = monthlyTagOf(v.key);
    var h = monthlyChipsHtml(v.key);
    h += '<button class="wkcard mocard" data-act="mo-open" data-mo="' + esc(v.key) + '" tabindex="0" role="button" aria-label="' +
      esc("월간일정 " + monthText(v.key) + " 일정 " + n + "건 — 눌러서 자세히 보기") + '">' +
      '<div class="wkcard-h"><span class="wkrow-t">' + wkCalIcon() + "월간일정</span>" +
      (tag ? '<span class="wkrow-tag mo-tag">' + esc(tag) + "</span>" : "") +
      '<span class="wkcard-go" aria-hidden="true">›</span></div>' +
      '<div class="wkcard-r">' + esc(monthText(v.key)) + " · 일정 <b>" + n + "건</b>" +
      (v.fallback ? ' · <span class="mo-fb">연간계획표 기준</span>' : "") + "</div>";
    if (!n) {
      h += '<div class="wkcard-none">' + (v.fallback
        ? "이 달 연간계획 항목이 없습니다."
        : "이 달에 등록된 일정이 없습니다.") + "</div>";
    } else {
      h += '<div class="wkcard-ls">' + rows.slice(0, 5).map(function (it, i) {
        var badge = v.fallback ? (it.mark === "fixed" ? "■" : "□") : (it.date || "");
        return '<div class="wkcard-li"><span class="wk-no">' + (i + 1) + "</span>" +
          '<span class="wkcard-lt">' + esc(it.title || "일정") + "</span>" +
          (badge ? '<span class="wkcard-lg mo-badge">' + esc(badge) + "</span>" : "") + "</div>";
      }).join("") + "</div>";
      if (n > 5) h += '<div class="mo-more">외 ' + (n - 5) + "건 — 눌러서 전체 보기</div>";
    }
    h += '<div class="wkcard-more">눌러서 분류·비고·세부내용까지 보기</div></button>';
    if (v.fallback) {
      h += '<div class="mo-ref">' + (annualReady()
        ? "관리사무소가 이 달 일정을 올리기 전까지 <b>1-2 연간 주요일정표</b>의 " + v.month + "월 항목을 보여 줍니다."
        : "1-2 연간 주요일정표를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.") + "</div>";
    } else if (v.plan.length) {
      h += '<div class="mo-ref">📋 이 달 <b>1-2 연간 주요일정표</b> 항목 <b>' + v.plan.length + "건</b> — 카드를 눌러 함께 봅니다.</div>";
    }
    return h;
  }
  /* 상세 시트 — ① 이 달 일정(분류·날짜·세부내용) ② 연간 주요일정표 그 달 항목 */
  function monthlySheetHtml(v) {
    v = v || monthlyView();
    var h = '<div class="mosheet">';
    /* 시트가 길어(이 달 일정 + 연간계획표) 머리에서 바로 건너뛰는 두 칩을 둔다 */
    if (v.items.length && v.plan.length) {
      h += '<div class="mo-jump2"><button class="mini-btn" data-act="mo-sec" data-v="items">📌 이 달 일정 ' + v.items.length +
        '</button><button class="mini-btn" data-act="mo-sec" data-v="plan">📋 연간 주요일정표 ' + v.plan.length + "</button></div>";
    }
    if (v.fallback) {
      h += '<div class="mo-lead">관리사무소가 <b>' + esc(monthText(v.key)) + '</b> 일정을 아직 올리지 않아 ' +
        "<b>1-2 연간 주요일정표</b>의 이 달 항목을 보여 줍니다. (<b>■</b> 확정 · <b>□</b> 예정)</div>";
    }
    if (v.items.length) {
      h += '<div class="mo-sec-h" id="moItemSec">📌 이 달 일정 <span>' + v.items.length + "건</span></div>";
      v.items.forEach(function (it, i) { h += monthlyItemHtml(it, i); });
    }
    if (v.plan.length) {
      h += '<div class="mo-sec-h" id="moPlanSec">📋 1-2 연간 주요일정표 · ' + v.month + "월 <span>" + v.plan.length + "건</span></div>";
      var last = "";
      v.plan.forEach(function (it) {
        if (it.group !== last) {
          h += '<div class="mo-grp">' + esc(it.group) + "</div>";
          last = it.group;
        }
        h += annualRowHtml(it);
      });
    } else if (!v.fallback) {
      h += '<div class="mo-sec-h">📋 1-2 연간 주요일정표</div><div class="wk-none">이 달 항목이 없습니다.</div>';
    }
    if (v.rec && v.rec.note) h += '<div class="mo-foot">' + esc(v.rec.note) + "</div>";
    return h + "</div>";
  }
  function openMonthlySheet(key) {
    if (isMonthKey(key)) AZ.month = key;
    var v = monthlyView();
    var n = v.fallback ? v.plan.length : v.items.length;
    var tag = monthlyTagOf(v.key);
    openSheet({
      titleHtml: wkCalIcon("wkin-sheet") + "월간일정 알림",
      sub: monthText(v.key) + (tag ? " · " + tag : "") +
        (v.fallback ? " · 연간 주요일정표 기준" : "") +
        (n ? " · 일정 " + n + "건" : ""),
      html: monthlySheetHtml(v)
    });
  }

  function alertBodyHtml() {
    if (AZ.tab === "weekly") return weeklyTabHtml();      /* 주간알림 탭 — 주간일정만 */
    if (AZ.tab === "monthly") return monthlyTabHtml();    /* 월간알림 탭 — 월간일정만 */
    var rows = alertFiltered();
    var h = "";
    if (AZ.tab === "query") h += alertQueryHtml();
    h += '<div class="srow"><span class="scnt">' + (AZ.tab === "query" ? "조회 결과 " : "전체 ") +
      alertCountText(rows) + "</span>" +
      '<button class="mini-btn" data-act="alert-sort">' + (AZ.sort === "asc" ? "오래된순 ↑" : "최신순 ↓") + "</button></div>";
    h += alertTableHtml(rows);
    return h;
  }
  function renderAlerts() {
    /* 날짜를 눌러 들어온 상세는 목록을 가리고 그 화면만 보여 준다 */
    if (VIEW.date) return alertDetailScreenHtml(VIEW.date);
    var wk = AZ.tab === "weekly";
    var mo = AZ.tab === "monthly";
    var h = '<div class="sec-title"><h2>' + (wk ? "주간일정 알림" : mo ? "월간일정 알림" : "게시물 제거 대상 일일 알림") +
      '</h2><span class="hint">' + (wk ? "이번 주 일정 · 눌러서 크게 보기"
        : mo ? "달마다 일정 · 눌러서 크게 보기"
        : "매일 07:00 · 제거 대상") + "</span></div>";
    /* 2026-12-02 개편 — 알림 탭을 일일알림 · 주간알림 · 월간알림 · 선택조회 넷으로 나눔 */
    h += '<div class="seg-tabs four" role="tablist" aria-label="일일알림·주간알림·월간알림·선택조회">' +
      [["list", "일일알림"], ["weekly", "주간알림"], ["monthly", "월간알림"], ["query", "선택조회"]].map(function (o) {
        var on = AZ.tab === o[0];
        return '<button class="seg-tab' + (on ? " on" : "") + '" data-act="alert-tab" data-v="' + o[0] +
          '" role="tab" aria-selected="' + on + '">' + o[1] + "</button>";
      }).join("") + "</div>";
    h += '<div id="alertBody">' + alertBodyHtml() + "</div>";
    h += '<p class="note">' + (wk
      ? "카드를 누르면 <b>이번 주 일정</b>이 날짜·시간·동별 대상까지 <b>자세히</b> 열립니다. 주가 여러 번 싸이면 카드 위의 주 칩으로 지난 주 일정도 볼 수 있습니다."
      : mo
        ? "카드를 누르면 <b>이 달 일정</b>이 분류(관리 · 용역관리 · 자체점검 · 단지공지)·비고·세부내용까지 <b>자세히</b> 열립니다. 달이 여러 개 싸이면 카드 위의 달 칩으로 다른 달도 볼 수 있고, <b>1-2 연간 주요일정표</b>의 그 달 항목도 함께 보여 줍니다."
        : "표의 날짜를 누르면 <b>그날 제거 대상 게시물</b>과 카드 이미지·안내 문구가 <b>별도 화면</b>으로 열립니다. " +
          "<b>제거건수</b>는 그날 제거 대상 게시물 수, <b>담당</b>은 07:00 근무조입니다.") + "</p>";
    return h;
  }
  /* Firebase 알림 기록이 바뀌면 화면만 다시 그린다 */
  function renderAlertList() {
    syncMenuBadges();
    if (VIEW && VIEW.name === "alerts") render();
  }
  function syncAlertBadge() { syncMenuBadges(); }
  function alertCopyText(date, idx) {
    var a = null;
    ALERTS.forEach(function (x) { if (x.date === date) a = x; });
    if (!a) return "";
    var it = alertItems(a)[idx];
    if (!it) return "";
    var text = it.message || it.desc || it.text ||
      ((it.location ? it.location + " " : "") + "게시판 게시물 [" + (it.title || it.name || "") + "] 오늘 제거 바랍니다.");
    /* 카카오톡에 붙여넣으면 바로 게시판으로 들어올 수 있게 바로가기 링크를 아래 줄에 붙임 */
    return text + "\n\n" + boardLink();
  }
  function copyAlertItem(date, idx) {
    var text = alertCopyText(date, idx);
    if (text) copyPlain(text);
  }
  function copyPlain(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast("복사했습니다. 카카오톡에 붙여넣기 하세요."); })
        .catch(function () { copyFallback(text); });
    } else copyFallback(text);
  }

  /* ---------- 4. 게시물 이력 및 통계 ----------
     집계 기준 (2026-11-25 개편 · 관리자 지시)
     · 단위: 게시물 1건 = 게시 1건 / 제거 1건.
       한 게시물을 정문·후문A·후문B 세 구역에서 각각 걸어도, 담당자가 여러 명이어도 1건으로 센다.
       (구역 수·담당 인원 수로 곱하지 않는다 — 2026-11-20 3배 집계 문제의 원천 수정)
     · 게시판과 E/V 두 곳에 함께 거는 게시물만 「게시판 1 + E/V 1 = 합계 2건」으로 나눠 센다.
     · 게시 = notice.attach 기록이 있는 게시물, 제거 = notice.detach 기록이 있는 게시물.
       체크를 취소하면 기록이 지워지므로 logs(이력) 대신 현재 기록을 기준으로 센다(취소분 미집계).
     · 테스트 게시물(isTest)은 집계에서 제외.
     · 날짜: 게시는 게시일(postedAt) — 없으면 가장 이른 게시 체크 시각.
             제거는 가장 이른 제거 체크 시각 — 없으면 보관일(archivedAt).
       (시드처럼 과거 실적을 한꺼번에 입력한 게시 체크 시각은 실제 게시일이 아니므로 postedAt 을 먼저 쓴다)
     · 담당(조)은 건수를 나누는 기준이 아니다. 날짜별 상세에 담당자 이름만 참고로 보여 준다.
  --------------------------------------------------------- */
  var STAT_KINDS = ["lobby", "elevator"];
  var STAT_KIND_LABEL = { lobby: "게시판", elevator: "E/V" };

  function isYmd(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function ymOf(s) { return s ? String(s).slice(0, 7) : ""; }
  /* 밀리초 시각 → 한국 시간 기준 YYYY-MM-DD */
  function ymdOfTs(ms) {
    var v = Number(ms);
    if (!v) return "";
    var d = new Date(v + 9 * 3600000);
    if (isNaN(d.getTime())) return "";
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
  }
  function shiftYm(ym, delta) {
    var base = /^\d{4}-\d{2}$/.test(String(ym || "")) ? ym : (TODAY || todayStr()).slice(0, 7);
    var d = new Date(Date.UTC(+base.slice(0, 4), +base.slice(5, 7) - 1 + delta, 1));
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1);
  }
  function ymLabel(ym) { return +ym.slice(0, 4) + "년 " + (+ym.slice(5, 7)) + "월"; }
  function statTeamOf(t) { return (t === "A" || t === "B") ? t : ""; }

  /* 게시·제거 이벤트 목록 (순수 함수 — DB를 건드리지 않는다)
     게시물 1건당 게시판 종류(lobby/elevator)마다 이벤트 1건. 구역 수는 곱하지 않는다. */
  function statEvents(notices, fac) {
    var list = notices || [];
    var f = fac || FAC || { buildings: [], zones: [] };
    var zoneOf = Object.create(null), allNos = [];
    (f.buildings || []).forEach(function (b) { zoneOf[Number(b.no)] = b.zone; allNos.push(Number(b.no)); });
    var zoneOrder = (f.zones || []).map(function (z) { return z.id; });
    /* 체크 기록(구역 → {by, team, at})을 구역 순서대로 모은다 */
    function recsOf(obj) {
      var recs = [];
      Object.keys(obj || {}).forEach(function (z) {
        var r = obj[z];
        if (r) recs.push({ zone: z, rec: r });
      });
      recs.sort(function (a, b) {
        var ia = zoneOrder.indexOf(a.zone), ib = zoneOrder.indexOf(b.zone);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      return recs;
    }
    function earliestAt(recs) {
      var best = 0;
      recs.forEach(function (x) { var v = Number(x.rec.at) || 0; if (v && (!best || v < best)) best = v; });
      return best;
    }
    /* 기록된 조가 모두 같을 때만 조를 표시한다 (섞여 있으면 빈 값) */
    function sameTeam(recs) {
      var t = null;
      for (var i = 0; i < recs.length; i++) {
        var v = statTeamOf(recs[i].rec.team);
        if (!v) return "";
        if (t === null) t = v; else if (t !== v) return "";
      }
      return t || "";
    }
    /* 실제 작업자 목록 — 같은 사람은 한 번만, 대행이면 표시 (2026-11-29) */
    function byList(recs) {
      var list = [];
      recs.forEach(function (x) {
        var nm = workerOf(x.rec);
        if (!nm) return;
        var hit = null;
        for (var i = 0; i < list.length; i++) if (list[i].name === nm) hit = list[i];
        if (hit) { if (proxyOf(x.rec)) hit.proxy = true; return; }
        list.push({ name: nm, proxy: proxyOf(x.rec) });
      });
      return list;
    }
    function byLab(w) { return w.name + (w.proxy ? " 대행" : ""); }
    function byText(recs) {
      var list = byList(recs);
      if (!list.length) return "";
      return list.length > 1 ? byLab(list[0]) + " 외 " + (list.length - 1) + "명" : byLab(list[0]);
    }
    function byLabels(recs) { return byList(recs).map(byLab); }
    var out = [];
    list.forEach(function (n) {
      if (!n || n.isTest) return;                       // 테스트 건 제외
      /* 이 게시물이 어느 게시판 종류에 걸리는지 (구역·동 수와 무관하게 한 번만) */
      var kindMap = Object.create(null);
      targetsOf(n).forEach(function (t) {
        var kind = t.board === "elevator" ? "elevator" : "lobby";
        var nos = (t.buildings === "all" || !t.buildings) ? allNos : (t.buildings || []).map(Number);
        if (nos.some(function (no) { return !!zoneOf[no]; })) kindMap[kind] = true;
      });
      var kinds = STAT_KINDS.filter(function (k) { return kindMap[k]; });
      if (!kinds.length) return;
      var postDate = isYmd(n.postedAt) ? n.postedAt : "";
      var att = recsOf(n.attach);
      if (att.length) {
        var pd = postDate || ymdOfTs(earliestAt(att));
        var pzones = att.map(function (x) { return x.zone; });
        kinds.forEach(function (k) {
          out.push({
            type: "post", kind: k, date: pd, zones: pzones, zone: pzones[0] || "",
            team: sameTeam(att), by: byText(att), byList: byLabels(att),
            noticeId: n.id, title: n.title || ""
          });
        });
      }
      var det = recsOf(n.detach);
      if (det.length) {
        var rd = ymdOfTs(earliestAt(det)) || (isYmd(n.archivedAt) ? n.archivedAt : "");
        var rzones = det.map(function (x) { return x.zone; });
        kinds.forEach(function (k) {
          out.push({
            type: "remove", kind: k, date: rd, zones: rzones, zone: rzones[0] || "",
            team: sameTeam(det), by: byText(det), byList: byLabels(det),
            noticeId: n.id, title: n.title || ""
          });
        });
      }
    });
    return out;
  }

  /* 작업자별 처리 — 실제 작업자 기준
     · 구역별 게시·제거 체크 1회를 1건으로 센다(누적·년월 집계의 「게시물 1건」과 단위가 다르다).
     · 테스트 게시물은 빠지고, 옛 기록(worker 없음)은 by 를 실제 작업자로 본다. */
  function statWorkerTally(notices) {
    var map = Object.create(null);
    (notices || []).forEach(function (n) {
      if (!n || n.isTest) return;
      ["attach", "detach"].forEach(function (kind) {
        var obj = n[kind] || {};
        Object.keys(obj).forEach(function (z) {
          var r = obj[z];
          if (!r) return;
          var nm = workerOf(r) || "미기록";
          if (isExtRec(r) && !r.worker) nm = EXT_LABEL;   /* 외부업체 기록도 작업자로 잡는다(작업자를 적었으면 그 이름) */
          var o = map[nm] || (map[nm] = { name: nm, post: 0, remove: 0, proxy: 0 });
          if (kind === "attach") o.post++; else o.remove++;
          if (proxyOf(r)) o.proxy++;
        });
      });
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return (b.post + b.remove) - (a.post + a.remove) || byName(a.name, b.name); });
  }

  function statBucket() {
    return { total: 0, lobby: 0, elevator: 0 };
  }
  /* 기간(년월 from ~ to, 양끝 포함) 집계 — from/to 가 비면 전체 */
  function statAggregate(events, from, to) {
    var res = { post: statBucket(), remove: statBucket() };
    (events || []).forEach(function (e) {
      var ym = ymOf(e.date);
      if (!ym) return;
      if (from && ym < from) return;
      if (to && ym > to) return;
      var b = e.type === "remove" ? res.remove : res.post;
      var kind = e.kind === "elevator" ? "elevator" : "lobby";
      b.total++; b[kind]++;
    });
    return res;
  }
  /* 한 달(YYYY-MM)의 날짜별 집계 */
  function statByDay(events, ym) {
    var days = Object.create(null);
    (events || []).forEach(function (e) {
      if (ymOf(e.date) !== ym) return;
      var d = days[e.date] = days[e.date] || { date: e.date, post: 0, remove: 0, items: [] };
      if (e.type === "remove") d.remove++; else d.post++;
      d.items.push(e);
    });
    return { days: days, sum: statAggregate(events, ym, ym) };
  }
  /* 통계에 쓰이는 전체 이벤트 (화면 렌더마다 새로 계산) */
  function histEvents() { return statEvents(NOTICES, FAC); }
  function histEnsure(events) {
    var now = (TODAY || todayStr()).slice(0, 7);
    var months = [];
    (events || []).forEach(function (e) { var m = ymOf(e.date); if (m) months.push(m); });
    months.sort();
    if (!HIST.from) HIST.from = months.length ? months[0] : now;
    if (!HIST.to) HIST.to = now;
    if (!HIST.month) HIST.month = now;
    if (HIST.to < HIST.from) HIST.to = HIST.from;
    return events;
  }
  function histTabOn(v) { return HIST.tab === v ? " on" : ""; }

  function renderHistory() {
    var events = histEnsure(histEvents());
    var h = '<div class="sec-title"><h2>게시물 이력 및 통계</h2><span class="hint">게시 · 제거 기록</span></div>';
    h += '<div class="seg-tabs three">' +
      '<button class="seg-tab' + histTabOn("cum") + '" data-act="hist-tab" data-v="cum">누적조회</button>' +
      '<button class="seg-tab' + histTabOn("month") + '" data-act="hist-tab" data-v="month">년월별</button>' +
      '<button class="seg-tab' + histTabOn("log") + '" data-act="hist-tab" data-v="log">처리 이력</button>' +
      "</div>";
    if (HIST.tab === "month") h += renderHistoryMonth(events);
    else if (HIST.tab === "log") h += renderHistoryLog();
    else h += renderHistoryCumulative(events);
    return h;
  }

  /* ---------- 4-1. 누적조회 탭 ---------- */
  function histTableRow(label, cls, b) {
    function cell(v) { return '<td class="' + (v ? "" : "z") + '">' + num(v) + "</td>"; }
    return '<tr class="' + cls + '"><th scope="row">' + esc(label) + "</th>" +
      cell(b.total) + cell(b.lobby) + cell(b.elevator) + "</tr>";
  }
  function renderHistoryCumulative(events) {
    var agg = statAggregate(events, HIST.from, HIST.to);
    var h = '<div class="statcard" style="padding:11px 12px 10px">';
    h += '<div class="f-daterow">' +
      '<span class="hd-lab">년월</span>' +
      '<input class="f-in" type="month" id="cumFrom" value="' + esc(HIST.from) + '" aria-label="시작 년월">' +
      '<span class="tilde">~</span>' +
      '<input class="f-in" type="month" id="cumTo" value="' + esc(HIST.to) + '" aria-label="끝 년월">' +
      "</div>";
    h += '<div class="quickrow">' +
      '<button class="qchip" data-act="hist-range" data-v="all">전체 기간</button>' +
      '<button class="qchip" data-act="hist-range" data-v="year">올해</button>' +
      '<button class="qchip" data-act="hist-range" data-v="month">이번 달</button>' +
      "</div></div>";

    h += '<div class="dsum">' +
      '<span>기간 게시 <b>' + num(agg.post.total) + "건</b></span>" +
      '<span>제거 <b>' + num(agg.remove.total) + "건</b></span>" +
      "</div>";

    h += '<div class="statcard" style="padding:2px 4px 6px">';
    h += '<table class="ptable"><thead><tr><th>구분</th><th>합계</th><th>게시판</th><th>E/V</th></tr></thead><tbody>';
    h += histTableRow("게시", "grp post", agg.post);
    h += histTableRow("제거", "grp remove", agg.remove);
    h += "</tbody></table></div>";

    h += '<p class="note">기간은 게시일·제거일이 속한 <b>년월</b> 기준입니다. ' +
      "<b>게시물 1건은 게시 1건 / 제거 1건</b>으로 셉니다 — 정문·후문A·후문B 세 구역에 걸어도, 담당자가 여러 명이어도 늘리지 않습니다. " +
      "게시판과 E/V에 <b>함께 거는 게시물만</b> 게시판 1 + E/V 1로 나눠 잡힙니다. 테스트 게시물은 빠집니다.</p>";
    return h;
  }

  /* ---------- 4-2. 년월별 탭 (달력) ---------- */
  function renderHistoryMonth(events) {
    var ym = HIST.month;
    var data = statByDay(events, ym);
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    var startDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    var lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var nowYm = (TODAY || todayStr()).slice(0, 7);

    var h = '<div class="statcard" style="padding:9px 10px 11px">';
    h += '<div class="monthnav">' +
      '<button class="mnav" data-act="hist-prev" aria-label="전월">‹</button>' +
      '<div class="mlabel">' + ymLabel(ym) +
      (ym === nowYm ? '<small>당월</small>' : "") + "</div>" +
      '<button class="mnav" data-act="hist-next" aria-label="차월">›</button>' +
      "</div>";

    h += '<div class="cal-head">';
    WEEK.forEach(function (w, i) {
      h += '<div class="cal-h' + (i === 0 ? " sun" : i === 6 ? " sat" : "") + '">' + w + "</div>";
    });
    h += "</div>";

    h += '<div class="cal">';
    for (var i = 0; i < startDow; i++) h += '<div class="cal-cell blank"></div>';
    for (var d = 1; d <= lastDay; d++) {
      var ds = ym + "-" + pad2(d);
      var day = data.days[ds];
      var pc = day ? day.post : 0, rc = day ? day.remove : 0;
      h += '<button class="cal-cell' + (ds === TODAY ? " today" : "") + (ds === HIST.day ? " sel" : "") + '"' +
        ' data-act="hist-day" data-d="' + ds + '" aria-label="' + korDate(ds) + " 게시 " + pc + "건 제거 " + rc + '건">' +
        '<span class="cal-d">' + d + "</span>" +
        '<span class="cal-p' + (pc ? "" : " zero") + '">게시 ' + pc + "<em>건</em></span>" +
        '<span class="cal-r' + (rc ? "" : " zero") + '">제거 ' + rc + "<em>건</em></span>" +
        "</button>";
    }
    h += "</div>";

    var s = data.sum;
    h += '<div class="calsum">' +
      '<div class="csrow"><b class="post">게시 ' + num(s.post.total) + '건</b>' +
      '<span>게시판 ' + num(s.post.lobby) + '건</span>' +
      '<span>E/V ' + num(s.post.elevator) + '건</span>' +
      "</div>" +
      '<div class="csrow"><b class="remove">제거 ' + num(s.remove.total) + '건</b>' +
      '<span>게시판 ' + num(s.remove.lobby) + '건</span>' +
      '<span>E/V ' + num(s.remove.elevator) + '건</span>' +
      "</div></div>";
    h += '<p class="note" style="padding:4px 4px 0">파란색은 게시, 붉은색은 제거 건수입니다. 게시물 1건은 1건으로 셉니다(구역·담당 인원 수로 늘리지 않음). 날짜를 누르면 그날 내역이 아래에 나옵니다.</p>';
    h += "</div>";

    if (HIST.day) h += renderHistoryDay(data, HIST.day);
    return h;
  }

  /* 날짜 상세 한 줄의 작업자 — 「황보선희 · 김기춘 · 김기춘 대행」(최대 3명) */
  function evByLine(e) {
    var list = (e && e.byList) || [];
    if (!list.length) return (e && e.by) || "";
    return list.slice(0, 3).join(" · ") + (list.length > 3 ? " 외 " + (list.length - 3) + "명" : "");
  }

  function renderHistoryDay(data, ds) {
    var day = data.days[ds];
    var post = day ? day.post : 0, remove = day ? day.remove : 0;
    var h = '<div class="statcard">';
    h += '<div class="sec-h" style="margin:0 0 7px"><h3>' + korDate(ds) + " " + weekday(ds) + '요일</h3>' +
      '<span class="count">게시 ' + post + "건 · 제거 " + remove + "건</span></div>";
    if (!day || !day.items.length) {
      return h + '<div class="empty-box" style="padding:14px">이 날은 게시·제거 기록이 없습니다.</div></div>';
    }
    var items = day.items.slice().sort(function (a, b) {
      if (a.type !== b.type) return a.type === "post" ? -1 : 1;
      if (a.title !== b.title) return a.title < b.title ? -1 : 1;
      return a.kind === b.kind ? 0 : (a.kind === "lobby" ? -1 : 1);
    });
    h += '<div class="evlist">';
    items.forEach(function (e) {
      var zs = (e.zones || []).map(zoneName);
      var where = zs.length > 1 ? zs[0] + " 외 " + (zs.length - 1) + "곳" : (zs[0] || "");
      h += '<div class="ev-row">' +
        '<span class="ev-badge ' + (e.type === "post" ? "post" : "remove") + '">' +
        (e.type === "post" ? "게시" : "제거") + "</span>" +
        '<span class="ev-main"><b>' + esc(e.title || e.noticeId) + "</b>" +
        '<small>' + esc(STAT_KIND_LABEL[e.kind]) +
        (where ? " · " + esc(where) : "") +
        (e.by ? " · " + esc(evByLine(e)) : "") +
        (e.team ? " (" + esc(e.team) + "조)" : "") + "</small></span>" +
        "</div>";
    });
    h += "</div></div>";
    return h;
  }

  /* ---------- 4-3. 처리 이력 탭 (기존 요약 · 보관함) ---------- */
  function renderHistoryLog() {
    var s = summary();
    var arch = NOTICES.filter(isArchived);
    var live = NOTICES.filter(function (n) { return !isArchived(n); });
    var h = '<div class="stats4">' +
      '<div class="s4 navy"><span class="n">' + NOTICES.length + '</span><span class="l">전체 등록</span></div>' +
      '<div class="s4 green"><span class="n">' + live.length + '</span><span class="l">게시 중·대기</span></div>' +
      '<div class="s4 gray"><span class="n">' + arch.length + '</span><span class="l">제거 완료</span></div>' +
      '<div class="s4 red"><span class="n">' + (s.counts.overdue + s.counts.today) + '</span><span class="l">오늘 제거 대상</span></div>' +
      "</div>";

    var zrows = FAC.zones.map(function (z) {
      return {
        z: z,
        a: live.filter(function (n) { return applicableZones(n).indexOf(z.id) >= 0; }).length,
        d: arch.filter(function (n) { return applicableZones(n).indexOf(z.id) >= 0; }).length
      };
    });
    var maxZ = 1;
    zrows.forEach(function (r) { maxZ = Math.max(maxZ, r.a); });
    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 6px"><h3>구역별 게시 현황</h3><span class="count">게시 중 / 제거 완료</span></div>';
    zrows.forEach(function (r) {
      h += '<div class="bar-row"><span class="bar-k">' + esc(r.z.name) + "</span>" +
        '<span class="bar-track"><i class="bar-fill" style="width:' + Math.round(r.a / maxZ * 100) + '%"></i></span>' +
        '<span class="bar-v">' + r.a + "건 <span style=\"color:var(--muted);font-weight:600\">/ " + r.d + "</span></span></div>";
    });
    h += "</div>";

    /* 작업자별 처리 — 실제로 게시·제거한 사람 (2026-11-29 추가) */
    var tally = statWorkerTally(NOTICES);
    if (tally.length) {
      h += '<div class="statcard"><div class="sec-h" style="margin:0 0 6px"><h3>작업자별 처리</h3>' +
        '<span class="count">실제 작업자 · 구역 체크 1회 = 1건</span></div>' +
        '<table class="itable">' +
        tally.map(function (t) {
          return "<tr><th>" + esc(t.name) +
            (t.proxy ? " <span style='color:var(--violet);font-weight:800'>(대행 " + t.proxy + ")</span>" : "") +
            "</th><td>게시 <b>" + t.post + "</b> · 제거 <b>" + t.remove + "</b>건</td></tr>";
        }).join("") + "</table>" +
        '<div class="f-hint" style="margin-top:7px">담당자와 다른 사람이 한 건은 <b>대행</b>으로 따로 셉니다. ' +
        "누적·년월 탭은 게시물 1건 기준이라 숫자가 다를 수 있습니다.</div></div>";
    }

    /* 제거 이력 · 보관함은 기록이 계속 쌓여 별도 화면으로 분리했다 (2026-11-29 요청) */
    h += '<button class="btn line wide archlink" data-act="go" data-go="#/archive">' +
      "<span>📦 제거 이력 · 보관함 보기 (" + arch.length + "건)</span>" +
      '<span class="ch" aria-hidden="true">›</span></button>';
    h += '<p class="note">제거 기록은 건수가 쌓여 <b>별도 화면</b>에서 봅니다. 날짜·번호 칩과 제목 검색도 그 화면에 있습니다.</p>';
    return h;
  }

  /* ---------- 4-4. 제거 이력 · 보관함 화면 (2026-11-29 분리) ----------
     처리 이력 탭 아래에 있던 목록(날짜·번호 칩 · 제목 검색 · 제거 기록 카드)을 그대로 옮겨 왔다. */
  function renderArchive() {
    var arch = NOTICES.filter(isArchived);
    var h = '<div class="sec-title"><h2>📦 제거 이력 · 보관함</h2><span class="hint">제거 완료 ' + arch.length + "건</span></div>";
    h += renderArchiveBody();
    return h;
  }
  /* ---------- archive view ---------- */
  function renderArchiveBody() {
    var arch = NOTICES.filter(isArchived);
    var h = "";
    if (!arch.length) {
      return h + '<div class="empty-box">아직 제거 완료된 게시물이 없습니다.<br>모든 구역의 제거 체크가 끝나면 이곳으로 자동 이동합니다.</div>';
    }
    var dates = {};
    var slots = {};
    arch.forEach(function (n) {
      var d = n.archivedAt || "미기록";
      dates[d] = (dates[d] || 0) + 1;
      targetsOf(n).forEach(function (t) { slots[pad2(t.slot)] = true; });
    });

    h += '<div class="toolbar">';
    h += '<button class="chip ' + (ARCH_FILTER.date === "all" ? "on" : "") + '" data-act="arch-date" data-v="all">전체 날짜</button>';
    Object.keys(dates).sort().reverse().forEach(function (d) {
      h += '<button class="chip ' + (ARCH_FILTER.date === d ? "on" : "") + '" data-act="arch-date" data-v="' + esc(d) + '">' +
        (d === "미기록" ? d : mmdd(d)) + '<span class="n">' + dates[d] + "</span></button>";
    });
    h += "</div>";
    h += '<div class="toolbar">';
    h += '<button class="chip ' + (ARCH_FILTER.slot === "all" ? "on" : "") + '" data-act="arch-slot" data-v="all">전체 번호</button>';
    Object.keys(slots).sort().forEach(function (s) {
      h += '<button class="chip ' + (ARCH_FILTER.slot === s ? "on" : "") + '" data-act="arch-slot" data-v="' + s + '">' + s + "번</button>";
    });
    h += "</div>";
    h += '<div class="fld"><input class="f-in" id="archQ" placeholder="제목 검색" value="' + esc(ARCH_FILTER.q) + '"></div>';

    var list = arch.filter(function (n) {
      if (ARCH_FILTER.date !== "all" && (n.archivedAt || "미기록") !== ARCH_FILTER.date) return false;
      if (ARCH_FILTER.slot !== "all") {
        var ok = targetsOf(n).some(function (t) { return pad2(t.slot) === ARCH_FILTER.slot; });
        if (!ok) return false;
      }
      if (ARCH_FILTER.q && n.title.indexOf(ARCH_FILTER.q) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.archivedAt || "") < (a.archivedAt || "") ? -1 : 1; });

    h += '<div class="sec-h"><h3>제거 기록</h3><span class="count">' + list.length + "건</span></div>";
    if (!list.length) {
      h += '<div class="empty-box">조건에 맞는 보관 기록이 없습니다.</div>';
      return h;
    }
    h += '<div class="list">' + list.map(function (n) {
      return '<button class="row" data-act="open-notice" data-id="' + esc(n.id) + '">' +
        '<span class="row-main">' +
        '<span style="display:flex;gap:4px;flex-wrap:wrap"><span class="pill removed">제거 ' + mmdd(n.archivedAt || "") + "</span>" + testTag(n) + "</span>" +
        '<span class="row-title">' + esc(n.title) + "</span>" +
        '<span class="row-sub">' + esc(targetsText(n)) + "</span>" +
        '<span class="row-sub">게시 ' + dotDate(n.postedAt) + " · 기한 " + (n.deadline ? dotDate(n.deadline) : "상시") + "</span>" +
        "</span><span class=\"row-arrow\">›</span></button>";
    }).join("") + "</div>";
    h += '<p class="note">제거 날짜·게시 번호로 찾을 수 있습니다. ' +
      (SESSION.role === "admin" ? "게시물을 누르면 수정·삭제·재등록할 수 있습니다." : "수정·삭제는 관리자 인증 후 가능합니다.") + "</p>";
    return h;
  }

  /* ---------- 7. 풍경채 그랑퍼스트 정보 ---------- */
  function procRow(no, title, desc) {
    return '<div class="proc-row"><span class="proc-no">' + no + "</span><span><b>" + esc(title) + "</b> · " + esc(desc) + "</span></div>";
  }
  /* 사진 여러 장을 한 카드에 담고 누르면 확대 모달로 보여 줍니다 */
  function photoCard(opts) {
    return '<div class="statcard"><div class="sec-h" style="margin:0 0 8px"><h3>' + esc(opts.title) + '</h3><span class="count">' + esc(opts.count) + '</span></div>' +
      '<div class="dhgrid' + (opts.cols === 2 ? " two" : "") + '">' +
      opts.items.map(function (it) {
        return '<button class="dh-btn" data-act="zoom" data-src="' + esc(it.src) + '" data-cap="' + esc(it.cap) + '">' +
          '<img src="' + esc(it.src) + '" alt="' + esc(it.cap) + '" loading="lazy">' +
          '<span class="dh-cap">' + esc(it.label) + '<small>크게 보기</small></span></button>';
      }).join("") +
      '</div>' +
      (opts.hint ? '<div class="f-hint" style="margin-top:8px">' + opts.hint + "</div>" : "") +
      "</div>";
  }
  function renderInfo() {
    var nos = FAC.buildings.map(function (b) { return b.no; });
    var minNo = Math.min.apply(null, nos), maxNo = Math.max.apply(null, nos);
    var h = '<div class="sec-title"><h2>풍경채 그랑퍼스트 정보</h2><span class="hint">현장 안내용</span></div>';
    h += '<div class="ihero">' +
      '<button class="ihero-shot gate" data-act="zoom" data-src="images/bg_complex_gate.jpg" data-cap="운정 제일풍경채 그랑퍼스트 · 정문(GATE)">' +
      '<img src="images/bg_complex_gate.jpg" alt="단지 정문">' +
      '<span class="ihero-tag">정문 GATE</span>' +
      '<span class="ihero-cap"><b>운정 제일풍경채 그랑퍼스트 아파트</b>' +
      '<small>별하람마을 1단지 · ' + minNo + "~" + maxNo + "동 · " + FAC.buildings.length + "개동</small></span></button>" +
      '<button class="ihero-shot aerial" data-act="zoom" data-src="images/bg_complex_aerial.jpg" data-cap="운정 제일풍경채 그랑퍼스트 · 단지 배치 조감도">' +
      '<img src="images/bg_complex_aerial.jpg" alt="단지 배치 조감도" loading="lazy">' +
      '<span class="ihero-tag">조감도</span>' +
      '<span class="ihero-cap"><b>단지 배치</b><small>정문 · 후문A · 후문B 3개 구역</small></span></button>' +
      "</div>";
    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 4px"><h3>단지 기본 정보</h3></div><table class="itable">' +
      "<tr><th>단지명</th><td>운정 제일풍경채 그랑퍼스트 아파트<br><span style='color:var(--muted);font-weight:600'>(별하람마을 1단지)</span></td></tr>" +
      "<tr><th>동 범위</th><td>" + minNo + "동 ~ " + maxNo + "동 · " + FAC.buildings.length + "개동</td></tr>" +
      "<tr><th>구역</th><td>" + FAC.zones.map(function (z) { return esc(z.name) + " " + z.buildings.length + "동"; }).join(" · ") + "</td></tr>" +
      "<tr><th>근무조</th><td>A조 · B조 격일 근무<br><span style='color:var(--muted);font-weight:600'>구역별 담당이 게시·제거를 맡습니다</span></td></tr>" +
      "<tr><th>세대수</th><td>총 1,926세대<br><span style='color:var(--muted);font-weight:600'>59㎡ 796 · 74㎡A 90 · 74㎡B 223 · 84㎡ 817</span></td></tr>" +
      "<tr><th>게시판</th><td>공동현관 홀 12칸 (01~12번)<br>엘리베이터 6곳 (E/V 01~06번)</td></tr>" +
      "</table></div>";
    h += '<div class="mapcard"><div class="sec-h" style="margin:0 0 8px"><h3>단지 배치도</h3><span class="count">총 1,926세대</span></div>' +
      '<button class="map-shot" data-act="zoom" data-src="images/complex_layout_map.jpg" data-cap="운정 제일풍경채 그랑퍼스트 단지 배치도 (총 1,926세대)">' +
      '<img src="images/complex_layout_map.jpg" alt="단지 배치도 101~124동" loading="lazy">' +
      '<span class="map-hint">눌러서 크게 보기</span></button>' +
      '<div class="hh-grid">' +
      '<div class="hh"><b>59㎡</b><span>796세대</span></div>' +
      '<div class="hh"><b>74㎡A</b><span>90세대</span></div>' +
      '<div class="hh"><b>74㎡B</b><span>223세대</span></div>' +
      '<div class="hh"><b>84㎡</b><span>817세대</span></div>' +
      '</div>' +
      '<div class="hh total" style="margin-top:7px"><b>합계 1,926세대</b><span>101동 ~ 124동 · 24개동</span></div>' +
      '<div class="f-hint" style="margin-top:8px">배치도의 동 번호와 게시판 조회의 동 번호가 같습니다. 현장 안내 시 함께 보세요.</div></div>';
    h += photoCard({ title: "동·호수 배치표 (101~124동)", count: "3장",
      hint: "동마다 아래(저층)부터 위(최고층)까지 호수 배치입니다. 사진을 누르면 크게 볼 수 있습니다.",
      items: [
        { src: "images/dong_ho_table_101_108.jpg", label: "101~108동", cap: "동·호수 배치표 · 101동~108동" },
        { src: "images/dong_ho_table_109_116.jpg", label: "109~116동", cap: "동·호수 배치표 · 109동~116동" },
        { src: "images/dong_ho_table_117_124.jpg", label: "117~124동", cap: "동·호수 배치표 · 117동~124동" }
      ] });
    h += photoCard({ title: "동·라인별 저층·최고층 요약표 (01~24동)", count: "2장", cols: 2,
      hint: "동별 저층·라인별 최고 호수를 정리한 표입니다. 사진을 누르면 크게 볼 수 있습니다.",
      items: [
        { src: "images/dong_line_summary_01_12.jpg", label: "01~12동", cap: "동·라인별 저층·최고층 요약표 · 01동~12동" },
        { src: "images/dong_line_summary_13_24.jpg", label: "13~24동", cap: "동·라인별 저층·최고층 요약표 · 13동~24동" }
      ] });
    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 6px"><h3>게시판 구조</h3></div>' +
      '<table class="itable">' +
      "<tr><th>공동현관 홀</th><td>게시판 4면 · 번호판 12칸<br><span style='color:var(--muted);font-weight:600'>2줄 × 6칸 · 01~12번</span></td></tr>" +
      "<tr><th>엘리베이터</th><td>E/V 01~06번<br><span style='color:var(--muted);font-weight:600'>우측 액자 01~03 · 우측 액자 위 04 · 정면(거울 아래) 05 · 좌측 06</span></td></tr>" +
      "<tr><th>겹침</th><td>같은 번호에 여러 장이면 순번(1번째 = 맨 앞)으로 구분합니다</td></tr>" +
      "</table>" +
      '<div class="tpl2">' +
      '<button class="tpl-btn" data-act="zoom" data-src="templates/lobby_board_template.jpg" data-cap="공동현관 홀 게시판 번호판 01~12번">' +
      '<img src="templates/lobby_board_template.jpg" alt="공동현관 홀 번호판" loading="lazy">' +
      '<span class="tl">공동현관 홀 12칸<small>01~12번 배치</small></span></button>' +
      '<button class="tpl-btn" data-act="zoom" data-src="templates/elevator_board_template.jpg" data-cap="엘리베이터 게시판 E/V 01~06번">' +
      '<img src="templates/elevator_board_template.jpg" alt="엘리베이터 번호판" loading="lazy">' +
      '<span class="tl">엘리베이터 6곳<small>E/V 01~06번 배치</small></span></button>' +
      "</div>" +
      '<div class="f-hint" style="margin-top:7px">사진을 누르면 크게 볼 수 있습니다.</div></div>';
    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 4px"><h3>구역별 담당</h3></div><table class="itable">' +
      FAC.zones.map(function (z) {
        return "<tr><th>" + esc(z.name) + "</th><td>A조 " + esc(guardName("A", z.id) || "미지정") + " · B조 " + esc(guardName("B", z.id) || "미지정") +
          "<br><span style='color:var(--muted);font-weight:600'>" + esc(buildingListText(z.buildings)) + "</span></td></tr>";
      }).join("") + "</table></div>";
    h += '<div class="statcard"><div class="sec-h" style="margin:0 0 6px"><h3>게시판 관리 절차</h3></div><div class="proc">' +
      procRow("1", "등록", "관리자가 게시물을 등록합니다 (게시 대기)") +
      procRow("2", "게시 체크", "담당 구역에 게시한 뒤 체크하면 도면에 나타납니다") +
      procRow("3", "제거 체크", "기한이 되면 제거 후 체크합니다") +
      procRow("4", "보관함", "모든 구역 제거가 끝나면 자동으로 보관함으로 들어갑니다") +
      "</div></div>";
    return h;
  }

  /* ---------- slot sheet ---------- */
  function openSlotSheet() {
    var no = VIEW.no, coreKey = VIEW.core, locKey = VIEW.loc, slot = VIEW.slot;
    var b = buildingByNo(no);
    if (!b) return;
    var core = b.cores.filter(function (c) { return c.key === coreKey; })[0] || b.cores[0];
    var isElev = String(locKey).charAt(0) === "e";
    var elev = isElev ? core.elevators.filter(function (e) { return "e" + e.key === locKey; })[0] : null;
    var items = slotItems(no, core.key, locKey, slot);
    var locText = isElev
      ? "엘리베이터 " + (elev ? elev.name : "") + " · " + slotPos("elevator", slot) + " " + slot + "번"
      : locLabel(locKey) + " 공동현관 홀 · " + slot + "번";
    var html = "";
    if (!items.length) {
      html = '<div class="empty-box">이 번호는 비어 있습니다.<br>게시 완료 체크 전의 게시물은 이곳에 보이지 않습니다.</div>';
    } else {
      items.forEach(function (it, idx) {
        var n = it.notice;
        var ord = orderNum(it.order);
        html += '<article class="notice">' +
          '<div class="notice-order"' + (ord === 1 && items.length > 1 ? ' title="맨 앞"' : '') + '>' + ord + "번째</div>" +
          '<div class="notice-main">' +
          '<div class="notice-title">' + esc(n.title) + "</div>" +
          '<div class="notice-meta">' + statusPill(n) + testTag(n) + "</div>" +
          '<div class="notice-date" style="margin-top:6px">' + esc(statusText(n)) + "</div>" +
          '<div class="notice-date" style="margin-top:2px">게시 ' + dotDate(n.postedAt) + " · " + esc(n.category || "") + "</div>" +
          (n.memo ? '<div class="notice-memo">' + esc(n.memo) + "</div>" : "") +
          '<div style="display:flex;gap:6px;margin-top:8px">' +
          '<button class="mini-btn" data-act="open-notice" data-id="' + esc(n.id) + '">상세</button>' +
          (isAdmin() ? '<button class="mini-btn" data-act="dl-open" data-id="' + esc(n.id) + '">기한 변경</button>' : "") +
          "</div></div>" +
          (n.photo
            ? '<button class="thumb" data-act="zoom" data-src="' + esc(n.photo) + '" data-cap="' + esc(n.title) + '"><img src="' + esc(n.photo) + '" alt=""></button>'
            : '<div class="thumb noimg">사진<br>없음</div>') +
          "</article>";
      });
    }
    openSheet({ title: b.no + "동 " + core.name, sub: locText + " · 게시물 " + items.length + "장", html: html });
  }

  /* =========================================================
     FORMS (등록/수정)
     ========================================================= */
  var formState = null;   // { id, photo, photoIsNew }

  function openNoticeForm(base) {
    // base: 기존 게시물(수정) 또는 {} (신규)
    var isEdit = !!(base && base.id);
    var t = (base && base.targets && base.targets[0]) ? base.targets[0] : { buildings: "all", board: "lobby", floors: null, elevators: "all", slot: "01", order: 1 };
    formState = {
      id: isEdit ? base.id : null,
      photo: base && base.photo ? base.photo : null,
      photoIsNew: false,
      board: t.board || "lobby",
      scope: (t.buildings === "all" || !t.buildings) ? "all" : "pick",
      buildings: (t.buildings === "all" || !t.buildings) ? [] : t.buildings.map(Number),
      floors: (t.floors && t.floors.length) ? t.floors.slice() : null,
      elevators: (t.elevators && t.elevators !== "all") ? t.elevators.map(String) : "all",
      slot: pad2(t.slot || "01"),
      order: t.order || 1
    };
    renderForm(base || {});
  }
  function noticeDefaults(base) {
    return {
      title: base.title || "",
      category: base.category || "안내문",
      memo: base.memo || "",
      postedAt: base.postedAt || TODAY,
      deadline: base.deadline || "",
      permanent: !!base.permanent
    };
  }
  var formDefaults = null;

  function renderForm(base) {
    formDefaults = noticeDefaults(base);
    var isEdit = !!(base && base.id);
    var html = '';
    html += '<div class="fld"><label>제목 <span class="req">*</span></label>' +
      '<input class="f-in" id="fTitle" value="' + esc(formDefaults.title) + '" placeholder="예: 승강기 정기 점검 안내"></div>';
    html += '<div class="fld"><label>분류</label><div class="f-chips" id="fCat">' +
      CATEGORIES.map(function (c) {
        return '<button class="f-chip' + (c === formDefaults.category ? " on" : "") + '" data-act="f-cat" data-v="' + c + '">' + c + "</button>";
      }).join("") + "</div></div>";
    html += '<div class="fld"><label>사진 (자동 축소·압축, 최대 900px / JPEG)</label><div class="photo-box">' +
      '<div class="photo-prev" id="fPhotoPrev">' + (formState.photo ? '<img src="' + esc(formState.photo) + '" alt="">' : "사진<br>없음") + "</div>" +
      '<div class="photo-ctl">' +
      '<input type="file" accept="image/*" id="fPhoto" style="display:none">' +
      '<button class="btn line" data-ifile id="fPhotoBtn">사진 선택</button>' +
      '<button class="mini-btn" data-act="f-photo-clear">사진 지우기</button>' +
      '<div class="f-hint" id="fPhotoInfo">사진은 DB에 압축 저장됩니다. 용량을 줄여 무료 한도 안에서 운영합니다.</div>' +
      "</div></div></div>";

    html += '<div class="fld"><label>게시판 종류</label><div class="f-chips" id="fBoard">' +
      '<button class="f-chip' + (formState.board === "lobby" ? " on" : "") + '" data-act="f-board" data-v="lobby">공동현관 홀</button>' +
      '<button class="f-chip' + (formState.board === "elevator" ? " on" : "") + '" data-act="f-board" data-v="elevator">엘리베이터</button>' +
      "</div></div>";

    html += '<div class="fld"><label>게시 범위 <span class="req">*</span></label><div class="f-chips" id="fScope">' +
      '<button class="f-chip' + (formState.scope === "all" ? " on" : "") + '" data-act="f-scope" data-v="all">전체 동</button>' +
      '<button class="f-chip' + (formState.scope === "zone" ? " on" : "") + '" data-act="f-scope" data-v="zone">구역으로</button>' +
      '<button class="f-chip' + (formState.scope === "pick" ? " on" : "") + '" data-act="f-scope" data-v="pick">동 선택</button>' +
      "</div>";
    html += '<div id="fScopeBody" style="margin-top:7px">' + scopeBodyHtml() + "</div></div>";

    html += '<div class="fld"><label>' + (formState.board === "elevator" ? "호기" : "층") + "</label><div class=\"f-chips\" id=\"fLoc\">" + locChipsHtml() + "</div></div>";

    var slotsMax = formState.board === "elevator" ? 6 : 12;
    html += '<div class="fld"><label>게시 번호 <span class="req">*</span></label><div class="f-grid" id="fSlot">';
    for (var i = 1; i <= slotsMax; i++) {
      var s = pad2(i);
      html += '<button class="f-chip' + (formState.slot === s ? " on" : "") + '" data-act="f-slot" data-v="' + s + '">' + s + "</button>";
    }
    html += "</div>";
    if (formState.board === "elevator") {
      html += '<div class="f-hint">우측 액자 01~03 · 우측 액자 위 04 · 정면(거울 아래) 05 · 좌측 06</div>';
    }
    html += "</div>";

    html += '<div class="fld"><label>겹침 순번</label>' + orderFieldHtml(isEdit) + "</div>";

    html += '<div class="fld"><label>게시 시작일</label><input type="date" class="f-in" id="fPosted" value="' + esc(formDefaults.postedAt) + '"></div>';
    html += '<div class="fld"><label>기한 <span class="req">*</span></label>' +
      '<div class="f-row"><input type="date" class="f-in" id="fDeadline" value="' + esc(formDefaults.deadline) + '">' +
      '<button class="btn line" data-act="f-perm" id="fPerm" style="flex:0 0 auto">' + (formDefaults.permanent ? "상시 ∞ (해제)" : "상시 ∞") + "</button></div>" +
      '<div class="f-hint">상시 게시물은 제거 목록에 오르지 않고, 관리자가 직접 제거 처리할 때까지 유지됩니다.</div></div>';

    html += '<div class="fld"><label>메모 (선택)</label><textarea class="f-ta" id="fMemo" placeholder="현장 메모">' + esc(formDefaults.memo) + "</textarea></div>";

    html += '<div class="form-actions"><button class="btn line" data-act="close-sheet" style="flex:1">취소</button>' +
      '<button class="btn solid" data-act="f-save" style="flex:1.4">' + (isEdit ? "수정 저장" : "등록 (게시 대기)") + "</button></div>";

    openSheet({
      title: isEdit ? "게시물 수정" : "새 게시물 등록",
      sub: isEdit ? "수정해도 게시 기록은 유지됩니다" : "등록 후 게시 체크 전까지 도면에 표시되지 않습니다",
      html: html, form: true,
      onMount: function (sh) {
        var inp = sh.querySelector("#fPhoto");
        var btn = sh.querySelector("#fPhotoBtn");
        if (btn) btn.addEventListener("click", function (e) { e.preventDefault(); inp.click(); });
        if (inp) inp.addEventListener("change", function () {
          var f = inp.files && inp.files[0];
          if (!f) return;
          toast("사진 압축 중…");
          compressImage(f, function (data, kb) {
            formState.photo = data;
            formState.photoIsNew = true;
            var prev = document.getElementById("fPhotoPrev");
            if (prev) prev.innerHTML = '<img src="' + data + '" alt="">';
            var info = document.getElementById("fPhotoInfo");
            if (info) info.textContent = "압축 완료 · 약 " + kb + "KB (DB에 함께 저장됩니다)";
            toast("사진 준비 완료 (" + kb + "KB)");
          });
        });
      }
    });
  }
  function scopeBodyHtml() {
    if (formState.scope === "all") {
      return '<div class="f-hint">전체 ' + FAC.buildings.length + "개동 · 정문/후문A/후문B 모두 게시 (구역별 게시 체크 필요)</div>";
    }
    if (formState.scope === "zone") {
      return '<div class="f-chips">' + FAC.zones.map(function (z) {
        var on = formState.buildings.length && z.buildings.every(function (b) { return formState.buildings.indexOf(b) >= 0; });
        return '<button class="f-chip' + (on ? " on" : "") + '" data-act="f-zone" data-v="' + z.id + '">' + esc(z.name) + " (" + z.buildings.length + "동)</button>";
      }).join("") + "</div>";
    }
    return '<div class="f-grid" style="grid-template-columns:repeat(6,1fr)">' + FAC.buildings.map(function (b) {
      var on = formState.buildings.indexOf(b.no) >= 0;
      return '<button class="f-chip' + (on ? " on" : "") + '" data-act="f-bld" data-v="' + b.no + '">' + b.no + "</button>";
    }).join("") + "</div>";
  }
  function locChipsHtml() {
    if (formState.board === "elevator") {
      var out = '<button class="f-chip' + (formState.elevators === "all" ? " on" : "") + '" data-act="f-loc" data-v="all">전체 호기</button>';
      ["1", "2"].forEach(function (k) {
        var on = formState.elevators !== "all" && formState.elevators.indexOf(k) >= 0;
        out += '<button class="f-chip' + (on ? " on" : "") + '" data-act="f-loc" data-v="' + k + '">' + k + "호기</button>";
      });
      return out;
    }
    return FAC.boards.lobby.floors.map(function (f) {
      var on = !formState.floors || formState.floors.indexOf(f) >= 0;
      return '<button class="f-chip' + (on ? " on" : "") + '" data-act="f-loc" data-v="' + f + '">' + f + "</button>";
    }).join("");
  }
  function refreshFormParts() {
    var scopeBody = document.getElementById("fScopeBody");
    if (scopeBody) scopeBody.innerHTML = scopeBodyHtml();
    var locBox = document.getElementById("fLoc");
    if (locBox) locBox.innerHTML = locChipsHtml();
    var orderBox = document.getElementById("fOrderWrap");
    if (orderBox) orderBox.outerHTML = orderFieldHtml(!!formState.id);
  }

  /* 겹침 순번 칸 — 신규는 자동(1번째), 수정은 직접 고르기 */
  function orderFieldHtml(isEdit) {
    var here = [];
    try { here = stackedHere(formTarget(), formState.id); } catch (e) { here = []; }
    var preview = here.length
      ? '<div class="f-hint" style="margin-top:5px">지금 이 자리: ' + here.map(function (it) {
          return esc(it.notice.title) + "(" + it.order + "번째)";
        }).join(" · ") + "</div>"
      : '<div class="f-hint" style="margin-top:5px">지금 이 자리에 겹쳐 있는 게시물은 없습니다.</div>';
    if (!isEdit) {
      var n = here.length;
      return '<div id="fOrderWrap"><div class="f-chips" id="fOrder">' +
        '<button class="f-chip on" data-act="f-order" data-v="1">1번째 (자동)</button></div>' +
        '<div class="f-hint">신규는 항상 <b>맨 앞(1번째)</b>로 들어가고, 이 자리에 이미 있는 게시물은 한 칸씩 뒤로 밀립니다' +
        (n === 1 ? " (지금 1장 → 2번째로 밀림)" : n > 1 ? " (지금 " + n + "장 → 2~" + (n + 1) + "번째로 밀림)" : "") + ".</div>" +
        preview + "</div>";
    }
    var max = Math.max(3, orderNum(formState.order));
    var chips = [];
    for (var o = 1; o <= max; o++) {
      chips.push('<button class="f-chip' + (orderNum(formState.order) === o ? " on" : "") +
        '" data-act="f-order" data-v="' + o + '">' + o + "번째</button>");
    }
    return '<div id="fOrderWrap"><div class="f-chips" id="fOrder">' + chips.join("") + "</div>" +
      '<div class="f-hint">1번째가 맨 앞입니다. 새로 등록할 때는 자동으로 1번째가 되고 기존 게시물이 뒤로 밀립니다.</div>' +
      preview + "</div>";
  }

  function compressImage(file, cb) {
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      var targetBytes = 118000;            // ≈115KB 이하 목표 (Base64 길이 기준 160000자)
      var w = Math.min(900, img.width);
      var h = Math.round(img.height * (w / img.width));
      var q = 0.72, tries = 0, data = "";
      while (tries < 12) {
        var canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        var ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        data = canvas.toDataURL("image/jpeg", q);
        if (data.length <= targetBytes * 1.36) break;
        tries++;
        if (q > 0.42) q = Math.max(0.4, q - 0.08);
        else { w = Math.round(w * 0.85); h = Math.round(h * 0.85); q = 0.62; }
      }
      URL.revokeObjectURL(url);
      cb(data, Math.round((data.length * 3 / 4) / 1024), w, h);
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast("사진을 읽지 못했습니다"); };
    img.src = url;
  }

  /* =========================================================
     사진 제목 1차 OCR — Tesseract.js(무료·CDN) 로 사진에서 제목 후보를 읽는다.
     · 사진을 올리면 자동으로 1차 추출 → 제목칸에 채우고 「확인 후 저장」 안내
     · 사용자가 이미 제목을 적어 둔 경우에는 덮지 않고 「이 제목 넣기」 버튼만 둔다
     · 라이브러리·언어 데이터 내려받기 실패(오프라인 등)에는 막지 않고 직접 입력으로 넘어간다
     ========================================================= */
  var OCR_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  var OCR_LANG_PATH = "https://tessdata.projectnaptha.com/4.0.0_fast";   // kor 빠른 버전(1.1MB)
  var ocrLibPromise = null;
  var ocrSeq = 0;

  /* OCR 입력용 사진 — 저장용(900px)과 따로, 원본에서 **상단 35%(머리글+제목 영역)**만
     가로 1600px 이상으로 잘라 그레이스케일·대비 보정한 JPEG를 만든다.
     (작은 「제 목 :」 글씨가 뭉개지지 않고, 아래 표를 읽지 않아 오히려 빠르고 정확하다) */
  var OCR_CROP_TOP = 0.35;
  var OCR_CROP_MINW = 1600;
  var OCR_CROP_MAXW = 2200;
  function ocrCropImage(file, cb) {
    var img = new Image();
    var url = URL.createObjectURL(file);
    var done = false;
    var MAXW = (typeof window !== "undefined" && window.__ocrMaxW) ? (Number(window.__ocrMaxW) || OCR_CROP_MAXW) : OCR_CROP_MAXW;
    var MODE = (typeof window !== "undefined" && window.__ocrMode) ? String(window.__ocrMode) : "gray";
    function finish(data) {
      if (done) return;
      done = true;
      try { URL.revokeObjectURL(url); } catch (e) {}
      cb(data || "");
    }
    img.onload = function () {
      try {
        var W = img.width || 0, H = img.height || 0;
        if (!W || !H) { finish(""); return; }
        var scale = Math.min(MAXW, Math.max(OCR_CROP_MINW, W)) / W;
        var cw = Math.max(1, Math.round(W * scale));
        var ch = Math.max(1, Math.round(H * OCR_CROP_TOP));
        var oh = Math.max(1, Math.round(ch * scale));
        var canvas = document.createElement("canvas");
        canvas.width = cw; canvas.height = oh;
        var ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cw, oh);
        ctx.drawImage(img, 0, 0, W, ch, 0, 0, cw, oh);
        if (MODE === "plain") { finish(canvas.toDataURL("image/jpeg", 0.9)); return; }
        /* 그레이스케일 + 대비 보정: 형광등 아래 휴대폰 사진의 회색 배경을 흰색에 가깝게 */
        var id = ctx.getImageData(0, 0, cw, oh);
        var d = id.data, p, v;
        var hist = new Uint32Array(256);
        for (p = 0; p < d.length; p += 4) {
          v = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) | 0;
          d[p] = d[p + 1] = d[p + 2] = v;
          hist[v]++;
        }
        var total = cw * oh;
        function pct(q) {
          var acc = 0, t = total * q;
          for (var i = 0; i < 256; i++) { acc += hist[i]; if (acc >= t) return i; }
          return 255;
        }
        var lo = pct(0.02), hi = pct(0.98);
        if (hi - lo < 16) { lo = 0; hi = 255; }
        var lut = new Uint8Array(256);
        if (MODE === "bw") {
          /* Otsu 이진화 — 획을 검정/흰색으로 또렷하게 */
          var sum = 0; for (var q = 0; q < 256; q++) sum += q * hist[q];
          var sumB = 0, wB = 0, best = 0, thr = 128;
          for (var t2 = 0; t2 < 256; t2++) {
            wB += hist[t2]; if (!wB) continue;
            var wF = total - wB; if (!wF) break;
            sumB += t2 * hist[t2];
            var mB = sumB / wB, mF = (sum - sumB) / wF;
            var v2 = wB * wF * (mB - mF) * (mB - mF);
            if (v2 > best) { best = v2; thr = t2; }
          }
          for (var u2 = 0; u2 < 256; u2++) lut[u2] = u2 <= thr ? 0 : 255;
        } else {
          for (var u = 0; u < 256; u++) {
            var x = (u - lo) * 255 / (hi - lo);
            x = (x - 120) * 1.35 + 120;            // 가운데 기준 대비 — 글자는 진하게, 종이는 흰색으로
            lut[u] = x < 0 ? 0 : (x > 255 ? 255 : x);
          }
        }
        for (p = 0; p < d.length; p += 4) { var g = lut[d[p]]; d[p] = d[p + 1] = d[p + 2] = g; }
        ctx.putImageData(id, 0, 0);
        finish(canvas.toDataURL("image/jpeg", 0.9));
      } catch (e) {
        finish("");
      }
    };
    img.onerror = function () { finish(""); };
    img.src = url;
  }

  /* OCR 결과 줄 → 제목 후보 (DOM 없이 돌아가는 순수 함수 · 테스트 대상) */
  function ocrClean(s) {
    return String(s == null ? "" : s)
      .replace(/[|｜]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s:：·•\-–—_~^*=<>\[\]{}"'`]+/, "")
      .replace(/[\s:：·•\-–—_~^*=<>{}"'`]+$/, "")
      .replace(/^[ㄱ-ㅎㅏ-ㅣ\s]+/, "")      // OCR이 남기는 낱개 자모
      .replace(/[ㄱ-ㅎㅏ-ㅣ\s]+$/, "")
      .trim();
  }
  function ocrTrimTitle(s) {
    var t = String(s || "").replace(/\s+/g, " ").trim();
    if (t.length > 60) t = t.slice(0, 60).replace(/\s+\S*$/, "");
    return t;
  }
  function ocrFlat(s) { return String(s || "").replace(/\s+/g, ""); }
  /* 머리글 — 단지 이름·「안 내 문」·「공 고 문」은 제목이 아니다(무조건 제외) */
  function ocrHeader(s) {
    var flat = ocrFlat(s);
    if (!flat) return false;
    if (/(풍경채|풍경재|제일풍경채)/.test(flat)) return true;
    if (/(안내문|공고문|공지사항|알림마당)/.test(flat)) return true;
    return false;
  }
  /* 결재란(담당·과장·소장 …)의 짧은 단어·숫자는 제목이 아니다 */
  function ocrApproval(s) {
    var flat = ocrFlat(s);
    if (!flat) return false;
    if (/^(담당|담당자|과장|소장|팀장|주임|기사|반장|책임|결재|결재란|시설과장|관리과장|관리소장|입주자대표회의|대표회의|관리사무소)$/.test(flat)) return true;
    if (flat.length <= 8 && /(담당|과장|소장|결재)/.test(flat)) return true;
    return false;
  }
  function ocrGeneric(s) {
    var flat = ocrFlat(s);
    if (/^(안내문|공고문?|알림마당|알림|게시문|통지문?|안내|공지|공지사항)$/.test(flat)) return true;
    /* 「풍경채 안내문」처럼 머리글만 있는 줄 (「…공고」 같은 제목은 살린다) */
    return flat.length <= 8 && /(안내문|공고문|공지사항)$/.test(flat);
  }
  /* 표의 한 줄(날짜·동 범위·칸 구분선)은 제목이 아니다 */
  function ocrTableish(s) {
    var t = String(s || "");
    if (/[|｜ㅣ]/.test(t)) return true;
    if (/^\s*\d{2,4}\s*[.\-/]\s*\d{1,2}/.test(t)) return true;
    if (/\d{1,3}\s*동\s*[~\-∼]\s*\d{1,3}\s*동/.test(t)) return true;
    if (/^[\d\s.~:()\-]+$/.test(t)) return true;
    return false;
  }
  function ocrMostlyDigits(s) {
    var t = String(s || "");
    var d = (t.match(/[0-9]/g) || []).length;
    var k = (t.match(/[가-힣A-Za-z]/g) || []).length;
    return k < 2 && d > 0;
  }
  function ocrFooter(s, y, pageH) {
    return !!pageH && y > pageH * 0.6 && /(관리사무소|아파트|APT|입주자대표|대표회의|경비실)/i.test(String(s || ""));
  }
  /* 「제 목 :」 라벨이 있으면 그 뒤 문구를, 라벨만 있으면 바로 다음 줄을 제목으로 본다 */
  function ocrLabelTitle(L, i) {
    var t = L[i] && L[i].t;
    if (!t) return "";
    var m = t.match(/^제\s*목\s*[:：]?\s*(.*)$/) || t.match(/제\s*목\s*[:：]\s*(.*)$/);
    if (!m) return "";
    var rest = ocrClean(m[1]);
    if (rest.length >= 2 && !ocrMostlyDigits(rest) && !ocrGeneric(rest)) return ocrTrimTitle(rest);
    var nx = L[i + 1];
    if (nx && nx.t.length >= 2 && !ocrGeneric(nx.t) && !ocrHeader(nx.t) && !ocrApproval(nx.t) &&
        !ocrMostlyDigits(nx.t) && !ocrTableish(nx.t)) return ocrTrimTitle(nx.t);
    return "";
  }
  /* OCR이 「제 목 :」을 「멕 께 목 :」처럼 흐리게 읽어도 라벨 조각을 떼어낸다 */
  function ocrDropLabel(s) {
    var t = String(s || "");
    var m = t.match(/^(.{0,4}?)\s*목\s*[:：]\s*(.+)$/);
    if (!m) return t;
    if (ocrFlat(m[1]).length > 3) return t;   // 본문 문장(… 목적 : …)은 건드리지 않는다
    var rest = ocrClean(m[2]);
    return rest.length >= 2 ? rest : t;
  }
  /* payload: { lines:[{text,height,top,confidence}], text, height, crop } */
  function ocrTitleCandidate(payload) {
    var src = (payload && payload.lines) || [];
    var L = [];
    src.forEach(function (l) {
      var t = ocrClean(l && l.text);
      if (!t) return;
      L.push({ t: t, h: Number(l.height) || 0, y: Number(l.top) || 0, c: Number(l.confidence) || 0, k: L.length });
    });
    if (!L.length && payload && payload.text) {
      String(payload.text).split(/\r?\n/).forEach(function (ln) {
        var t = ocrClean(ln);
        if (t) L.push({ t: t, h: 0, y: L.length, c: 0, k: L.length });
      });
    }
    if (!L.length) return "";
    var pageH = Number(payload && payload.height) || 0;
    var crop = !!(payload && payload.crop);   // 위쪽만 잘라 넣은 입력: 하단(0.62·관리사무소) 규칙은 쓰지 않는다
    /* 0) 머리글(「안 내 문」·단지 이름) 위치 — 그 줄은 건너뛰고 그 아래부터 찾는다 */
    var anchor = -1;
    for (var ai = 0; ai < L.length; ai++) {
      if (!ocrHeader(L[ai].t)) continue;
      if (pageH && L[ai].y > pageH * 0.5) continue;    // 본문 가운데의 같은 낱말은 머리글로 보지 않는다
      anchor = ai;
      break;
    }
    /* 1) 「제 목 : …」 라벨 — 머리글 아래를 먼저, 없으면 나머지 줄 */
    var order = [];
    for (var oi = anchor + 1; oi < L.length; oi++) order.push(oi);
    for (var oj = 0; oj <= anchor; oj++) order.push(oj);
    for (var ok = 0; ok < order.length; ok++) {
      var got = ocrLabelTitle(L, order[ok]);
      if (got) return got;
    }
    /* 2) 라벨이 없으면 머리글 아래의 실질 제목 줄(표·날짜·결재란·머리글 제외) */
    function keep(x) {
      if (x.t.length < 2) return false;
      if (ocrHeader(x.t)) return false;
      if (ocrGeneric(x.t)) return false;
      if (ocrApproval(x.t)) return false;
      if (ocrMostlyDigits(x.t)) return false;
      if (ocrTableish(x.t)) return false;
      if (x.c && x.c < 35) return false;
      if (!crop && pageH && x.y > pageH * 0.62) return false;
      if (!crop && ocrFooter(x.t, x.y, pageH)) return false;
      return true;
    }
    var usable = L.filter(keep);
    if (!usable.length) {
      usable = L.filter(function (x) {
        return x.t.length >= 2 && !ocrHeader(x.t) && !ocrGeneric(x.t) && !ocrMostlyDigits(x.t) && !ocrApproval(x.t);
      });
    }
    if (!usable.length) return "";
    var best = null;
    var below = anchor >= 0 ? usable.filter(function (x) { return x.k > anchor; }) : [];
    if (below.length) {
      /* 머리글 바로 아래에서 제목 크기(가장 큰 글씨의 62% 이상)인 줄 중 맨 위 */
      var maxB = 0;
      below.forEach(function (x) { if (x.h > maxB) maxB = x.h; });
      var poolB = maxB > 0 ? below.filter(function (x) { return x.h >= maxB * 0.62; }) : below;
      poolB.sort(function (a, b) { return (a.y - b.y) || (b.h - a.h) || (a.k - b.k); });
      best = poolB[0];
    } else {
      var maxH = 0;
      usable.forEach(function (x) { if (x.h > maxH) maxH = x.h; });
      var pool = maxH > 0 ? usable.filter(function (x) { return x.h >= maxH * 0.62; }) : usable;
      pool.sort(function (a, b) { return (b.h - a.h) || (a.y - b.y) || (a.k - b.k); });
      best = pool[0];
    }
    var out = best.t;
    /* 같은 크기로 바로 아래 이어진 줄은 제목이 두 줄인 경우로 보고 붙인다 */
    var after = null;
    usable.forEach(function (x) {
      if (x === best) return;
      if (x.y > best.y && (!after || x.y < after.y)) after = x;
    });
    if (after && after.h >= Math.max(1, best.h) * 0.75 && after.h <= best.h * 1.4) {
      var joined = out + " " + after.t;
      if (joined.length <= 46 && !/^[0-9.\-~\s]+$/.test(after.t)) out = joined;
    }
    return ocrTrimTitle(ocrDropLabel(out));
  }
  /* 이미 적어 둔 제목이 있으면 덮어쓰지 않는다 (테스트 대상) */
  function ocrFieldDecision(typed, cand) {
    var cur = String(typed || "").trim();
    if (!cand) return { fill: false, state: "empty" };
    if (!cur) return { fill: true, state: "done" };
    return { fill: false, state: "done" };
  }
  /* Tesseract.js 결과 → 줄 목록 */
  function ocrLinesFrom(data) {
    var out = [];
    ((data && data.blocks) || []).forEach(function (b) {
      (b.paragraphs || []).forEach(function (p) {
        (p.lines || []).forEach(function (l) {
          var bb = l.bbox || {};
          var t = String(l.text || "").replace(/\s+/g, " ").trim();
          if (!t) return;
          out.push({
            text: t,
            height: (bb.y1 || 0) - (bb.y0 || 0),
            top: bb.y0 || 0,
            confidence: l.confidence || 0
          });
        });
      });
    });
    return out;
  }
  function ocrPageHeight(lines, data) {
    var h = 0;
    ((data && data.blocks) || []).forEach(function (b) {
      var bb = b.bbox || {};
      if ((bb.y1 || 0) > h) h = bb.y1 || 0;
    });
    lines.forEach(function (l) { if (l.top + l.height > h) h = l.top + l.height; });
    return h;
  }
  function ocrLoadLib() {
    var W = (typeof window !== "undefined") ? window : null;
    if (!W) return Promise.reject(new Error("no window"));
    if (W.Tesseract) return Promise.resolve(W.Tesseract);
    if (ocrLibPromise) return ocrLibPromise;
    ocrLibPromise = new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = OCR_CDN;
      s.async = true;
      s.onload = function () {
        if (W.Tesseract) res(W.Tesseract);
        else { ocrLibPromise = null; rej(new Error("OCR 라이브러리를 열지 못했습니다")); }
      };
      s.onerror = function () { ocrLibPromise = null; rej(new Error("OCR 라이브러리를 내려받지 못했습니다")); };
      document.head.appendChild(s);
      setTimeout(function () { if (!W.Tesseract) { ocrLibPromise = null; rej(new Error("OCR 라이브러리 응답 없음")); } }, 20000);
    });
    return ocrLibPromise;
  }
  function nfNoteParts() {
    nfEnsure();
    var st = NF.ocrState || "idle";
    var cls = "ocr-note", html = "";
    if (st === "reading") {
      html = "사진에서 제목 읽는 중…" +
        (NF.ocrStage || NF.ocrPct ? ' <span class="ocr-sub">' + esc((NF.ocrStage || "") + (NF.ocrPct ? " " + NF.ocrPct + "%" : "")) + "</span>" : "");
    } else if (st === "done") {
      if (NF.ocrApplied) {
        cls += " ok";
        html = "사진에서 읽은 제목을 넣었습니다. <b>맞으면 그대로 저장, 틀리면 고친 뒤 저장</b>하세요." +
          (NF.ocrTitle ? '<div class="ocr-sub" style="margin-top:3px">읽은 제목: ' + esc(NF.ocrTitle) + "</div>" : "");
      } else {
        html = "사진에서 읽은 제목: <b>" + esc(NF.ocrTitle) + "</b>" +
          '<div class="ocr-sub" style="margin-top:3px">이미 적어 둔 제목이 있어 그대로 두었습니다.</div>';
      }
      html += '<div class="ocr-btns">' +
        (NF.ocrApplied ? "" : '<button data-act="nf-ocr-use">이 제목 넣기</button>') +
        '<button data-act="nf-ocr-retry">다시 읽기</button></div>';
    } else if (st === "empty") {
      cls += " warn";
      html = "사진에서 제목을 찾지 못했습니다. 직접 입력하세요." +
        '<div class="ocr-btns"><button data-act="nf-ocr-retry">다시 읽기</button></div>';
    } else if (st === "fail") {
      cls += " warn";
      html = "제목 자동 읽기를 하지 못했습니다(오프라인일 수 있습니다). 직접 입력하세요." +
        '<div class="ocr-btns"><button data-act="nf-ocr-retry">다시 읽기</button></div>';
    } else {
      return { cls: "ocr-note", html: "", hidden: true };
    }
    return { cls: cls, html: html, hidden: false };
  }
  function nfNoteHtml() {
    var p = nfNoteParts();
    return '<div id="nfNote" class="' + p.cls + '"' + (p.hidden ? " style=\"display:none\"" : "") + ">" + p.html + "</div>";
  }
  function ocrRenderNote() {
    var el = document.getElementById("nfNote");
    if (!el) return;
    var p = nfNoteParts();
    el.className = p.cls;
    el.style.display = p.hidden ? "none" : "";
    el.innerHTML = p.html;
  }
  function nfOcrRead() {
    nfEnsure();
    if (!NF.photo) return;
    var seq = ++ocrSeq;
    NF.ocrState = "reading";
    NF.ocrStage = ""; NF.ocrPct = 0; NF.ocrTitle = ""; NF.ocrApplied = false;
    ocrRenderNote();
    var worker = null;
    ocrLoadLib().then(function (T) {
      return T.createWorker("kor", 1, {
        langPath: (typeof window !== "undefined" && window.__ocrLang) ? String(window.__ocrLang) : OCR_LANG_PATH,
        logger: function (m) {
          if (seq !== ocrSeq) return;
          if (!m) return;
          if (m.status === "recognizing text") {
            NF.ocrStage = "";
            NF.ocrPct = Math.round((m.progress || 0) * 100);
          } else if (m.status === "loading language traineddata") {
            NF.ocrStage = "언어 데이터 준비 중";
          } else if (m.status === "initializing api" || m.status === "initializing tesseract") {
            NF.ocrStage = "인식기 준비 중";
          }
          ocrRenderNote();
        }
      });
    }).then(function (w) {
      worker = w;
      /* 한글만으로 인식하면 「제 목 : …」 줄을 훨씬 잘 읽는다(eng를 섞으면 한글이 깨진다).
         PSM 3(자동 페이지 분할)도 함께 지정한다.
         입력은 상단 35% 고해상도 크롭(NF.ocrImg)을 우선 쓰고, 없으면 저장 사진으로 돌린다. */
      var src = NF.ocrImg || NF.photo;
      NF.ocrCrop = !!NF.ocrImg;
      /* 상단 크롭 한 덩어리는 PSM 6(한 블록), 사진 전체는 PSM 3(자동 페이지) */
      var psm = (typeof window !== "undefined" && window.__ocrPsm) ? String(window.__ocrPsm) : (NF.ocrCrop ? "6" : "3");
      return w.setParameters({ tessedit_pageseg_mode: psm }).then(function () {
        return w.recognize(src, {}, { blocks: true, text: true });
      });
    }).then(function (r) {
      var data = (r && r.data) || {};
      var lines = ocrLinesFrom(data);
      /* 개발자 진단용 — 브라우저 콘솔에서 window.__ocrDbg 로 OCR 원문 확인 */
      if (typeof window !== "undefined") {
        window.__ocrDbg = { crop: !!NF.ocrCrop, img: (NF.ocrImg || "").length, text: String(data.text || ""), lines: lines };
      }
      var pageH = ocrPageHeight(lines, data);
      var cand = ocrTitleCandidate({ lines: lines, text: data.text || "", height: pageH, crop: !!NF.ocrCrop });
      if (seq !== ocrSeq) return;
      var el = document.getElementById("nfTitle");
      var typed = el ? el.value : (NF.title || "");
      var dec = ocrFieldDecision(typed, cand);
      NF.ocrTitle = cand || "";
      NF.ocrState = dec.state;
      NF.ocrApplied = false;
      if (dec.fill) {
        NF.title = cand;
        NF.ocrApplied = true;
        if (el) el.value = cand;
      }
      ocrRenderNote();
      if (dec.fill) toast("사진에서 제목을 읽었습니다 · 확인 후 저장하세요");
    }).catch(function () {
      if (seq !== ocrSeq) return;
      NF.ocrState = "fail";
      NF.ocrStage = ""; NF.ocrPct = 0;
      ocrRenderNote();
    }).then(function () {
      if (worker) { try { worker.terminate(); } catch (e) {} }
    });
  }
  function nfOcrUse() {
    nfEnsure();
    if (!NF.ocrTitle) return;
    NF.title = NF.ocrTitle;
    NF.ocrApplied = true;
    var el = document.getElementById("nfTitle");
    if (el) el.value = NF.ocrTitle;
    ocrRenderNote();
  }

  function formTarget() {
    var t = { board: formState.board, slot: formState.slot, order: formState.order };
    if (formState.scope === "all") t.buildings = "all";
    else t.buildings = formState.buildings.slice().sort(function (a, b) { return a - b; });
    if (formState.board === "lobby") {
      t.floors = formState.floors && formState.floors.length ? formState.floors.slice() : FAC.boards.lobby.floors.slice();
    } else {
      t.elevators = formState.elevators;
    }
    return t;
  }

  function saveNoticeForm() {
    var title = (document.getElementById("fTitle") || {}).value || "";
    title = title.trim();
    if (!title) { toast("제목을 입력하세요"); return; }
    var deadline = (document.getElementById("fDeadline") || {}).value || "";
    var posted = (document.getElementById("fPosted") || {}).value || TODAY;
    var memo = (document.getElementById("fMemo") || {}).value || "";
    if (!formDefaults.permanent && !deadline) { toast("기한을 정하거나 상시로 설정하세요"); return; }
    if (formState.scope !== "all" && !formState.buildings.length) { toast("게시할 동을 하나 이상 고르세요"); return; }
    var target = formTarget();
    var id = formState.id || newId();
    var existing = getNotice(id);
    if (!existing) target.order = 1;      // 신규는 항상 맨 앞(1번째)
    var payload = {
      id: id,
      title: title,
      category: formDefaults.category,
      memo: memo.trim(),
      postedAt: posted,
      deadline: formDefaults.permanent ? null : deadline,
      permanent: !!formDefaults.permanent,
      targets: [target],
      photo: formState.photo || null,
      updatedAt: nowTs()
    };
    if (!existing) {
      payload.status = "pending_attach";
      payload.createdAt = nowTs();
      payload.createdBy = SESSION.admin || "관리자";
      payload.attach = null;
      payload.detach = null;
      payload.archivedAt = null;
      payload.isTest = false;
    }
    var btn = document.querySelector('[data-act="f-save"]');
    if (btn) { btn.disabled = true; btn.textContent = "저장 중…"; }
    // 신규 등록: 같은 자리(게시판+번호+겹치는 층/호기+겹치는 동)의 기존 활성 게시물을
    // 한 칸씩 뒤로 밀고(1→2, 2→3) 새 게시물을 1번째로 넣는다.
    // 순서가 어긋나지 않게 기존 게시물의 order 변경과 신규 게시물 저장을 한 번의 update()로 보낸다.
    var save = buildNoticeUpdates(id, payload, target, existing);
    fbUpdate(save.updates).then(function (ok) {
      if (!ok) { if (btn) { btn.disabled = false; btn.textContent = "다시 저장"; } return; }
      writeLog({
        noticeId: id, type: existing ? "edit" : "create", by: SESSION.admin || "관리자", at: nowTs(), title: title,
        place: targetShort(target), pushed: save.pushed.length
      });
      closeSheet();
      if (existing) { toast("수정했습니다"); return; }
      toast("등록했습니다 · " + targetShort(target) + " 1번째" +
        (save.pushed.length ? " (기존 " + save.pushed.length + "건 뒤로 밀림)" : ""));
    });
  }

  /* 저장할 update 맵 — 신규면 같은 자리 기존 게시물을 밀어내고 새 게시물을 1번째로 넣는다 */
  function buildNoticeUpdates(id, payload, target, existing) {
    var updates = {}, pushed = [];
    if (!existing) {
      var shift = pushOrdersForNew([target], id);
      updates = shift.updates;
      pushed = shift.pushed;
    }
    updates[DB_ROOT + "/notices/" + id] = Object.assign({}, existing || {}, payload);
    return { updates: updates, pushed: pushed };
  }

  /* ---------- settings ---------- */
  function openSettings() {
    var html = '<div class="fld"><label>관리자 이름</label><div class="f-row">' +
      '<input class="f-in" id="sAdmin0" value="' + esc((CFG.admins || [])[0] || "") + '">' +
      '<input class="f-in" id="sAdmin1" value="' + esc((CFG.admins || [])[1] || "") + '"></div></div>';
    html += '<div class="fld"><label>조·구역 담당자</label>';
    ["A", "B"].forEach(function (t) {
      html += '<div style="display:grid;grid-template-columns:34px 1fr 1fr 1fr;gap:5px;margin-bottom:5px;align-items:center">' +
        '<div class="team-tag">' + t + "조</div>";
      FAC.zones.forEach(function (z) {
        html += '<input class="f-in" style="padding:8px;font-size:.78rem" data-team="' + t + '" data-zone="' + z.id + '" value="' + esc(guardName(t, z.id)) + '" placeholder="' + esc(z.name) + '">';
      });
      html += "</div>";
    });
    html += '<div class="f-hint">이름을 바꾸면 게시·제거 담당자 표시가 함께 바뀝니다.</div></div>';
    html += '<div class="fld"><label>관리자 암호 변경 (선택)</label><div class="f-row">' +
      '<input class="f-in" type="password" id="sPin1" autocomplete="new-password" maxlength="40" placeholder="새 암호">' +
      '<input class="f-in" type="password" id="sPin2" autocomplete="new-password" maxlength="40" placeholder="한 번 더"></div>' +
      '<div class="f-hint">비워두면 그대로 유지됩니다. 4자 이상, 영문·숫자·기호 모두 됩니다. 암호는 평문이 아니라 해시로 저장됩니다.</div></div>';
    html += '<div class="form-actions"><button class="btn line" data-act="close-sheet" style="flex:1">취소</button>' +
      '<button class="btn solid" data-act="s-save" style="flex:1.3">설정 저장</button></div>';
    html += '<div style="margin-top:18px;border-top:1px dashed var(--line);padding-top:12px">' +
      '<div style="font-size:.76rem;font-weight:800;margin-bottom:6px">데이터</div>' +
      '<button class="btn line wide" data-act="export-json" style="margin-bottom:6px">전체 데이터 내보내기 (JSON 복사)</button>' +
      '<button class="btn danger wide" data-act="del-test">테스트 데이터 일괄 삭제</button>' +
      '<div class="f-hint" style="margin-top:6px">Database: grandfirst-board-default-rtdb (asia-southeast1) · Spark 무료 요금제</div></div>';
    openSheet({ title: "관리자 설정", sub: "담당자·암호·데이터", html: html, form: true });
  }
  async function saveSettings() {
    var admins = [
      ((document.getElementById("sAdmin0") || {}).value || "").trim(),
      ((document.getElementById("sAdmin1") || {}).value || "").trim()
    ].filter(Boolean);
    var teams = { A: { label: "A조", zones: {} }, B: { label: "B조", zones: {} } };
    document.querySelectorAll("[data-team][data-zone]").forEach(function (inp) {
      var t = inp.getAttribute("data-team"), z = inp.getAttribute("data-zone");
      teams[t].zones[z] = (inp.value || "").trim();
    });
    var p1 = ((document.getElementById("sPin1") || {}).value || "");
    var p2 = ((document.getElementById("sPin2") || {}).value || "");
    var pinHash = CFG.pinHash || DEFAULT_PIN_HASH;
    if (p1 || p2) {
      if (p1.length < 4) { toast("암호는 4자 이상으로 입력하세요"); return; }
      if (p1 !== p2) { toast("암호 확인이 일치하지 않습니다"); return; }
      pinHash = await hashPin(p1);
      if (!pinHash) { toast("이 브라우저에서는 암호를 저장할 수 없습니다"); return; }
    }
    var next = Object.assign({}, CFG, { admins: admins, teams: teams, pinHash: pinHash, updatedAt: nowTs() });
    fbSet(DB_ROOT + "/config", next).then(function (ok) {
      if (!ok) return;
      closeSheet();
      toast(p1 ? "설정과 암호를 저장했습니다" : "설정을 저장했습니다");
    });
  }

  /* ---------- destructive actions ---------- */
  function deleteNotice(id) {
    var n = getNotice(id);
    if (!n) return;
    if (!confirm("'" + n.title + "' 게시물을 완전히 삭제할까요?\n보관함 기록도 사라집니다.")) return;
    // 삭제로 비워진 자리의 남은 게시물 순번을 1,2,3… 으로 다시 이어 붙인다
    var comp = compactOrders(targetsOf(n), [id]);
    var updates = comp.updates;
    updates[DB_ROOT + "/notices/" + id] = null;
    fbUpdate(updates).then(function (ok) {
      if (!ok) return;
      writeLog({ noticeId: id, type: "delete", by: SESSION.admin || "관리자", at: nowTs(), title: n.title });
      closeSheet();
      toast("삭제했습니다");
    });
  }
  function forceArchive(id) {
    var n = getNotice(id);
    if (!n) return;
    if (!confirm("모든 대상 구역을 제거 완료로 처리하고 보관함으로 옮길까요?")) return;
    var detach = Object.assign({}, n.detach || {});
    applicableZones(n).forEach(function (z) {
      if (!detach[z]) detach[z] = { by: SESSION.admin || "관리자", team: "관리", at: nowTs(), forced: true };
    });
    // 보관함으로 옮긴 뒤 남은 게시물의 순번을 1,2,3… 으로 이어 붙인다
    var comp = compactOrders(targetsOf(n), [id]);
    var updates = comp.updates;
    updates[DB_ROOT + "/notices/" + id + "/detach"] = detach;
    updates[DB_ROOT + "/notices/" + id + "/status"] = "archived";
    updates[DB_ROOT + "/notices/" + id + "/archivedAt"] = TODAY;
    updates[DB_ROOT + "/notices/" + id + "/updatedAt"] = nowTs();
    fbUpdate(updates).then(function (ok) {
      if (!ok) return;
      writeLog({ noticeId: id, type: "force_archive", by: SESSION.admin || "관리자", at: nowTs(), title: n.title });
      closeSheet();
      toast("보관함으로 옮겼습니다");
    });
  }
  function deleteTestData() {
    var tests = NOTICES.filter(function (n) { return n.isTest; });
    if (!tests.length) { toast("테스트 데이터가 없습니다"); return; }
    if (!confirm("테스트 게시물 " + tests.length + "건을 모두 삭제할까요?\n실제 게시물은 남습니다.")) return;
    var updates = {};
    tests.forEach(function (n) { updates[DB_ROOT + "/notices/" + n.id] = null; });
    // 테스트 게시물이 덮고 있던 자리의 순번도 다시 이어 붙인다
    var removed = [], ids = [];
    tests.forEach(function (n) { ids.push(n.id); targetsOf(n).forEach(function (t) { removed.push(t); }); });
    var comp = compactOrders(removed, ids);
    Object.keys(comp.updates).forEach(function (k) { updates[k] = comp.updates[k]; });
    fbUpdate(updates).then(function (ok) {
      if (!ok) return;
      writeLog({ type: "delete_test", count: tests.length, by: SESSION.admin || "관리자", at: nowTs() });
      closeSheet();
      toast(tests.length + "건의 테스트 데이터를 삭제했습니다");
    });
  }
  function exportJson() {
    var payload = { exportedAt: TODAY, config: CFG, notices: NOTICES };
    var text = JSON.stringify(payload, null, 2);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast("전체 데이터를 복사했습니다"); })
        .catch(function () { copyFallback(text); });
    } else copyFallback(text);
  }

  /* ---------- copy (카카오톡) ---------- */
  function noticeLine(n, idx, kind) {
    var st = statusOf(n);
    var when = st.key === "permanent" ? "상시"
      : "기한 " + dotDate(n.deadline) + (st.key === "overdue" ? " (" + st.days + "일 경과)" : "");
    var ps = placementsOf(n.id);
    var cnt = ps.length ? " · " + num(ps.length) + "장" : "";
    var zs = applicableZones(n);
    var todo = kind === "attach"
      ? zs.filter(function (z) { return !zoneCheck(n, "attach", z); })
      : zs.filter(function (z) { return !zoneCheck(n, "detach", z); });
    var line = (idx ? idx + ". " : "- ") + n.title + " — " + when + cnt + "\n   " + targetsText(n);
    if (todo.length) line += "\n   " + (kind === "attach" ? "미게시" : "미제거") + ": " + todo.map(zoneShort).join("·");
    return line;
  }
  function copyText(kind) {
    var s = summary();
    var lines = [];
    lines.push("[제일풍경채 그랑퍼스트 1단지] 게시판 게시·제거 안내");
    lines.push(korDate(TODAY) + " (" + weekday(TODAY) + ") 기준");
    lines.push("");

    var attachList = NOTICES.filter(function (n) { return !isArchived(n) && !allAttached(n); }).sort(sortByDeadline);
    var detachList = NOTICES.filter(function (n) { return !isArchived(n); })
      .filter(function (n) { return allAttached(n) && needsRemove(n); }).sort(sortByDeadline);
    var posted = NOTICES.filter(function (n) { return !isArchived(n) && allAttached(n) && !needsRemove(n); });

    function section(title, list, k) {
      lines.push("■ " + title + " " + list.length + "건");
      if (!list.length) lines.push("- 없음");
      list.forEach(function (n, i) { lines.push(noticeLine(n, i + 1, k)); });
      lines.push("");
    }
    if (kind === "today") {
      section("제거 대상", detachList, "detach");
      if (attachList.length) section("게시 필요", attachList, "attach");
    } else {
      section("제거 대상", detachList, "detach");
      section("게시 필요", attachList, "attach");
      lines.push("■ 게시 중 " + posted.length + "건");
      if (!posted.length) lines.push("- 없음");
      posted.sort(function (a, b) {
        if (a.permanent && !b.permanent) return 1;
        if (b.permanent && !a.permanent) return -1;
        return sortByDeadline(a, b);
      });
      posted.forEach(function (n, i) { lines.push(noticeLine(n, i + 1, "posted")); });
      lines.push("");
    }
    lines.push("※ 현재 게시판 " + num(s.sheetsTotal) + "장 게시 중");
    lines.push("※ 상시 게시물은 별도 지시 전까지 제거하지 않습니다.");
    if (hasTest()) lines.push("※ 테스트 데이터가 포함되어 있습니다.");
    lines.push("");
    lines.push(boardLink());
    return lines.join("\n");
  }
  function copyFallback(text) {
    var wrap = document.createElement("div");
    wrap.className = "copyfallback";
    wrap.innerHTML = '<div class="cf-in"><div class="cf-h">아래 내용을 길게 눌러 복사하세요</div>' +
      '<textarea readonly></textarea><div class="cf-n">카카오톡에 붙여넣기 하시면 됩니다. 확인을 누르면 닫힙니다.</div>' +
      '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn soft" data-act="cf-close" style="flex:1">확인</button></div></div>';
    document.getElementById("overlayRoot").appendChild(wrap);
    syncScrollLock();
    var ta = wrap.querySelector("textarea");
    ta.value = text;
    ta.focus(); ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    wrap.addEventListener("click", function (e) {
      if (e.target.closest("[data-act='cf-close']") || e.target === wrap) { wrap.remove(); syncScrollLock(); }
    });
  }
  function doCopy(kind) {
    var text = copyText(kind);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast("복사했습니다. 카카오톡에 붙여넣기 하세요."); })
        .catch(function () { copyFallback(text); });
    } else copyFallback(text);
  }

  /* ---------- routing ---------- */
  function parseHash(rawIn) {
    var raw = (typeof rawIn === "string" ? rawIn : (typeof location !== "undefined" && location.hash ? location.hash : "")).replace(/^#\/?/, "");
    var p = raw.split("/").filter(Boolean);
    if (!p.length) return { name: "home" };
    var k = p[0];
    if (k === "create") return { name: "create", tab: (p[1] === "move" ? "move" : "new") };
    if (k === "deploy" || k === "tasks") return { name: "deploy" };
    if (k === "status") return { name: "status" };
    /* #/archive — 제거 이력 · 보관함 전용 화면 (2026-11-29 분리) · #/stats/archive 도 같은 곳 */
    if (k === "archive") return { name: "archive" };
    if (k === "stats" && p[1] === "archive") return { name: "archive" };
    if (k === "history" || k === "stats") return { name: "history" };
    if (k === "alerts") {
      /* #/alerts/2026-11-26 — 날짜 상세 화면 */
      var adDate = /^\d{4}-\d{2}-\d{2}$/.test(p[1] || "") ? p[1] : "";
      return { name: "alerts", date: adDate };
    }
    if (k === "admin") return { name: "admin" };
    if (k === "info") return { name: "info" };
    if (k === "b") {
      return { name: "building", no: Number(p[1]) || null, core: p[2] || null, loc: p[3] || "f1", slot: p[4] || null };
    }
    return { name: "home" };
  }
  /* 서브 화면에서는 상단에 '‹' 버튼을 보인다. 탭바에 있는 화면(홈·생성·배포·제거·알림)은 탭바로 이동한다. */
  var BACK_SCREENS = ["status", "history", "admin", "info", "building", "archive"];
  function syncChrome() {
    var hb = document.getElementById("homeBtn");
    if (hb) {
      hb.hidden = BACK_SCREENS.indexOf(VIEW.name) < 0;
      /* 제거 이력 · 보관함은 「이력 및 통계」에서 들어오므로 ‹ 는 그 화면으로 돌아간다 */
      if (VIEW.name === "archive") {
        hb.setAttribute("data-act", "go");
        hb.setAttribute("data-go", "#/history");
        hb.setAttribute("aria-label", "이력 및 통계로");
        hb.setAttribute("title", "이력 및 통계로");
      } else {
        hb.setAttribute("data-act", "home");
        hb.removeAttribute("data-go");
        hb.setAttribute("aria-label", "홈으로");
        hb.setAttribute("title", "홈으로");
      }
    }
    syncLive();
    if (document.body) {
      document.body.classList.toggle("bg-home", VIEW.name === "home");
      document.body.classList.toggle("bg-info", VIEW.name === "info");
      document.body.classList.toggle("bg-sub", VIEW.name !== "home" && VIEW.name !== "info");
    }
  }
  /* 상단 「실시간」 칩 — Firebase 연결 상태 */
  function syncLive() {
    var el = document.getElementById("liveChip");
    if (!el) return;
    el.classList.toggle("off", !CONNECTED);
    el.innerHTML = "<i></i>" + (CONNECTED ? "실시간" : "연결 중");
  }
  /* 시설 데이터와 게시물 응답이 모두 준비되면 첫 화면을 그린다
     (느린 회선에서 게시물이 먼저 오고 data.json 이 늦게 오면 첫 화면이 멈추지 않도록) */
  function tryBoot() {
    if (LOADED || !FAC || !NOTICES_READY) return false;
    LOADED = true;
    VIEW = parseHash();
    route();
    maybeWelcome();
    return true;
  }
  function render() {
    if (!FAC || !LOADED) return;
    var view = document.getElementById("view");
    var h = "";
    if (VIEW.name === "home") h = renderPortal();
    else if (VIEW.name === "create") h = renderCreate(VIEW.tab);
    else if (VIEW.name === "deploy") h = renderDeploy();
    else if (VIEW.name === "status") h = renderStatus();
    else if (VIEW.name === "history") h = renderHistory();
    else if (VIEW.name === "archive") h = renderArchive();
    else if (VIEW.name === "alerts") h = renderAlerts();
    else if (VIEW.name === "admin") h = renderAdmin();
    else if (VIEW.name === "info") h = renderInfo();
    else if (VIEW.name === "building") h = renderBuilding();
    view.innerHTML = h;
    syncChrome();
    syncWho();
    syncMenuBadges();
    syncTabbar();
  }
  function setBadge(id, n) {
    var el = document.getElementById(id);
    if (!el) return;
    if (!n) { el.hidden = true; el.textContent = ""; }
    else { el.hidden = false; el.textContent = n > 99 ? "99+" : String(n); }
  }
  function syncMenuBadges() {
    var al = todayAlert();
    var n = al ? alertItems(al).length : 0;
    setBadge("menuAlertBadge", n);
    var s = summary();
    setBadge("menuDeployBadge", s.pending + s.removing);
    /* 더보기 메뉴 「📦 제거 이력 · 보관함」 건수 (2026-11-29 분리) */
    setBadge("menuArchiveBadge", NOTICES.filter(isArchived).length);
  }
  /* 하단 고정 5탭바 — 지금 보는 화면을 켜고 배지 숫자를 맞춘다 */
  var TAB_OF = { home: "home", create: "create", deploy: "deploy", alerts: "alerts" };
  function syncTabbar() {
    var on = TAB_OF[VIEW.name] || "more";
    ["home", "create", "deploy", "alerts", "more"].forEach(function (k) {
      var el = document.getElementById("tb" + k.charAt(0).toUpperCase() + k.slice(1));
      if (el) el.classList.toggle("on", k === on);
    });
    var s = summary();
    setBadge("tbDeployBadge", s.pending + s.removing);
    var al = todayAlert();
    setBadge("tbAlertBadge", al ? alertItems(al).length : 0);
  }
  /* 더보기 바텀시트 */
  function openMore() {
    var m = document.getElementById("moreSheet");
    if (!m) return;
    m.hidden = false;
    syncScrollLock();
  }
  function closeMore() {
    var m = document.getElementById("moreSheet");
    if (!m || m.hidden) return;
    m.hidden = true;
    syncScrollLock();
  }
  /* 상단 ⚙ 설정 — 권한 관리·단지 정보 */
  function openSettingsMenu() {
    var m = document.getElementById("setSheet");
    if (!m) return;
    closeMore();
    m.hidden = false;
    syncScrollLock();
  }
  function closeSettingsMenu() {
    var m = document.getElementById("setSheet");
    if (!m || m.hidden) return;
    m.hidden = true;
    syncScrollLock();
  }
  function route() {
    VIEW = parseHash();
    render();
    /* 화면을 새로 그리면 맨 위에서 시작한다 — 잠금을 풀 때 옛 위치로 되돌리지 않도록 */
    if (SLOCK.on) SLOCK.y = 0;
    window.scrollTo(0, 0);
    if (VIEW.name === "building" && VIEW.slot) openSlotSheet();
    else if (document.getElementById("overlayRoot").querySelector(".sheet") &&
      document.getElementById("overlayRoot").querySelector(".sheet").dataset.form !== "1") {
      document.getElementById("overlayRoot").innerHTML = "";
    }
  }
  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  /* ---------- events ---------- */
  function bind() {
    document.addEventListener("click", function (e) {
      var el = e.target.closest("[data-act]");
      if (!el) return;
      var act = el.dataset.act;

      if (act === "go") { closeMore(); closeSettingsMenu(); if (el.dataset.go) go(el.dataset.go); }
      else if (act === "home") { go("#/"); }
      else if (act === "create-tab") { go(el.dataset.v === "move" ? "#/create/move" : "#/create"); }
      else if (act === "deploy-all") { openDeployAll(); }
      else if (act === "wel-close") { welClose(); }
      else if (act === "wel-next") { WEL.step = 2; renderWelcome(); }
      else if (act === "wel-alerts") {
        WEL.on = false; renderWelcome();
        go(TODAY ? "#/alerts/" + TODAY : "#/alerts");
      }
      else if (act === "wel-core") { WEL.core = el.dataset.v; WEL.loc = "f1"; renderWelcome(); }
      else if (act === "wel-loc") { WEL.loc = el.dataset.v; renderWelcome(); }
      else if (act === "wel-slot") { welOpenSlot(el.dataset.slot); }
      else if (act === "mv-target") {
        mvSelEnsure();
        MVSEL.noticeId = el.dataset.id || "";
        MVSEL.srcIdx = 0;
        MVSEL.slot = "";
        var mt = selectedSrcTarget();
        MVSEL.board = mt ? (mt.board || "lobby") : "lobby";
        MVSEL.floors = (mt && mt.floors && mt.floors.length && mt.floors.length < allFloorNames().length) ? mt.floors.slice() : "all";
        MVSEL.elevators = (mt && mt.elevators && mt.elevators !== "all") ? mt.elevators.map(String) : "all";
        render();
      }
      else if (act === "mv-src") {
        mvSelEnsure();
        MVSEL.srcIdx = Number(el.dataset.i) || 0;
        var mt2 = selectedSrcTarget();
        if (mt2) {
          MVSEL.board = mt2.board || "lobby";
          MVSEL.floors = (mt2.floors && mt2.floors.length && mt2.floors.length < allFloorNames().length) ? mt2.floors.slice() : "all";
          MVSEL.elevators = (mt2.elevators && mt2.elevators !== "all") ? mt2.elevators.map(String) : "all";
        }
        MVSEL.slot = "";
        render();
      }
      else if (act === "mv-dest-board") {
        mvSelEnsure();
        MVSEL.board = el.dataset.v === "elevator" ? "elevator" : "lobby";
        MVSEL.slot = "";
        MVSEL.floors = "all";
        MVSEL.elevators = "all";
        render();
      }
      else if (act === "mv-dest-floor") {
        mvSelEnsure();
        var mfv = el.dataset.v;
        MVSEL.floors = (mfv === "all") ? "all" : ((MVSEL.floors !== "all" && MVSEL.floors.indexOf(mfv) >= 0) ? "all" : [mfv]);
        render();
      }
      else if (act === "mv-dest-elev") {
        mvSelEnsure();
        var mev = el.dataset.v;
        MVSEL.elevators = (mev === "all") ? "all" : ((MVSEL.elevators !== "all" && MVSEL.elevators.indexOf(String(mev)) >= 0) ? "all" : [String(mev)]);
        render();
      }
      else if (act === "mv-dest-slot") {
        mvSelEnsure();
        MVSEL.slot = (MVSEL.slot === el.dataset.v) ? "" : el.dataset.v;
        render();
      }
      else if (act === "mv-run") { openMoveConfirm(); }
      else if (act === "mv-confirm") { registerPendingMove(); }
      else if (act === "mv-pick") {
        var mpk = el.dataset.id;
        if (MVPICK[mpk]) delete MVPICK[mpk]; else MVPICK[mpk] = true;
        render();
      }
      else if (act === "mv-pick-all") {
        var mAll = MOVES.length && MOVES.every(function (m) { return !!MVPICK[m.id]; });
        MVPICK = {};
        if (!mAll) MOVES.forEach(function (m) { MVPICK[m.id] = true; });
        render();
      }
      else if (act === "mv-pending-cancel-picked") {
        cancelPendingMoves(Object.keys(MVPICK));
      }
      else if (act === "mv-pending-cancel") {
        cancelPendingMoves([el.dataset.id]);
      }
      else if (act === "mv-pending-apply") {
        applyPendingMove(el.dataset.id);
      }
      else if (act === "admin-logout") {
        if (SANDBOX) { toast("🧪 테스트용 카피본은 항상 Admin 권한입니다"); return; }
        SESSION.role = null; SESSION.admin = "";
        saveSession(); render(); toast("관리자 권한을 해제했습니다");
      }
      else if (act === "hist-tab") {
        HIST.tab = (el.dataset.v === "month" || el.dataset.v === "log") ? el.dataset.v : "cum";
        render();
      }
      else if (act === "hist-prev") { HIST.month = shiftYm(HIST.month, -1); HIST.day = ""; render(); }
      else if (act === "hist-next") { HIST.month = shiftYm(HIST.month, 1); HIST.day = ""; render(); }
      else if (act === "hist-day") {
        HIST.day = (HIST.day === el.dataset.d) ? "" : el.dataset.d;
        render();
      }
      else if (act === "hist-range") {
        var hv = el.dataset.v, hnow = (TODAY || todayStr()).slice(0, 7);
        if (hv === "all") {
          var evs = histEvents(), ms = [];
          evs.forEach(function (e) { var m2 = ymOf(e.date); if (m2) ms.push(m2); });
          ms.sort();
          HIST.from = ms.length ? ms[0] : hnow;
          HIST.to = hnow;
        } else if (hv === "year") { HIST.from = hnow.slice(0, 4) + "-01"; HIST.to = hnow; }
        else { HIST.from = hnow; HIST.to = hnow; }
        render();
      }
      else if (act === "tab") {
        var tb = el.dataset.tab;
        go(tb === "home" ? "#/" : tb === "tasks" ? "#/deploy" : tb === "archive" ? "#/history" : "#/" + tb);
      }
      else if (act === "close-sheet") { closeSheet(); }
      else if (act === "more") { openMore(); }
      else if (act === "close-more") { closeMore(); }
      else if (act === "settings-menu") { openSettingsMenu(); }
      else if (act === "close-set") { closeSettingsMenu(); }
      else if (act === "zone") { ZONE = el.dataset.zone; render(); }
      else if (act === "building") { go("#/b/" + el.dataset.no); }
      else if (act === "core") { go("#/b/" + VIEW.no + "/" + el.dataset.core + "/" + (VIEW.loc || "f1")); }
      else if (act === "loc") { go("#/b/" + VIEW.no + "/" + VIEW.core + "/" + el.dataset.loc); }
      else if (act === "slot") { go("#/b/" + VIEW.no + "/" + VIEW.core + "/" + VIEW.loc + "/" + el.dataset.slot); }
      else if (act === "back") { if (history.length > 1) history.back(); else go("#/"); }
      else if (act === "copy") { doCopy(el.dataset.kind || "today"); }
      else if (act === "font") {
        FONT_LG = !FONT_LG;
        document.documentElement.classList.toggle("fs-lg", FONT_LG);
        try { localStorage.setItem(LS_PREFIX + "fontLg", FONT_LG ? "1" : "0"); } catch (err) {}
      }
      else if (act === "who") { openWhoSheet(); }
      else if (act === "who-logout") {
        if (SANDBOX) { toast("🧪 테스트용 카피본은 항상 Admin 권한입니다"); return; }
        SESSION.role = null; SESSION.name = ""; SESSION.admin = "";
        saveSession(); closeSheet(); render(); toast("조회 모드로 돌아왔습니다");
      }
      else if (act === "pick-guard") { pickGuard(el.dataset.team, el.dataset.zone); }
      else if (act === "admin-login") { closeSheet(); setTimeout(function () { openAdminLogin(); }, 220); }
      else if (act === "pick-admin") {
        SESSION.admin = el.dataset.name;
        document.querySelectorAll('[data-act="pick-admin"]').forEach(function (b) {
          b.classList.toggle("on", b.getAttribute("data-name") === SESSION.admin);
        });
      }
      else if (act === "pw-submit") { pwSubmit(); }
      else if (act === "chk") {
        toggleZoneCheck(el.dataset.id, el.dataset.kind, el.dataset.zone, el.dataset.team);
      }
      else if (act === "chk-lock") {
        /* 잠긴 칸 — 비관리자는 저장하지 않고 관리자 인증 안내만 */
        toast("게시·제거 체크는 관리자 인증 후 사용할 수 있습니다");
        openAdminLogin();
      }
      else if (act === "chk-ext") {
        toggleExternalCheck(el.dataset.id, el.dataset.kind, el.dataset.zone);
      }
      else if (act === "chk-undo") {
        toggleZoneCheck(el.dataset.id, el.dataset.kind, el.dataset.zone, el.dataset.team);
      }
      /* 실제 작업자(대행) 지정 — 카드 칩 · 일괄 · 직접 입력 (2026-11-29) */
      else if (act === "w-set") {
        setWorkerPick(el.dataset.id, el.dataset.kind, el.dataset.w || "");
        render();
        toast(el.dataset.w ? el.dataset.w + " 님으로 기록합니다 (담당자와 다르면 대행)" : "담당자 그대로 기록합니다");
      }
      else if (act === "w-bulk") {
        var bw = el.dataset.w || "";
        BULK_PAIRS.forEach(function (p) { setWorkerPick(p.id, p.kind, bw); });
        setDayWorker(bw);
        render();
        toast(bw ? "오늘 카드 " + BULK_PAIRS.length + "칸을 " + bw + " 님으로 지정했습니다 (대행)" : "모든 카드를 담당자 그대로 되돌렸습니다");
      }
      else if (act === "w-other") { openWorkerSheet(el.dataset.id, el.dataset.kind); }
      else if (act === "w-pick") {
        if (!pendingWorker) return;
        pendingWorker.pick = el.dataset.w || "";
        document.querySelectorAll('[data-act="w-pick"]').forEach(function (b) {
          b.classList.toggle("on", (b.getAttribute("data-w") || "") === pendingWorker.pick);
        });
        var wi = document.getElementById("wName");
        if (wi) wi.value = (pendingWorker.pick && guardNames().indexOf(pendingWorker.pick) < 0) ? pendingWorker.pick : "";
      }
      else if (act === "w-save") {
        if (!pendingWorker) return;
        var wv = (((document.getElementById("wName") || {}).value) || "").trim() || pendingWorker.pick || "";
        setWorkerPick(pendingWorker.id, pendingWorker.kind, wv);
        pendingWorker = null;
        closeSheet();
        render();
        toast(wv ? wv + " 님으로 기록합니다 (담당자와 다르면 대행)" : "담당자 그대로 기록합니다");
      }
      /* 이미 체크된 구역의 작업자 사후 수정 (2026-11-29 · 관리자 전용) */
      else if (act === "zw-open") {
        requireAdmin(function () { openZoneWorkerSheet(el.dataset.id, el.dataset.kind, el.dataset.zone); });
      }
      else if (act === "zw-pick") {
        if (!pendingZoneWorker) return;
        pendingZoneWorker.pick = el.dataset.w || "";
        document.querySelectorAll('[data-act="zw-pick"]').forEach(function (b) {
          b.classList.toggle("on", (b.getAttribute("data-w") || "") === pendingZoneWorker.pick);
        });
        var zi = document.getElementById("zwName");
        if (zi) zi.value = (pendingZoneWorker.pick && guardNames().indexOf(pendingZoneWorker.pick) < 0) ? pendingZoneWorker.pick : "";
      }
      else if (act === "zw-save") { saveZoneWorker(); }
      else if (act === "open-notice") { closeSheet(); setTimeout(function () { openNoticeSheet(el.dataset.id); }, 200); }
      else if (act === "dl-open") { requireAdmin(function () { openDeadlineSheet(el.dataset.id); }); }
      else if (act === "dl-save") { if (adminOnly("기한 변경")) saveDeadline(el.dataset.id); }
      else if (act === "zoom") { openLightbox(el.dataset.src, el.dataset.cap, el.dataset.dl); }
      else if (act === "new-notice") { requireAdmin(function () { openNoticeForm({}); }); }
      else if (act === "edit-notice") {
        var n = getNotice(el.dataset.id);
        requireAdmin(function () {
          closeSheet();
          setTimeout(function () { openNoticeForm(n || {}); }, 200);
        });
      }
      else if (act === "del-notice") { requireAdmin(function () { deleteNotice(el.dataset.id); }); }
      else if (act === "force-archive") { requireAdmin(function () { forceArchive(el.dataset.id); }); }
      else if (act === "repost") {
        var src = getNotice(el.dataset.id);
        requireAdmin(function () {
          closeSheet();
          setTimeout(function () {
            openNoticeForm({
              title: src.title, category: src.category, memo: src.memo,
              postedAt: TODAY, deadline: "", permanent: false,
              targets: src.targets, photo: src.photo
            });
            toast("새 게시물로 다시 등록합니다 · 기한을 확인하세요");
          }, 220);
        });
      }
      else if (act === "ask-admin") { requireAdmin(function () { openNoticeSheet(el.dataset.id); }); }
      else if (act === "settings") { requireAdmin(function () { openSettings(); }); }
      else if (act === "s-save") { if (adminOnly("설정 저장")) saveSettings(); }
      else if (act === "del-test") { requireAdmin(function () { deleteTestData(); }); }
      else if (act === "export-json") { if (adminOnly("데이터 내보내기")) exportJson(); }
      else if (act === "cleanup") { toast("게시·제거 탭에서 체크하세요. 도면은 게시 후 표시됩니다."); }
      else if (act === "arch-date") { ARCH_FILTER.date = el.dataset.v; render(); }
      else if (act === "arch-slot") { ARCH_FILTER.slot = el.dataset.v; render(); }
      else if (act === "alert-tab") {
        var tabv = el.dataset.v;
        AZ.tab = (tabv === "query" || tabv === "weekly" || tabv === "monthly") ? tabv : "list";
        AZ.open = "";
        render();
      }
      else if (act === "alert-sort") { AZ.sort = AZ.sort === "asc" ? "desc" : "asc"; render(); }
      else if (act === "alert-open") {
        /* 날짜 행 → 목록을 가리는 별도 상세 화면 (해시 라우트 · 뒤로 가기 지원) */
        var ad = el.dataset.date || "";
        if (ad) go("#/alerts/" + ad);
      }
      else if (act === "alert-list") {
        go("#/alerts");
      }
      else if (act === "alert-close") {
        go("#/alerts");
      }
      else if (act === "alert-copy-day") { copyPlain(alertDayCopyText(el.dataset.date)); }
      else if (act === "alert-shift") {
        AZ.shift = (el.dataset.v === "A" || el.dataset.v === "B") ? el.dataset.v : "all";
        AZ.open = "";
        render();
      }
      else if (act === "alert-query") { AZ.rangeSet = true; render(); }
      else if (act === "wk-open") { openWeeklySheet(weeklyByKey(el.dataset.wk)); }
      else if (act === "wk-week") { AZ.week = el.dataset.v || ""; render(); }
      /* ---------- [알림] 월간알림 탭 ---------- */
      else if (act === "mo-open") { openMonthlySheet(el.dataset.mo || ""); }
      else if (act === "mo-month") { AZ.month = isMonthKey(el.dataset.v) ? el.dataset.v : ""; render(); }
      else if (act === "mo-jump") {
        AZ.month = isMonthKey(el.dataset.v) ? el.dataset.v : "";
        AZ.tab = "monthly";
        AZ.open = "";
        render();
      }
      else if (act === "mo-sec") {
        var sec = document.getElementById(el.dataset.v === "plan" ? "moPlanSec" : "moItemSec");
        if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      else if (act === "alert-range-reset") {
        AZ.from = ""; AZ.to = ""; AZ.shift = "all"; AZ.open = ""; AZ.rangeSet = false;
        render();
      }
      else if (act === "alert-copy") { copyAlertItem(el.dataset.date, Number(el.dataset.i)); }
      /* ---------- [생성] 탭 ---------- */
      else if (act === "nf-photo") { var npi = document.getElementById("nfPhoto"); if (npi) npi.click(); }
      else if (act === "nf-cam") { var nci = document.getElementById("nfCam"); if (nci) nci.click(); }
      else if (act === "nf-photo-clear") {
        nfEnsure(); NF.photo = null; NF.ocrImg = "";
        ocrSeq++;                                  // 진행 중인 OCR 결과 버리기
        NF.ocrState = "idle"; NF.ocrTitle = ""; NF.ocrApplied = false; NF.ocrStage = ""; NF.ocrPct = 0;
        refreshCreate(); toast("사진을 지웠습니다");
      }
      else if (act === "nf-ocr-use") { nfOcrUse(); }
      else if (act === "nf-ocr-retry") { nfOcrRead(); }
      else if (act === "nf-bld") {
        nfEnsure();
        var nbv = el.dataset.v;
        if (nbv === "all") { NF.scope = "all"; NF.buildings = []; }
        else {
          NF.scope = "pick";
          var nno = Number(nbv), nx = NF.buildings.indexOf(nno);
          if (nx >= 0) NF.buildings.splice(nx, 1); else NF.buildings.push(nno);
        }
        refreshCreate();
      }
      else if (act === "nf-line") { nfEnsure(); NF.lines = togglePick(NF.lines, allLineKeys(), el.dataset.v); refreshCreate(); }
      else if (act === "nf-lobby-on") { nfEnsure(); NF.lobbyOn = !NF.lobbyOn; refreshCreate(); }
      else if (act === "nf-ev-on") { nfEnsure(); NF.evOn = !NF.evOn; refreshCreate(); }
      else if (act === "nf-floor") { nfEnsure(); NF.floors = togglePick(NF.floors, allFloorNames(), el.dataset.v); refreshCreate(); }
      else if (act === "nf-elev") { nfEnsure(); NF.elevators = togglePick(NF.elevators, allElevKeys(), el.dataset.v); refreshCreate(); }
      else if (act === "nf-lslot") { nfEnsure(); NF.lobbySlot = el.dataset.v; refreshCreate(); }
      else if (act === "nf-eslot") { nfEnsure(); NF.evSlot = el.dataset.v; refreshCreate(); }
      else if (act === "nf-nodeadline") { nfEnsure(); NF.noDeadline = !NF.noDeadline; refreshCreate(); }
      else if (act === "nf-save") { if (adminOnly("게시물 등록")) saveNewNotice(); }
      else if (act === "nf-pick") { nfEnsure(); NF.picked[el.dataset.id] = !NF.picked[el.dataset.id]; refreshCreateList(); }
      else if (act === "nf-pick-all") {
        nfEnsure();
        var allOn = activeSorted().every(function (n) { return !!NF.picked[n.id]; });
        NF.picked = {};
        if (!allOn) activeSorted().forEach(function (n) { NF.picked[n.id] = true; });
        refreshCreateList();
      }
      else if (act === "nf-delete") { deleteSelected(); }
      else if (act === "f-cat") { formDefaults.category = el.dataset.v; markChips("#fCat", el); }
      else if (act === "f-board") {
        formState.board = el.dataset.v;
        formState.slot = formState.board === "elevator" ? "01" : formState.slot;
        markChips("#fBoard", el);
        refreshFormParts();
        var slotBox = document.getElementById("fSlot");
        if (slotBox) {
          var max = formState.board === "elevator" ? 6 : 12;
          var html = "";
          for (var i = 1; i <= max; i++) {
            var s = pad2(i);
            html += '<button class="f-chip' + (formState.slot === s ? " on" : "") + '" data-act="f-slot" data-v="' + s + '">' + s + "</button>";
          }
          slotBox.innerHTML = html;
        }
      }
      else if (act === "f-scope") {
        formState.scope = el.dataset.v;
        if (formState.scope === "all") formState.buildings = [];
        markChips("#fScope", el);
        refreshFormParts();
      }
      else if (act === "f-zone") {
        var z = zoneById(el.dataset.v);
        var all = z.buildings.every(function (b) { return formState.buildings.indexOf(b) >= 0; });
        if (all) formState.buildings = formState.buildings.filter(function (b) { return z.buildings.indexOf(b) < 0; });
        else z.buildings.forEach(function (b) { if (formState.buildings.indexOf(b) < 0) formState.buildings.push(b); });
        refreshFormParts();
      }
      else if (act === "f-bld") {
        var no = Number(el.dataset.v);
        var idx = formState.buildings.indexOf(no);
        if (idx >= 0) formState.buildings.splice(idx, 1);
        else formState.buildings.push(no);
        refreshFormParts();
      }
      else if (act === "f-loc") {
        var v = el.dataset.v;
        if (formState.board === "elevator") {
          if (v === "all") formState.elevators = "all";
          else {
            if (formState.elevators === "all") formState.elevators = [];
            var i2 = formState.elevators.indexOf(v);
            if (i2 >= 0) formState.elevators.splice(i2, 1);
            else formState.elevators.push(v);
            if (!formState.elevators.length) formState.elevators = "all";
          }
        } else {
          if (!formState.floors) formState.floors = FAC.boards.lobby.floors.slice();
          var i3 = formState.floors.indexOf(v);
          if (i3 >= 0) formState.floors.splice(i3, 1);
          else formState.floors.push(v);
          if (!formState.floors.length) formState.floors = FAC.boards.lobby.floors.slice();
        }
        refreshFormParts();
      }
      else if (act === "f-slot") {
        formState.slot = el.dataset.v;
        document.querySelectorAll("#fSlot .f-chip").forEach(function (b) {
          b.classList.toggle("on", b.getAttribute("data-v") === formState.slot);
        });
        refreshFormParts();
      }
      else if (act === "f-order") {
        formState.order = Number(el.dataset.v);
        markChips("#fOrder", el);
      }
      else if (act === "f-perm") {
        formDefaults.permanent = !formDefaults.permanent;
        el.textContent = formDefaults.permanent ? "상시 ∞ (해제)" : "상시 ∞";
        var dl = document.getElementById("fDeadline");
        if (dl) dl.disabled = formDefaults.permanent;
      }
      else if (act === "f-photo-clear") {
        formState.photo = null; formState.photoIsNew = true;
        var prev = document.getElementById("fPhotoPrev");
        if (prev) prev.textContent = "사진 없음";
      }
      else if (act === "f-save") { if (adminOnly("게시물 수정")) saveNoticeForm(); }
      else if (act === "cf-close") { var cf = document.querySelector(".copyfallback"); if (cf) cf.remove(); syncScrollLock(); }
    });

    document.addEventListener("input", function (e) {
      if (!e.target) return;
      if (e.target.id === "archQ") {
        ARCH_FILTER.q = e.target.value.trim();
        render();
        var q = document.getElementById("archQ");
        if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
      }
      else if (e.target.id === "nfTitle") { nfEnsure(); NF.title = e.target.value; }
    });

    /* 선택조회 기간(년월) 입력 */
    document.addEventListener("change", function (e) {
      if (!e.target) return;
      if (e.target.id === "nfPhoto" || e.target.id === "nfCam") {
        var nfFile = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!nfFile) return;
        toast("사진 압축 중…");
        nfEnsure();
        NF.ocrImg = "";     // 새 사진 → 이전 사진의 크롭은 버림
        ocrCropImage(nfFile, function (crop) {
          nfEnsure();
          NF.ocrImg = crop || "";
          compressImage(nfFile, function (data, kb) {
            nfEnsure();
            NF.photo = data;
            var prev = document.getElementById("nfPhotoPrev");
            if (prev) {
              var nb = document.createElement("div");
              nb.innerHTML = nfPhotoPrevHtml();
              prev.parentNode.replaceChild(nb.firstChild, prev);
            }
            var info = document.getElementById("nfPhotoInfo");
            if (info) info.textContent = "첫 장 저장 · 약 " + kb + "KB · 사진을 누르면 크게 보기";
            toast("사진 준비 완료 (" + kb + "KB)");
            nfOcrRead();   // 사진에서 제목 1차 추출
          });
        });
        return;
      }
      if (e.target.id === "nfDeadline") { nfEnsure(); NF.deadline = e.target.value || ""; return; }
      if (e.target.id === "welNo") {
        WEL.no = Number(e.target.value);
        var wb = buildingByNo(WEL.no);
        WEL.core = wb ? wb.cores[0].key : WEL.core;
        WEL.loc = "f1";
        renderWelcome();
        return;
      }
      if (e.target.id === "alertFromM") {
        AZ.from = (e.target.value || "").slice(0, 7);
        if (AZ.to && AZ.to < AZ.from) AZ.to = AZ.from;
        AZ.rangeSet = true;
        AZ.open = "";
        return;
      }
      if (e.target.id === "alertToM") {
        AZ.to = (e.target.value || "").slice(0, 7);
        if (AZ.from && AZ.to < AZ.from) AZ.from = AZ.to;
        AZ.rangeSet = true;
        AZ.open = "";
        return;
      }
      if (e.target.id === "cumFrom") {
        HIST.from = (e.target.value || HIST.from).slice(0, 7);
        if (HIST.to < HIST.from) HIST.to = HIST.from;
        render();
      }
      else if (e.target.id === "cumTo") {
        HIST.to = (e.target.value || HIST.to).slice(0, 7);
        if (HIST.to < HIST.from) HIST.from = HIST.to;
        render();
      }
    });

    /* 관리자 암호 입력에서 Enter 로 확인 */
    document.addEventListener("keydown", function (e) {
      if (!e.target || e.target.id !== "pwView") return;
      if (e.key !== "Enter") return;
      e.preventDefault();
      pwSubmit();
    });

    /* 키보드로 표의 줄을 고르고 Enter/스페이스로 연다 — 날짜 줄은 상세 화면, 주간일정 줄은 시트 */
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (!e.target || !e.target.closest) return;
      var tr = e.target.closest('tr[data-act="alert-open"]');
      if (tr) { e.preventDefault(); go("#/alerts/" + tr.dataset.date); return; }
      var wr = e.target.closest('[data-act="wk-open"]');
      if (wr) { e.preventDefault(); openWeeklySheet(weeklyByKey(wr.dataset.wk)); return; }
      var mr = e.target.closest('[data-act="mo-open"]');
      if (mr) { e.preventDefault(); openMonthlySheet(mr.dataset.mo || ""); }
    });

    window.addEventListener("hashchange", function () {
      var lb = document.querySelector(".lightbox");
      if (lb) lb.remove();
      route();
    });
  }

  function markChips(sel, el) {
    document.querySelectorAll(sel + " .f-chip").forEach(function (b) {
      b.classList.toggle("on", b === el);
    });
  }

  /* ---------- data load ---------- */
  function loadFacility() {
    var inline = null;
    try {
      var t = document.getElementById("data-inline");
      if (t) inline = JSON.parse(t.textContent);
    } catch (e) {}
    if (location.protocol === "file:" && inline) return Promise.resolve(inline);
    return fetch("data.json?ts=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
      .then(function (j) { return (j && j.buildings) ? j : inline; })
      .catch(function () { return inline; });
  }

  /* 1-2 연간 주요일정표 — 주간·월간 알림의 기준표 (없으면 월간알림이 안내만 보여 준다) */
  function loadAnnual() {
    if (typeof fetch !== "function") return Promise.resolve(null);
    return fetch("annual_plan.json?ts=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
      .then(function (j) { return setAnnual(j); })
      .catch(function () { return setAnnual(null); });
  }

  function setNotices(val) {
    NOTICES = [];
    BYID = {};
    if (val) {
      Object.keys(val).forEach(function (k) {
        var n = val[k];
        if (!n || typeof n !== "object") return;
        n.id = n.id || k;
        NOTICES.push(n);
        BYID[n.id] = n;
      });
    }
    buildIndex();
  }

  function start() {
    TODAY = todayStr();
    loadSession();
    document.documentElement.classList.toggle("fs-lg", FONT_LG);
    Promise.all([loadFacility(), loadAnnual(), new Promise(function (res) {
      try {
        firebase.initializeApp(FIREBASE_CONFIG);
        db = firebase.database();
        db.ref(".info/connected").on("value", function (s) {
          CONNECTED = !!s.val();
          if (LOADED) render();
        });
        db.ref(DB_ROOT + "/config").on("value", function (s) {
          var v = s.val();
          if (!v) {
            CFG = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
            db.ref(DB_ROOT + "/config").set(CFG).catch(function () {});
          } else {
            CFG = Object.assign({}, DEFAULT_CONFIG, v);
            if (!CFG.teams || !CFG.teams.A) CFG.teams = DEFAULT_CONFIG.teams;
            /* 예전 설정에 남아 있는 개인 닉네임은 표시 전에 Admin 으로 바꾼다 (DB는 그대로) */
            CFG.admins = (CFG.admins || []).map(function (a) { return scrubName(a).trim(); });
          }
          if (LOADED) render();
        }, function (err) { toast("설정을 읽지 못했습니다: " + err.message); });
        db.ref(DB_ROOT + "/notices").on("value", function (s) {
          var wasLoaded = LOADED;
          setNotices(s.val());
          NOTICES_READY = true;
          tryBoot();
          if (wasLoaded) {
            var form = document.querySelector('.sheet[data-form="1"]');
            if (!form) render();
          }
          if (WEL.on && VIEW.name === "home") renderWelcome();
        }, function (err) {
          document.getElementById("view").innerHTML =
            '<div class="empty-box">게시판 데이터에 연결하지 못했습니다.<br><b>' + esc(err.message) + '</b><br>인터넷 연결을 확인하고 새로고침해 주세요.</div>';
        });
        db.ref(DB_ROOT + "/moves").on("value", function (s) {
          setMoves(s.val());
          if (LOADED && (VIEW.name === "create" || VIEW.name === "deploy")) render();
        }, function () { /* 이동 대기 목록을 읽지 못해도 화면은 그대로 쓴다 */ });
        db.ref(DB_ROOT + "/weekly_schedule").on("value", function (s) {
          setWeekly(s.val());
          if (!LOADED) return;
          if (VIEW.name === "alerts") renderAlertList();
          else if (!document.querySelector('.sheet[data-form="1"]')) render();
        }, function () { /* 주간일정을 읽지 못해도 다른 화면은 그대로 쓴다 */ });
        db.ref(DB_ROOT + "/monthly_schedule").on("value", function (s) {
          setMonthly(s.val());
          if (!LOADED) return;
          if (VIEW.name === "alerts") renderAlertList();
          else if (!document.querySelector('.sheet[data-form="1"]')) render();
        }, function () { /* 월간일정을 읽지 못해도 다른 화면은 그대로 쓴다 */ });
        db.ref(DB_ROOT + "/daily_alerts").on("value", function (s) {
          setAlerts(s.val());
          if (!LOADED) return;
          if (VIEW.name === "alerts") renderAlertList();
          else if (!document.querySelector('.sheet[data-form="1"]')) render();
          if (WEL.on && WEL.step === 2) renderWelcome();
        }, function () { /* 알림 기록을 읽지 못해도 다른 화면은 그대로 쓴다 */ });
      } catch (e) {
        document.getElementById("view").innerHTML = '<div class="empty-box">Firebase 초기화 실패: ' + esc(e.message) + "</div>";
        res();
        return;
      }
      res();
    })]).then(function (arr) {
      FAC = arr[0];
      if (!FAC) {
        document.getElementById("view").innerHTML = '<div class="empty-box">시설 데이터(data.json)를 불러오지 못했습니다.</div>';
        return;
      }
      bind();
      watchModals();
      syncWho();
      if (!tryBoot() && LOADED) route();
    });
  }

  var api = {
    start: start, summary: summary, statusOf: statusOf, flowOf: flowOf,
    /* 모달 스크롤 잠금 검증용 — 열린 모달 판별(가짜 document 로도 부를 수 있다) */
    lock: {
      sel: MODAL_SEL, shown: modalShown, apply: applyScrollLock,
      state: function () { return { on: SLOCK.on, y: SLOCK.y }; }
    },
    copyText: copyText, buildIndex: buildIndex, targetText: targetText,
    boardUrl: boardUrl, boardLink: boardLink, alertCopyText: alertCopyText, hash: parseHash,
    /* 07시 알림 검증용 */
    weekly: {
      set: setWeekly, current: weeklyCurrent, items: weeklyList, days: weeklyDays,
      pick: weeklyPick, byKey: weeklyByKey, tab: weeklyTabHtml, chips: weeklyChipsHtml,
      range: weeklyRangeText, sheet: weeklySheetHtml, open: openWeeklySheet,
      summary: weeklySummary, icon: wkCalIcon,
      state: function () { return WEEKLY; }
    },
    /* 월간일정 알림 검증용 — 2026-12-02 신설 */
    monthly: {
      set: setMonthly, setAnnual: setAnnual, plan: function () { return ANNUAL; },
      items: monthlyList, byKey: monthlyByKey, current: monthlyCurrent, key: monthlyKey,
      view: monthlyView, tag: monthlyTagOf, chips: monthlyChipsHtml, tab: monthlyTabHtml,
      sheet: monthlySheetHtml, open: openMonthlySheet, monthItems: annualMonthItems,
      shift: monthShift, text: monthText,
      state: function () { return MONTHLY; }
    },
    alerts: {
      set: setAlerts, rows: alertFiltered, hit: alertHit, table: alertTableHtml,
      detail: alertDetailHtml, body: alertBodyHtml,
      screen: function (date) {
        var save = VIEW.date;
        VIEW.date = date || "";
        var h = renderAlerts();
        VIEW.date = save;
        return h;
      },
      screenHtml: alertDetailScreenHtml, events: alertEvents, eventsHtml: alertEventsHtml,
      dayCopy: alertDayCopyText, byDate: alertByDate,
      view: function () { return VIEW; },
      setView: function (o) { Object.keys(o || {}).forEach(function (k) { VIEW[k] = o[k]; }); },
      ui: function () { return AZ; }, setUi: function (o) { Object.keys(o || {}).forEach(function (k) { AZ[k] = o[k]; }); },
      state: function () { return ALERTS; }
    },
    /* 겹침 순번 자동화 검증용 (Node 테스트에서 사용) */
    order: {
      overlaps: targetOverlaps, push: pushOrdersForNew, compact: compactOrders, stacked: stackedHere,
      build: buildNoticeUpdates, move: buildMoveUpdates, same: sameTarget,
      load: function (notices, fac) { FAC = fac; ELEV_KEYS_CACHE = null; setNotices(notices); return NOTICES; }
    },
    /* 게시물 통계 집계 검증용 (순수 함수) */
    stats: {
      events: statEvents, aggregate: statAggregate, byDay: statByDay,
      shiftMonth: shiftYm, monthLabel: ymLabel, dateOfTs: ymdOfTs,
      fixture: function () {
        return {
          events: statEvents(NOTICES, FAC),
          hist: { tab: HIST.tab, from: HIST.from, to: HIST.to, month: HIST.month, day: HIST.day }
        };
      },
      setHist: function (o) { Object.keys(o || {}).forEach(function (k) { HIST[k] = o[k]; }); },
      html: function () { return renderHistory(); }
    },
    /* 제거 이력 · 보관함 화면 검증용 — 2026-11-29 처리 이력 탭에서 분리 */
    archive: {
      html: function () { return renderArchive(); },
      body: function () { return renderArchiveBody(); },
      filter: function () { return ARCH_FILTER; },
      setFilter: function (o) { Object.keys(o || {}).forEach(function (k) { ARCH_FILTER[k] = o[k]; }); },
      reset: function () { ARCH_FILTER = { date: "all", slot: "all", q: "" }; }
    },
    /* 게시물 배포·제거(게시·제거 체크) 화면 검증용 */
    deploy: {
      card: taskCard, chk: chkCell, ext: extCell, locked: chkLocked,
      extTeam: EXT_TEAM, extLabel: EXT_LABEL, canCheck: isAdmin,
      toggle: toggleZoneCheck, toggleExt: toggleExternalCheck,
      team: checkTeamOf, useful: function () { return renderDeploy(); }
    },
    /* 실제 작업자(대행) 검증용 — 2026-11-29 */
    worker: {
      names: guardNames, pick: workerPick, setPick: setWorkerPick, setDay: setDayWorker,
      of: workerOf, proxy: proxyOf, label: workerLabel,
      rec: buildZoneRec, log: zoneLogEntry, resolve: resolveWorker,
      tally: statWorkerTally, row: workerRowHtml, bulk: bulkWorkerHtml,
      chips: workerChipsHtml, cell: recCellHtml, summary: noticeWorkersHtml,
      zone: zoneStateLabel, last: function () { return LAST_WORKER; },
      explicit: workerPickExplicit, day: function () { return LAST_DAY; },
      dayWorker: function () { return DAY_WORKER; },
      clear: function () { WSEL = {}; },
      inCard: function (id, kind) { return workerPick(id, kind); },
      /* 이미 체크된 구역의 작업자 사후 수정 — 2026-11-29 */
      editRec: rebuildZoneWorker, editUpdates: zoneWorkerUpdates, editLog: zoneWorkerLog,
      editBtn: zoneWorkerBtnHtml, editSheet: zoneWorkerSheetHtml, editOpen: openZoneWorkerSheet,
      editSave: saveZoneWorker, editPending: function () { return pendingZoneWorker; }
    },
    /* 첫 화면(시안 A) 검증용 */
    portal: {
      html: function () { return renderPortal(); },
      tasks: portalTasks, zone: zoneStateLabel, stats: portalStats
    },
    /* 관리자 인증·권한 검증용 (암호 평문은 테스트에도 넣지 않는다) */
    auth: {
      salt: ADMIN_PW_SALT, defaultHash: DEFAULT_PIN_HASH, hash: hashPin,
      loginHtml: adminLoginHtml, submit: pwSubmit,
      adminOnly: adminOnly, isAdmin: isAdmin, requireAdmin: requireAdmin
    },
    /* 게시물 상세 모달(관리 버튼 노출 여부) 검증용 */
    detail: noticeSheetHtml,
    /* 첫 진입 팝업(동·층별 게시판 현황 → 오늘 일일 알림) 검증용 */
    welcome: {
      board: welBoardHtml, alert: welAlertHtml,
      open: function (no) {
        var b = no ? buildingByNo(no) : FAC.buildings[0];
        WEL.on = true; WEL.step = 1; WEL.no = b.no; WEL.core = b.cores[0].key; WEL.loc = "f1";
        return WEL;
      },
      state: function () { return WEL; },
      set: function (o) { Object.keys(o || {}).forEach(function (k) { WEL[k] = o[k]; }); },
      next: welClose, cell: welSlotCell, seen: function () { return welcomeSeen(); }
    },
    /* 사진 제목 1차 OCR 검증용 */
    ocr: {
      title: ocrTitleCandidate, lines: ocrLinesFrom, decision: ocrFieldDecision,
      clean: ocrClean, note: nfNoteHtml, read: nfOcrRead, use: nfOcrUse,
      load: ocrLoadLib, cdn: OCR_CDN, header: ocrHeader, approval: ocrApproval,
      cropTop: OCR_CROP_TOP, dropLabel: ocrDropLabel
    },
    /* 게시물 생성·이동 검증용 */
    create: {
      reset: nfReset, ensure: nfEnsure, state: function () { return NF; },
      form: function () { return nfFormHtml(); }, place: function () { return nfPlaceHtml(); },
      list: function () { return createListHtml(true); }, targets: nfBuildTargets,
      specText: specPlaceText, lines: lineList, toggle: togglePick,
      /* 2026-11-28 — 칩을 눌렀을 때 도는 화면 갱신 함수와 저장 오류 안내 */
      refresh: refreshCreate, refreshList: refreshCreateList, error: nfShowError
    },
    move: {
      reset: mvSelReset, ensure: mvSelEnsure, state: function () { return MVSEL; },
      posted: postedForMove, pick: function (id, i) {
        mvSelEnsure(); MVSEL.noticeId = id || ""; MVSEL.srcIdx = i || 0;
        var t = selectedSrcTarget();
        if (t) { MVSEL.board = t.board || "lobby"; MVSEL.slot = ""; }
        return MVSEL;
      },
      check: mvCheck, dest: mvDestTarget, entry: mvEntryFromSel,
      applyPending: pendingMoveUpdates, screen: function () { return moveTabHtml(true); },
      pending: function () { return MOVES; }, setPending: function (v) { setMoves(v); },
      confirm: mvConfirmHtml, deploy: function () { return deployAllHtml(); },
      pendingSection: pendingSectionHtml,
      place: specPlaceText, hits: specHitsTarget, same: sameSpec, samePlace: mvSamePlace
    },
    state: function () { return { TODAY: TODAY, NOTICES: NOTICES, CFG: CFG, SESSION: SESSION,
      env: { dbRoot: DB_ROOT, sandbox: SANDBOX, adminLabel: ADMIN_LABEL, lsPrefix: LS_PREFIX } }; },
    setToday: function (d) { TODAY = d; buildIndex(); render(); }
  };
  if (typeof document !== "undefined" && document.getElementById("view")) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  }
  if (typeof globalThis !== "undefined") globalThis.__boardTest = api;
  return api;
})();
