#!/usr/bin/env node
/* 주간일정 알림(board/weekly_schedule) 검증 — 실 DB에 쓰지 않고 순수 로직만 돌린다.
   2026-12-02 개편 반영: 알림 탭 3분할(일일알림 · 주간알림 · 선택조회).
   주간일정은 일일알림 표에서 빠져 「주간알림」 탭의 카드(.wkcard)로 옮겨졌고,
   카드를 누르면 예전과 같은 상세 바텀시트가 열린다.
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

/* 알림 목록 두 날 (정렬·배치 확인용) */
var FIX = {
  "2026-12-02": {
    date: "2026-12-02", weekday: "수", shift: "A조", hasTargets: true, summary: "오늘 제거 대상 2건",
    items: [{ title: "승강기 정기 점검", message: "m", location: "1층" }, { title: "주차 안내", message: "m2" }]
  },
  "2026-12-01": {
    date: "2026-12-01", weekday: "화", shift: "B조", hasTargets: true, summary: "오늘 제거 대상 1건",
    items: [{ title: "소방 점검 안내문", message: "m3" }]
  }
};

function reset(today, ui) {
  W.set(clone(WEEK));
  A.set(clone(FIX));
  B.setToday(today || "2026-12-02");
  A.setUi({ tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "", week: "" });
  A.setUi(ui || {});
  return W.tab();
}

/* ---------- 1. Firebase 응답 정규화 ---------- */
console.log("\n[1] Firebase 응답 → 주 단위 배열");
{
  W.set({});
  eq("빈 값은 빈 배열", W.state().length, 0);
  ok("주간일정이 없으면 안내 상자", has(W.tab(), "empty-box") && has(W.tab(), "아직 올라온 주간일정이 없습니다"));

  reset("2026-12-02");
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

  /* 주 칩으로 고른 주가 이번 주보다 우선한다 */
  A.setUi({ week: "2026-11-23" });
  eq("고른 주가 있으면 그 주", W.pick().start, "2026-11-23");
  A.setUi({ week: "1999-01-01" });
  eq("없는 주 키는 이번 주로 되돌린다", W.pick().start, "2026-11-30");
  A.setUi({ week: "" });
  eq("키 → 주 찾기", W.byKey("2026-11-23").start, "2026-11-23");
}

/* ---------- 3. 달력 아이콘 — 숫자 없는 SVG ---------- */
console.log("\n[3] 달력 아이콘 — 17 같은 숫자가 없어야 한다");
{
  var ico = W.icon();
  ok("SVG 로 그린다", has(ico, "<svg") && has(ico, 'viewBox="0 0 24 24"'));
  ok("숫자 글자(<text>) 없음 — 안드로이드 📅 의 「17」 대체", !has(ico, "<text") && !/[0-9]/.test(ico.replace(/<[^>]*>/g, "")));
  ok("이모지 📅 · 🗓️ 를 쓰지 않는다", !has(ico, "📅") && !has(ico, "🗓"));
  ok("달력 모양(고리 2개 + 칸 점 5개)", cnt(ico, "<circle") === 5 && has(ico, "stroke-linecap"));
  var tab = reset("2026-12-02");
  ok("주간알림 카드도 같은 SVG 아이콘", has(tab, W.icon()) && !has(tab, "<text"));
  ok("시트 본문에도 이모지 없음", !has(W.sheet(), "📅"));
}

/* ---------- 4. 「주간알림」 탭 카드 — 기간·건수·일정 ---------- */
console.log("\n[4] 「주간알림」 탭 카드");
{
  var tab = reset("2026-12-02");
  ok("카드 한 장", cnt(tab, 'class="wkcard"') === 1, tab.slice(0, 120));
  ok("누르면 wk-open (시트)", has(tab, 'data-act="wk-open"') && has(tab, 'role="button"') && has(tab, 'tabindex="0"'));
  ok("카드에 그 주 키를 실어 보낸다", has(tab, 'data-wk="2026-11-30"'));
  ok("구분 — 숫자 없는 달력 아이콘 + 주간일정", has(tab, 'class="wkrow-t"') && has(tab, "주간일정"));
  ok("기간 11/30~12/06", has(tab, 'class="wkcard-r">11/30~12/06 · 일정 <b>3건</b>'));
  ok("건수 3건", has(tab, "일정 <b>3건</b>"));
  ok("이번 주 표시", has(tab, 'class="wkrow-tag">이번 주<'));
  ok("일정 제목 3개", has(tab, "2026 소방시설 종합점검") && has(tab, "게스트하우스 중문 설치 전자투표") && has(tab, "동파 예방 방화셔터"));
  ok("번호 1·2·3", has(tab, 'class="wk-no">1<') && has(tab, 'class="wk-no">2<') && has(tab, 'class="wk-no">3<'));
  ok("시간 배지", has(tab, 'class="wkcard-lg">09:00~15:30<') && has(tab, 'class="wkcard-lg">12/01 ~ 02/28<'));
  ok("눌러서 보기 안내", has(tab, "눌러서 날짜·시간·동별 대상까지 보기"));
  ok("날짜·담당자를 흉내 내지 않는다", tab.indexOf("A조") < 0 && tab.indexOf("12/02 (수)") < 0);

  /* 일정이 하나뿐이면 그 제목만 */
  W.set({ "2026-11-30": { start: "2026-11-30", end: "2026-12-06", items: [{ title: "소방 점검" }] } });
  ok("일정 1건 카드", has(W.tab(), "소방 점검") && has(W.tab(), "일정 <b>1건</b>"));

  /* 일정이 없는 주도 카드는 남는다 */
  W.set({ "2026-11-30": { title: "주간일정 알림", start: "2026-11-30", end: "2026-12-06", items: [] } });
  ok("일정이 없는 주", has(W.tab(), "이번 주에 등록된 일정이 없습니다") && has(W.tab(), "일정 <b>0건</b>"));

  /* 주가 둘 이상이면 주 칩 */
  var two = clone(WEEK);
  two["2026-11-23"] = { start: "2026-11-23", end: "2026-11-29", items: [{ title: "지난 주 점검" }] };
  W.set(two);
  var ch = W.chips(W.pick());
  ok("주 칩 두 개", cnt(ch, 'class="wkweek[ "]') === 2, ch);
  ok("칩에 기간·주 표시", has(ch, "11/30~12/06") && has(ch, "11/23~11/29") && has(ch, "지난 주"));
  ok("이번 주 칩이 켜져 있다", has(ch, 'data-v="2026-11-30" role="tab" aria-selected="true"'));
  ok("칩을 누르면 wk-week", has(ch, 'data-act="wk-week"'));
  A.setUi({ week: "2026-11-23" });
  var oldTab = W.tab();
  ok("고른 주 카드로 바뀐다", has(oldTab, "지난 주 점검") && has(oldTab, 'data-wk="2026-11-23"') && has(oldTab, "11/23~11/29"));
  ok("고른 주 칩이 켜진다", has(oldTab, 'data-v="2026-11-23" role="tab" aria-selected="true"'));
  A.setUi({ week: "" });

  /* 주가 하나뿐이면 칩 없음 */
  reset("2026-12-02");
  ok("한 주뿐이면 주 칩 없음", !has(A.body(), 'class="wkweek'));
}

/* ---------- 5. 시트 본문 — 1·2·3번 일정 ---------- */
console.log("\n[5] 눌렀을 때 열리는 상세 시트");
{
  reset("2026-12-02");
  var s = W.sheet();
  ok("시트 상자", has(s, 'class="wksheet"'));
  ok("항목 3개", cnt(s, 'class="wk-item"') === 3, String(cnt(s, 'class="wk-item"')));
  ok("번호 1·2·3", has(s, 'class="wk-no">1<') && has(s, 'class="wk-no">2<') && has(s, 'class="wk-no">3<'));
  ok("소방시설 종합점검 · 시간", has(s, "2026 소방시설 종합점검") && has(s, "09:00~15:30"));
  ok("수시 작동 안내", has(s, "비상방송 · 경종 · 싸이렌이 수시로 울릴 수 있습니다"));
  ok("동별 대상 4줄", cnt(s, 'class="wk-day') >= 4 && has(s, "101~103, 107~109, 113~115, 119~121동") &&
    has(s, "104~106, 110~112, 116~118, 122~124동"));
  ok("커뮤니티 + 주차장 두 번", cnt(s, "커뮤니티 \\+ 주차장") === 2);
  ok("근무일 표시 2개", cnt(s, 'class="wk-badge">근무일<') === 2);
  ok("참고 줄 12/07 기타 부속시설", has(s, "참고 · 12/07 (월) 기타 부속시설"));
  ok("전자투표 — 기간·채널", has(s, "게스트하우스 중문 설치 전자투표") && has(s, "12/02 09:00 ~ 12/04 18:00") &&
    has(s, "아파트너 앱 · 알림톡 · 관리사무소 PC 현장 투표"));
  ok("방화셔터 — 기간·내용", has(s, "동파 예방 방화셔터") && has(s, "12/01 ~ 02/28") &&
    has(s, "지하1·2층 선큰 방화셔터 내림 유지 시작"));
  ok("요일 표기", has(s, "12/01 (화)") && has(s, "12/03 (목)") && has(s, "12/04 (금)"));

  /* 오늘·지난 날 강조 */
  eq("오늘 줄 하나", cnt(s, 'class="wk-day today"'), 1);
  ok("오늘 칩", has(s, 'class="wk-today">오늘<'));
  ok("오늘 줄은 12/02", /wk-day today"><span class="wk-d">12\/02 \(수\)<i class="wk-today">오늘<\/i>/.test(s));
  eq("지난 날 표시 없음(12/02 이전은 12/01 하나)", cnt(s, 'class="wk-day past"'), 1);
  ok("12/03 이면 지난 날 둘", (function () { reset("2026-12-03"); return cnt(W.sheet(), 'class="wk-day past"') === 2; })());
}

/* ---------- 6. 시트 열기 — 제목도 숫자 없는 아이콘 ---------- */
console.log("\n[6] 시트 열기 (openSheet)");
{
  reset("2026-12-02");
  var root = { innerHTML: "", querySelector: function () { return null; } };
  var oldGet = document.getElementById;
  var oldRaf = globalThis.requestAnimationFrame;
  document.getElementById = function (id) { return id === "overlayRoot" ? root : null; };
  globalThis.requestAnimationFrame = function (f) { f(); };
  try {
    W.open();
    ok("시트가 열렸다", has(root.innerHTML, 'class="sheet"') && has(root.innerHTML, 'data-form="0"'));
    ok("제목 — 숫자 없는 달력 아이콘 + 주간일정 알림",
      has(root.innerHTML, 'class="sheet-title"') && has(root.innerHTML, "주간일정 알림") &&
      has(root.innerHTML, W.icon("wkin-sheet")) && !/sheet-title[^<]*<[^>]*>[^<]*17/.test(root.innerHTML));
    ok("부제 — 기간·건수·이번 주",
      has(root.innerHTML, "11/30 (월) ~ 12/06 (일) · 일정 3건 · 이번 주"));
    ok("본문에 1·2·3번 일정", cnt(root.innerHTML, 'class="wk-item"') === 3);
    ok("닫기 버튼·배경", has(root.innerHTML, 'data-act="close-sheet"'));
  } finally {
    document.getElementById = oldGet;
    globalThis.requestAnimationFrame = oldRaf;
  }

  /* 카드가 실어 보낸 주(지난 주)를 그대로 연다 */
  var two = clone(WEEK);
  two["2026-11-23"] = { start: "2026-11-23", end: "2026-11-29", items: [{ title: "지난 주 점검" }] };
  W.set(two);
  var root3 = { innerHTML: "", querySelector: function () { return null; } };
  document.getElementById = function (id) { return id === "overlayRoot" ? root3 : null; };
  globalThis.requestAnimationFrame = function (f) { f(); };
  try {
    W.open(W.byKey("2026-11-23"));
    ok("고른 주의 상세가 열린다", has(root3.innerHTML, "11/23 (월) ~ 11/29 (일)") && has(root3.innerHTML, "지난 주 점검"));
  } finally {
    document.getElementById = oldGet;
    globalThis.requestAnimationFrame = oldRaf;
  }

  /* 주간일정이 없으면 눌러도 아무 일도 없다 */
  W.set({});
  var root2 = { innerHTML: "x", querySelector: function () { return null; } };
  document.getElementById = function (id) { return id === "overlayRoot" ? root2 : null; };
  globalThis.requestAnimationFrame = function (f) { f(); };
  try {
    W.open();
    ok("일정이 없으면 시트를 열지 않는다", root2.innerHTML === "x");
  } finally {
    document.getElementById = oldGet;
    globalThis.requestAnimationFrame = oldRaf;
  }
}

/* ---------- 7. 탭 4분할 — 일일알림 · 주간알림 · 월간알림 · 선택조회 ---------- */
console.log("\n[7] 알림 탭 4분할");
{
  reset("2026-12-02");
  var screen = A.screen();
  ok("서브탭 4개 — 일일알림 · 주간알림 · 월간알림 · 선택조회",
    has(screen, ">일일알림<") && has(screen, ">주간알림<") && has(screen, ">월간알림<") && has(screen, ">선택조회<"), screen.slice(0, 260));
  ok("4칸 서브탭 모양(seg-tabs four)", has(screen, 'class="seg-tabs four"'));
  ok("탭 순서 — 일일알림 → 주간알림 → 월간알림 → 선택조회",
    screen.indexOf(">일일알림<") < screen.indexOf(">주간알림<") &&
    screen.indexOf(">주간알림<") < screen.indexOf(">월간알림<") &&
    screen.indexOf(">월간알림<") < screen.indexOf(">선택조회<"));
  ok("기본은 일일알림 탭", has(screen, 'data-v="list" role="tab" aria-selected="true">일일알림<'));
  ok("옛 2탭 이름(알림)은 사라졌다", !has(screen, 'data-v="list" role="tab" aria-selected="true">알림<'));

  /* 일일알림 탭 — 날짜별 제거 알림만, 주간일정 없음 */
  var daily = A.body();
  ok("[일일알림] 주간일정 카드가 없다", !has(daily, "wkcard") && !has(daily, "주간일정") && !has(daily, "wkrow"));
  ok("[일일알림] 날짜 줄은 그대로", has(daily, 'data-act="alert-open"') && has(daily, "2026.12.02"));
  ok("[일일알림] 표 머리는 날짜부터", has(daily, "<th>년월일</th>") && has(daily, "제거건수"));
  ok("[일일알림] 첫 줄이 날짜 줄", daily.indexOf("<tbody>") < daily.indexOf('data-act="alert-open"') &&
    daily.indexOf("2026.12.02") < daily.indexOf("2026.12.01"));
  ok("[일일알림] 정렬 버튼은 그대로", has(daily, 'data-act="alert-sort"') && has(daily, "최신순"));

  /* 주간알림 탭 — 주간일정 카드만, 날짜 표 없음 */
  A.setUi({ tab: "weekly" });
  var wk = A.body();
  ok("[주간알림] 주간일정 카드", has(wk, 'class="wkcard"') && has(wk, "2026 소방시설 종합점검"));
  ok("[주간알림] 날짜별 제거 알림 표는 없다", !has(wk, 'data-act="alert-open"') && !has(wk, "<th>년월일</th>"));
  ok("[주간알림] 정렬 버튼도 없다", !has(wk, 'data-act="alert-sort"'));
  var wscr = A.screen();
  ok("주간알림 탭 제목", has(wscr, "<h2>주간일정 알림</h2>") && has(wscr, 'data-v="weekly" role="tab" aria-selected="true">주간알림<'));
  ok("주간알림 탭 안내 문구", has(wscr, "카드를 누르면"));

  /* 주간일정이 없으면 안내 상자 */
  W.set({});
  ok("[주간알림] 기록이 없으면 안내", has(A.body(), "empty-box") && has(A.body(), "아직 올라온 주간일정이 없습니다"));

  /* 선택조회 탭 — 예전 그대로, 주간일정 없음 */
  W.set(clone(WEEK));
  A.setUi({ tab: "query" });
  var q = A.body();
  ok("[선택조회] 기간·담당 조회는 그대로", has(q, 'type="month"') && has(q, ">A조<") && has(q, "[조회]".replace(/[\[\]]/g, "")));
  ok("[선택조회] 주간일정 없음", !has(q, "wkcard") && !has(q, "주간일정"));
  ok("[선택조회] 조회 결과 표", has(q, "조회 결과") && has(q, 'data-act="alert-open"'));

  /* 탭을 돌아와도 각 탭 내용이 제자리 */
  A.setUi({ tab: "weekly" });
  ok("[주간알림] 다시 눌러도 카드", has(A.body(), 'class="wkcard"'));
  A.setUi({ tab: "list" });
  ok("[일일알림] 다시 눌러도 날짜 표", has(A.body(), 'data-act="alert-open"') && !has(A.body(), "wkcard"));

  /* 일일 기록이 아직 없어도 각 탭은 따로 산다 */
  A.set({});
  ok("[일일알림] 기록 없으면 안내 상자만", has(A.body(), "empty-box") && has(A.body(), "아직 07시 알림 기록이 없습니다"));
  A.setUi({ tab: "weekly" });
  ok("[주간알림] 일일 기록이 없어도 카드는 그대로", has(A.body(), 'class="wkcard"'));
}

/* ---------- 8. 날짜 상세 화면은 그대로 ---------- */
console.log("\n[8] 날짜 상세 화면에는 끼어들지 않는다");
{
  A.set({
    "2026-12-02": { date: "2026-12-02", weekday: "수", shift: "A조", hasTargets: false, summary: "오늘 제거 대상 게시물이 없습니다." }
  });
  reset("2026-12-02");
  var d = A.screen("2026-12-02");
  ok("상세 화면에 주간일정 없음", !has(d, "wkrow") && !has(d, "wkcard"));
  ok("상세 화면 그대로", has(d, "제거대상 게시물") && has(d, "주의할 내용"));
}

/* ---------- 9. 이스케이프 ---------- */
console.log("\n[9] 안전한 글자");
{
  reset("2026-12-02");
  var evil = clone(WEEK);
  evil["2026-11-30"].items[0].title = '<img src=x onerror="alert(1)">';
  evil["2026-11-30"].items[0].days[0].target = "<b>동</b>";
  W.set(evil);
  var e = W.sheet(), r = W.tab();
  ok("시트 — 제목·대상 글자는 이스케이프", !has(e, "<img src=x") && !has(e, "<b>동</b>") && has(e, "&lt;img src=x"));
  ok("카드 — 제목 글자도 이스케이프", !has(r, "<img src=x") && has(r, "&lt;img src=x"));
  ok("aria-label 도 이스케이프", !has(r, 'aria-label="주간일정 11/30~12/06 <img'));

  var evilWeek = clone(WEEK);
  evilWeek["2026-11-30"].title = "<script>x</script>";
  W.set(evilWeek);
  ok("주 제목도 화면 문구로 쓰이지 않는다(고정 제목)", has(W.tab(), "주간일정"));
}

/* ---------- 마무리: 상태 되돌리기 ---------- */
W.set({});
A.set({});
A.setUi({ tab: "list", sort: "desc", from: "", to: "", shift: "all", open: "", week: "" });
B.setToday("");

console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
globalThis.__BOARD_TEST_FAIL = (globalThis.__BOARD_TEST_FAIL || 0) + fail;
})();
