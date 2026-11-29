#!/usr/bin/env node
/* 게시물 통계(누적조회 · 년월별) 집계 검증 — 실 DB에 쓰지 않고 순수 로직만 돌린다.
   실행: python3 test/run_quickjs.py   또는   node test/stats.test.js  (board/ 폴더에서)

   집계 기준 (2026-11-25 개편): 게시물 1건 = 게시 1건 / 제거 1건.
   구역(정문·후문A·후문B) 수나 담당 인원 수로 곱하지 않는다.
   게시판과 E/V에 함께 거는 게시물만 게시판 1 + E/V 1 = 2건. */
"use strict";
(function () {
var FAC = globalThis.__BOARD_FAC || null;
var LIVE = globalThis.__BOARD_LIVE || null;
if (!FAC && typeof require === "function") {
  var fs = require("fs"), path = require("path");
  var ROOT = path.join(__dirname, "..");
  global.document = { getElementById: function () { return null; } };   // start() 자동 실행 방지
  require(path.join(ROOT, "app.js"));
  FAC = JSON.parse(fs.readFileSync(path.join(ROOT, "data.json"), "utf8"));
  LIVE = JSON.parse(fs.readFileSync(path.join(ROOT, "test", "live-snapshot.json"), "utf8"));
}
var S = globalThis.__boardTest.stats;
var O = globalThis.__boardTest.order;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra ? "  → " + extra : "")); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), "기대 " + JSON.stringify(b) + " / 실제 " + JSON.stringify(a)); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
/* 한국 시간 기준 시각(ms) */
function ts(y, mo, d, h, mi) {
  return Date.UTC(y, mo - 1, d, (h || 9) - 9, mi || 0);
}

/* ---------- 작은 시설/게시물 픽스처 ---------- */
var F2 = {
  zones: [
    { id: "front", name: "정문", short: "정문", buildings: [101, 102] },
    { id: "backA", name: "후문A", short: "후문A", buildings: [109] }
  ],
  buildings: [
    { no: 101, zone: "front", cores: [] },
    { no: 102, zone: "front", cores: [] },
    { no: 109, zone: "backA", cores: [] }
  ],
  boards: { lobby: { floors: ["1층", "지하1층"] }, elevator: {} }
};
function notice(id, o) {
  var n = { id: id, title: "테스트 " + id, targets: [], attach: null, detach: null, postedAt: "", isTest: false };
  Object.keys(o || {}).forEach(function (k) { n[k] = o[k]; });
  return n;
}
var N1 = notice("N1", {                                   // 구역 2곳 게시 → 그래도 게시 1건
  targets: [{ board: "lobby", buildings: "all", floors: ["1층"], slot: "03", order: 1 }],
  postedAt: "2026-11-05",
  attach: {
    front: { by: "가", team: "A", at: ts(2026, 11, 16, 17, 20) },
    backA: { by: "나", team: "B", at: ts(2026, 11, 16, 17, 25) }
  },
  detach: { front: { by: "나", team: "B", at: ts(2026, 11, 20, 7, 5) } }
});
var N2 = notice("N2", {                                   // E/V · 게시일 없음 → 게시 체크 시각 사용
  targets: [{ board: "elevator", buildings: [101], elevators: "all", slot: "05", order: 1 }],
  attach: { front: { by: "가", team: "A", at: ts(2026, 11, 18, 23, 30) } }   // 한국시간 11-18 23:30
});
var N3 = notice("N3", {                                   // 테스트 건 → 집계 제외
  isTest: true,
  targets: [{ board: "lobby", buildings: "all", slot: "01", order: 1 }],
  postedAt: "2026-11-01",
  attach: { front: { team: "A", at: ts(2026, 11, 1) }, backA: { team: "B", at: ts(2026, 11, 1) } }
});
var N4 = notice("N4", {                                   // 게시판 + E/V 동시 → 합계 2건 (유일한 2건 예외)
  targets: [
    { board: "lobby", buildings: [101], floors: ["1층"], slot: "02", order: 1 },
    { board: "elevator", buildings: [101], elevators: "all", slot: "02", order: 1 }
  ],
  postedAt: "2026-10-31",
  attach: { front: { by: "가", team: "A", at: ts(2026, 11, 2) } }
});
var N5 = notice("N5", {                                   // 제거 체크 시각 없음 → 보관일 사용
  targets: [{ board: "lobby", buildings: [109], floors: ["1층"], slot: "04", order: 1 }],
  postedAt: "2026-09-10",
  attach: { backA: { by: "나", team: "B", at: ts(2026, 9, 10) } },
  detach: { backA: { by: "", team: "", at: 0 } },
  archivedAt: "2026-11-19"
});
var FIX = [N1, N2, N3, N4, N5];
var EV = S.events(clone(FIX), F2);

/* ---------- 1. 게시·제거 이벤트 계산 ---------- */
console.log("\n[1] 게시·제거 이벤트 계산 (게시물 1건 = 1건)");
{
  var posts = EV.filter(function (e) { return e.type === "post"; });
  var removes = EV.filter(function (e) { return e.type === "remove"; });
  eq("게시 이벤트 5건 (N1 1 + N2 1 + N4 2 + N5 1 · 테스트 N3 제외)", posts.length, 5);
  eq("제거 이벤트 2건 (N1 1 + N5 1)", removes.length, 2);
  ok("테스트 게시물(N3) 은 이벤트에 없음", posts.every(function (e) { return e.noticeId !== "N3"; }));

  var n1 = posts.filter(function (e) { return e.noticeId === "N1"; });
  eq("N1 은 구역 2곳에 걸어도 게시 1건", n1.length, 1);
  eq("N1 게시일은 postedAt(2026-11-05) 우선", n1[0].date, "2026-11-05");
  eq("N1 구역 목록은 두 곳을 남긴다", n1[0].zones, ["front", "backA"]);
  eq("N1 조가 A·B로 섞이면 조 표시 없음('')", n1[0].team, "");
  eq("N1 담당자는 이름 + 외 N명", n1[0].by, "가 외 1명");

  var n2 = posts.filter(function (e) { return e.noticeId === "N2"; })[0];
  eq("N2 게시일은 게시 체크 시각(한국시간 2026-11-18)", n2.date, "2026-11-18");
  eq("N2 는 E/V 1건", n2.kind, "elevator");
  eq("N2 담당자 한 명", n2.by, "가");

  var n4 = posts.filter(function (e) { return e.noticeId === "N4"; });
  eq("N4 는 게시판 1 + E/V 1 (함께 거는 게시물만 2건)", n4.map(function (e) { return e.kind; }).sort(), ["elevator", "lobby"]);

  var n5 = posts.filter(function (e) { return e.noticeId === "N5"; });
  eq("N5 는 게시 1건 (구역 1곳)", n5.length, 1);

  var n5r = removes.filter(function (e) { return e.noticeId === "N5"; })[0];
  eq("N5 제거일은 보관일(archivedAt)", n5r.date, "2026-11-19");
  eq("N5 조 기록이 없으면 미지정('')", n5r.team, "");

  var n1r = removes.filter(function (e) { return e.noticeId === "N1"; })[0];
  eq("N1 제거는 1건 · B조 · 2026-11-20", [n1r.team, n1r.date, n1r.zones], ["B", "2026-11-20", ["front"]]);
  eq("제거도 구역 수로 곱하지 않는다 (N1 정문 1곳만 제거해도 1건)", removes.filter(function (e) { return e.noticeId === "N1"; }).length, 1);
}

/* ---------- 2. 기간(년월) 집계 ---------- */
console.log("\n[2] 누적조회 — 기간 집계");
{
  var all = S.aggregate(EV, "", "");
  eq("전체 게시 합계 5건 (N1 1 + N2 1 + N4 2 + N5 1)", all.post.total, 5);
  eq("전체 게시 = 게시판 + E/V", all.post.lobby + all.post.elevator, all.post.total);
  eq("전체 게시판 3건 (N1 · N4 · N5)", all.post.lobby, 3);
  eq("전체 E/V 2건 (N2 · N4)", all.post.elevator, 2);
  eq("전체 제거 합계 2건", all.remove.total, 2);
  ok("집계 결과에 조별 항목(teams)이 없다 — 사람 수로 나누지 않는다", all.post.teams === undefined && all.remove.teams === undefined);

  var oct = S.aggregate(EV, "2026-10", "2026-10");
  eq("2026-10 게시 2건 (N4 게시판·E/V, postedAt 10-31)", [oct.post.total, oct.post.lobby, oct.post.elevator], [2, 1, 1]);
  eq("2026-10 제거 0건", oct.remove.total, 0);

  var nov = S.aggregate(EV, "2026-11", "2026-11");
  eq("2026-11 게시 2건 (N1 + N2)", nov.post.total, 2);
  eq("2026-11 제거 2건 (N1 + N5 보관일)", nov.remove.total, 2);

  var sep = S.aggregate(EV, "2026-09", "2026-09");
  eq("2026-09 게시 1건 (N5)", sep.post.total, 1);

  var wide = S.aggregate(EV, "2026-09", "2026-11");
  eq("2026-09 ~ 2026-11 은 전체와 같음(양끝 포함)", [wide.post.total, wide.remove.total], [5, 2]);

  var none = S.aggregate(EV, "2025-01", "2025-12");
  eq("기간 밖은 0건", [none.post.total, none.remove.total], [0, 0]);

  var bad = S.aggregate(EV, "2026-12", "2026-01");
  eq("from > to 여도 계산은 유지(빈 결과)", bad.post.total, 0);
}

/* ---------- 3. 년월별 (날짜별) 집계 ---------- */
console.log("\n[3] 년월별 — 날짜별 집계");
{
  var m11 = S.byDay(EV, "2026-11");
  eq("2026-11-05 게시 1건 (N1 두 구역 → 1건)", m11.days["2026-11-05"].post, 1);
  eq("2026-11-18 게시 1건 (N2 E/V)", m11.days["2026-11-18"].post, 1);
  eq("2026-11-20 제거 1건", m11.days["2026-11-20"].remove, 1);
  eq("2026-11-19 제거 1건 (N5 보관일)", m11.days["2026-11-19"].remove, 1);
  ok("2026-11-06 은 기록 없음", !m11.days["2026-11-06"]);
  eq("월 합계 = 날짜별 합", m11.sum.post.total, 2);
  eq("날짜별 items 합 = 월 합계",
    Object.keys(m11.days).reduce(function (a, d) { return a + m11.days[d].items.length; }, 0),
    m11.sum.post.total + m11.sum.remove.total);
  eq("다른 달(2026-10)에는 10-31 게시 2건", S.byDay(EV, "2026-10").sum.post.total, 2);
  eq("다른 달(2026-09)에는 N5 게시 1건", S.byDay(EV, "2026-09").sum.post.total, 1);

  /* 월 이동 */
  eq("전월: 2026-01 → 2025-12", S.shiftMonth("2026-01", -1), "2025-12");
  eq("차월: 2026-12 → 2027-01", S.shiftMonth("2026-12", 1), "2027-01");
  eq("월 표기", S.monthLabel("2026-11"), "2026년 11월");
}

/* ---------- 4. 실 DB 스냅샷(2026-11-18) 집계 ---------- */
console.log("\n[4] 실 DB 스냅샷 집계");
{
  O.load(clone(LIVE), FAC);                     // FAC 를 실제 시설 데이터로
  var liveNotices = Object.keys(LIVE).map(function (k) { return LIVE[k]; });
  var liveEv = S.events(liveNotices, FAC);
  var attached = liveNotices.filter(function (n) { return n.attach && Object.keys(n.attach).length; });
  function kindOf(n) { return (n.targets[0].board || "lobby") === "elevator" ? "elevator" : "lobby"; }
  var lobbyN = attached.filter(function (n) { return kindOf(n) === "lobby"; }).length;
  var elevN = attached.filter(function (n) { return kindOf(n) === "elevator"; }).length;
  var agg = S.aggregate(liveEv, "", "");
  eq("게시 건수 = 게시된 게시물 수 (구역 3곳으로 곱하지 않음)", agg.post.total, attached.length);
  eq("게시판 건수 = 공동현관 게시물 수", agg.post.lobby, lobbyN);
  eq("E/V 건수 = 엘리베이터 게시물 수", agg.post.elevator, elevN);
  eq("구역 3곳을 곱한 옛 값과 다름", agg.post.total === attached.length * 3, false);
  eq("스냅샷에는 제거 기록이 없음", agg.remove.total, 0);
  ok("모든 이벤트에 날짜가 있음", liveEv.every(function (e) { return /^\d{4}-\d{2}-\d{2}$/.test(e.date); }));
  ok("모든 이벤트에 분류·구역이 있음", liveEv.every(function (e) {
    return (e.kind === "lobby" || e.kind === "elevator") && ["front", "backA", "backB"].indexOf(e.zone) >= 0;
  }));
  ok("게시물 하나당 이벤트는 게시판 종류 수(1~2) 이하", (function () {
    var byId = {};
    liveEv.forEach(function (e) { if (e.type === "post") byId[e.noticeId] = (byId[e.noticeId] || 0) + 1; });
    return Object.keys(byId).every(function (id) { return byId[id] <= 2; });
  })());
  console.log("    실 스냅샷 게시: 합계 " + agg.post.total + " (게시판 " + agg.post.lobby + " / E/V " + agg.post.elevator +
    ") · 게시된 게시물 " + attached.length + "건");
}

/* ---------- 5. 화면 렌더 (탭·달력·요약) ---------- */
console.log("\n[5] 화면 렌더");
{
  S.setHist({ tab: "cum", from: "2026-01", to: "2026-11", month: "2026-11", day: "" });
  var cum = S.html();
  ok("누적조회 탭: 탭 3개", ["누적조회", "년월별", "처리 이력"].every(function (t) { return cum.indexOf(t) >= 0; }));
  ok("누적조회 탭: 표 머리 구분/합계/게시판/E-V", ["<th>구분</th>", "합계", "게시판", "E/V"].every(function (t) { return cum.indexOf(t) >= 0; }));
  ok("누적조회 탭: 게시·제거 행", cum.indexOf(">게시<") >= 0 && cum.indexOf(">제거<") >= 0);
  ok("누적조회 탭: A조·B조 하위 행 없음 (사람 수로 나누지 않음)", cum.indexOf("(A조)") < 0 && cum.indexOf("(B조)") < 0 && cum.indexOf("(미지정)") < 0);
  ok("누적조회 탭: 1건=1건 안내 문구", cum.indexOf("게시물 1건은 게시 1건") >= 0);
  ok("누적조회 탭: 년월 입력 2개", (cum.match(/type="month"/g) || []).length === 2);
  ok("용어는 게시/제거 (부착/탈착 없음)", cum.indexOf("부착") < 0 && cum.indexOf("탈착") < 0);

  S.setHist({ tab: "month", month: "2026-11", day: "" });
  var mon = S.html();
  ok("년월별 탭: 월 표기와 이동 버튼", mon.indexOf("2026년 11월") >= 0 && mon.indexOf("hist-prev") >= 0 && mon.indexOf("hist-next") >= 0);
  ok("년월별 탭: 요일 머리", ["일", "월", "화", "수", "목", "금", "토"].every(function (w) { return mon.indexOf(">" + w + "<") >= 0; }));
  eq("년월별 탭: 날짜 셀 30개", (mon.match(/data-act="hist-day"/g) || []).length, 30);
  ok("년월별 탭: 파란 게시 · 붉은 제거 표기", mon.indexOf("cal-p") >= 0 && mon.indexOf("cal-r") >= 0);
  ok("년월별 탭: 하단 요약(게시 · 게시판/E/V)", /게시 [0-9,]+건/.test(mon) && /게시판 [0-9,]+건/.test(mon) && /E\/V [0-9,]+건/.test(mon));
  ok("년월별 탭: A조·B조 요약 없음", !/A조 [0-9,]+건/.test(mon) && !/B조 [0-9,]+건/.test(mon));

  S.setHist({ day: "2026-11-05" });
  var dayHtml = S.html();
  ok("날짜 선택 시 그날 상세 표시", dayHtml.indexOf("2026년 11월 5일") >= 0 && dayHtml.indexOf("ev-row") >= 0);
  ok("날짜 상세에 구역 표시(정문 외 N곳)", dayHtml.indexOf("정문 외") >= 0);
  S.setHist({ day: "" });
}

/* ---------- 6. 제거 이력 · 보관함 별도 화면 (2026-11-29 분리) ----------
   처리 이력 탭에는 구역별 게시 현황·작업자별 처리만 남고,
   보관 목록(날짜·번호 칩 · 제목 검색 · 제거 기록 카드)은 #/archive 화면으로 옮겼다. */
console.log("\n[6] 제거 이력 · 보관함 별도 화면");
{
  var A = globalThis.__boardTest.archive;
  var B = globalThis.__boardTest;
  var ARCH_FIX = [
    notice("A1", {                                      // 제거 완료 · 게시판 03번 · 11-20
      title: "승강기 점검 안내", status: "archived", archivedAt: "2026-11-20",
      postedAt: "2026-11-06", deadline: "2026-11-20",
      targets: [{ board: "lobby", buildings: "all", floors: ["1층"], slot: "03", order: 1 }]
    }),
    notice("A2", {                                      // 제거 완료 · E/V 05번 · 11-25
      title: "단수 안내", status: "archived", archivedAt: "2026-11-25",
      postedAt: "2026-11-18", deadline: "2026-11-25",
      targets: [{ board: "elevator", buildings: [101], elevators: "all", slot: "05", order: 1 }]
    }),
    notice("L1", {                                      // 게시 중 → 보관함에 없다
      title: "게시 중인 안내", status: "posted",
      postedAt: "2026-11-27", deadline: "2026-12-05",
      targets: [{ board: "lobby", buildings: "all", floors: ["1층"], slot: "01", order: 1 }]
    })
  ];
  O.load(clone(ARCH_FIX), FAC);
  A.reset();

  /* 6-1. 처리 이력 탭에서 보관 목록이 빠졌는지 */
  S.setHist({ tab: "log" });
  var log = S.html();
  ok("처리 이력 탭: 구역별 게시 현황은 남는다", log.indexOf("구역별 게시 현황") >= 0);
  ok("처리 이력 탭: 날짜·번호 칩이 빠졌다",
    log.indexOf('data-act="arch-date"') < 0 && log.indexOf('data-act="arch-slot"') < 0);
  ok("처리 이력 탭: 제목 검색·제거 기록 카드도 빠졌다",
    log.indexOf('id="archQ"') < 0 && log.indexOf("data-act=\"open-notice\"") < 0 && log.indexOf("<h3>제거 기록</h3>") < 0);
  ok("처리 이력 탭: 「제거 이력 · 보관함 보기」 이동 버튼", log.indexOf('data-go="#/archive"') >= 0);
  ok("처리 이력 탭: 버튼에 건수 표시(2건)",
    log.indexOf("📦 제거 이력 · 보관함 보기 (2건)") >= 0, log.slice(-400));

  /* 6-2. 분리된 보관함 화면의 기능은 그대로 */
  var pg = A.html();
  ok("보관함 화면 제목", pg.indexOf("📦 제거 이력 · 보관함") >= 0);
  ok("보관함 화면: 전체 날짜 칩", pg.indexOf('data-act="arch-date"') >= 0 && pg.indexOf("전체 날짜") >= 0);
  ok("보관함 화면: 전체 번호 칩", pg.indexOf('data-act="arch-slot"') >= 0 && pg.indexOf("전체 번호") >= 0);
  ok("보관함 화면: 제목 검색 칸", pg.indexOf('id="archQ"') >= 0);
  eq("보관된 2건만 카드로", (pg.match(/data-act="open-notice"/g) || []).length, 2);
  ok("카드를 누르면 게시물 상세(open-notice)", pg.indexOf('data-act="open-notice" data-id="A1"') >= 0);
  ok("게시 중 게시물은 보관함에 없다", pg.indexOf("게시 중인 안내") < 0);
  ok("제거 날짜·게시 번호 안내 문구", pg.indexOf("제거 날짜·게시 번호로 찾을 수 있습니다") >= 0);

  /* 6-3. 칩·검색 필터가 분리 뒤에도 동작 */
  A.setFilter({ date: "2026-11-25", slot: "all", q: "" });
  eq("날짜 칩 필터 → 1건", (A.body().match(/data-act="open-notice"/g) || []).length, 1);
  A.setFilter({ date: "all", slot: "03", q: "" });
  eq("번호 칩 필터 → 1건(03번)", (A.body().match(/data-act="open-notice"/g) || []).length, 1);
  A.setFilter({ date: "all", slot: "all", q: "단수" });
  eq("제목 검색 → 1건", (A.body().match(/data-act="open-notice"/g) || []).length, 1);
  A.setFilter({ date: "all", slot: "all", q: "없는제목" });
  ok("조건에 맞는 기록이 없으면 안내", A.body().indexOf("조건에 맞는 보관 기록이 없습니다") >= 0);
  A.reset();
  eq("필터를 풀면 다시 2건", (A.body().match(/data-act="open-notice"/g) || []).length, 2);

  /* 6-4. 주소(#/archive)와 뒤로가기 */
  eq("#/archive → 보관함 화면", B.hash("#/archive").name, "archive");
  eq("#/stats/archive 도 보관함 화면", B.hash("#/stats/archive").name, "archive");
  eq("#/history → 이력 및 통계", B.hash("#/history").name, "history");
  eq("#/stats → 이력 및 통계", B.hash("#/stats").name, "history");

  /* 6-5. 보관 기록이 없을 때 */
  O.load(clone([ARCH_FIX[2]]), FAC);
  ok("보관 기록이 없으면 빈 안내", A.html().indexOf("아직 제거 완료된 게시물이 없습니다") >= 0);
  S.setHist({ tab: "log" });
  ok("처리 이력 탭 버튼은 0건으로 표시", S.html().indexOf("📦 제거 이력 · 보관함 보기 (0건)") >= 0);
  S.setHist({ tab: "cum" });
}

console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
globalThis.__BOARD_TEST_FAIL = (globalThis.__BOARD_TEST_FAIL || 0) + fail;
})();
