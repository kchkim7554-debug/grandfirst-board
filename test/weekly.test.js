#!/usr/bin/env node
/* 📅 주간일정 알림(board/weekly_schedule) 검증 — 실 DB에 쓰지 않고 순수 로직만 돌린다.
   실행: python3 test/run_quickjs.py   또는   node test/weekly.test.js  (board/ 폴더에서) */
"use strict";
(function () {
var B = globalThis.__boardTest;
if (!B && typeof require === "function") {
  var path = require("path");
  global.document = { getElementById: function () { return null; } };   // start() 자동 실행 방지
  require(path.join(__dirname, "..", "app.js"));
  B = globalThis.__boardTest;
}
var W = B.weekly, A = B.alerts;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra ? "  → " + extra : "")); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), "기대 " + JSON.stringify(b) + " / 실제 " + JSON.stringify(a)); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function has(h, s) { return h.indexOf(s) >= 0; }
function cnt(h, s) { return (h.match(new RegExp(s, "g")) || []).length; }

/* ---------- 이번 주 실 데이터 모양 그대로 ---------- */
var WEEK = {
  "2026-11-30": {
    key: "2026-11-30", title: "주간일정 알림", start: "2026-11-30", end: "2026-12-06",
    items: [
      {
        id: "fire", title: "2026 소방시설 종합점검", time: "09:00~15:30",
        note: "비상방송 · 경종 · 싸이렌이 수시로 울릴 수 있습니다",
        days: [
          { date: "2026-12-01", label: "12/01 (화)", target: "101~103, 107~109, 113~115, 119~121동" },
          { date: "2026-12-02", label: "12/02 (수)", target: "104~106, 110~112, 116~118, 122~124동", badge: "근무일" },
          { date: "2026-12-03", label: "12/03 (목)", target: "커뮤니티 + 주차장" },
          { date: "2026-12-04", label: "12/04 (금)", target: "커뮤니티 + 주차장", badge: "근무일" }
        ],
        footnote: "12/07 (월) 기타 부속시설"
      },
      { id: "vote", title: "게스트하우스 중문 설치 전자투표", time: "12/02 09:00 ~ 12/04 18:00", note: "아파트너 앱 · 알림톡 · 관리사무소 PC 현장 투표" },
      { id: "shutter", title: "동파 예방 방화셔터", time: "12/01 ~ 02/28", note: "지하1·2층 선큰 방화셔터 내림 유지 시작" }
    ]
  }
};

function reset(today) {
  W.set(clone(WEEK));
  W.ui().open = true;
  B.setToday(today || "2026-12-02");
  return W.html();
}

/* ---------- 1. Firebase 응답 정규화 ---------- */
console.log("\n[1] Firebase 응답 → 주 단위 배열");
{
  W.set({});
  eq("빈 값은 빈 배열", W.state().length, 0);
  eq("주간일정이 없으면 카드도 없다", W.html(), "");

  var r = reset("2026-12-02");
  eq("주 1건", W.state().length, 1);
  eq("키·기간 그대로", [W.state()[0].key, W.state()[0].start, W.state()[0].end],
    ["2026-11-30", "2026-11-30", "2026-12-06"]);

  var two = clone(WEEK);
  two["2026-11-23"] = { title: "지난 주 일정", items: [] };
  W.set(two);
  eq("최신 주가 먼저", W.state().map(function (w) { return w.start; }), ["2026-11-30", "2026-11-23"]);
  eq("키만 있으면 기간을 채운다(월~일 7일)", W.state()[1].end, "2026-11-29");

  var objDay = clone(WEEK);
  objDay["2026-11-30"].items = { 0: objDay["2026-11-30"].items[0], 1: objDay["2026-11-30"].items[1] };
  objDay["2026-11-30"].items[0].days = { a: objDay["2026-11-30"].items[0].days[0] };
  W.set(objDay);
  eq("items·days 가 Firebase 객체여도 읽는다",
    [W.items(W.state()[0]).length, W.days(W.items(W.state()[0])[0]).length], [2, 1]);
  eq("days 문자열도 표시", W.days({ days: ["12/05 (토) 휴무"] })[0].label, "12/05 (토) 휴무");
  eq("badge 없으면 빈 값", W.days(WEEK["2026-11-30"].items[0])[0].badge, "");
}

/* ---------- 2. 어느 주를 보여 줄까 ---------- */
console.log("\n[2] 지금 보여 줄 한 주 고르기");
{
  W.set(clone(WEEK));
  eq("오늘 12/02 → 이번 주", W.current("2026-12-02").start, "2026-11-30");
  eq("주 첫날 11/30 → 이번 주", W.current("2026-11-30").start, "2026-11-30");
  eq("주 마지막 날 12/06 → 이번 주", W.current("2026-12-06").start, "2026-11-30");
  eq("아직 오지 않은 주(11/29)도 그 주를 고른다", W.current("2026-11-29").start, "2026-11-30");
  eq("지난 뒤(12/10) → 가장 최근 주", W.current("2026-12-10").start, "2026-11-30");

  var two = clone(WEEK);
  two["2026-11-23"] = { title: "지난 주 일정", start: "2026-11-23", end: "2026-11-29", items: [] };
  W.set(two);
  eq("지난 주 안(11/26)이면 지난 주", W.current("2026-11-26").start, "2026-11-23");
  eq("이번 주 안(12/02)이면 이번 주", W.current("2026-12-02").start, "2026-11-30");
  eq("두 주 사이로 지나면 이번 주", W.current("2026-12-20").start, "2026-11-30");
}

/* ---------- 3. 카드 내용 — 제목·기간·항목·날짜 줄 ---------- */
console.log("\n[3] 카드 — 📅 주간일정 알림");
{
  var h = reset("2026-12-02");
  ok("카드 하나", cnt(h, 'id="weeklyCard"') === 1);
  ok("제목 — 📅 주간일정 알림", has(h, 'class="wk-ico">📅</span>') && has(h, "주간일정 알림"));
  ok("이번 주 표시", has(h, 'class="wk-tag">이번 주<'));
  ok("기간 줄 · 일정 3건", has(h, "11/30 (월) ~ 12/06 (일) · 일정 3건"), h.slice(0, 400));
  ok("항목 3개", cnt(h, 'class="wk-item"') === 3, String(cnt(h, 'class="wk-item"')));
  ok("소방시설 종합점검 · 시간", has(h, "2026 소방시설 종합점검") && has(h, "09:00~15:30"));
  ok("수시 작동 안내", has(h, "비상방송 · 경종 · 싸이렌이 수시로 울릴 수 있습니다"));
  ok("동별 대상 4줄", cnt(h, 'class="wk-day', 4) >= 4 && has(h, "101~103, 107~109, 113~115, 119~121동") &&
    has(h, "104~106, 110~112, 116~118, 122~124동"));
  ok("커뮤니티 + 주차장 두 번", cnt(h, "커뮤니티 \\+ 주차장") === 2);
  ok("근무일 표시 2개", cnt(h, 'class="wk-badge">근무일<') === 2, String(cnt(h, 'class="wk-badge"')));
  ok("참고 줄 12/07 기타 부속시설", has(h, "참고 · 12/07 (월) 기타 부속시설"));
  ok("전자투표 — 기간·채널", has(h, "게스트하우스 중문 설치 전자투표") && has(h, "12/02 09:00 ~ 12/04 18:00") &&
    has(h, "아파트너 앱 · 알림톡 · 관리사무소 PC 현장 투표"));
  ok("방화셔터 — 기간·내용", has(h, "동파 예방 방화셔터") && has(h, "12/01 ~ 02/28") &&
    has(h, "지하1·2층 선큰 방화셔터 내림 유지 시작"));
  ok("요일 표기", has(h, "12/01 (화)") && has(h, "12/03 (목)") && has(h, "12/04 (금)"));
}

/* ---------- 4. 오늘·지난 날 강조 ---------- */
console.log("\n[4] 오늘 날짜 줄 강조");
{
  var h = reset("2026-12-02");
  eq("오늘 줄 하나", cnt(h, 'class="wk-day today"'), 1);
  ok("오늘 칩", has(h, 'class="wk-today">오늘<'));
  ok("오늘 줄은 12/02", /wk-day today"><span class="wk-d">12\/02 \(수\)<i class="wk-today">오늘<\/i>/.test(h), h.slice(h.indexOf("wk-day today"), h.indexOf("wk-day today") + 140));
  eq("지난 날 표시 없음(12/02 이전은 12/01 하나)", cnt(h, 'class="wk-day past"'), 1);

  h = reset("2026-12-03");
  eq("12/03 은 지난 날 둘(12/01·12/02)", cnt(h, 'class="wk-day past"'), 2);
  h = reset("2026-11-29");
  ok("주 시작 하루 전(일)은 '이번 주' — 일요일에 받은 이번 주 일정", has(h, 'class="wk-tag">이번 주<'));
  h = reset("2026-11-28");
  ok("그 전이면 '다음 주'", has(h, 'class="wk-tag">다음 주<'));
  ok("주가 지나면 '지난 주'", (function () { reset("2026-12-20"); return has(W.html(), 'class="wk-tag">지난 주<'); })());
}

/* ---------- 5. 접기/펼치기 · 이스케이프 ---------- */
console.log("\n[5] 접기/펼치기 · 안전한 글자");
{
  reset("2026-12-02");
  W.ui().open = false;
  var c = W.html();
  ok("접힌 카드 표시", has(c, 'class="wkcard closed"') && has(c, ">펼치기<") && has(c, 'aria-expanded="false"'));
  W.ui().open = true;
  ok("펼친 카드 표시", has(W.html(), 'class="wkcard"') && has(W.html(), ">접기<") && has(W.html(), 'aria-expanded="true"'));

  var evil = clone(WEEK);
  evil["2026-11-30"].items[0].title = '<img src=x onerror="alert(1)">';
  evil["2026-11-30"].items[0].days[0].target = "<b>동</b>";
  W.set(evil);
  var e = W.html();
  ok("제목·대상 글자는 이스케이프", !has(e, "<img src=x") && !has(e, "<b>동</b>") && has(e, "&lt;img src=x"));

  var empty = { "2026-11-30": { title: "주간일정 알림", start: "2026-11-30", end: "2026-12-06", items: [] } };
  W.set(empty);
  ok("일정이 없는 주는 안내 한 줄", has(W.html(), "이번 주에 등록된 일정이 없습니다") && has(W.html(), "일정 0건") === false);
}

/* ---------- 6. 알림 탭 배치 — 카드가 일일 알림 목록 위 ---------- */
console.log("\n[6] 알림 탭 — 주간일정 카드가 맨 위");
{
  A.set({});
  A.setUi({ tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "" });
  reset("2026-12-02");
  var body = A.body();
  ok("[알림] 탭 본문에 카드", has(body, 'id="weeklyCard"'));
  ok("주간일정이 없어도 일일 알림 목록은 그대로", (function () {
    W.set({});
    var b = A.body();
    return !has(b, "weeklyCard") && has(b, "아직 07시 알림 기록이 없습니다");
  })());

  var FIX = {
    "2026-12-02": {
      date: "2026-12-02", weekday: "수", shift: "A조", hasTargets: true, summary: "오늘 제거 대상 2건",
      items: [{ title: "승강기 정기 점검", message: "m", location: "1층" }, { title: "주차 안내", message: "m2" }]
    }
  };
  A.set(FIX);
  reset("2026-12-02");
  var both = A.body();
  ok("카드와 일일 알림 표가 함께", has(both, "주간일정 알림") && has(both, "승강기 정기 점검") && has(both, "<table"));
  ok("카드가 일일 알림 표·건수 줄보다 위", both.indexOf('id="weeklyCard"') < both.indexOf("<table") &&
    both.indexOf('id="weeklyCard"') < both.indexOf('class="srow"'));
  ok("카드 아래에 날짜 행", both.indexOf("weeklyCard") < both.indexOf("2026.12.02"));

  A.setUi({ tab: "query" });
  var q = A.body();
  ok("[선택조회] 탭에는 카드를 올리지 않는다(조회 조건이 먼저)", !has(q, "weeklyCard") && has(q, 'type="month"'));
  A.setUi({ tab: "list" });
}

/* ---------- 7. 날짜 상세 화면은 그대로 ---------- */
console.log("\n[7] 날짜 상세 화면에는 주간일정 카드가 끼어들지 않는다");
{
  A.set({
    "2026-12-02": { date: "2026-12-02", weekday: "수", shift: "A조", hasTargets: false, summary: "오늘 제거 대상 게시물이 없습니다." }
  });
  A.setUi({ tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "" });
  reset("2026-12-02");
  var d = A.screen("2026-12-02");
  ok("상세 화면에 카드 없음", !has(d, "weeklyCard") && !has(d, "📅 주간일정"));
  ok("상세 화면 그대로", has(d, "제거대상 게시물") && has(d, "주의할 내용"));
}

/* ---------- 마무리: 상태 되돌리기 ---------- */
W.set({});
W.ui().open = true;
A.set({});
A.setUi({ tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "" });
B.setToday("");

console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
globalThis.__BOARD_TEST_FAIL = (globalThis.__BOARD_TEST_FAIL || 0) + fail;
})();
