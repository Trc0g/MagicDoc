/* SPDX-License-Identifier: AGPL-3.0-only */
define(['documenteditor/main/app/view/MagicDocHeading'], function (Heading) {
    'use strict';
    const templates = [
        ['会议纪要', ['会议主题', '讨论记录', '决议与待办']],
        ['个人说明书', ['关于我', '我的工作方式', '如何与我协作']],
        ['职场通用年终总结计划汇报', ['年度成果', '经验与反思', '下一年计划']],
        ['旅行出游计划', ['目的地与日期', '每日行程', '交通与住宿']],
        ['项目简报', ['项目目标', '本周进展', '风险与依赖']],
        ['工作周报', ['本周完成', '问题与反馈', '下周计划']]
    ];

    // Recognize the two-paragraph starter shipped by Studio.
    function isStarter(doc) {
        if (!doc || doc.Content.length !== 2) return false;
        return !!Heading.titleParagraph(doc) && doc.Content[1].IsEmpty?.();
    }
    function attach(api, {showTemplates = false} = {}) {
        if (!showTemplates) return {isStarter, refresh() {}};
        const shelf = document.createElement('section');
        shelf.className = 'md-template-shelf';
        shelf.hidden = true;
        shelf.setAttribute('aria-label', '文档模板');
        shelf.innerHTML = '<div class="md-template-filter"><input type="search" aria-label="搜索模板" placeholder="输入关键词搜索模板"><button type="button" aria-label="收起模板">×</button></div><div class="md-template-cards"></div>';
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'md-template-more';
        more.textContent = '更多模板';
        more.setAttribute('aria-expanded', 'false');
        const cards = shelf.querySelector('.md-template-cards');
        let dismissed = false;
        function insert(name, sections) {
            const doc = api.WordControl.m_oLogicDocument;
            if (!isStarter(doc) || !api.canEdit() || AscCommon.CollaborativeEditing.Get_GlobalLock()) return;
            doc.MoveCursorToEndPos(false);
            if (doc.IsSelectionLocked(AscCommon.changestype_Paragraph_Content, null, true)) return;
            const fragment = document.createElement('div');
            fragment.style.cssText = 'position:fixed;left:-10000px;font:11pt "Noto Sans SC",sans-serif';
            for (const [index, label] of [name, ...sections].entries()) {
                const heading = document.createElement(index ? 'h2' : 'h1');
                heading.textContent = label;
                fragment.append(heading, document.createElement('p'));
            }
            document.body.append(fragment);
            const done = () => { fragment.remove(); refresh(); };
            document.getElementById('area_id')?.focus();
            api.asc_PasteData(AscCommon.c_oAscClipboardDataFormat.HtmlElement, fragment, null, null, false, done, true, done);
        }
        templates.forEach(([name, sections]) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.setAttribute('aria-label', '使用模板：' + name);
            const title = document.createElement('strong');
            title.textContent = name;
            const preview = document.createElement('span');
            preview.className = 'md-template-preview';
            preview.setAttribute('aria-hidden', 'true');
            sections.forEach(text => {
                const row = document.createElement('span');
                row.textContent = text;
                preview.append(row);
            });
            card.append(title, preview);
            card.onclick = () => insert(name, sections);
            cards.append(card);
        });
        const choices = Array.from(cards.children);
        cards.append(more);
        let expanded = false;
        const search = shelf.querySelector('input');
        const empty = document.createElement('span');
        empty.textContent = '没有匹配的模板';
        empty.hidden = true;
        empty.setAttribute('role', 'status');
        cards.append(empty);
        function filter() {
            const query = search.value.trim();
            choices.forEach((card, i) => { card.hidden = query ? !card.textContent.includes(query) : !expanded && i >= 4; });
            empty.hidden = choices.some(card => !card.hidden);
            more.hidden = !!query;
        }
        more.onclick = () => {
            expanded = !expanded;
            more.setAttribute('aria-expanded', String(expanded));
            more.textContent = expanded ? '收起更多模板' : '更多模板';
            shelf.classList.toggle('expanded', expanded);
            filter();
            if (expanded) choices[4].focus();
        };
        search.oninput = filter;
        filter();
        shelf.querySelector('button').onclick = () => {
            dismissed = true;
            shelf.hidden = true;
            document.getElementById('area_id')?.focus();
        };
        document.body.append(shelf);
        function refresh() {
            shelf.hidden = dismissed || !api.canEdit() || !isStarter(api.WordControl.m_oLogicDocument);
        }
        return {refresh, isStarter};
    }
    return {attach};
});
