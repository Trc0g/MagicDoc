"""Build small, editable Office templates on top of the installed blank files."""
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from pptx import Presentation
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Inches, Pt
from pptx.enum.dml import MSO_THEME_COLOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from lxml import etree

root = Path(__file__).resolve().parents[1] / "studio/public/templates"
def word_styles(data):
    data = data.replace(b'<w:rFonts w:asciiTheme="minorHAnsi" w:eastAsiaTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi" w:cstheme="minorBidi"/>',
                        b'<w:rFonts w:ascii="Noto Sans SC" w:hAnsi="Noto Sans SC" w:eastAsia="Noto Sans SC" w:cs="Noto Sans SC"/>', 1)
    data = data.replace(b'w:eastAsia="en-US"', b'w:eastAsia="zh-CN"', 1)
    headings = "".join(
        f'<w:style w:type="paragraph" w:styleId="Heading{level}">'
        f'<w:name w:val="heading {level}"/>'
        f'<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
        f'<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="{before}" w:after="120"/><w:outlineLvl w:val="{level - 1}"/></w:pPr>'
        f'<w:rPr><w:b/><w:bCs/><w:color w:val="1A1A1A"/><w:sz w:val="{sz}"/><w:szCs w:val="{sz}"/></w:rPr>'
        f'</w:style>'
        for level, sz, before in [(1, 44, 240), (2, 36, 200), (3, 32, 160), (4, 28, 120), (5, 26, 100), (6, 24, 80)]
    ).encode()
    return data.replace(b"</w:styles>", headings + b"</w:styles>", 1)
def set_grid_defaults(ws):
    ws.sheet_format.defaultColWidth = 16
    ws.sheet_format.defaultRowHeight = 21
    ws.sheet_format.customHeight = True

wb = Workbook()
ws = wb.active
ws.title = "Sheet1"
wb._cell_styles[0].alignmentId = wb._alignments.add(Alignment(vertical="center"))
wb._fonts[0] = Font(name="Noto Sans SC", size=10, family=2)
ws.sheet_format.defaultColWidth = 11.43
ws.sheet_format.defaultRowHeight = 16.5
ws.sheet_format.customHeight = True
wb.save(root / "grid.xlsx")
with ZipFile(root / "blank.docx") as source, ZipFile(root / "writing.docx", "w", ZIP_DEFLATED) as dest:
    for item in source.infolist():
        data = source.read(item.filename)
        if item.filename == "word/document.xml":
            data = data.replace(b"<w:body><w:p>", b'<w:body><w:p><w:pPr><w:pStyle w:val="YunTitle"/></w:pPr>')
            data = data.replace(b"</w:p><w:sectPr", '<w:r><w:t>无标题文档</w:t></w:r></w:p><w:p/><w:sectPr'.encode())
            data = re.sub(rb'<w:pgMar\b[^>]*/>', lambda m: re.sub(rb'w:top="[^"]+"', b'w:top="480"', re.sub(rb'w:left="[^"]+"', b'w:left="435"', re.sub(rb'w:right="[^"]+"', b'w:right="360"', re.sub(rb'w:bottom="[^"]+"', b'w:bottom="1134"', m.group(0))))), data, count=1)
        elif item.filename == "word/styles.xml":
            data = word_styles(data)
            data = data.replace(b"</w:styles>", b'<w:style w:type="paragraph" w:styleId="YunTitle"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="0" w:after="780"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style></w:styles>')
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
            elif item.filename == "word/styles.xml":
                data = word_styles(data)
            dest.writestr(item, data)
for stem, title, rows in [
    ("tasks", "任务清单", [["事项", "负责人", "截止日期", "状态"], ["确认项目范围", "", "", "待开始"]]),
    ("budget", "预算表", [["项目", "数量", "单价", "金额"], ["示例项目", 1, 100, "=B2*C2"]]),
]:
    wb = Workbook()
    ws = wb.active
    ws.title = title
    set_grid_defaults(ws)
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

# A real 16:9 deck: editable text boxes in slide coordinates, not canvas overlays.
deck = Presentation()
deck.slide_width, deck.slide_height = Inches(13.3333), Inches(7.5)
for title, sub, middle in [
    ("演示文稿标题", "演讲者信息 / 日期", True),
    ("章节标题", "在此输入章节内容", False),
    ("非常感谢", "", True),
]:
    slide = deck.slides.add_slide(deck.slide_layouts[0 if middle else 2])
    for text, y, size, bold in [(title, 2.55 if middle else .75, 64 if middle else 32, True),
                                (sub, 4.65 if middle else 1.85, 26 if middle else 18, False)]:
        if not text: continue
        box = slide.shapes.title if bold else slide.placeholders[1]
        box.left, box.top = Inches(.85), Inches(y)
        box.width, box.height = Inches(11.6), Inches(1.3)
        box.text_frame.vertical_anchor = MSO_ANCHOR.TOP
        p = box.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT
        r = p.add_run(); r.text = text
        r._r.get_or_add_rPr().set("lang", "zh-CN")
        r.font.name = "Noto Sans SC"; r.font.size = Pt(size); r.font.bold = bold
        r.font.color.theme_color = MSO_THEME_COLOR.TEXT_1
        east_asian = OxmlElement("a:ea")
        east_asian.set("typeface", "Noto Sans SC")
        r._r.get_or_add_rPr().append(east_asian)

# New placeholders and inserted text use a font available in the rendering engine.
theme_part = deck.slide_masters[0].part.part_related_by(RT.THEME)
theme = etree.fromstring(theme_part.blob)
for family in theme.findall(".//{*}fontScheme/*"):
    for font in family:
        if etree.QName(font).localname in {"latin", "ea"} or font.get("script") == "Hans":
            font.set("typeface", "Noto Sans SC")
scheme = theme.find(".//{*}clrScheme")
scheme.set("name", "默认")
for index, hex_color in enumerate("4472C4 5DBEAC 0089FF 6C3BCF FB8C00 E53935".split(), 1):
    scheme.find("{*}accent" + str(index))[0].set("val", hex_color)
theme_part._blob = etree.tostring(theme, encoding="UTF-8", xml_declaration=True, standalone=True)
deck.save(root / "presentation.pptx")
