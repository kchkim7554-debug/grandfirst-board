#!/usr/bin/env node
/* 월간일정 알림(board/monthly_schedule) · 1-2 연간 주요일정표(annual_plan.json) 검증
   2026-12-02 신설 — 알림 탭 4분할(일일알림 · 주간알림 · 월간알림 · 선택조회).
   실 DB에 쓰지 않고 순수 로직만 돌린다.
   실행: python3 test/run_quickjs.py   또는   node test/monthly.test.js  (board/ 폴더에서) */
"use strict";
(function () {
var B = globalThis.__boardTest;
if (!B && typeof require === "function") {
  var path = require("path"), fs = require("fs");
  global.document = { getElementById: function () { return null; } };   // start() 자동 실행 방지
  require(path.join(__dirname, "..", "app.js"));
  B = globalThis.__boardTest;
  globalThis.__ANNUAL_PLAN = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "annual_plan.json"), "utf8"));
}
var M = B.monthly, A = B.alerts, W = B.weekly;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra ? "  → " + extra : "")); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), "기대 " + JSON.stringify(b) + " / 실제 " + JSON.stringify(a)); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function has(h, s) { return h.indexOf(s) >= 0; }
function cnt(h, s) { return (h.match(new RegExp(s, "g")) || []).length; }

/* ---------- 12월 월간일정 — 실제 DB에 올린 모양 그대로 ---------- */
var DEC = {
  "2026-12": {
    key: "2026-12", title: "월간일정 알림", month: "2026-12",
    publishedAt: "2026-12-02T09:30:00+09:00", publishedBy: "Admin",
    note: "주간일정·단지공지·1-2 연간 주요일정표를 모아 정리한 12월 월간일정입니다.",
    items: [
      { id: "fire-inspect", title: "소방시설 종합점검", category: "용역관리", date: "12/01~12/04 · 12/07", time: "09:00~15:30", note: "비상방송 · 경종 · 싸이렌이 수시로 울릴 수 있습니다.", status: "확정", src: "주간일정" },
      { id: "vote-guest", title: "게스트하우스 중문 설치 전자투표", category: "단지공지", date: "12/02~12/04", time: "09:00~18:00", note: "아파트너 앱 · 알림톡 · 관리사무소 PC 현장 투표.", status: "확정", src: "주간일정" },
      { id: "shutter", title: "동파 예방 방화셔터 내림 유지", category: "용역관리", date: "12/01~02/28", note: "지하1·2층 선큰 방화셔터.", status: "확정", src: "주간일정" },
      { id: "disinfect-2nd", title: "2차 추가 소독", category: "용역관리", date: "12/05", note: "공용부 소독.", status: "확정", src: "단지공지" },
      { id: "supplies", title: "비품(공기구) 일제조사", category: "관리", date: "12월 중", note: "12월손망실 제출.", status: "확정", src: "연간계획표" },
      { id: "budget", title: "사업계획서 및 예산 승인", category: "관리", date: "12월", note: "종합보험 가입 포함.", status: "예정", src: "연간계획표" },
      { id: "elev-regular", title: "승강기 정기검사", category: "용역관리", date: "12월", note: "년 1회.", status: "확정", src: "연간계획표" },
      { id: "safety-plan", title: "안전관리계획서 검토", category: "자체점검", date: "12월", note: "3년마다 · 26년 12월.", status: "확정", src: "연간계획표" },
      { id: "holiday", title: "연휴기간 특별활동(청소,방범)", category: "자체점검", date: "12월 말", note: "트리 설치 · 연말연시 청소·방범.", status: "예정", src: "연간계획표" }
    ]
  }
};

function reset(month) {
  M.setAnnual(globalThis.__ANNUAL_PLAN);
  M.set(clone(DEC));
  B.setToday("2026-12-02");
  A.setUi({ tab: "monthly", sort: "desc", from: "", to: "", shift: "all", open: "", week: "", month: month || "" });
}

/* ---------- 1. Firebase 응답 정규화 ---------- */
console.log("\n[1] Firebase 응답 → 달 단위 배열");
{
  M.set({});
  eq("빈 값은 빈 배열", M.state().length, 0);
  M.set({ "2026-12": { items: [{ title: "가" }] }, "2026-11": { key: "2026-11" }, "엉뚱한키": { items: [] } });
  eq("달 2건만 남는다(달 형식이 아닌 키는 버린다)", M.state().length, 2);
  eq("최신 달 먼저", [M.state()[0].month, M.state()[1].month], ["2026-12", "2026-11"]);
  eq("키만 있으면 달을 키에서 채운다", M.state()[1].month, "2026-11");
  M.set({ "2026-12": { month: "2026-12", items: { a: { title: "가" }, b: { title: "나" } } } });
  eq("items 가 객체로 와도 배열로 편다", M.items(M.state()[0]).length, 2);
  M.set({ "2026-12": { month: "2026-12", items: [null, { title: "가" }] } });
  eq("빈 칸은 걸러 낸다", M.items(M.state()[0]).length, 1);
}

/* ---------- 2. 달 계산 ---------- */
console.log("\n[2] 달 계산 · 이름표");
{
  eq("다음 달(해 넘김)", M.shift("2026-12", 1), "2027-01");
  eq("지난 달(해 넘김)", M.shift("2026-01", -1), "2025-12");
  eq("여러 달 뒤", M.shift("2026-12", 14), "2028-02");
  eq("달 이름", M.text("2026-12"), "2026년 12월");
  M.set({ "2026-12": { month: "2026-12" }, "2026-11": { month: "2026-11" }, "2027-02": { month: "2027-02" } });
  B.setToday("2026-12-02");
  eq("이번 달 이름표", M.tag("2026-12"), "이번 달");
  eq("지난 달 이름표", M.tag("2026-11"), "지난 달");
  eq("다음 달 이름표", M.tag("2027-01"), "다음 달");   /* 기록이 없어도 달로 판단 */
  eq("먼 달은 이름표 없음", M.tag("2027-02"), "");
}

/* ---------- 3. 달 칩 ---------- */
console.log("\n[3] 달 칩 — DB에 올라온 달 + 이번 달 + 다음 달");
{
  reset("");
  var chips = M.chips("2026-12");
  ok("이번 달·다음 달 칩이 있다", has(chips, ">2026-12<") && has(chips, ">2027-01<"));
  ok("이번 달 표시", has(chips, ">2026-12<small>이번 달</small>"));
  ok("고른 달이 켜진다", has(chips, 'data-v="2026-12" role="tab" aria-selected="true"'));
  ok("칩은 최신 달부터", chips.indexOf("2027-01") < chips.indexOf("2026-12"));
  M.set({});
  ok("기록이 없어도 이번 달·다음 달 칩은 남는다", has(M.chips("2026-12"), ">2027-01<"));
}

/* ---------- 4. 월간알림 탭 — 카드 ---------- */
console.log("\n[4] 월간알림 탭 카드");
{
  reset("");
  var tab = M.tab();
  ok("월간일정 카드", has(tab, 'class="wkcard mocard"') && has(tab, "월간일정"));
  ok("카드가 달을 실어 보낸다", has(tab, 'data-act="mo-open" data-mo="2026-12"'));
  ok("건수 표시", has(tab, "2026년 12월") && has(tab, "일정 <b>9건</b>"));
  ok("이번 달 이름표", has(tab, 'class="wkrow-tag mo-tag"') && has(tab, "이번 달"));
  ok("카드에는 5건까지 + 외 N건", cnt(tab, "wkcard-li") === 5 && has(tab, "외 4건"));
  ok("첫 일정은 소방시설 종합점검", has(tab, "소방시설 종합점검") && has(tab, "12/01~12/04"));
  ok("눌러서 전체 보기 안내", has(tab, "눌러서 분류·비고·세부내용까지 보기"));
  ok("연간계획표 참고 줄(이 달 21건)", has(tab, "1-2 연간 주요일정표") && has(tab, "21건"));
  ok("[월간알림] 탭에는 날짜별 제거 알림 표가 없다", !has(tab, 'data-act="alert-open"') && !has(tab, "<th>년월일</th>"));
}

/* ---------- 5. 그 달 기록이 없을 때 — 연간계획표 폴백 ---------- */
console.log("\n[5] 기록이 없는 달 — 1-2 연간 주요일정표 기준");
{
  reset("2027-01");
  var tab = M.tab();
  ok("고른 달(2027-01)이 그대로 보인다", has(tab, "2027년 1월") && has(tab, 'data-v="2027-01" role="tab" aria-selected="true"'));
  ok("폴백 표시", has(tab, "연간계획표 기준"));
  ok("1월 연간계획 항목(월 관리비·세입세출·외부회계감사 등)", has(tab, "월 관리비 부과 내역 보고") && has(tab, "외부회계감사(년 1회)"));
  ok("■ 확정 · □ 예정 표시", has(tab, 'mo-badge">■<') && has(tab, 'mo-badge">□<'));
  ok("폴백 안내 문구", has(tab, "1-2 연간 주요일정표") && has(tab, "월 항목을 보여 줍니다"));

  /* 범위 밖 달 — 항목이 없으면 안내 */
  reset("2028-06");
  eq("기록 없는 달의 시트는 연간계획 6월 항목", M.view().fallback, true);
  ok("6월 연간계획 항목", M.view().plan.length > 5);
  M.set({ "2026-12": clone(DEC["2026-12"]) });
  A.setUi({ tab: "monthly", month: "2026-13" });
  eq("잘못된 달 값은 이번 달로", M.key(), "2026-12");
}

/* ---------- 6. 상세 시트 ---------- */
console.log("\n[6] 상세 시트");
{
  reset("");
  var sh = M.sheet();
  ok("이 달 일정 머리", has(sh, "📌 이 달 일정") && has(sh, "<span>9건</span>"));
  ok("분류 배지 4가지", has(sh, "c-svc") && has(sh, "c-admin") && has(sh, "c-self") && has(sh, "c-notice"));
  ok("날짜·시간·상태", has(sh, 'class="mo-date"') && has(sh, "09:00~15:30") && has(sh, "확정") && has(sh, "예정"));
  ok("세부내용", has(sh, "비상방송 · 경종 · 싸이렌이 수시로 울릴 수 있습니다."));
  ok("출처 표시", has(sh, "출처 · 주간일정") && has(sh, "출처 · 연간계획표"));
  ok("연간 주요일정표 12월 절", has(sh, "📋 1-2 연간 주요일정표 · 12월") && has(sh, "<span>21건</span>"));
  ok("분류 묶음 머리 — 관리·용역관리·자체점검", has(sh, 'class="mo-grp">관리<') && has(sh, 'class="mo-grp">용역관리<') && has(sh, 'class="mo-grp">자체점검<'));
  ok("연간계획 비고도 함께", has(sh, "12월손망실") && has(sh, "26년12월") && has(sh, "동/하절"));
  ok("12월 연간계획의 확정·예정 표시", has(sh, 'aria-label="확정"') && has(sh, 'aria-label="예정"'));
  ok("월 기록 메모(출처 안내)", has(sh, "모아 정리한 12월 월간일정"));
  ok("머리 건너뛰기 칩 두 개", has(sh, 'data-act="mo-sec" data-v="items"') && has(sh, 'data-act="mo-sec" data-v="plan"'));
  ok("건너뛰기 자리(id)", has(sh, 'id="moItemSec"') && has(sh, 'id="moPlanSec"'));

  /* 폴백 시트 — 이 달 일정 없이 연간계획만 */
  reset("2027-01");
  var fb = M.sheet();
  ok("폴백 시트 머리 안내", has(fb, "아직 올리지 않아") && has(fb, "1-2 연간 주요일정표"));
  ok("폴백 시트에는 「이 달 일정」이 없다", !has(fb, "📌 이 달 일정"));
  ok("폴백 시트에도 연간계획 1월 항목", has(fb, "1-2 연간 주요일정표 · 1월"));
}

/* ---------- 7. 연간 주요일정표 기준표 (annual_plan.json) ---------- */
console.log("\n[7] 1-2 연간 주요일정표 기준표");
{
  M.setAnnual(globalThis.__ANNUAL_PLAN);
  var plan = M.plan();
  eq("분류 3묶음 — 관리·용역관리·자체점검", plan.groups.map(function (g) { return g.name; }), ["관리", "용역관리", "자체점검"]);
  var all = [];
  plan.groups.forEach(function (g) { all = all.concat(g.items); });
  eq("항목 45줄", all.length, 45);
  eq("12월 항목 21건", M.monthItems(12).length, 21);
  eq("1월 항목(월 관리비 포함)", M.monthItems(1).length >= 8, true);
  ok("12월 항목에 비품 일제조사", M.monthItems(12).some(function (x) { return x.title === "비품(공기구) 일제조사"; }));
  ok("사업계획서 및 예산 승인은 12월 □ 예정", M.monthItems(12).some(function (x) { return x.title === "사업계획서 및 예산 승인" && x.mark === "plan"; }));
  ok("비품 일제조사는 ■ 확정", M.monthItems(12).some(function (x) { return x.title === "비품(공기구) 일제조사" && x.mark === "fixed"; }));
  ok("분류 이름이 항목에 붙는다", M.monthItems(12).every(function (x) { return x.group === "관리" || x.group === "용역관리" || x.group === "자체점검"; }));
  ok("비고도 표 그대로", M.monthItems(12).some(function (x) { return x.note === "12월손망실"; }));
  M.setAnnual(null);
  eq("기준표가 없으면 빈 배열", M.monthItems(12).length, 0);
  M.setAnnual(globalThis.__ANNUAL_PLAN);
}

/* ---------- 8. 주간알림과의 연계 — 그 주가 속한 달의 연간계획 ---------- */
console.log("\n[8] 주간알림 → 월간알림 연계");
{
  reset("");
  W.set({
    "2026-11-30": { key: "2026-11-30", start: "2026-11-30", end: "2026-12-06", items: [{ title: "2026 소방시설 종합점검" }] }
  });
  A.setUi({ tab: "weekly" });
  var wk = A.body();
  ok("주간알림 아래 「12월 연간 주요일정」 줄", has(wk, 'data-act="mo-jump" data-v="2026-12"') && has(wk, "12월 연간 주요일정"));
  ok("건수 21건", has(wk, "12월 연간 주요일정 21건"));
  ok("주간일정 카드 본문은 그대로", has(wk, "2026 소방시설 종합점검"));
}

/* ---------- 9. 상세 시트 열기 ---------- */
console.log("\n[9] 카드를 눌러 시트 열기");
{
  reset("");
  var oldGet = document.getElementById, oldRaf = globalThis.requestAnimationFrame;
  var root = { innerHTML: "", querySelector: function () { return null; } };
  document.getElementById = function (id) { return id === "overlayRoot" ? root : null; };
  globalThis.requestAnimationFrame = function (f) { f(); };
  try {
    M.open("2027-01");
    eq("고른 달로 바뀐다", A.ui().month, "2027-01");
    ok("시트 제목·부제", has(root.innerHTML, "월간일정 알림") && has(root.innerHTML, "2027년 1월"));
    ok("시트 본문이 들어간다", has(root.innerHTML, "1-2 연간 주요일정표"));
    ok("닫기 버튼", has(root.innerHTML, 'data-act="close-sheet"'));
  } finally {
    document.getElementById = oldGet;
    globalThis.requestAnimationFrame = oldRaf;
  }
}

/* ---------- 10. 이스케이프 ---------- */
console.log("\n[10] 안전한 글자");
{
  reset("");
  var evil = clone(DEC);
  evil["2026-12"].items[0].title = '<img src=x onerror="alert(1)">';
  evil["2026-12"].items[0].note = "<b>세부</b>";
  evil["2026-12"].note = "<script>x</script>";
  M.set(evil);
  var tab = M.tab(), sh = M.sheet();
  ok("카드 — 제목 이스케이프", !has(tab, "<img src=x") && has(tab, "&lt;img src=x"));
  ok("시트 — 제목·세부내용 이스케이프", !has(sh, "<img src=x") && !has(sh, "<b>세부</b>"));
  ok("시트 — 메모도 이스케이프", !has(sh, "<script>x</script>") && has(sh, "&lt;script&gt;"));
  ok("aria-label 도 이스케이프", !has(tab, 'aria-label="월간일정 2026년 12월 일정 9건 — 눌러서 자세히 보기"<img'));
}

/* ---------- 마무리 ---------- */
M.set({});
W.set({});
A.set({});
A.setUi({ tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "", week: "", month: "" });
B.setToday("");

console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
globalThis.__BOARD_TEST_FAIL = (globalThis.__BOARD_TEST_FAIL || 0) + fail;
})();
