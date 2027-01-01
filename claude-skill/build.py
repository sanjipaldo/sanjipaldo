#!/usr/bin/env python3
"""template.html + skills.json 으로 public/index.html 과 글꼴을 만든다.

  python3 build.py                      지금 skills.json 으로 다시 만들기
  python3 build.py 스킬대시보드.html      skill-dashboard-maker 결과 파일에서 데이터를 꺼내 갱신

준비: pip install fonttools brotli
"""
import json, re, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ORIGIN = "https://claude-skill-nine.vercel.app"
OUT = ROOT / "public"
data_file = ROOT / "skills.json"

if len(sys.argv) > 1:
    html = Path(sys.argv[1]).read_text(encoding="utf-8")
    m = re.search(r'<script type="application/json" id="skill-data">(.*?)</script>', html, re.S)
    if not m:
        sys.exit("이 파일에서 스킬 데이터를 찾지 못했습니다: " + sys.argv[1])
    data_file.write_text(json.dumps(json.loads(m.group(1)), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

data = json.loads(data_file.read_text(encoding="utf-8"))
blob = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
page = (ROOT / "template.html").read_text(encoding="utf-8").replace("__ORIGIN__", ORIGIN).replace("__SKILL_DATA__", blob)
(OUT / "index.html").write_text(page, encoding="utf-8")

# 화면에 나오는 글자와 자주 쓰는 한글 2350자(사용 기록에 어떤 글이 올지 모르므로)만 담아 글꼴을 가볍게 한다
common = {bytes([a, b]).decode("euc-kr") for a in range(0xB0, 0xC9) for b in range(0xA1, 0xFF)}
text = page + "".join((OUT / n).read_text(encoding="utf-8") for n in ("app.js", "login.html", "login.js"))
chars = "".join(sorted(set(text) | common | {chr(c) for c in range(32, 127)}))
with tempfile.NamedTemporaryFile("w", suffix=".txt", encoding="utf-8") as f:
    f.write(chars); f.flush()
    subprocess.run([sys.executable, "-m", "fontTools.subset", str(OUT / "fonts/pretendard-full.woff2"), f"--text-file={f.name}",
                    "--flavor=woff2", f"--output-file={OUT / 'fonts/site.woff2'}"], check=True)
print(f"스킬 {len(data['skills'])}개, 글자 {len(chars)}자, 글꼴 {(OUT / 'fonts/site.woff2').stat().st_size // 1024}KB")
