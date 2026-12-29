/*
 * (c) Copyright Ascensio System SIA 2010-2024
 *
 * This program is a free software product. You can redistribute it and/or
 * modify it under the terms of the GNU Affero General Public License (AGPL)
 * version 3 as published by the Free Software Foundation. In accordance with
 * Section 7(a) of the GNU AGPL its Section 15 shall be amended to the effect
 * that Ascensio System SIA expressly excludes the warranty of non-infringement
 * of any third-party rights.
 *
 * This program is distributed WITHOUT ANY WARRANTY; without even the implied
 * warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR  PURPOSE. For
 * details, see the GNU AGPL at: http://www.gnu.org/licenses/agpl-3.0.html
 *
 * The  interactive user interfaces in modified source and object code versions
 * of the Program must display Appropriate Legal Notices, as required under
 * Section 5 of the GNU AGPL version 3.
 *
 * All the Product's GUI elements, including illustrations and icon sets, as
 * well as technical writing content are licensed under the terms of the
 * Creative Commons Attribution-ShareAlike 4.0 International. See the License
 * terms at http://creativecommons.org/licenses/by-sa/4.0/legalcode
 *
 */
/**
 *  ParagraphSettings.js
 *
 *  Created on 4/11/14
 *
 */

define([
    'text!presentationeditor/main/app/template/ParagraphSettings.template',
    'jquery',
    'underscore',
    'backbone',
    'common/main/lib/component/ComboBox',
    'common/main/lib/component/MetricSpinner',
    'presentationeditor/main/app/view/ParagraphSettingsAdvanced',
], function (menuTemplate, $, _, Backbone) {
    'use strict';

    PE.Views.ParagraphSettings = Backbone.View.extend(_.extend({
        el: '#id-paragraph-settings',

        // Compile our stats template
        template: _.template(menuTemplate),

        // Delegated events for creating new items, and clearing completed ones.
        events: {
        },

        options: {
            alias: 'ParagraphSettings'
        },

        initialize: function () {
            this._initSettings = true;

            this._state = {
                LineRule: c_paragraphLinerule.LINERULE_AUTO,
                LineHeight: 1.5,
                LineSpacingBefore: 0,
                LineSpacingAfter: 0.35,
                DisabledControls: false
            };
            this.spinners = [];
            this.lockedControls = [];
            this._locked = false;

            this.render();
        },

        render: function () {
            var el = $(this.el);
            el.html(this.template({
                scope: this, labels: PE.Views.ParagraphSettingsAdvanced.prototype
            }));
        },

        setApi: function(api) {
            this.api = api;
            if (this.api)
                this.api.asc_registerCallback('asc_onParaSpacingLine', _.bind(this._onLineSpacing, this));
            return this;
        },

        onNumLineHeightChange: function(field, newValue, oldValue, eOpts){
            if ( this.cmbLineRule.getRawValue() === '' )
                return;
            if (this.api)
                this.api.put_PrLineSpacing(this.cmbLineRule.getValue(), (this.cmbLineRule.getValue()==c_paragraphLinerule.LINERULE_AUTO) ? field.getNumberValue() : Common.Utils.Metric.fnRecalcToMM(field.getNumberValue()));
        },

        onNumSpacingBeforeChange: function(field, newValue, oldValue, eOpts){
            if (this.api)  {
                var num = field.getNumberValue();
                if (num<0)
                    this.api.put_LineSpacingBeforeAfter(0, -1);
                else
                    this.api.put_LineSpacingBeforeAfter(0, Common.Utils.Metric.fnRecalcToMM(field.getNumberValue()));
            }
        },

        onNumSpacingAfterChange: function(field, newValue, oldValue, eOpts){
            if (this.api){
                var num = field.getNumberValue();
                if (num<0)
                    this.api.put_LineSpacingBeforeAfter(1, -1);
                else
                    this.api.put_LineSpacingBeforeAfter(1, Common.Utils.Metric.fnRecalcToMM(field.getNumberValue()));
            }
        },

        onLineRuleSelect: function(combo, record) {
            if (this.api)
                this.api.put_PrLineSpacing(record.value, record.defaultValue);
            this.numLineHeight.setDefaultUnit(record.defaultUnit);
            this.numLineHeight.setMinValue(record.minValue);
            this.numLineHeight.setStep(record.step);
            this.fireEvent('editcomplete', this);
        },

        _onLineSpacing: function(value) {
            if (this._initSettings) return;
            
            var linerule = value.get_LineRule();
            var line = value.get_Line();

            if ( this._state.LineRule!==linerule ) {
                var obj,
                    rec = this.cmbLineRule.store.findWhere((obj={}, obj['value']=linerule, obj));
                if (!rec) rec = this.cmbLineRule.store.at(0);
                this.cmbLineRule.setValue((linerule !== null) ? linerule : '');
                this.numLineHeight.setMinValue(rec.get('minValue'));
                this.numLineHeight.setDefaultUnit(rec.get('defaultUnit'));
                this.numLineHeight.setStep(rec.get('step'));
                this._state.LineRule=linerule;
            }

            if ( Math.abs(this._state.LineHeight-line)>0.001 ||
                (this._state.LineHeight===null || line===null)&&(this._state.LineHeight!==line)) {
                var val = '';
                if ( linerule == c_paragraphLinerule.LINERULE_AUTO ) {
                    val = line;
                } else if (linerule !== null && line !== null ) {
                    val = Common.Utils.Metric.fnRecalcFromMM(line);
                }
                this.numLineHeight.setValue((val !== null) ? val : '', true);

                this._state.LineHeight=line;
            }
        },

        ChangeSettings: function(prop) {
            if (this._initSettings)
                this.createDelayedElements();

            this.disableControls(this._locked);

            if (prop) {
                this.syncInlineControls(prop);
                var Spacing = {
                    Line: prop.get_Spacing().get_Line(),
                    Before: prop.get_Spacing().get_Before(),
                    After: prop.get_Spacing().get_After(),
                    LineRule: prop.get_Spacing().get_LineRule()
                };

                var other = {
                    ContextualSpacing: prop.get_ContextualSpacing()
                };

                if ( this._state.LineRule!==Spacing.LineRule ) {
                    var obj,
                        rec = this.cmbLineRule.store.findWhere((obj={}, obj['value']=Spacing.LineRule, obj));
                    if (!rec) rec = this.cmbLineRule.store.at(0);
                    this.cmbLineRule.setValue((Spacing.LineRule !== null) ? Spacing.LineRule : '');
                    this.numLineHeight.setMinValue(rec.get('minValue'));
                    this.numLineHeight.setDefaultUnit(rec.get('defaultUnit'));
                    this.numLineHeight.setStep(rec.get('step'));

                    this._state.LineRule=Spacing.LineRule;
                }

                if ( Math.abs(this._state.LineHeight-Spacing.Line)>0.001 ||
                    (this._state.LineHeight===null || Spacing.Line===null)&&(this._state.LineHeight!==Spacing.Line)) {
                    var val = '';
                    if ( Spacing.LineRule == c_paragraphLinerule.LINERULE_AUTO ) {
                        val = Spacing.Line;
                    } else if (Spacing.LineRule !== null && Spacing.Line !== null ) {
                        val = Common.Utils.Metric.fnRecalcFromMM(Spacing.Line);
                    }
                    this.numLineHeight.setValue((val !== null) ?  val : '', true);

                    this._state.LineHeight=Spacing.Line;
                }

                if ( Math.abs(this._state.LineSpacingBefore-Spacing.Before)>0.001 ||
                    (this._state.LineSpacingBefore===null || Spacing.Before===null)&&(this._state.LineSpacingBefore!==Spacing.Before)) {

                    this.numSpacingBefore.setValue((Spacing.Before !== null) ? ((Spacing.Before<0) ? Spacing.Before : Common.Utils.Metric.fnRecalcFromMM(Spacing.Before) ) : '', true);
                    this._state.LineSpacingBefore=Spacing.Before;
                }

                if ( Math.abs(this._state.LineSpacingAfter-Spacing.After)>0.001 ||
                    (this._state.LineSpacingAfter===null || Spacing.After===null)&&(this._state.LineSpacingAfter!==Spacing.After)) {

                    this.numSpacingAfter.setValue((Spacing.After !== null) ? ((Spacing.After<0) ? Spacing.After : Common.Utils.Metric.fnRecalcFromMM(Spacing.After) ) : '', true);
                    this._state.LineSpacingAfter=Spacing.After;
                }
            }
        },

        updateMetricUnit: function() {
            if (this.stopList) this.renderStops(this.stops, this.stopList.getValue());
            if (this.spinners) {
                for (var i=0; i<this.spinners.length; i++) {
                    var spinner = this.spinners[i];
                    spinner.setDefaultUnit(Common.Utils.Metric.getCurrentMetricName());
                    spinner.setStep(Common.Utils.Metric.getCurrentMetric()==Common.Utils.Metric.c_MetricUnits.pt ? 1 : 0.01);
                }
                var val = this._state.LineSpacingBefore;
                this.numSpacingBefore && this.numSpacingBefore.setValue((val !== null) ? ((val<0) ? val : Common.Utils.Metric.fnRecalcFromMM(val) ) : '', true);
                val = this._state.LineSpacingAfter;
                this.numSpacingAfter && this.numSpacingAfter.setValue((val !== null) ? ((val<0) ? val : Common.Utils.Metric.fnRecalcFromMM(val) ) : '', true);
            }
            if (this.cmbLineRule) {
                var rec = this.cmbLineRule.store.at(1);
                rec.set({defaultUnit: Common.Utils.Metric.getCurrentMetricName(),
                        minValue: parseFloat(Common.Utils.Metric.fnRecalcFromMM(0.3).toFixed(2)),
                        step: (Common.Utils.Metric.getCurrentMetric()==Common.Utils.Metric.c_MetricUnits.pt) ? 1 : 0.01});

                if (this._state.LineRule !== null) {
                    var obj;
                    rec = this.cmbLineRule.store.findWhere((obj={}, obj['value']=this._state.LineRule, obj));
                    if (!rec) rec = this.cmbLineRule.store.at(0);
                    this.numLineHeight.setDefaultUnit(rec.get('defaultUnit'));
                    this.numLineHeight.setStep(rec.get('step'));
                    var val = '';
                    if ( this._state.LineRule == c_paragraphLinerule.LINERULE_AUTO ) {
                        val = this._state.LineHeight;
                    } else if (this._state.LineHeight !== null ) {
                        val = Common.Utils.Metric.fnRecalcFromMM(this._state.LineHeight);
                    }
                    this.numLineHeight && this.numLineHeight.setValue((val !== null) ?  val : '', true);
                }
            }
        },

        createDelayedControls: function() {
            var me = this;
            this._arrLineRule = [
                {displayValue: this.textAuto,   defaultValue: 1, value: c_paragraphLinerule.LINERULE_AUTO, minValue: 0.5,    step: 0.01, defaultUnit: ''},
                {displayValue: this.textExact,  defaultValue: 5, value: c_paragraphLinerule.LINERULE_EXACT, minValue: 0.03,   step: 0.01, defaultUnit: 'cm'}
            ];

            // Short Size
            this.cmbLineRule = new Common.UI.ComboBox({
                el: $('#paragraph-combo-line-rule'),
                cls: 'input-group-nr',
                menuStyle: 'min-width: 85px;',
                editable: false,
                data: this._arrLineRule,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strLineHeight
            });
            this.cmbLineRule.setValue(c_paragraphLinerule.LINERULE_AUTO);
            this.lockedControls.push(this.cmbLineRule);

            this.numLineHeight = new Common.UI.MetricSpinner({
                el: $('#paragraph-spin-line-height'),
                step: .01,
                width: 85,
                value: '1.5',
                defaultUnit : "",
                maxValue: 132,
                minValue: 0.5,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strLineHeight
            });
            this.lockedControls.push(this.numLineHeight);

            this.numSpacingBefore = new Common.UI.MetricSpinner({
                el: $('#paragraph-spin-spacing-before'),
                step: .1,
                width: 85,
                value: '0 cm',
                defaultUnit : "cm",
                maxValue: 55.88,
                minValue: 0,
                allowAuto   : true,
                autoText    : this.txtAutoText,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strParagraphSpacing + ' ' + this.strSpacingBefore
            });
            this.spinners.push(this.numSpacingBefore);
            this.lockedControls.push(this.numSpacingBefore);

            this.numSpacingAfter = new Common.UI.MetricSpinner({
                el: $('#paragraph-spin-spacing-after'),
                step: .1,
                width: 85,
                value: '0.35 cm',
                defaultUnit : "cm",
                maxValue: 55.88,
                minValue: 0,
                allowAuto   : true,
                autoText    : this.txtAutoText,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strParagraphSpacing + ' ' + this.strSpacingAfter
            });
            this.spinners.push(this.numSpacingAfter);
            this.lockedControls.push(this.numSpacingAfter);

            this.numLineHeight.on('change', _.bind(this.onNumLineHeightChange, this));
            this.numSpacingBefore.on('change', _.bind(this.onNumSpacingBeforeChange, this));
            this.numSpacingAfter.on('change', _.bind(this.onNumSpacingAfterChange, this));
            this.numLineHeight.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.numSpacingBefore.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.numSpacingAfter.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.cmbLineRule.on('selected', _.bind(this.onLineRuleSelect, this));
            this.cmbLineRule.on('hide:after', _.bind(this.onHideMenus, this));
            this.createInlineControls();

        },

        createDelayedElements: function() {
            this.createDelayedControls();
            this.updateMetricUnit();
            this._initSettings = false;
        },

        applyParagraph: function(change) {
            if (!this.api || this._locked || this._initSettings || this._syncing) return;
            var props = new Asc.asc_CParagraphProperty();
            change(props);
            this.api.paraApply(props);
            this.fireEvent('editcomplete', this);
        },

        createInlineControls: function() {
            var me = this, labels = PE.Views.ParagraphSettingsAdvanced.prototype,
                metric = Common.Utils.Metric, align = c_paragraphTextAlignment, tab = Asc.c_oAscTabType;
            function combo(id, label, pairs, select, extra) {
                var control = new Common.UI.ComboBox(_.extend({
                    el: me.$('#paragraph-' + id), cls: 'input-group-nr', editable: false,
                    ariaLabel: label, menuStyle: 'min-width: 100%;',
                    data: pairs.map(function(pair) { return {value: pair[0], displayValue: pair[1]}; })
                }, extra));
                control.on('selected', function(field, record) { select(record.value); });
                me.lockedControls.push(control);
                return control;
            }
            function spin(id, label, change) {
                var control = new Common.UI.MetricSpinner({
                    el: me.$('#paragraph-' + id), width: 85, step: 0.01, defaultUnit: 'cm',
                    minValue: id === 'tracking' ? -55.87 : 0, maxValue: 55.87,
                    value: id === 'stop' ? '1.25 cm' : '0 cm', ariaLabel: label
                });
                if (change) control.on('change', function(field) {
                    var value = metric.fnRecalcToMM(field.getNumberValue());
                    if (Number.isFinite(value)) change(value);
                });
                me.spinners.push(control);
                me.lockedControls.push(control);
                return control;
            }
            function indent(key, value) {
                me.applyParagraph(function(props) {
                    var ind = new Asc.asc_CParagraphInd();
                    ind['put_' + key](value);
                    props.put_Ind(ind);
                });
            }
            this.alignment = combo('alignment', labels.textAlign, [
                [align.LEFT, labels.textTabLeft], [align.CENTERED, labels.textTabCenter],
                [align.RIGHT, labels.textTabRight], [align.JUSTIFIED, labels.textJustified]
            ], function(v) { me.applyParagraph(function(p) { p.asc_putJc(v); }); });
            this.direction = combo('direction', labels.strDirection || 'Direction', [
                [0, labels.textDirLtr || 'Left to right'], [1, labels.textDirRtl || 'Right to left']
            ], function(v) { me.applyParagraph(function(p) { p.asc_putRtlDirection(v === 1); }); });
            this.leftIndent = spin('left', labels.strIndentsLeftText, function(v) { indent('Left', v); });
            this.rightIndent = spin('right', labels.strIndentsRightText, function(v) { indent('Right', v); });
            this.special = combo('special', labels.strIndentsSpecial, [
                [0, labels.textNoneSpecial], [1, labels.textFirstLine], [-1, labels.textHanging]
            ], function(sign) {
                var value = sign * (metric.fnRecalcToMM(me.indentBy.getNumberValue()) || 12.7);
                me.indentBy.setValue(metric.fnRecalcFromMM(Math.abs(value)), true);
                indent('FirstLine', value);
            });
            this.indentBy = spin('by', labels.strIndentsSpecial, function(v) {
                var sign = me.special.getValue() === -1 ? -1 : 1;
                me.special.setValue(v ? sign : 0);
                indent('FirstLine', sign * v);
            });
            this.tracking = spin('tracking', labels.textCharacterSpacing, function(v) {
                me.applyParagraph(function(p) { p.put_TextSpacing(v); });
            });
            this.effects = {};
            [['Strikeout','Strike','DStrikeout'], ['DStrikeout','DoubleStrike','Strikeout'],
             ['Superscript','Superscript','Subscript'], ['Subscript','Subscript','Superscript'],
             ['SmallCaps','SmallCaps','AllCaps'], ['AllCaps','AllCaps','SmallCaps']].forEach(function(pair) {
                var key = pair[0], other = pair[2];
                var check = new Common.UI.CheckBox({el: me.$('#paragraph-' + key), labelText: labels['str' + pair[1]]});
                me.effects[key] = check;
                me.lockedControls.push(check);
                check.on('change', function(field) {
                    var enabled = field.getValue() === 'checked';
                    me.applyParagraph(function(p) {
                        p['put_' + key](enabled);
                        if (enabled) {
                            p['put_' + other](false);
                            me.effects[other].setValue(false, true);
                        }
                    });
                });
            });
            this.defaultTab = spin('default', labels.textDefault, function(v) {
                me.applyParagraph(function(p) { p.put_DefaultTab(Number(v.toFixed(1))); });
            });
            this.stopPosition = spin('stop', labels.textTabPosition);
            this.tabAlignments = [[tab.Left, labels.textTabLeft], [tab.Center, labels.textTabCenter], [tab.Right, labels.textTabRight]];
            this.stopAlign = combo('stop-align', labels.textAlign, this.tabAlignments, function() {});
            this.stopAlign.setValue(tab.Left);
            this.stops = [];
            this.stopList = combo('stops', this.strTabStops, [], this.selectStop.bind(this), {
                placeHolder: this.textNoTabStops
            });
            this.$('[data-tab-action]').on('click', function() { me.editStops(this.dataset.tabAction); });
            this._syncTabActionButtons(this._locked);
            this.$('details').on('toggle', function() { me.fireEvent('updatescroller', me); });
        },

        selectStop: function(index) {
            var stop = this.stops[index];
            if (!stop) return;
            this.stopPosition.setValue(Common.Utils.Metric.fnRecalcFromMM(stop.pos), true);
            this.stopAlign.setValue(stop.align);
        },

        editStops: function(action) {
            if (this._locked || this._state.DisabledControls || !this.api) return;
            var index = this.stopList.getValue(), stops = this.stops.slice();
            if (action === 'set') {
                var pos = Common.Utils.Metric.fnRecalcToMM(this.stopPosition.getNumberValue());
                if (!Number.isFinite(pos)) return;
                stops = stops.filter(function(stop) { return Math.abs(stop.pos - pos) > 0.01; });
                stops.push({pos: pos, align: this.stopAlign.getValue()});
                stops.sort(function(a,b) { return a.pos - b.pos; });
                index = stops.findIndex(function(stop) { return stop.pos === pos; });
            } else if (action === 'remove' && stops[index]) {
                stops.splice(index, 1);
            } else if (action === 'clear' && stops.length) {
                stops = [];
            } else return;
            this.renderStops(stops, index);
            this.applyParagraph(function(p) {
                var tabs = new Asc.asc_CParagraphTabs();
                stops.forEach(function(stop) { tabs.add_Tab(new Asc.asc_CParagraphTab(stop.pos, stop.align)); });
                p.put_Tabs(tabs);
            });
        },

        renderStops: function(stops, index) {
            var metric = Common.Utils.Metric, pairs = this.tabAlignments;
            this.stops = stops;
            this.stopList.setData(stops.map(function(stop, i) {
                var pair = pairs.find(function(item) { return item[0] === stop.align; });
                return {value: i, displayValue: Number(metric.fnRecalcFromMM(stop.pos).toFixed(2)) + ' ' +
                    metric.getCurrentMetricName() + (pair ? ' · ' + pair[1] : '')};
            }));
            this.stopList.setValue(stops.length ? (stops[index] ? index : 0) : '');
            this.selectStop(this.stopList.getValue());
            this._syncTabActionButtons(this._locked);
        },

        _syncTabActionButtons: function(locked) {
            var allDisabled = !!locked,
                removeDisabled = allDisabled || !this.stops || !this.stops.length;
            if (this.stopList) this.stopList.setDisabled(removeDisabled);
            this.$('[data-tab-action=set]').prop('disabled', allDisabled).toggleClass('disabled', allDisabled);
            this.$('[data-tab-action]').not('[data-tab-action=set]').prop('disabled', removeDisabled).toggleClass('disabled', removeDisabled);
        },

        syncInlineControls: function(prop) {
            var me = this, ind = prop.get_Ind(), first = ind && ind.get_FirstLine(),
                rtl = prop.asc_getRtlDirection(), tabs = prop.get_Tabs(), stops = [];
            function setMetric(field, value) {
                field.setValue(value == null ? '' : Common.Utils.Metric.fnRecalcFromMM(value), true);
            }
            this._syncing = true;
            try {
                this.alignment.setValue(prop.get_Jc() == null ? '' : prop.get_Jc());
                this.direction.setValue(rtl == null ? '' : Number(rtl));
                var labels = PE.Views.ParagraphSettingsAdvanced.prototype;
                this.$('#paragraph-left-label').text(rtl ? labels.strIndentsSpacingBefore : labels.strIndentsLeftText);
                this.$('#paragraph-right-label').text(rtl ? labels.strIndentsSpacingAfter : labels.strIndentsRightText);
                setMetric(this.leftIndent, ind && ind.get_Left());
                setMetric(this.rightIndent, ind && ind.get_Right());
                this.special.setValue(first == null ? '' : Math.sign(first));
                setMetric(this.indentBy, first == null ? null : Math.abs(first));
                setMetric(this.tracking, prop.get_TextSpacing());
                setMetric(this.defaultTab, prop.get_DefaultTab());
                _.each(this.effects, function(field, key) {
                    var value = prop['get_' + key]();
                    field.setValue(value == null ? 'indeterminate' : value, true);
                });
                for (var i = 0; tabs && i < tabs.get_Count(); i++) {
                    var stop = tabs.get_Tab(i);
                    stops.push({pos: stop.get_Pos(), align: stop.get_Value()});
                }
                if (!_.isEqual(stops, me.stops)) me.renderStops(stops);
            } finally {
                this._syncing = false;
            }
        },

        onHideMenus: function(menu, e, isFromInputControl){
            if (!isFromInputControl) this.fireEvent('editcomplete', this);
        },

        setLocked: function (locked) {
            this._locked = locked;
        },

        disableControls: function(disable) {
            if (this._initSettings) return;
            
            if (this._state.DisabledControls!==disable) {
                this._state.DisabledControls = disable;
                _.each(this.lockedControls, function(item) {
                    item.setDisabled(disable);
                });
                this._syncTabActionButtons(disable);
            }
        },

        strParagraphSpacing:    'Paragraph Spacing',
        strLineHeight:          'Line Spacing',
        strSpacingBefore:       'Before',
        strSpacingAfter:        'After',
        textAuto:               'Multiple',
        textAtLeast:            'At least',
        textExact:              'Exactly',
        textAdvanced:           'Show advanced settings',
        textAt:                 'At',
        txtAutoText:            'Auto',
        strTabStops:            'Tab stops',
        textNoTabStops:         'No tab stops'
    }, PE.Views.ParagraphSettings || {}));
});
