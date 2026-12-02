#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🗓️ 월간일정 알림 게시 — board/monthly_schedule.json 을 Firebase 로 올린다.

구조 (한 달에 한 건, 키 = YYYY-MM)
  board/monthly_schedule/<YYYY-MM>.json
  {
    "key": "2026-12", "title": "월간일정 알림", "month": "2026-12",
    "publishedAt": "2026-12-02T09:30:00+09:00", "publishedBy": "Admin",
    "note": "주간일정·단지공지·1-2 연간 주요일정표를 모아 정리한 12월 월간일정입니다.",
    "items": [
      { "id": "fire-inspect", "title": "소방시설 종합점검",
        "category": "용역관리",                 # 관리 | 용역관리 | 자체점검 | 단지공지
        "date": "12/01~12/04 · 12/07", "time": "09:00~15:30",
        "note": "…", "status": "확정", "src": "주간일정" }   # 확정 | 예정 | 매월
    ]
  }

게시판 앱은 이 노드를 실시간(board/monthly_schedule)으로 읽어
[알림] 탭의 「월간알림」 카드·달 칩·상세 시트로 그린다.
그 달 기록이 없으면 앱이 annual_plan.json(1-2 연간 주요일정표)의 그 달 항목을 대신 보여 준다.

사용:
  python3 scripts/publish_monthly_schedule.py                 # 12월 월간일정 게시
  python3 scripts/publish_monthly_schedule.py --dry           # DB에 쓰지 않고 확인만
  python3 scripts/publish_monthly_schedule.py --file 다른파일.json
  python3 scripts/publish_monthly_schedule.py --sandbox       # 카피본(/board/sandbox)에만 게시

원본 /board 데이터는 --sandbox 없이 실행할 때만 쓴다.
"""
import datetime
import json
import os
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

BASE = "https://grandfirst-board-default-rtdb.asia-southeast1.firebasedatabase.app"
SRC = os.path.join(ROOT, "monthly_schedule.json")

CATS = ("관리", "용역관리", "자체점검", "단지공지")


def main() -> int:
    args = sys.argv[1:]
    dry = "--dry" in args
    sandbox = "--sandbox" in args
    src = SRC
    if "--file" in args:
        src = os.path.join(ROOT, args[args.index("--file") + 1])

    root = "board/sandbox" if sandbox else "board"
    with open(src, encoding="utf-8") as f:
        months = json.load(f)

    if not months:
        print("✗ 게시할 월간일정이 없습니다:", src)
        return 1

    for key, m in months.items():
        items = m.get("items") or []
        print("· %s  월간일정 %d건" % (key, len(items)))
        counts = {}
        for it in items:
            cat = it.get("category", "")
            counts[cat] = counts.get(cat, 0) + 1
            if cat and cat not in CATS:
                print("    ! 알 수 없는 분류: %s (%s)" % (cat, it.get("title", "")))
        for c in CATS:
            if counts.get(c):
                print("    - %s %d건" % (c, counts[c]))

    if dry:
        print("--dry: DB에 쓰지 않았습니다.")
        return 0

    for key, m in months.items():
        m.setdefault("key", key)
        m.setdefault("month", key)
        m.setdefault("publishedAt", datetime.datetime.now(
            datetime.timezone(datetime.timedelta(hours=9))).isoformat(timespec="seconds"))
        url = "%s/%s/monthly_schedule/%s.json" % (BASE, root, key)
        body = json.dumps(m, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=body, method="PUT",
                                     headers={"Content-Type": "application/json; charset=utf-8"})
        with urllib.request.urlopen(req, timeout=30) as r:
            print("PUT /%s/monthly_schedule/%s.json → %s" % (root, key, r.status))

    # 되읽어 확인
    with urllib.request.urlopen("%s/%s/monthly_schedule.json?shallow=true" % (BASE, root), timeout=30) as r:
        back = json.loads(r.read().decode("utf-8") or "{}")
    keys = sorted(back.keys() if isinstance(back, dict) else back)
    print("저장된 달 keys:", ", ".join(keys) if keys else "(없음)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
