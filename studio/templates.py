"""Build small, editable Office templates on top of the installed blank files."""
from pathlib import Path
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

root = Path(__file__).parent / "public/templates"
wb = Workbook()
ws = wb.active
ws.title = "工作表1"
ws.sheet_format.defaultColWidth = 14
ws.sheet_format.defaultRowHeight = 18
ws.sheet_format.customHeight = True
ws.sheet_view.selection[0].activeCell = "C4"
ws.sheet_view.selection[0].sqref = "C4"
wb.save(root / "grid.xlsx")
with ZipFile(root / "blank.docx") as source, ZipFile(root / "writing.docx", "w", ZIP_DEFLATED) as dest:
    for item in source.infolist():
        data = source.read(item.filename)
        if item.filename == "word/document.xml":
            data = data.replace(b"<w:body><w:p>", b'<w:body><w:p><w:pPr><w:pStyle w:val="YunTitle"/></w:pPr>')
            data = data.replace(b'w:top="1134"', b'w:top="1545"').replace(b'w:left="1701"', b'w:left="1800"')
        elif item.filename == "word/styles.xml":
            data = data.replace(b"</w:styles>", b'<w:style w:type="paragraph" w:styleId="YunTitle"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="0" w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style></w:styles>')
        dest.writestr(item,data)
for stem, title, lines in [
    ("meeting", "会议纪要", ["会议主题", "时间与参会人", "讨论记录", "决议与待办"]),
    ("brief", "项目简报", ["项目目标", "本周进展", "风险与依赖", "下一步计划"]),
]:
    with ZipFile(root / "blank.docx") as source, ZipFile(root / f"{stem}.docx", "w", ZIP_DEFLATED) as dest:
        for item in source.infolist():
            data = source.read(item.filename)
            if item.filename == "word/document.xml":
                text = data.decode()
                start = text.index("<w:body>") + 8
                end = text.index("<w:sectPr", start)
                def para(s, size, bold=True):
                    return f'<w:p><w:pPr><w:spacing w:after="180"/></w:pPr><w:r><w:rPr>{"<w:b/>" if bold else ""}<w:sz w:val="{size}"/></w:rPr><w:t>{escape(s)}</w:t></w:r></w:p>'
                text = text[:start] + para(title, 44) + "".join(para(s, 27) + "<w:p/>" for s in lines) + text[end:]
                ET.fromstring(text)
                data = text.encode()
            dest.writestr(item, data)
for stem, title, rows in [
    ("tasks", "任务清单", [["事项", "负责人", "截止日期", "状态"], ["确认项目范围", "", "", "待开始"]]),
    ("budget", "预算表", [["项目", "数量", "单价", "金额"], ["示例项目", 1, 100, "=B2*C2"]]),
]:
    wb = Workbook()
    ws = wb.active
    ws.title = title
    for row in rows:
        ws.append(row)
    for c in ws[1]:
        c.font = Font(color="FFFFFF", bold=True)
        c.fill = PatternFill("solid", fgColor="2763ED")
        c.alignment = Alignment(vertical="center")
    for col in "ABCD":
        ws.column_dimensions[col].width = 23
    ws.row_dimensions[1].height = 29
    ws.freeze_panes = "A2"
    wb.save(root / f"{stem}.xlsx")
