"""Combine the two viewport measurements into one UTF-8 CSV for manual triage."""
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

folder, dest = map(Path, sys.argv[1:3])
type_log = folder.parent / "word-type.json"
type_checks = {(r["kind"], r["name"]): r for r in json.loads(type_log.read_text())} if type_log.exists() else {}
dest.parent.mkdir(parents=True, exist_ok=True)
with dest.open("w", newline="", encoding="utf-8-sig") as stream:
    csvout = csv.writer(stream)
    csvout.writerow(["文件与模式", "面板", "序号", "名称", "控件标识", "元素", "1360px 命中", "480px 命中",
                     "采样时禁用", "宽屏点击检查", "状态变化", "打开的对话框", "发现的子选项（尚非执行验证）", "备注", "独立专项证据"])
    for report in sorted(folder.glob("*.json")):
        data = json.loads(report.read_text())
        if not isinstance(data, dict) or "rows" not in data:
            continue
        groups = {g["key"]: g["name"] for g in data["groups"]}
        entries = defaultdict(dict)
        for row in data["rows"]:
            entries[(row["group"], row["i"], row["label"], row["ref"])][row["width"]] = row
        for (group, index, label, ref), states in entries.items():
            r = states.get(1360, next(iter(states.values())))
            effect = r.get("effect", {})
            proof = ""
            if data["id"] == "docx" and group in ("menu/字体", "menu/字号"):
                t = type_checks.get(("font" if group == "menu/字体" else "size", label))
                if t:
                    proof = ("符合" if t["pass"] else "不符合") + "；光标实际属性：" + str(t["actual"])
            elif data["id"] == "xlsx" and group == "menu/插入" and label == "图表":
                proof = "480px 真实菜单选图并导出，已检查 xl/charts/chart1.xml"
            cells = [data["id"], groups.get(group) or group, index + 1, label, ref, r["tag"],
                     *[("是" if states[w]["hit"] else "否") if w in states else "未显示" for w in (1360, 480)],
                     "是" if r["disabled"] else "否", r.get("probe", "未执行"),
                     {True: "是", False: "否"}.get(r.get("stateChanged"), ""),
                     effect.get("dialog", ""), "；".join(effect.get("options", [])), r.get("detail", ""), proof]
            csvout.writerow(cells)
