#!/usr/bin/env node
/* 실제 게시·제거 작업자(대행) 기록 검증 — 2026-11-29 카일 요청
   "이렇게 게시 또는 제거하는 사람이 달라질 수 있는데 시스템에 반영 안 된 것 같아"

   · 담당자와 다른 사람이 하면 기록에 worker(실제 작업자)·proxy 를 남기고 「김기춘 대행」으로 보인다
   · 옛 기록(worker 없음)은 by 를 실제 작업자로 읽는다 (하위 호환 — DB 마이그레이션 없음)
   · 저장 길은 그대로 관리자 전용 (구역 체크 adminOnly)
   실행: python3 test/run_quickjs.py   또는   node test/worker.test.js  (board/ 폴더에서) */
"use strict";
(function () {
var API = globalThis.__boardTest;
var FAC = globalThis.__BOARD_FAC || null;
if (!API && typeof require === "function") {
  var fs = require("fs"), path = require("path");
  var ROOT = path.join(__dirname, "..");
  global.document = { getElementById: function () { return null; } };
  require(path.join(ROOT, "app.js"));
  FAC = JSON.parse(fs.readFileSync(path.join(ROOT, "data.json"), "utf8"));
}
var W = API.worker;
var D = API.deploy;
var P = API.portal;
var S = API.stats;
var O = API.order;

var pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra ? "  → " + extra : "")); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), "기대 " + JSON.stringify(b) + " / 실제 " + JSON.stringify(a)); }
function has(h, s) { return String(h).indexOf(s) >= 0; }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function ts(y, mo, d, h, mi) { return Date.UTC(y, mo - 1, d, (h || 9) - 9, mi || 0); }
function setRole(r) { API.state().SESSION.role = r; }

/* 담당자: A조 정문 염일엽 · 후문A 성연무 · 후문B 윤주한 / B조 정문 황보선희 · 후문A 김기춘 · 후문B 조명수 */
var OLD_REC = { by: "조명수", team: "B", at: ts(2026, 11, 28, 8, 10) };                       // 옛 기록
var NEW_REC = { by: "조명수", team: "B", at: ts(2026, 11, 28, 8, 10), worker: "김기춘", proxy: true };  // 대행 기록

var N = {
  id: "W1", title: "대행 시험 게시물", status: "posted", postedAt: "2026-11-28", deadline: "2026-11-30",
  targets: [{ board: "lobby", buildings: "all", floors: ["1층"], slot: "03", order: 1 }],
  attach: {
    front: { by: "황보선희", team: "B", at: ts(2026, 11, 28, 8, 0) },
    backA: { by: "김기춘", team: "B", at: ts(2026, 11, 28, 8, 5) },
    backB: clone(NEW_REC)
  },
  detach: null, archivedAt: null
};

/* ---------- 1. 하위 호환 — worker 없는 옛 기록 ---------- */
console.log("\n[1] 옛 기록 — worker 없음 → by 가 실제 작업자 (하위 호환)");
{
  eq("옛 기록의 실제 작업자는 by", W.of(OLD_REC), "조명수");
  ok("옛 기록은 대행이 아니다", W.proxy(OLD_REC) === false);
  eq("옛 기록 표기는 이름만", W.label(OLD_REC), "조명수");
  eq("빈 기록은 빈 이름", W.of(null), "");
  ok("빈 기록은 대행 아님", W.proxy(null) === false);
  ok("상세 칸도 옛 기록을 그대로 보여 준다", has(W.cell(OLD_REC), "조명수") && !has(W.cell(OLD_REC), "대행"));
  ok("상세 칸 빈 값은 ☐", has(W.cell(null), "☐"));
}

/* ---------- 2. 새 기록 — 담당자와 다를 때만 worker·proxy ---------- */
console.log("\n[2] 저장 레코드 — 실제 작업자가 다를 때만 worker·proxy");
{
  eq("다른 사람이 했으면 worker·proxy 를 남긴다", W.rec("조명수", "B", 100, "김기춘"),
    { by: "조명수", team: "B", at: 100, worker: "김기춘", proxy: true });
  eq("담당자와 같으면 옛 구조 그대로(worker 없음)", W.rec("조명수", "B", 100, "조명수"),
    { by: "조명수", team: "B", at: 100 });
  eq("작업자 미지정(빈 값)이면 옛 구조 그대로", W.rec("조명수", "B", 100, ""),
    { by: "조명수", team: "B", at: 100 });
  eq("앞뒤 공백은 무시", W.rec("조명수", "B", 100, " 김기춘 "),
    { by: "조명수", team: "B", at: 100, worker: "김기춘", proxy: true });
  eq("대행 표기", W.label(W.rec("조명수", "B", 100, "김기춘")), "김기춘 대행");
  eq("담당자 그대로면 이름만", W.label(W.rec("조명수", "B", 100, "조명수")), "조명수");

  var log = W.log({ id: "W1", title: "대행 시험 게시물" }, "detach", "backB", NEW_REC);
  eq("이력(logs) 에 실제 작업자를 함께 남긴다", log,
    { noticeId: "W1", type: "detach", zone: "backB", by: "조명수", team: "B", at: NEW_REC.at, title: "대행 시험 게시물", worker: "김기춘", proxy: true });
  var log2 = W.log({ id: "W1", title: "t" }, "attach", "front", OLD_REC);
  ok("담당자 그대로면 이력에도 worker 를 덧붙이지 않는다", !("worker" in log2) && log2.by === "조명수");
}

/* ---------- 3. 화면 표시 ---------- */
console.log("\n[3] 화면 — 「김기춘 대행」으로 보인다");
{
  setRole("admin");
  O.load([clone(N)], clone(FAC));
  var cell = D.chk(N, "attach", "backB", "B");
  ok("구역 칸은 실제 작업자 + 대행", has(cell, "김기춘 대행") && has(cell, "chk on"));
  ok("구역 칸에 담당자 이름은 쓰지 않는다", !has(cell, "조명수 "));
  var aCell = D.chk(N, "attach", "backA", "B");
  ok("담당자 본인이 한 구역은 이름만", has(aCell, "김기춘") && !has(aCell, "대행"));

  setRole(null);
  var lock = D.chk(N, "attach", "backB", "B");
  ok("비관리자(조회) 칸에도 대행 표시는 그대로", has(lock, "김기춘 대행") && has(lock, "lock"));
  setRole("admin");

  var det = API.detail("W1");
  ok("상세 「구역별 기록」에 대행 + 담당자", has(det, "김기춘") && has(det, "대행") && has(det, "담당 조명수"));
  ok("상세 머리에 실제 작업자 안내", has(det, "실제 작업자"));

  eq("홈 처리 카드 — 대행 구역", P.zone(N, "attach", "backB").txt, "완료 (김기춘 대행)");
  eq("홈 처리 카드 — 담당자 구역은 그대로", P.zone(N, "attach", "front").txt, "완료 (B조)");
  var PX = clone(N);
  PX.detach = { front: clone(NEW_REC), backA: clone(OLD_REC), backB: clone(NEW_REC) };
  PX.deadline = "2026-11-30";
  API.setToday("2026-11-30");
  O.load([PX], clone(FAC));
  ok("홈 카드에 대행 표시가 나온다", has(P.html(), "김기춘 대행"));
  O.load([clone(N)], clone(FAC));
  API.setToday("2026-11-29");

  var sum = W.summary(N);
  ok("일일 알림 상세용 요약에 작업자", has(sum, "작업자 · 게시") && has(sum, "후문B 김기춘 대행"));
  ok("대행이 없으면 요약도 없다", W.summary({ targets: N.targets, attach: null, detach: null }) === "");

  /* 년월별 날짜 상세 — by 칸에 대행 */
  setRole("admin");
  S.setHist({ tab: "month", month: "2026-11", day: "2026-11-28" });
  var hist = S.html();
  ok("이력·통계 날짜 상세에 「김기춘 대행」", has(hist, "김기춘 대행"));
  S.setHist({ tab: "cum", day: "" });
}

/* ---------- 4. 카드의 작업자 지정 줄 ---------- */
console.log("\n[4] 배포·제거 카드 — 작업자 지정 줄");
{
  setRole("admin");
  W.clear();
  API.setToday("2026-11-30");
  O.load([clone(N)], clone(FAC));
  var card = D.card(N, "attach");
  ok("카드에 작업자 줄", has(card, 'class="wrow') && has(card, 'aria-label="실제 게시·제거 작업자"'));
  ok("기본값은 「담당자」", has(card, 'data-act="w-set" data-id="W1" data-kind="attach" data-w=""') && has(card, ">담당자</button>"));
  var names = W.names();
  ok("등록된 대원 6명이 후보로 나온다", names.length === 6, JSON.stringify(names));
  ok("후보마다 한 번에 고르는 칩", names.every(function (nm) {
    return has(card, 'data-act="w-set" data-id="W1" data-kind="attach" data-w="' + nm + '"');
  }));
  ok("직접 입력 칩", has(card, 'data-act="w-other"') && has(card, "＋직접"));

  W.setPick("W1", "attach", "김기춘");
  var card2 = D.card(N, "attach");
  ok("고른 작업자는 켜진 칩(on)", has(card2, 'data-w="김기춘" aria-pressed="true"'));
  ok("고른 작업자를 알려 주는 줄", has(card2, "이 카드는 <b>김기춘</b> 님으로 기록"));
  eq("카드 선택값이 남는다", W.inCard("W1", "attach"), "김기춘");
  eq("최근 고른 사람", W.last(), "김기춘");

  var bulk = D.useful();
  ok("화면 맨 위 일괄 지정 줄", has(bulk, "오늘 작업자 일괄 지정") && has(bulk, 'data-act="w-bulk"'));
  ok("현재 배분을 한 줄로", has(bulk, "현재 담당자") || has(bulk, "현재 김기춘"));

  W.setPick("W1", "attach", "");
  eq("담당자로 되돌리기", W.inCard("W1", "attach"), "");
  ok("「담당자」도 이 카드에만 명시적으로 기억된다", W.explicit("W1", "attach") === true);

  /* 일괄 지정은 오늘 전체에만 — 카드 하나에서 고른 사람은 그 카드에만 적용된다 */
  API.setToday("2026-11-30");
  W.clear();
  W.setPick("W1", "attach", "김기춘");
  eq("카드 하나에서 고른 사람은 다른 카드로 번지지 않는다", W.pick("W9", "attach"), "");
  W.setDay("김기춘");
  eq("일괄 지정하면 같은 날 다른 카드도 그 사람이 기본", W.pick("W9", "attach"), "김기춘");
  var fresh = D.card((function () { var c = clone(N); c.id = "W9"; return c; })(), "attach");
  ok("기본값으로 잡힌 카드는 「오늘 기본」이라고 알려 준다", has(fresh, "오늘 기본"));
  eq("오늘 기본은 명시 선택이 아니다", W.explicit("W9", "attach"), false);
  API.setToday("2026-11-29");
  eq("다음 날은 담당자로 돌아간다", W.pick("W9", "attach"), "");
  API.setToday("2026-11-30");
  W.setDay("");
  W.clear();

  setRole(null);
  var card3 = D.card(N, "attach");
  ok("비관리자 카드에는 작업자 줄이 없다", !has(card3, 'data-act="w-set"') && !has(card3, "오늘 작업자 일괄 지정"));
  setRole("admin");

  /* 관리자가 아니면 카드 선택값이 저장에 쓰이지 않는다 */
  W.setPick("W1", "detach", "김기춘");
  setRole(null);
  eq("비관리자에게는 선택값이 적용되지 않는다", W.resolve("W1", "detach", "조명수"), "조명수");
  setRole("admin");
  eq("관리자에게는 선택값이 적용된다", W.resolve("W1", "detach", "조명수"), "김기춘");
  API.setToday("2026-11-29");
  eq("선택이 없으면 담당자", W.resolve("W1", "attach", "조명수"), "조명수");
  API.setToday("2026-11-30");
  W.clear();
}

/* ---------- 5. 작업자별 집계 ---------- */
console.log("\n[5] 이력·통계 — 작업자별 처리");
{
  var N2 = clone(N);
  N2.id = "W2";
  N2.postedAt = "2026-11-29";
  N2.attach = {
    front: { by: "염일엽", team: "A", at: ts(2026, 11, 29, 8, 0) },
    backA: { by: "성연무", team: "A", at: ts(2026, 11, 29, 8, 5) },
    backB: { by: "윤주한", team: "A", at: ts(2026, 11, 29, 8, 10) }
  };
  N2.detach = {
    front: { by: "황보선희", team: "B", at: ts(2026, 11, 29, 9, 0) },
    backA: { by: "성연무", team: "A", at: ts(2026, 11, 29, 9, 5), worker: "황보선희", proxy: true },
    backB: clone(OLD_REC)
  };
  var T = clone(N); T.id = "W3"; T.isTest = true;
  var E = clone(N); E.id = "W4";
  E.attach = { front: { by: "외부업체", team: "EXT", at: 1 }, backA: { by: "외부업체", team: "EXT", at: 2 }, backB: { by: "외부업체", team: "EXT", at: 3 } };

  O.load([clone(N), N2, T, E], clone(FAC));
  var tal = W.tally(API.state().NOTICES);
  function find(nm) { for (var i = 0; i < tal.length; i++) if (tal[i].name === nm) return tal[i]; return null; }
  ok("작업자별 표가 나온다", tal.length >= 5, JSON.stringify(tal));
  var kgc = find("김기춘");
  ok("김기춘 — 게시 2 · 제거 0 · 대행 1", kgc && kgc.post === 2 && kgc.remove === 0 && kgc.proxy === 1, JSON.stringify(kgc));
  var jms = find("조명수");
  ok("조명수 — 대행으로 넘긴 구역은 자기 건수에서 빠진다", jms && jms.post === 0 && jms.remove === 1, JSON.stringify(jms));
  var hbs = find("황보선희");
  ok("황보선희 — 제거 대행 1 포함", hbs && hbs.remove === 2 && hbs.proxy === 1, JSON.stringify(hbs));
  ok("외부업체도 작업자로 잡힌다", !!find("외부업체"));
  ok("테스트 게시물은 빠진다", tal.every(function (t) { return t.post + t.remove < 9; }));
  ok("옛 기록(worker 없음)은 by 로 센다", jms && jms.remove === 1);

  setRole("admin");
  S.setHist({ tab: "log", day: "" });
  var hl = S.html();
  ok("처리 이력 탭에 「작업자별 처리」", has(hl, "작업자별 처리") && has(hl, "실제 작업자"));
  ok("집계에 김기춘·황보선희가 보인다", has(hl, "김기춘") && has(hl, "황보선희"));
  ok("대행 건수를 따로 표시", has(hl, "대행 1"));
  ok("단위 안내(구역 체크 기준)", has(hl, "구역 체크 1회 = 1건"));
  S.setHist({ tab: "cum", day: "" });
}

/* ---------- 6. 이미 체크된 구역 — 작업자 사후 수정 (2026-11-29 카일 "기존꺼 담당자 수정도 가능?") ---------- */
console.log("\n[6] 이미 체크된 구역 — 실제 작업자만 사후 수정 (시각·담당자·조 유지)");
{
  setRole("admin");
  API.setToday("2026-11-29");
  var base = clone(OLD_REC);

  /* 순수 함수 — 레코드 다시 만들기 */
  eq("옛 기록에 실제 작업자를 넣으면 대행 기록", W.editRec(base, "김기춘"),
    { by: "조명수", team: "B", at: base.at, worker: "김기춘", proxy: true });
  eq("체크 시각(at)·담당자(by)·조(team)는 그대로",
    (function () { var r = W.editRec(base, "황보선희"); return [r.at, r.by, r.team]; })(),
    [base.at, "조명수", "B"]);
  eq("담당자와 같은 이름으로 되돌리면 worker·proxy 가 사라진다", W.editRec(NEW_REC, "조명수"),
    { by: "조명수", team: "B", at: NEW_REC.at });
  eq("빈 값도 원래 담당자 기록으로 복원", W.editRec(NEW_REC, ""),
    { by: "조명수", team: "B", at: NEW_REC.at });
  eq("앞뒤 공백은 무시", W.editRec(base, " 김기춘 "),
    { by: "조명수", team: "B", at: base.at, worker: "김기춘", proxy: true });
  ok("체크 기록이 없으면 null", W.editRec(null, "김기춘") === null);
  ok("옛 기록을 담당자 그대로 두면 예전 구조 그대로(하위 호환)", !("worker" in W.editRec(base, "조명수")));

  /* 저장 내용 — 경로 · 이력 · 유지 항목 */
  O.load([clone(N)], clone(FAC));
  var plan = W.editUpdates(N, "attach", "backA", "황보선희");
  ok("저장 내용이 만들어진다", !!plan && !!plan.updates && !!plan.log);
  eq("게시 기록 경로 그대로", Object.keys(plan.updates).sort(),
    ["board/notices/W1/attach/backA", "board/notices/W1/updatedAt"]);
  eq("저장 레코드 — 실제 작업자만 변경", plan.after,
    { by: "김기춘", team: "B", at: N.attach.backA.at, worker: "황보선희", proxy: true });
  ok("체크 시각 유지", plan.keptAt === true);
  ok("담당자·조 유지", plan.keptBy === true);
  ok("바뀌었다고 본다", plan.changed === true);
  ok("체크 해제와 달리 상태(status)·보관일은 안 건드린다",
    !("board/notices/W1/status" in plan.updates) && !("board/notices/W1/archivedAt" in plan.updates));
  eq("이력(logs) — 작업자 변경 이력",
    { noticeId: plan.log.noticeId, type: plan.log.type, zone: plan.log.zone, by: plan.log.by, team: plan.log.team, from: plan.log.from, to: plan.log.to },
    { noticeId: "W1", type: "attach_worker", zone: "backA", by: "김기춘", team: "B", from: "김기춘", to: "황보선희" });
  ok("이력에 누가 고쳤는지(actor) 남는다", plan.log.actor === "Admin" || !!plan.log.actor, String(plan.log.actor));
  var plan2 = W.editUpdates(N, "detach", "backA", "김기춘");
  ok("제거 기록이 없으면 null", plan2 === null);
  var NX = clone(N);
  NX.detach = { front: clone(OLD_REC) };
  O.load([NX], clone(FAC));
  var plan3 = W.editUpdates(NX, "detach", "front", "김기춘");
  ok("제거 작업자 변경도 같은 길로", plan3 && plan3.log.type === "detach_worker" && plan3.after.at === OLD_REC.at);
  var same = W.editUpdates(N, "attach", "backA", "김기춘");
  ok("같은 사람으로 고치면 changed=false", same && same.changed === false);
  O.load([clone(N)], clone(FAC));

  /* 화면 — 상세 「구역별 기록」 의 ✏️ 작업자 변경 버튼 */
  var btn = W.editBtn("W1", "attach", "backA");
  ok("관리자에게는 체크된 칸에 ✏️ 작업자 변경 버튼", has(btn, 'data-act="zw-open"') && has(btn, "✏️ 작업자 변경") && has(btn, 'data-zone="backA"'));
  ok("버튼 이름표(스크린리더)에 구역·게시 작업자 변경", has(btn, 'aria-label="후문A 게시 작업자 변경"') || has(btn, "작업자 변경"));
  ok("id 없는 시험용 호출에는 버튼을 붙이지 않는다", W.editBtn("", "attach", "backA") === "");
  var det = API.detail("W1");
  ok("상세 구역별 기록에 체크된 칸마다 ✏️ 작업자 변경", has(det, 'data-act="zw-open"') && has(det, 'data-zone="front"') && has(det, 'data-zone="backB"'));
  ok("상세에 작업자 변경 안내", has(det, "✏️ 작업자 변경") && has(det, "체크 시각·담당자·조는 그대로"));
  ok("비관리자 상세에는 변경 버튼이 없다", (function () {
    setRole(null); var d = API.detail("W1"); setRole("admin");
    return !has(d, 'data-act="zw-open"') && has(d, "구역별 기록");
  })());

  /* 시트 — 지금 값·시각·담당자를 보여 주고 후보를 고르게 */
  var sh = W.editSheet("W1", "attach", "backB");
  ok("변경 시트에 체크 시각 안내", has(sh, "체크 시각"));
  ok("변경 시트에 배정 담당자·조", has(sh, "조명수") && has(sh, "B조"));
  ok("지금 기록은 대행으로 보인다", has(sh, "지금 기록") && has(sh, "김기춘 대행"));
  ok("「담당자 그대로」로 복원 고르기", has(sh, 'data-act="zw-pick" data-w=""') && has(sh, "담당자 그대로"));
  ok("등록된 대원을 후보로", has(sh, 'data-w="황보선희"') && has(sh, 'data-w="김기춘"'));
  ok("직접 입력 칸·저장 버튼", has(sh, 'id="zwName"') && has(sh, 'data-act="zw-save"'));
  var shOld = W.editSheet("W1", "attach", "front");
  ok("옛 기록(대행 없다)은 「담당자 그대로」가 켜져 있다",
    has(shOld, 'class="f-chip on" data-act="zw-pick" data-w=""') && !has(shOld, 'class="f-chip on" data-act="zw-pick" data-w="황보선희"'));
  ok("체크 안 된 구역은 시트가 없다", W.editSheet("W1", "detach", "front") === "");

  /* 저장 뒤 화면 반영 — 구역 칸 · 상세 · 홈 · 작업자별 통계 · 일일 알림 */
  var NY = clone(N);
  var py = W.editUpdates(NY, "attach", "backB", "황보선희");
  NY.attach.backB = py.after;
  O.load([NY], clone(FAC));
  ok("구역 칸이 새 작업자로 바뀐다", has(D.chk(NY, "attach", "backB", "B"), "황보선희 대행"));
  ok("구역 칸에 옛 작업자 이름은 안 남는다", !has(D.chk(NY, "attach", "backB", "B"), "김기춘"));
  function tm(s) { var m = String(s).match(/<span class="tm">([^<]*)<\/span>/); return m ? m[1] : ""; }
  ok("구역 칸에 체크 시각은 그대로", tm(D.chk(N, "attach", "backB", "B")) !== "" &&
    tm(D.chk(N, "attach", "backB", "B")) === tm(D.chk(NY, "attach", "backB", "B")),
    tm(D.chk(N, "attach", "backB", "B")) + " / " + tm(D.chk(NY, "attach", "backB", "B")));
  ok("상세도 새 작업자", has(API.detail("W1"), "황보선희") && has(API.detail("W1"), "담당 조명수"));
  ok("일일 알림 요약도 새 작업자", has(W.summary(NY), "후문B 황보선희 대행"));
  var tal2 = W.tally(API.state().NOTICES);
  function f2(nm) { for (var i = 0; i < tal2.length; i++) if (tal2[i].name === nm) return tal2[i]; return null; }
  /* 수정 전: 황보선희 정문 1(본인) · 김기춘 후문A 1(본인)+후문B 1(대행) → 2
     수정 후: 후문B 가 황보선희 대행으로 옮겨감 = 황보선희 2(대행 1) · 김기춘 1 */
  ok("작업자별 통계 — 황보선희로 옮겨간다", !!f2("황보선희") && f2("황보선희").post === 2 && f2("황보선희").proxy === 1,
    JSON.stringify(f2("황보선희")));
  ok("작업자별 통계 — 김기춘 건수가 줄어든다", !!f2("김기춘") && f2("김기춘").post === 1 && f2("김기춘").proxy === 0,
    JSON.stringify(f2("김기춘")));
  ok("체크 시각(at)은 그대로 살아 있다", NY.attach.backB.at === NEW_REC.at);
  ok("담당자·조는 그대로", NY.attach.backB.by === "조명수" && NY.attach.backB.team === "B");

  /* 되돌리기 — 담당자로 복원하면 옛 구조로 */
  var pz = W.editUpdates(NY, "attach", "backB", "조명수");
  NY.attach.backB = pz.after;
  O.load([NY], clone(FAC));
  ok("담당자로 복원하면 worker·proxy 가 빠진다", !("worker" in NY.attach.backB) && !("proxy" in NY.attach.backB));
  ok("복원 뒤 구역 칸은 이름만", has(D.chk(NY, "attach", "backB", "B"), "조명수") && !has(D.chk(NY, "attach", "backB", "B"), "대행"));
  ok("복원해도 체크 시각은 그대로", NY.attach.backB.at === NEW_REC.at && pz.keptAt === true);

  /* 외부업체 기록도 담당자(외부업체)로 되돌릴 수 있다 */
  var EX = clone(N);
  EX.attach.front = { by: "외부업체", team: "EXT", at: 1 };
  O.load([EX], clone(FAC));
  var pe = W.editUpdates(EX, "attach", "front", "김기춘");
  ok("외부업체 기록에 실제 작업자를 남길 수 있다", pe && pe.after.by === "외부업체" && pe.after.worker === "김기춘" && pe.after.at === 1);
  EX.attach.front = pe.after;
  O.load([EX], clone(FAC));
  var tex = W.tally(API.state().NOTICES);
  ok("작업자를 적은 외부업체 기록은 그 사람으로 센다", tex.some(function (t) { return t.name === "김기춘"; }) && !tex.some(function (t) { return t.name === "외부업체"; }), JSON.stringify(tex));
  ok("외부업체로 되돌리면 옛 구조", !("worker" in W.editRec({ by: "외부업체", team: "EXT", at: 1, worker: "김기춘", proxy: true }, "외부업체")));
  O.load([clone(N)], clone(FAC));
  W.clear();
}

/* ---------- 7. 권한 규칙은 그대로 ---------- */
console.log("\n[7] 권한 — 저장은 여전히 관리자만");
{
  setRole(null);
  ok("비관리자 구역 체크는 저장 전에 막힌다", D.toggle("W1", "attach", "front", "A") === false);
  ok("비관리자 외부업체 체크도 막힌다", D.toggleExt("W1", "attach", "front") === false);
  setRole("admin");
  ok("관리자는 통과", D.canCheck() === true);
}

console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
globalThis.__BOARD_TEST_FAIL = (globalThis.__BOARD_TEST_FAIL || 0) + fail;
})();
