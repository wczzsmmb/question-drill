#!/usr/bin/env python3
"""阶段 B/C：把 Vision OCR 逐行结果整理成四套卷选择题草稿，并做双路答案核对。

- 版面归并：按行列坐标恢复题干、①②③④陈述、双栏选项、跨行选项。
- 答案双路：A 文档答案速查表（人工看图转录）+ 逐题答案框（OCR，允许"答案"二字被识别成相近字形）。
- 只做结构归并和 OCR 噪声识别，不改写正文；不确定项写入 issues，不用猜测补字。

输出：
  data/source/draft.json   结构化草稿（含原文 OCR、页码、答案证据、问题清单）
"""
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data/source/ocr"
DOCS = {
    "Q": ROOT / "26肖秀荣《4套卷》-关注公众号《上岸资料夹》.pdf",
    "A": ROOT / "26肖秀荣《4套卷》答案解析-关注公众号《上岸资料夹》.pdf",
}
SPEED = json.loads((ROOT / "tools/speed-answers.json").read_text())
OUT = ROOT / "data/source/draft.json"

PAPER_RANGES = {
    "Q": [(1, 11), (12, 22), (23, 33), (34, 44)],
    "A": [(1, 11), (12, 21), (22, 31), (32, 41)],
}
SPEED_PAGE = {1: 2, 2: 12, 3: 22, 4: 32}

# ---------------------------------------------------------------- 基础工具


def norm(s: str) -> str:
    """只做全角标点与空白规范化，不碰 ①—⑳ 等符号（NFKC 会把它们变成数字）。"""
    s = s.replace("\u00a0", " ").replace("\u3000", " ")
    table = {
        "．": ".",
        "，": "，",
        "：": "：",
        "；": "；",
        "（": "（",
        "）": "）",
        "、": "、",
        "～": "~",
        "－": "-",
    }
    for a, b in table.items():
        s = s.replace(a, b)
    return re.sub(r"[ \t]+", " ", s).strip()


NOISE = [
    re.compile(r"^20\s*2?6?\s*考研政治"),
    re.compile(r"终极预测\s*4?\s*套卷"),
    re.compile(r"更多冲刺资料"),
    re.compile(r"考研路透社"),
    re.compile(r"扫描全能王"),
    re.compile(r"亿人都在用"),
    re.compile(r"^[0-9OIl|\[\]lL『』『目』\s]{0,4}$"),
    re.compile(r"^[CSG]{1,3}$"),
]


def is_noise(text: str) -> bool:
    t = norm(text)
    if not t:
        return True
    return any(p.search(t) for p in NOISE)


def load(tag: str):
    pages = json.load(open(SRC / ({"Q": "questions", "A": "answers"}[tag] + ".json")))
    out = []
    for p in pages:
        lines = sorted(p["lines"], key=lambda l: (l["y"], l["x"]))
        # 同一基线上的碎片（题号与答案字母、双栏选项、左右两栏陈述）按 x 合并
        merged = []
        for line in lines:
            if merged and abs(merged[-1]["y"] - line["y"]) < 0.014:
                frags = merged[-1].get("frags", [(merged[-1]["x"], merged[-1]["text"])])
                frags.append((line["x"], line["text"]))
                frags.sort()
                merged[-1]["text"] = " ".join(t for _, t in frags)
                merged[-1]["frags"] = frags
                merged[-1]["w"] = max(merged[-1]["w"], line["x"] + line["w"] - merged[-1]["x"])
            else:
                merged.append(dict(line, frags=[(line["x"], line["text"])]))
        out.append(
            {
                "page": int(Path(p["file"]).stem.split("-")[1]),
                "width": p["width"],
                "height": p["height"],
                "lines": merged,
            }
        )
    return out


def join_cn(parts) -> str:
    """中文断行拼接：中文之间不加空格，拉丁字母/数字之间保留空格。"""
    out = ""
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if not out:
            out = part
            continue
        if re.search(r"[A-Za-z0-9]$", out) and re.match(r"^[A-Za-z0-9]", part):
            out += " " + part
        else:
            out += part
    return out


# ---------------------------------------------------------------- 题目结构

Q_START = re.compile(r"^\s*(\d{1,2})\s*[.．、]\s*(.*)$")
OPT_START = re.compile(r"^\s*([A-Da-d])\s*[.．、]\s*(.*)$")
INLINE_OPT = re.compile(r"(?:^|\s)([A-Da-d])[.．、]\s*")
STATEMENT = re.compile(r"^\s*[①②③④⑤⑥⑦⑧⑨⑩]")


def split_options(text: str):
    matches = list(INLINE_OPT.finditer(text))
    if not matches:
        return None
    out = []
    for i, m in enumerate(matches):
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        out.append((m.group(1).upper(), text[m.end() : end].strip()))
    return out


def parse_question_pages(pages):
    blocks = []
    current = None
    section = "single"
    for p in pages:
        for line in p["lines"]:
            text = norm(line["text"])
            if is_noise(text) and not OPT_START.match(text):
                continue
            if "单项选择题" in text:
                section = "single"
            if "多项选择题" in text:
                section = "multi"
            if "材料分析题" in text:
                section = "material"
            if section == "material":
                continue
            m = Q_START.match(text)
            if m and 1 <= int(m.group(1)) <= 33:
                n = int(m.group(1))
                expected = blocks[-1]["number"] + 1 if blocks else 1
                if n == 1 or n == expected:
                    current = {"number": n, "section": section, "page": p["page"], "lines": [(text, line)]}
                    blocks.append(current)
                    continue
            if current is not None:
                current["lines"].append((text, line))
    return blocks


def build_question(block):
    flags = []
    stem_lines = []
    statements = []
    options = {}  # label -> {content, page, y}
    open_in_column = {0: None, 1: None}
    started = False

    for text, line in block["lines"]:
        col = 0 if line["x"] < 0.42 else 1
        if OPT_START.match(text) or split_options(text):
            started = True
            for label, content in split_options(text) or []:
                if label not in options:
                    options[label] = {"content": content, "page": block["page"], "y": line["y"], "x": line["x"]}
                else:
                    options[label]["content"] += content
                open_in_column[col] = label
            continue
        if STATEMENT.match(text):
            statements.append(text)
            open_in_column = {0: None, 1: None}
            continue
        if started:
            label = open_in_column[col]
            if label:
                options[label]["content"] += text
                continue
        if not started:
            stem_lines.append(text)

    circled = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫"
    statements.sort(key=lambda t: circled.find(t.lstrip()[0]) if t.lstrip() and t.lstrip()[0] in circled else 99)
    stem = re.sub(r"^\s*\d{1,2}\s*[.．、]\s*", "", join_cn(stem_lines))
    if statements:
        stem += "\n" + "\n".join(statements)
    if not stem:
        flags.append("题干为空")

    labels = sorted(options)
    expected = ["A", "B", "C", "D"][: len(labels)]
    if labels != expected:
        flags.append(f"选项标签异常：{''.join(labels) or '无'}")
    if len(labels) != 4:
        flags.append(f"选项数量为 {len(labels)}")
    opt_list = []
    for label in labels:
        content = options[label]["content"].strip()
        if not content:
            flags.append(f"选项 {label} 内容为空")
        if len(content) > 160:
            flags.append(f"选项 {label} 过长，可能混入下一题/解析")
        opt_list.append({"label": label, "content": content, "page": options[label]["page"]})

    qtype = "single" if block["number"] <= 16 else "multi"
    want = "single" if qtype == "single" else "multi"
    if block["section"] != want:
        flags.append(f"所在小节为 {block['section']}，按题号应为 {want}")
    if statements and qtype == "multi":
        flags.append("含①②③④陈述但按题号属于多选，需核对")
    return {
        "number": block["number"],
        "type": qtype,
        "stem": stem,
        "statements": statements,
        "options": opt_list,
        "page": block["page"],
        "flags": flags,
    }


# ---------------------------------------------------------------- 答案解析

ANS_NUM = re.compile(r"^\s*(\d{1,2}|[Oo]$|si|\$\d|\d{1,2}[^\d])")
LETTERS_AT_END = re.compile(r"([A-Za-z©@]{1,5})\s*[)）]?\s*$")
CONFUSABLE = set("OoGg©@0Il1|")


def clean_letters(token: str):
    kept, noise = [], []
    for ch in token:
        up = ch.upper()
        if up in "ABCD":
            kept.append(up)
        elif ch in CONFUSABLE:
            noise.append(ch)
        else:
            noise.append(ch)
    seen, letters = set(), []
    for ch in kept:
        if ch not in seen:
            seen.add(ch)
            letters.append(ch)
    return "".join(letters), noise


def answer_head(text: str):
    """识别逐题答案框行；允许"答案/笘案/si./0."等 OCR 噪声，但要求行很短且以字母结尾。"""
    t = text.strip()
    if len(t) > 34:
        return None
    m = LETTERS_AT_END.search(t)
    if not m:
        return None
    token = m.group(1)
    prefix = t[: m.start()].strip()
    if len(prefix) > 12:
        return None
    num = re.match(r"^\s*(\d{1,2})", prefix)
    number = int(num.group(1)) if num else None
    if number is not None and not (1 <= number <= 33):
        number = None
    return {"number": number, "token": token, "prefix": prefix}


def parse_answer_pages(pages):
    segments = []
    current = None
    for p in pages:
        stop = False
        for raw in p["lines"]:
            text = norm(raw["text"])
            if p["page"] in SPEED_PAGE.values() and raw["y"] < 0.48:
                continue  # 答案速查表区域单独人工转录，不参与逐题切分
            if is_noise(text):
                continue
            if "材料分析题" in text:
                stop = True
                break
            head = answer_head(text)
            if not head:
                m = re.match(r"^\s*(\d{1,2})\s*[.．、]", text)
                if m and len(text) <= 20 and int(m.group(1)) <= 33:
                    head = {"number": int(m.group(1)), "token": "", "prefix": text}
            if head:
                current = {
                    "number": head["number"],
                    "rawHead": text,
                    "token": head["token"],
                    "page": p["page"],
                    "lines": [],
                }
                segments.append(current)
                continue
            if current is not None:
                current["lines"].append(text)
        if stop:
            break

    # 题号回填：题号被 OCR 成 0/si/$2 时，按后一个可读题号向前回填；否则按前一个题号顺延。
    used = {seg["number"] for seg in segments if seg["number"] is not None}
    for i, seg in enumerate(segments):
        if seg["number"] is not None:
            continue
        nxt = next((segments[j]["number"] for j in range(i + 1, min(i + 4, len(segments))) if segments[j]["number"] is not None), None)
        if nxt is not None:
            candidates = [nxt - (j - i) for j in range(i + 1, min(i + 4, len(segments))) if segments[j]["number"] is not None]
            seg["number"] = candidates[0] if candidates else None
        else:
            prev = next((segments[j]["number"] for j in range(i - 1, max(i - 4, -1), -1) if segments[j]["number"] is not None), None)
            seg["number"] = (prev + 1) if prev is not None else None
    for seg in segments:
        n = seg["number"]
        if n is not None:
            used.add(n)

    out = []
    seen = set()
    for seg in segments:
        n = seg["number"]
        if n is None or n in seen or not 1 <= n <= 33:
            continue
        seen.add(n)
        letters, noise = clean_letters(seg["token"])
        analysis = "\n".join(x for x in seg["lines"] if not is_noise(x))
        out.append(
            {
                "number": n,
                "answerBox": letters,
                "answerBoxRaw": seg["rawHead"],
                "answerBoxNoise": "".join(noise),
                "analysis": analysis.strip(),
                "page": seg["page"],
            }
        )
    out.sort(key=lambda x: x["number"])
    return out


# ---------------------------------------------------------------- 汇总


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def compare_answers(speed: str, box: str, noise: str):
    if not box:
        return "missing", "逐题答案框未识别出字母，取速查表值"
    if box == speed:
        return "consistent", "速查表与逐题答案框一致"
    if set(box) <= set(speed) and noise:
        return "resolved_ocr", f"逐题答案框 OCR 为 {box}（噪声 {noise}），按速查表取 {speed}"
    return "conflict", f"速查表 {speed} 与逐题答案框 {box} 不一致"


def main():
    qpages_all = load("Q")
    apages_all = load("A")
    result = {
        "documents": {
            tag: {
                "code": tag,
                "filename": path.name,
                "sha256": sha256(path),
                "pdfPages": 44 if tag == "Q" else 62,
                "examYear": 2026,
            }
            for tag, path in DOCS.items()
        },
        "papers": [],
        "issues": [],
    }
    for idx in range(4):
        qr = PAPER_RANGES["Q"][idx]
        ar = PAPER_RANGES["A"][idx]
        qsel = [p for p in qpages_all if qr[0] <= p["page"] <= qr[1]]
        asel = [p for p in apages_all if ar[0] <= p["page"] <= ar[1]]
        blocks = parse_question_pages(qsel)
        questions = [build_question(b) for b in blocks]
        answers = parse_answer_pages(asel)
        amap = {a["number"]: a for a in answers}
        speed = SPEED[str(idx + 1)]
        merged = []
        for q in questions:
            n = q["number"]
            a = amap.get(n, {})
            flags = list(q["flags"])
            speed_answer = speed[n - 1]
            box = a.get("answerBox", "")
            noise = a.get("answerBoxNoise", "")
            status, note = compare_answers(speed_answer, box, noise)
            if status in ("conflict", "missing"):
                flags.append(note)
            if not a:
                flags.append("缺少逐题答案解析")
            elif not a.get("analysis"):
                flags.append("解析为空")
            labels = {o["label"] for o in q["options"]}
            if not set(speed_answer) <= labels:
                flags.append(f"速查表答案 {speed_answer} 超出选项范围")
            if q["type"] == "single" and len(speed_answer) != 1:
                flags.append(f"单选题答案数量为 {len(speed_answer)}")
            if q["type"] == "multi" and len(speed_answer) < 2:
                flags.append(f"多选题答案数量为 {len(speed_answer)}")
            merged.append(
                {
                    **q,
                    "answer": speed_answer,
                    "answerEvidence": {
                        "keyTable": speed_answer,
                        "keyTablePage": SPEED_PAGE[idx + 1],
                        "box": box,
                        "boxPage": a.get("page"),
                        "boxRaw": a.get("answerBoxRaw"),
                        "status": status,
                        "note": note,
                    },
                    "analysis": a.get("analysis", ""),
                    "analysisPage": a.get("page"),
                    "flags": flags,
                }
            )
            if status == "conflict":
                result["issues"].append(
                    {
                        "paper": idx,
                        "number": n,
                        "kind": "answer_conflict",
                        "detail": note,
                        "page": a.get("page") or q["page"],
                    }
                )
        missing = [n for n in range(1, 34) if not any(q["number"] == n for q in merged)]
        extra = [a for a in answers if not any(q["number"] == a["number"] for q in merged)]
        result["papers"].append(
            {
                "index": idx,
                "name": f"肖秀荣四套卷（{['一','二','三','四'][idx]}）",
                "questions": merged,
                "missingNumbers": missing,
                "answerOnly": [{"number": a["number"], "page": a["page"]} for a in extra],
            }
        )
        for n in missing:
            result["issues"].append({"paper": idx, "number": n, "kind": "question_missing", "detail": "题目未切分出来", "page": None})
        counts = {
            s: sum(1 for q in merged if q["answerEvidence"]["status"] == s)
            for s in ("consistent", "resolved_ocr", "missing", "conflict")
        }
        print(
            f"paper {idx + 1}: questions={len(merged)} missing={missing} "
            f"answer={counts} flags={sum(1 for q in merged if q['flags'])}"
        )
    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=1))
    print("wrote", OUT, "issues:", len(result["issues"]))


if __name__ == "__main__":
    main()
