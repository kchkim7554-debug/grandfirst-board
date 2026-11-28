#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📅 주간일정 알림 게시 — board/weekly_schedule.json 을 Firebase 로 올린다.

구조 (한 주에 한 건, 키 = 그 주 월요일)
  board/weekly_schedule/<YYYY-MM-DD>.json
  {
    "key": "2026-11-30", "title": "주간일정 알림",
    "start": "2026-11-30", "end": "2026-12-06",
    "items": [
      { "title": "2026 소방시설 종합점검", "time": "09:00~15:30", "note": "…",
        "days": [ { "date": "2026-12-01", "label": "12/01 (화)",
                    "target": "101~103, 107~109 …", "badge": "근무일" } ],
        "footnote": "12/07 (월) 기타 부속시설" }
    ]
  }

게시판 앱은 이 노드를 실시간(board/weekly_schedule)으로 읽어
[알림] 탭 맨 위 「📅 주간일정 알림」 카드로 그린다.

사용:
  python3 scripts/publish_weekly_schedule.py                 # 이번 주간일정 게시
  python3 scripts/publish_weekly_schedule.py --dry           # DB에 쓰지 않고 확인만
  python3 scripts/publish_weekly_schedule.py --file 다른파일.json
  python3 scripts/publish_weekly_schedule.py --sandbox       # 카피본(/board/sandbox)에만 게시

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
SRC = os.path.join(ROOT, "weekly_schedule.json")


def main() -> int:
    args = sys.argv[1:]
    dry = "--dry" in args
    sandbox = "--sandbox" in args
    src = SRC
    if "--file" in args:
        src = os.path.join(ROOT, args[args.index("--file") + 1])

    root = "board/sandbox" if sandbox else "board"
    with open(src, encoding="utf-8") as f:
        weeks = json.load(f)

    if not weeks:
        print("✗ 게시할 주간일정이 없습니다:", src)
        return 1

    for key, w in weeks.items():
        items = w.get("items") or []
        print("· %s  %s ~ %s  일정 %d건"
              % (key, w.get("start", ""), w.get("end", ""), len(items)))
        for it in items:
            print("    - %s  %s  (날짜 %d줄)"
                  % (it.get("title", ""), it.get("time", ""), len(it.get("days") or [])))

    if dry:
        print("--dry: DB에 쓰지 않았습니다.")
        return 0

    for key, w in weeks.items():
        w.setdefault("key", key)
        w.setdefault("publishedAt", datetime.datetime.now(
            datetime.timezone(datetime.timedelta(hours=9))).isoformat(timespec="seconds"))
        url = "%s/%s/weekly_schedule/%s.json" % (BASE, root, key)
        body = json.dumps(w, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=body, method="PUT",
                                     headers={"Content-Type": "application/json; charset=utf-8"})
        with urllib.request.urlopen(req, timeout=30) as r:
            print("PUT /%s/weekly_schedule/%s.json → %s" % (root, key, r.status))

    # 되읽어 확인
    with urllib.request.urlopen("%s/%s/weekly_schedule.json?shallow=true" % (BASE, root), timeout=30) as r:
        back = json.loads(r.read().decode("utf-8") or "[]")
    keys = sorted(back.keys() if isinstance(back, dict) else back)
    print("저장된 주 keys:", ", ".join(keys))
    return 0


if __name__ == "__main__":
    sys.exit(main())
