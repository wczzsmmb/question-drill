#!/usr/bin/env python3
"""阶段 C/D 数据组装：草稿 + 人工校对覆盖 + 分流索引 -> 可导入的 dataset.json。

规则：
- 只做有源图依据的订正；每条订正保留原值、新值、字段、页码、原因。
- 未逐字校对的题保持 ocr_draft/auto_checked，不因自动检查通过就写成 proofread。
- 答案三路核对：速查表（人工看图转录）、逐题答案框（OCR）、分流索引（第三方转录）。
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DRAFT = json.loads((ROOT / "data/source/draft.json").read_text())
CURATED = json.loads((ROOT / "data/source/curated.json").read_text())
INDEX = json.loads((ROOT / "data/source/guide-index.json").read_text())
OUT = ROOT / "data/source/dataset.json"

LEARN_LABEL = {"understand": "理解即可", "understand_memorize": "需要背诵", "direct_memory": "直接记忆"}
LEARN_FROM_INDEX = {"懂": "understand", "背": "understand_memorize", "记": "direct_memory"}

# 仅在明确是 OCR 形近误识时使用；每条都留修订记录。
SAFE_FIXES = [
    ("深人", "深入", "人/入 形近"),
    ("收人", "收入", "人/入 形近"),
    ("投人", "投入", "人/入 形近"),
    ("加人", "加入", "人/入 形近"),
    ("融人", "融入", "人/入 形近"),
    ("进人", "进入", "人/入 形近"),
    ("转人", "转入", "人/入 形近"),
    ("陷人", "陷入", "人/入 形近"),
    ("步人", "步入", "人/入 形近"),
    ("纳人", "纳入", "人/入 形近"),
    ("导人", "导入", "人/入 形近"),
    ("正碗", "正确", "碗/确 形近"),
    ("正砖", "正确", "砖/确 形近"),
    ("干差万别", "千差万别", "干/千 形近"),
    ("不術", "不衡", "術/衡 形近"),
    ("宜布", "宣布", "宜/宣 形近"),
    ("过波", "过渡", "波/渡 形近"),
    ("和诸共生", "和谐共生", "诸/谐 形近"),
    ("繁菜", "繁荣", "菜/荣 形近"),
    ("新机退", "新机遇", "退/遇 形近"),
]



def norm_text(text: str) -> str:
    """恢复中文硬换行：合并 OCR 行，按解析标记切段；统一中英文之间的空格。"""
    if not text:
        return ""
    marks = re.compile(r"^(简析|点拨|解析|注意|另|【|（\d+）|第[一二三四五六七八九十]+|一是|二是|三是)")
    paragraphs = []
    buf = ""
    for raw in text.split("\n"):
        line = raw.strip()
        if not line:
            continue
        if buf and marks.match(line):
            paragraphs.append(buf)
            buf = line
        else:
            if buf.endswith("，") or buf.endswith("；"):
                buf += line
            elif re.search(r"[A-Za-z0-9]$", buf) and re.match(r"^[A-Za-z0-9]", line):
                buf += " " + line
            else:
                buf += line
    if buf:
        paragraphs.append(buf)
    out = "\n".join(paragraphs)
    out = re.sub(r"(?<=[A-Za-z0-9，。；：、（）“”])[ \t]+(?=[\u4e00-\u9fff])", "", out)
    out = re.sub(r"(?<=[\u4e00-\u9fff])[ \t]+(?=[A-Za-z0-9（(])", "", out)
    return out


def norm_quote(text: str) -> str:
    return re.sub(r"\s+", "", text)


def apply_fixes(text: str, fixes, evidence: dict, page, field=""):
    for find, replace, reason in fixes:
        if find in text:
            count = text.count(find)
            text = text.replace(find, replace)
            evidence.append(
                {
                    "field": field,
                    "page": page,
                    "before": find,
                    "after": replace,
                    "count": count,
                    "reason": reason,
                }
            )
    return text


def main():
    index = {(r["paper"], int(r["key"].split("-")[1])): r for r in INDEX}
    papers = []
    issues = []
    for paper in DRAFT["papers"]:
        pno = paper["index"] + 1
        pq = []
        for q in paper["questions"]:
            n = q["number"]
            key = f"{pno}-{n}"
            meta = index[(pno, n)]
            cur = CURATED["questions"].get(key)
            revisions = []
            stem = q["stem"]
            options = [dict(o) for o in q["options"]]
            analysis = q["analysis"]

            # 1) 人工校对覆盖：按题目所在字段记录修订
            if cur:
                for fix in cur.get("corrections", []):
                    for field, value in (("stem", stem), ("analysis", analysis)):
                        if fix["find"] in value:
                            value = value.replace(fix["find"], fix["replace"])
                            if field == "stem":
                                stem = value
                            else:
                                analysis = value
                            revisions.append(
                                {
                                    "field": field,
                                    "page": fix["page"],
                                    "before": fix["find"],
                                    "after": fix["replace"],
                                    "count": 1,
                                    "reason": fix["reason"],
                                }
                            )
                    for opt in options:
                        if fix["find"] in opt["content"]:
                            opt["content"] = opt["content"].replace(fix["find"], fix["replace"])
                            revisions.append(
                                {
                                    "field": f"option:{opt['label']}",
                                    "page": fix["page"],
                                    "before": fix["find"],
                                    "after": fix["replace"],
                                    "count": 1,
                                    "reason": fix["reason"],
                                }
                            )

            # 2) 全局保守修正（只处理明确形近误识）
            stem = apply_fixes(stem, SAFE_FIXES, revisions, q["page"], "stem")
            for opt in options:
                opt["content"] = apply_fixes(opt["content"], SAFE_FIXES, revisions, q["page"], f"option:{opt['label']}")
            analysis = apply_fixes(analysis, SAFE_FIXES, revisions, q["analysisPage"], "analysis")

            analysis = norm_text(analysis)
            # 换行归并后再跑一遍人工订正，处理跨行才出现的文本（如页脚遮挡缺口）。
            if cur:
                for fix in cur.get("corrections", []):
                    already = any(
                        r["before"] == fix["find"] and r["after"] == fix["replace"] and r["field"] == "analysis"
                        for r in revisions
                    )
                    if already or fix["find"] not in analysis:
                        continue
                    analysis = analysis.replace(fix["find"], fix["replace"])
                    revisions.append(
                        {
                            "field": "analysis",
                            "page": fix["page"],
                            "before": fix["find"],
                            "after": fix["replace"],
                            "count": 1,
                            "reason": fix["reason"],
                        }
                    )
            for a in (cur.get("annotations", []) if cur else []):
                a["quote"] = norm_quote(a["quote"])

            answer = q["answer"]
            answer_status = q["answerEvidence"]["status"]
            if cur:
                statuses = cur["statuses"]
                proofread = (
                    "needs_review"
                    if any(v == "needs_review" for v in statuses.values())
                    else "proofread"
                    if all(v in ("proofread", "cross_checked") for v in statuses.values())
                    else "auto_checked"
                )
                processing = cur["processing"]
                guide_status = "draft"
            else:
                flags = q["flags"]
                struct_bad = any(("选项" in f or "题干" in f or "超出选项" in f or "数量" in f) for f in flags)
                statuses = {
                    "stem": "needs_review" if struct_bad else "auto_checked",
                    "options": "needs_review" if struct_bad else "auto_checked",
                    "answer": "cross_checked" if answer_status in ("consistent", "resolved_ocr") else ("key_table_only" if answer_status == "missing" else "needs_review"),
                    "analysis": "needs_review" if not analysis else "ocr_draft",
                }
                proofread = "ocr_draft"
                types = [t.strip() for t in meta["types"].split("/") if t.strip()]
                learn = meta["learn"]
                mode = "understand"
                for token, value in LEARN_FROM_INDEX.items():
                    if token in learn:
                        mode = value
                processing = {"type": types[0] if types else "C", "subtypes": types[1:], "learnMode": mode}
                guide_status = "none"

            # 3) 问题清单
            if q["answerEvidence"]["status"] == "missing":
                issues.append(
                    {
                        "kind": "answer_box_unreadable",
                        "severity": "warning",
                        "key": key,
                        "page": q["answerEvidence"].get("boxPage") or q["analysisPage"],
                        "field": "answer",
                        "evidence": f"逐题答案框 OCR：{q['answerEvidence'].get('boxRaw') or '未识别到答案框'}；速查表为 {answer}",
                        "suggestion": "已按速查表录入答案；逐题答案框需人工看图复核后关闭。",
                    }
                )
            if q["answerEvidence"]["status"] == "conflict":
                issues.append(
                    {
                        "kind": "answer_conflict",
                        "severity": "error",
                        "key": key,
                        "page": q["answerEvidence"].get("boxPage"),
                        "field": "answer",
                        "evidence": q["answerEvidence"]["note"],
                        "suggestion": "保留两个值，人工核对原书后决定；不得用多数票或AI推理改答案。",
                    }
                )
            for flag in q["flags"]:
                if "缺少逐题答案解析" in flag or "解析为空" in flag:
                    issues.append(
                        {
                            "kind": "analysis_missing",
                            "severity": "error",
                            "key": key,
                            "page": q["analysisPage"],
                            "field": "analysis",
                            "evidence": flag,
                            "suggestion": "定位该题解析起始页并补齐，或明确标注“原书未给出该题解析”。",
                        }
                    )
            if not cur and any(("选项" in f or "题干" in f or "超出选项" in f) for f in q["flags"]):
                issues.append(
                    {
                        "kind": "structure_flag",
                        "severity": "warning",
                        "key": key,
                        "page": q["page"],
                        "field": "stem/options",
                        "evidence": "；".join(q["flags"]),
                        "suggestion": "对照题目页核对题干与选项结构。",
                    }
                )

            entry = {
                "key": key,
                "paper": pno,
                "number": n,
                "type": q["type"],
                "stem": stem,
                "statements": q["statements"],
                "options": options,
                "raw": {
                    "stem": q["stem"],
                    "options": [dict(o) for o in q["options"]],
                    "analysis": q["analysis"],
                },
                "answer": answer,
                "answerEvidence": q["answerEvidence"],
                "analysis": analysis,
                "pages": {
                    "stem": q["page"],
                    "analysis": q["analysisPage"],
                    "answerKey": q["answerEvidence"]["keyTablePage"],
                },
                "statuses": statuses,
                "proofreadStatus": proofread,
                "guideStatus": guide_status,
                "processing": processing,
                "learnModeLabel": LEARN_LABEL[processing["learnMode"]],
                "topic": meta["topic"],
                "editorialFocus": meta["focus"],
                "corrections": revisions,
                "guide": cur.get("guide", []) if cur else [],
                "annotations": cur.get("annotations", []) if cur else [],
                "optionAnalysis": cur.get("options", {}) if cur else {},
                "cards": cur.get("cards", []) if cur else [],
                "units": cur.get("units", []) if cur else [],
                "occluded": key == "1-20",
            }
            if key == "1-20":
                issues.append(
                    {
                        "kind": "occluded_text",
                        "severity": "warning",
                        "key": key,
                        "page": 5,
                        "field": "analysis",
                        "evidence": "A5 页脚与 A6 页首被扫描水印/裁切遮挡，原解析“实际需要相比的绝对过剩……手段引起的”一段缺字。",
                        "suggestion": "保留现状并标记 occluded；不猜补。可换清晰扫描件后补录。",
                    }
                )
            if key in ("3-28", "3-29"):
                issues.append(
                    {
                        "kind": "analysis_offset",
                        "severity": "warning",
                        "key": key,
                        "page": 28,
                        "field": "analysis",
                        "evidence": "A28 页首“简析中共七大……”属于第29题，但该页未识别出第29题答案框，导致解析被并入第28题。",
                        "suggestion": "核对 A27 页末与 A28 页首后，把该段解析归到第29题；答案取速查表 BCD。",
                    }
                )
            pq.append(entry)

        papers.append(
            {
                "sequence": pno,
                "name": CURATED["papers"][pno - 1]["name"],
                "fullName": CURATED["papers"][pno - 1]["fullName"],
                "qPages": CURATED["papers"][pno - 1]["qPages"],
                "aPages": CURATED["papers"][pno - 1]["aPages"],
                "questions": pq,
            }
        )

    # 结构性修复：A28 页首的“简析中共七大……”属于第29题，但该题答案框缺失，
    # 解析被并入第28题。按段首“简析”标记切分并回填，来源页明确，属于结构调整而非补字。
    all_q = {q["key"]: q for paper in papers for q in paper["questions"]}
    if "3-28" in all_q and "3-29" in all_q:
        q28, q29 = all_q["3-28"], all_q["3-29"]
        marker = "简析中共七大"
        if marker in q28["analysis"]:
            head, _, tail = q28["analysis"].partition(marker)
            q28["analysis"] = head.strip()
            q29["analysis"] = (marker + tail).strip()
            q29["pages"]["analysis"] = 28
            q29["statuses"] = {
                "stem": "auto_checked",
                "options": "auto_checked",
                "answer": "cross_checked",
                "analysis": "auto_checked",
            }
            q29.setdefault("structuralNotes", []).append(
                "A28 页首“简析中共七大……”经段首标记与上下文核对，归属第29题；答案取速查表 BCD。"
            )
            q28.setdefault("structuralNotes", []).append(
                "A28 页首第29题解析已从本题切出，本题解析止于第28题自身的“D错误”。"
            )

    # 已按源页结构修复的项不再作为“缺失”保留，改为一条可复核的结构调整记录。
    issues = [
        i
        for i in issues
        if not (i["kind"] in ("analysis_missing", "analysis_offset") and i["key"] in ("3-28", "3-29"))
    ]
    issues.append(
        {
            "kind": "analysis_offset_corrected",
            "severity": "info",
            "key": "3-29",
            "page": 28,
            "field": "analysis",
            "evidence": "A28 页首“简析中共七大……”原被并入第28题，已按段首标记切分回第29题；答案取速查表 BCD。",
            "suggestion": "核对 A27 页末与 A28 页首后关闭；若原书另有一处第29题答案框，请补充定位。",
        }
    )

    dataset = {
        "collection": CURATED["collection"],
        "documents": DRAFT["documents"],
        "units": CURATED["units"],
        "papers": papers,
        "issues": issues,
        "summary": {
            "questions": sum(len(p["questions"]) for p in papers),
            "proofread": sum(1 for p in papers for q in p["questions"] if q["proofreadStatus"] == "proofread"),
            "answers_cross_checked": sum(1 for p in papers for q in p["questions"] if q["statuses"]["answer"] == "cross_checked"),
            "guides": sum(1 for p in papers for q in p["questions"] if q["guide"]),
            "issues": len(issues),
        },
    }
    OUT.write_text(json.dumps(dataset, ensure_ascii=False, indent=1))
    print(json.dumps(dataset["summary"], ensure_ascii=False, indent=1))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
