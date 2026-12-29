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
 *  Created on 1/23/14
 *
 */

define([
    'text!documenteditor/main/app/template/ParagraphSettings.template',
    'jquery',
    'underscore',
    'backbone',
    'common/main/lib/component/ComboBox',
    'common/main/lib/component/ComboBorderSize',
    'common/main/lib/component/MetricSpinner',
    'common/main/lib/component/CheckBox',
    'common/main/lib/component/ThemeColorPalette',
    'common/main/lib/component/ColorButton',
    'documenteditor/main/app/view/ParagraphSettingsAdvanced',
], function (menuTemplate, $, _, Backbone) {
    'use strict';

    DE.Views.ParagraphSettings = Backbone.View.extend(_.extend({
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
                LineRuleIdx: null,
                LineHeight: null,
                LineSpacingBefore: null,
                LineSpacingAfter: null,
                AddInterval: false,
                BackColor: '#000000',
                DisabledControls: true,
                HideTextOnlySettings: false,
                LeftIndent: null,
                RightIndent: null,
                FirstLine: null,
                CurSpecial: undefined
            };
            this.spinners = [];
            this.lockedControls = [];
            this._locked = true;
            this.isChart = false;
            this.isSmartArtInternal = false;

            this._arrLineRule = [
                {displayValue: this.textAtLeast,defaultValue: 5, value: c_paragraphLinerule.LINERULE_LEAST, minValue: 0.03,   step: 0.01, defaultUnit: 'cm'},
                {displayValue: this.textAuto,   defaultValue: 1, value: c_paragraphLinerule.LINERULE_AUTO, minValue: 0.5,    step: 0.01, defaultUnit: ''},
                {displayValue: this.textExact,  defaultValue: 5, value: c_paragraphLinerule.LINERULE_EXACT, minValue: 0.03,   step: 0.01, defaultUnit: 'cm'}
            ];

            this._arrSpecial = [
                {displayValue: this.textNoneSpecial, value: c_paragraphSpecial.NONE_SPECIAL, defaultValue: 0},
                {displayValue: this.textFirstLine, value: c_paragraphSpecial.FIRST_LINE, defaultValue: 12.7},
                {displayValue: this.textHanging, value: c_paragraphSpecial.HANGING, defaultValue: 12.7}
            ];

            this.render();
        },

        render: function () {
            var advLabels = DE.Views.ParagraphSettingsAdvanced.prototype;
            var borderTitle = (DE.Views.Toolbar && DE.Views.Toolbar.prototype && DE.Views.Toolbar.prototype.tipBorders) || advLabels.strBorders;
            var $markup = $(this.template({
                scope: this,
                labels: advLabels,
                borderTitle: borderTitle
            }));

            var me = this;

            // Short Size
            this.cmbLineRule = new Common.UI.ComboBox({
                el: $markup.findById('#paragraph-combo-line-rule'),
                cls: 'input-group-nr',
                menuStyle: 'min-width: 85px;',
                editable: false,
                data: this._arrLineRule,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strLineHeight
            });
            this.cmbLineRule.setValue('');
            this.lockedControls.push(this.cmbLineRule);

            this.numLineHeight = new Common.UI.MetricSpinner({
                el: $markup.findById('#paragraph-spin-line-height'),
                step: .01,
                width: 85,
                value: '',
                defaultUnit : "",
                maxValue: 132,
                minValue: 0.5,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strLineHeight
            });
            this.lockedControls.push(this.numLineHeight);

            this.numSpacingBefore = new Common.UI.MetricSpinner({
                el: $markup.findById('#paragraph-spin-spacing-before'),
                step: .1,
                width: 85,
                value: '',
                defaultUnit : "cm",
                maxValue: 55.88,
                minValue: 0,
                allowAuto   : true,
                autoText    : this.txtAutoText,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strParagraphSpacing + ' ' + this.strSpacingBefore
            });
            this.spinners.push(this.numSpacingBefore);
            this.lockedControls.push(this.numSpacingBefore);

            this.numSpacingAfter = new Common.UI.MetricSpinner({
                el: $markup.findById('#paragraph-spin-spacing-after'),
                step: .1,
                width: 85,
                value: '',
                defaultUnit : "cm",
                maxValue: 55.88,
                minValue: 0,
                allowAuto   : true,
                autoText    : this.txtAutoText,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strParagraphSpacing + ' ' + this.strSpacingAfter
            });
            this.spinners.push(this.numSpacingAfter);
            this.lockedControls.push(this.numSpacingAfter);

            this.chAddInterval = new Common.UI.CheckBox({
                el: $markup.findById('#paragraph-checkbox-add-interval'),
                labelText: this.strSomeParagraphSpace,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'left',
                dataHintOffset: 'small'
            });
            this.lockedControls.push(this.chAddInterval);

            this.btnColor = new Common.UI.ColorButton({
                parentEl: $markup.findById('#paragraph-color-btn'),
                disabled: this._locked,
                transparent: true,
                menu: true,
                eyeDropper: true,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'medium'
            });
            this.lockedControls.push(this.btnColor);

            this.numIndentsLeft = new Common.UI.MetricSpinner({
                el: $markup.findById('#paragraph-spin-indent-left'),
                step: .1,
                width: 85,
                defaultUnit : "cm",
                defaultValue : 0,
                value: '0 cm',
                maxValue: 55.87,
                minValue: -55.87,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strIndent + ' ' + this.strIndentsLeftText
            });
            this.spinners.push(this.numIndentsLeft);
            this.lockedControls.push(this.numIndentsLeft);

            this.numIndentsRight = new Common.UI.MetricSpinner({
                el: $markup.findById('#paragraph-spin-indent-right'),
                step: .1,
                width: 85,
                defaultUnit : "cm",
                defaultValue : 0,
                value: '0 cm',
                maxValue: 55.87,
                minValue: -55.87,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strIndent + ' ' + this.strIndentsRightText
            });
            this.spinners.push(this.numIndentsRight);
            this.lockedControls.push(this.numIndentsRight);

            this.lblIndentsLeft = $markup.findById('#paragraph-lbl-indent-left');
            this.lblIndentsRight = $markup.findById('#paragraph-lbl-indent-right');

            this.cmbSpecial = new Common.UI.ComboBox({
                el: $markup.findById('#paragraph-combo-special'),
                cls: 'input-group-nr',
                editable: false,
                data: this._arrSpecial,
                style: 'width: 85px;',
                menuStyle   : 'min-width: 85px;',
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strIndent + ' ' + this.strIndentsSpecial
            });
            this.cmbSpecial.setValue('');
            this.lockedControls.push(this.cmbSpecial);

            this.numSpecialBy = new Common.UI.MetricSpinner({
                el: $markup.findById('#paragraph-spin-special-by'),
                step: .1,
                width: 85,
                defaultUnit : "cm",
                defaultValue : 0,
                value: '0 cm',
                maxValue: 55.87,
                minValue: 0,
                disabled: this._locked,
                dataHint: '1',
                dataHintDirection: 'bottom',
                dataHintOffset: 'big',
                ariaLabel: this.strIndent + ' ' + this.strIndentsSpecial
            });
            this.spinners.push(this.numSpecialBy);
            this.lockedControls.push(this.numSpecialBy);

            this.numLineHeight.on('change', this.onNumLineHeightChange.bind(this));
            this.numSpacingBefore.on('change', this.onNumSpacingBeforeChange.bind(this));
            this.numSpacingAfter.on('change', this.onNumSpacingAfterChange.bind(this));
            this.numLineHeight.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.numSpacingBefore.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.numSpacingAfter.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.chAddInterval.on('change', this.onAddIntervalChange.bind(this));
            this.cmbLineRule.on('selected', this.onLineRuleSelect.bind(this));
            this.cmbLineRule.on('hide:after', this.onHideMenus.bind(this));
            this.btnColor.on('color:select', this.onColorPickerSelect.bind(this));
            this.btnColor.on('eyedropper:start', this.onEyedropperStart.bind(this));
            this.btnColor.on('eyedropper:end', this.onEyedropperEnd.bind(this));
            this.numIndentsLeft.on('change', this.onNumIndentsLeftChange.bind(this));
            this.numIndentsRight.on('change', this.onNumIndentsRightChange.bind(this));
            this.numSpecialBy.on('change', this.onFirstLineChange.bind(this));
            this.cmbSpecial.on('selected', _.bind(this.onSpecialSelect, this));
            this.numIndentsLeft.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.numIndentsRight.on('inputleave', function(){ me.fireEvent('editcomplete', me);});
            this.numSpecialBy.on('inputleave', function(){ me.fireEvent('editcomplete', me);});

            this.$el.html($markup);
            this.createInlineControls();

            this.TextOnlySettings = $('.text-only', this.$el);

            this.rendered = true;
        },

        setApi: function(api) {
            this.api = api;
            if (this.api) {
                this.api.asc_registerCallback('asc_onParaSpacingLine', _.bind(this._onLineSpacing, this));
            }
            return this;
        },

        onNumLineHeightChange: function(field, newValue, oldValue, eOpts){
            if ( this.cmbLineRule.getRawValue() === '' )
                return;
            var type = c_paragraphLinerule.LINERULE_AUTO;
            if (this.api)
                this.api.put_PrLineSpacing(this.cmbLineRule.getValue(), (this.cmbLineRule.getValue()==c_paragraphLinerule.LINERULE_AUTO) ? field.getNumberValue() : Common.Utils.Metric.fnRecalcToMM(field.getNumberValue()));
        },

        onNumSpacingBeforeChange: function(field, newValue, oldValue, eOpts){
            if (this.api)  {
                var num = field.getNumberValue();
                this._state.LineSpacingBefore = (num<0) ? -1 : Common.Utils.Metric.fnRecalcToMM(num);
                this.api.put_LineSpacingBeforeAfter(0, this._state.LineSpacingBefore);
            }
        },

        onNumSpacingAfterChange: function(field, newValue, oldValue, eOpts){
            if (this.api){
                var num = field.getNumberValue();
                this._state.LineSpacingAfter = (num<0) ? -1 : Common.Utils.Metric.fnRecalcToMM(num);
                this.api.put_LineSpacingBeforeAfter(1, this._state.LineSpacingAfter);
            }
        },

        onAddIntervalChange: function(field, newValue, oldValue, eOpts){
            if (this.api)
                this.api.put_AddSpaceBetweenPrg((field.getValue()=='checked'));
            this.fireEvent('editcomplete', this);
        },

        onLineRuleSelect: function(combo, record) {
            if (this.api)
                this.api.put_PrLineSpacing(record.value, record.defaultValue);
            this.numLineHeight.setDefaultUnit(this._arrLineRule[record.value].defaultUnit);
            this.numLineHeight.setMinValue(this._arrLineRule[record.value].minValue);
            this.numLineHeight.setStep(this._arrLineRule[record.value].step);
            this.fireEvent('editcomplete', this);
        },

        _onLineSpacing: function(value) {
            var linerule = value.get_LineRule();
            var line = value.get_Line();

            if ( this._state.LineRuleIdx!==linerule ) {
                this.cmbLineRule.setValue((linerule !== null) ? this._arrLineRule[linerule].value : '');
                this.numLineHeight.setMinValue(this._arrLineRule[(linerule !== null) ? linerule : 1].minValue);
                this.numLineHeight.setDefaultUnit(this._arrLineRule[(linerule !== null) ? linerule : 1].defaultUnit);
                this.numLineHeight.setStep(this._arrLineRule[(linerule !== null) ? linerule : 1].step);

                this._state.LineRuleIdx=linerule;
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

        onColorPickerSelect: function(btn, color) {
            this.BackColor = color;
            this._state.BackColor = this.BackColor;

            if (this.api) {
                if (color == 'transparent') {
                    this.api.put_ParagraphShade(false);
                } else {
                    this.api.put_ParagraphShade(true, Common.Utils.ThemeColor.getRgbColor(color));
                }
            }

            this.fireEvent('editcomplete', this);
        },

        onSpecialSelect: function(combo, record) {
            var special = record.value,
                specialBy = (special === c_paragraphSpecial.NONE_SPECIAL) ? 0 : this.numSpecialBy.getNumberValue();
            specialBy = Common.Utils.Metric.fnRecalcToMM(specialBy);
            if (specialBy === 0) {
                specialBy = this._arrSpecial[special].defaultValue;
            }
            if (special === c_paragraphSpecial.HANGING) {
                specialBy = -specialBy;
            }

            var props = new Asc.asc_CParagraphProperty();
            props.put_Ind(new Asc.asc_CParagraphInd());
            props.get_Ind().put_FirstLine(specialBy);
            if (specialBy<0 || this._state.FirstLine<0) {
                var left = this._state.LeftIndent;
                if (left !== undefined && left !== null) {
                    props.get_Ind().put_Left(specialBy<0 ? left-specialBy : left);
                }
            }

            if (this.api)
                this.api.paraApply(props);
            this.fireEvent('editcomplete', this);
        },

        onFirstLineChange: function(field, newValue, oldValue, eOpts){
            var specialBy = Common.Utils.Metric.fnRecalcToMM(field.getNumberValue());
            if (this._state.CurSpecial === c_paragraphSpecial.HANGING) {
                specialBy = -specialBy;
            }

            var props = new Asc.asc_CParagraphProperty();
            props.put_Ind(new Asc.asc_CParagraphInd());
            props.get_Ind().put_FirstLine(specialBy);
            if (specialBy<0 || this._state.FirstLine<0) {
                var left = this._state.LeftIndent;
                if (left !== undefined && left !== null) {
                    props.get_Ind().put_Left(specialBy<0 ? left-specialBy : left);
                }
            }

            if (this.api)
                this.api.paraApply(props);
        },

        onNumIndentsLeftChange: function(field, newValue, oldValue, eOpts){
            var left = Common.Utils.Metric.fnRecalcToMM(field.getNumberValue());
            if (this._state.FirstLine<0) {
                left = left-this._state.FirstLine;
            }
            var props = new Asc.asc_CParagraphProperty();
            props.put_Ind(new Asc.asc_CParagraphInd());
            props.get_Ind().put_Left(left);
            if (this.api)
                this.api.paraApply(props);
        },

        onNumIndentsRightChange: function(field, newValue, oldValue, eOpts){
            var props = new Asc.asc_CParagraphProperty();
            props.put_Ind(new Asc.asc_CParagraphInd());
            props.get_Ind().put_Right(Common.Utils.Metric.fnRecalcToMM(field.getNumberValue()));
            if (this.api)
                this.api.paraApply(props);
        },

        ChangeSettings: function(prop) {
            if (this._initSettings)
                this.createDelayedElements();

            this.disableControls(this._locked);
            this.hideTextOnlySettings(this.isChart || this.isSmartArtInternal);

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

                if ( this._state.LineRuleIdx!==Spacing.LineRule ) {
                    this.cmbLineRule.setValue((Spacing.LineRule !== null) ? this._arrLineRule[Spacing.LineRule].value : '');
                    this.numLineHeight.setMinValue(this._arrLineRule[(Spacing.LineRule !== null) ? Spacing.LineRule : 1].minValue);
                    this.numLineHeight.setDefaultUnit(this._arrLineRule[(Spacing.LineRule !== null) ? Spacing.LineRule : 1].defaultUnit);
                    this.numLineHeight.setStep(this._arrLineRule[(Spacing.LineRule !== null) ? Spacing.LineRule : 1].step);

                    this._state.LineRuleIdx=Spacing.LineRule;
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

                if ( this._state.AddInterval!==other.ContextualSpacing ) {
                    this.chAddInterval.setValue((other.ContextualSpacing !== null && other.ContextualSpacing !== undefined) ? other.ContextualSpacing : 'indeterminate', true);
                    this._state.AddInterval=other.ContextualSpacing;
                }

                var indents = prop.get_Ind(),
                    first = (indents !== null) ? indents.get_FirstLine() : null,
                    left = (indents !== null) ? indents.get_Left() : null;
                if (first<0 && left !== null)
                    left = left + first;
                if ( Math.abs(this._state.LeftIndent-left)>0.001 ||
                    (this._state.LeftIndent===null || left===null)&&(this._state.LeftIndent!==left)) {
                    this.numIndentsLeft.setValue(left!==null ? Common.Utils.Metric.fnRecalcFromMM(left) : '', true);
                    this._state.LeftIndent=left;
                }

                if ( Math.abs(this._state.FirstLine-first)>0.001 ||
                    (this._state.FirstLine===null || first===null)&&(this._state.FirstLine!==first)) {
                    this.numSpecialBy.setValue(first!==null ? Math.abs(Common.Utils.Metric.fnRecalcFromMM(first)) : '', true);
                    this._state.FirstLine=first;
                }

                var value = (indents !== null) ? indents.get_Right() : null;
                if ( Math.abs(this._state.RightIndent-value)>0.001 ||
                    (this._state.RightIndent===null || value===null)&&(this._state.RightIndent!==value)) {
                    this.numIndentsRight.setValue(value!==null ? Common.Utils.Metric.fnRecalcFromMM(value) : '', true);
                    this._state.RightIndent=value;
                }

                value = prop.asc_getRtlDirection();
                if (this._state.rtlDir !== value) {
                    this.lblIndentsLeft.text(value ? this.strSpacingBefore : this.strIndentsLeftText);
                    this.lblIndentsRight.text(value ? this.strSpacingAfter : this.strIndentsRightText);
                    this._state.rtlDir = value;
                }

                value = (first === 0) ? c_paragraphSpecial.NONE_SPECIAL : ((first > 0) ? c_paragraphSpecial.FIRST_LINE : c_paragraphSpecial.HANGING);
                if ( this._state.CurSpecial!==value ) {
                    this.cmbSpecial.setValue(value);
                    this._state.CurSpecial=value;
                }

                var shd = prop.get_Shade();
                if (shd!==null && shd!==undefined && shd.get_Value()===Asc.c_oAscShdClear) {
                    var color = shd.get_Color();
                    if (color) {
                        if (color.get_type() == Asc.c_oAscColor.COLOR_TYPE_SCHEME) {
                            this.BackColor = {color: Common.Utils.ThemeColor.getHexColor(color.get_r(), color.get_g(), color.get_b()), effectValue: color.get_value() };
                        } else {
                            this.BackColor = Common.Utils.ThemeColor.getHexColor(color.get_r(), color.get_g(), color.get_b());
                        }
                    } else
                        this.BackColor = 'transparent';
                } else {
                    this.BackColor = 'transparent';
                }

                var type1 = typeof(this.BackColor),
                    type2 = typeof(this._state.BackColor);
                if ( (type1 !== type2) || (type1=='object' &&
                    (this.BackColor.effectValue!==this._state.BackColor.effectValue || this._state.BackColor.color.indexOf(this.BackColor.color)<0)) ||
                    (type1!='object' && this._state.BackColor.indexOf(this.BackColor)<0 )) {

                    this.btnColor.setColor(this.BackColor);
                    Common.Utils.ThemeColor.selectPickerColorByEffect(this.BackColor, this.mnuColorPicker);
                    this._state.BackColor = this.BackColor;
                }
            }
        },

        updateMetricUnit: function() {
            if (this.stopList) this.renderStops(this.stops, this.stopList.getValue());
            if (this.spinners) {
                for (var i=0; i<this.spinners.length; i++) {
                    var spinner = this.spinners[i];
                    spinner.setDefaultUnit(Common.Utils.Metric.getCurrentMetricName());
                    if (spinner.el.id == 'paragraph-text-spacing' || spinner.el.id == 'paragraph-text-position' || spinner.el.id == 'paragraph-spin-spacing-before' || spinner.el.id == 'paragraph-spin-spacing-after')
                        spinner.setStep(Common.Utils.Metric.getCurrentMetric()==Common.Utils.Metric.c_MetricUnits.pt ? 1 : 0.01);
                    else
                        spinner.setStep(Common.Utils.Metric.getCurrentMetric()==Common.Utils.Metric.c_MetricUnits.pt ? 1 : 0.1);
                }
            }
            this._arrLineRule[2].defaultUnit =  this._arrLineRule[0].defaultUnit = Common.Utils.Metric.getCurrentMetricName();
            this._arrLineRule[2].minValue =  this._arrLineRule[0].minValue = parseFloat(Common.Utils.Metric.fnRecalcFromMM(0.3).toFixed(2));
            this._arrLineRule[2].step =  this._arrLineRule[0].step = (Common.Utils.Metric.getCurrentMetric()==Common.Utils.Metric.c_MetricUnits.pt) ? 1 : 0.01;
            if (this._state.LineRuleIdx !== null) {
                this.numLineHeight.setDefaultUnit(this._arrLineRule[this._state.LineRuleIdx].defaultUnit);
                this.numLineHeight.setStep(this._arrLineRule[this._state.LineRuleIdx].step);
                var val = '';
                if ( this._state.LineRuleIdx == c_paragraphLinerule.LINERULE_AUTO ) {
                    val = this._state.LineHeight;
                } else if (this._state.LineHeight !== null ) {
                    val = Common.Utils.Metric.fnRecalcFromMM(this._state.LineHeight);
                }
                this.numLineHeight && this.numLineHeight.setValue((val !== null) ?  val : '', true);
            }

            var val = this._state.LineSpacingBefore;
            this.numSpacingBefore && this.numSpacingBefore.setValue((val !== null) ? ((val<0) ? val : Common.Utils.Metric.fnRecalcFromMM(val) ) : '', true);
            val = this._state.LineSpacingAfter;
            this.numSpacingAfter && this.numSpacingAfter.setValue((val !== null) ? ((val<0) ? val : Common.Utils.Metric.fnRecalcFromMM(val) ) : '', true);
        },

        createDelayedElements: function() {
            this._initSettings = false;
            this.UpdateThemeColors();
            this.updateMetricUnit();
        },

        applyParagraph: function(change, complete) {
            if (!this.api || this._locked || this._syncing) return;
            var props = new Asc.asc_CParagraphProperty();
            change(props);
            this.api.paraApply(props);
            if (complete !== false) this.fireEvent('editcomplete', this);
        },

        createInlineControls: function() {
            var me = this,
                labels = DE.Views.ParagraphSettingsAdvanced.prototype,
                metric = Common.Utils.Metric,
                align = c_paragraphTextAlignment,
                tab = Asc.c_oAscTabType,
                leader = Asc.c_oAscTabLeader;

            function combo(id, label, pairs, select, menuStyle, extra) {
                var control = new Common.UI.ComboBox(_.extend({
                    el: me.$('#paragraph-' + id),
                    cls: 'input-group-nr',
                    editable: false,
                    disabled: me._locked,
                    ariaLabel: label,
                    menuStyle: menuStyle || 'min-width: 100%;',
                    data: pairs.map(function(pair) { return { value: pair[0], displayValue: pair[1] }; })
                }, extra));
                if (select) control.on('selected', function(field, record) { select(record.value); });
                me.lockedControls.push(control);
                return control;
            }

            function spin(id, label, opts, change) {
                var control = new Common.UI.MetricSpinner(_.extend({
                    el: me.$('#paragraph-' + id),
                    width: 85,
                    step: 0.1,
                    defaultUnit: 'cm',
                    minValue: 0,
                    maxValue: 55.87,
                    value: '0 cm',
                    disabled: me._locked,
                    ariaLabel: label
                }, opts));
                if (change) {
                    control.on('change', function(field) {
                        var value = metric.fnRecalcToMM(field.getNumberValue());
                        if (Number.isFinite(value)) change(value);
                    });
                    control.on('inputleave', function() { me.fireEvent('editcomplete', me); });
                }
                me.spinners.push(control);
                me.lockedControls.push(control);
                return control;
            }

            // Alignment, outline level, text direction
            this.alignment = combo('alignment', labels.textAlign, [
                [align.LEFT, labels.textTabLeft],
                [align.CENTERED, labels.textTabCenter],
                [align.RIGHT, labels.textTabRight],
                [align.JUSTIFIED, labels.textJustified]
            ], function(v) { me.applyParagraph(function(p) { p.asc_putJc(v > -1 ? v : null); }); });

            var outlinePairs = [[-1, labels.textBodyText]];
            for (var lvl = 0; lvl < 9; lvl++) outlinePairs.push([lvl, labels.textLevel + ' ' + (lvl + 1)]);
            this.outlineLevel = combo('outline-level', labels.strIndentsOutlinelevel, outlinePairs, function(v) {
                me.applyParagraph(function(p) { p.put_OutlineLvl(v > -1 ? v : null); });
            });
            this._outlineLocked = false;

            this.direction = combo('direction', labels.strDirection || 'Direction', [
                [0, labels.textDirLtr || 'Left to right'],
                [1, labels.textDirRtl || 'Right to left']
            ], function(v) { me.applyParagraph(function(p) { p.asc_putRtlDirection(v === 1); }); });

            // Line & page breaks
            this.lineBreakControls = {};
            [
                ['PageBreakBefore', 'break-before', labels.strBreakBefore],
                ['KeepLines', 'keep-lines', labels.strKeepLines],
                ['WidowControl', 'orphan', labels.strOrphan],
                ['KeepNext', 'keep-next', labels.strKeepNext],
                ['SuppressLineNumbers', 'suppress-line-numbers', labels.strSuppressLineNumbers]
            ].forEach(function(item) {
                var key = item[0];
                var check = new Common.UI.CheckBox({
                    el: me.$('#paragraph-' + item[1]),
                    labelText: item[2],
                    disabled: me._locked
                });
                check.on('change', function(field) {
                    me.applyParagraph(function(p) { p['put_' + key](field.getValue() === 'checked'); });
                });
                me.lineBreakControls[key] = check;
                me.lockedControls.push(check);
            });

            // Borders & margins
            this._borders = new Asc.asc_CParagraphBorders();
            this.cmbBorderSize = new Common.UI.ComboBorderSize({
                el: me.$('#paragraph-border-size'),
                style: 'width: 100%;',
                disabled: me._locked
            });
            var defaultRec = this.cmbBorderSize.store.at(2) || this.cmbBorderSize.store.at(0);
            this.BorderSize = defaultRec ? { ptValue: defaultRec.get('value'), pxValue: defaultRec.get('pxValue') } : { ptValue: 0.5, pxValue: 1 };
            this.cmbBorderSize.setValue(this.BorderSize.ptValue);
            this.cmbBorderSize.on('selected', function(field, record) {
                me.BorderSize = { ptValue: record.value, pxValue: record.pxValue };
                me.reapplyVisibleBorders();
            });
            this.lockedControls.push(this.cmbBorderSize);

            this.btnBorderColor = new Common.UI.ColorButton({
                parentEl: me.$('#paragraph-border-color'),
                disabled: me._locked,
                color: 'auto',
                auto: true,
                menu: true,
                eyeDropper: true
            });
            this.btnBorderColor.on('color:select', function() { me.reapplyVisibleBorders(); });
            this.btnBorderColor.on('auto:select', function() { me.reapplyVisibleBorders(); });
            this.btnBorderColor.on('eyedropper:start', this.onEyedropperStart.bind(this));
            this.btnBorderColor.on('eyedropper:end', this.onEyedropperEnd.bind(this));
            this.lockedControls.push(this.btnBorderColor);

            [
                ['lrtb',  'btn-paragraph-borders-outer',  'outer',  labels.tipOuter],
                ['lrtbm', 'btn-paragraph-borders-all',    'all',    labels.tipAll],
                ['',      'btn-paragraph-borders-none',   'none',   labels.tipNone],
                ['m',     'btn-paragraph-borders-inner',  'inner',  labels.tipInner],
                ['t',     'btn-paragraph-borders-top',    'top',    labels.tipTop],
                ['b',     'btn-paragraph-borders-bottom', 'bottom', labels.tipBottom],
                ['l',     'btn-paragraph-borders-left',   'left',   labels.tipLeft],
                ['r',     'btn-paragraph-borders-right',  'right',  labels.tipRight]
            ].forEach(function(preset) {
                var btn = new Common.UI.Button({
                    parentEl: me.$('#paragraph-border-' + preset[2]),
                    cls: 'btn-options large border-off',
                    iconCls: 'toolbar__icon toolbar__icon-big ' + preset[1],
                    hint: preset[3],
                    disabled: me._locked
                });
                btn.on('click', function() { me.applyBorderPreset(preset[0]); });
                me.lockedControls.push(btn);
            });

            this.marginSpinners = {};
            [
                ['Top', 'margin-top', labels.textTop],
                ['Bottom', 'margin-bottom', labels.textBottom],
                ['Left', 'margin-left', labels.textLeft],
                ['Right', 'margin-right', labels.textRight]
            ].forEach(function(side) {
                var key = side[0];
                me.marginSpinners[key] = spin(side[1], labels.strMargins + ' ' + side[2], { maxValue: 9.34, minValue: 0 }, function(mm) {
                    me.applyMargin(key, mm);
                });
            });

            // Font effects, character spacing, position, ligatures
            this.effects = {};
            [
                ['Strikeout', 'Strike', 'DStrikeout'],
                ['DStrikeout', 'DoubleStrike', 'Strikeout'],
                ['Superscript', 'Superscript', 'Subscript'],
                ['Subscript', 'Subscript', 'Superscript'],
                ['SmallCaps', 'SmallCaps', 'AllCaps'],
                ['AllCaps', 'AllCaps', 'SmallCaps']
            ].forEach(function(pair) {
                var key = pair[0], other = pair[2];
                var check = new Common.UI.CheckBox({
                    el: me.$('#paragraph-' + key),
                    labelText: labels['str' + pair[1]],
                    disabled: me._locked
                });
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

            this.textSpacing = spin('text-spacing', labels.textSpacing, { step: 0.01, minValue: -55.87, maxValue: 55.87 }, function(v) {
                me.applyParagraph(function(p) { p.put_TextSpacing(v); }, false);
            });
            this.textPosition = spin('text-position', labels.textPosition, { step: 0.01, minValue: -55.87, maxValue: 55.87 }, function(v) {
                me.applyParagraph(function(p) { p.put_Position(v); }, false);
            });

            this.ligatures = combo('ligatures', labels.textLigatures, [
                [Asc.LigaturesType.None, labels.textNone],
                [Asc.LigaturesType.Standard, labels.textStandard],
                [Asc.LigaturesType.Contextual, labels.textContext],
                [Asc.LigaturesType.Historical, labels.textHistorical],
                [Asc.LigaturesType.Discretional, labels.textDiscret],
                [Asc.LigaturesType.StandardContextual, labels.textStandardContext],
                [Asc.LigaturesType.StandardHistorical, labels.textStandardHistorical],
                [Asc.LigaturesType.ContextualHistorical, labels.textContextHistorical],
                [Asc.LigaturesType.StandardDiscretional, labels.textStandardDiscret],
                [Asc.LigaturesType.ContextualDiscretional, labels.textContextDiscret],
                [Asc.LigaturesType.HistoricalDiscretional, labels.textHistoricalDiscret],
                [Asc.LigaturesType.StandardContextualHistorical, labels.textStandardContextHist],
                [Asc.LigaturesType.StandardContextualDiscretional, labels.textStandardContextDiscret],
                [Asc.LigaturesType.StandardHistoricalDiscretional, labels.textStandardHistDiscret],
                [Asc.LigaturesType.ContextualHistoricalDiscretional, labels.textContextHistDiscret],
                [Asc.LigaturesType.All, labels.textAll]
            ], function(v) {
                me.applyParagraph(function(p) { p.put_Ligatures(v); });
            }, 'min-width: 100%; max-height: 160px;');

            // Tab stops
            this.defaultTab = spin('default-tab', labels.textDefault, { value: '1.25 cm' }, function(v) {
                me.applyParagraph(function(p) { p.put_DefaultTab(Number(v.toFixed(1))); }, false);
            });
            this.stopPosition = spin('tab-stop', labels.textTabPosition, { value: '1.25 cm' });
            this.tabAlignments = [
                [tab.Left, labels.textTabLeft],
                [tab.Center, labels.textTabCenter],
                [tab.Right, labels.textTabRight]
            ];
            this.stopAlign = combo('tab-align', labels.textAlign, this.tabAlignments);
            this.stopAlign.setValue(tab.Left);
            this.tabLeaders = [
                [leader.None, labels.textNone],
                [leader.Dot, '..........'],
                [leader.Hyphen, '----------'],
                [leader.MiddleDot, '··········'],
                [leader.Underscore, '__________']
            ];
            this.stopLeader = combo('tab-leader', labels.textLeader, this.tabLeaders);
            this.stopLeader.setValue(leader.None);
            this.stops = [];
            this.stopList = combo('tab-stops', this.strTabStops, [], this.selectStop.bind(this), null, {
                placeHolder: this.textNoTabStops
            });
            this.$('[data-tab-action]').on('click', function() { me.editStops(this.dataset.tabAction); });
            this._syncTabActionButtons(this._locked);
            this.$('details').on('toggle', function() { me.fireEvent('updatescroller', me); });
        },

        _syncTabActionButtons: function(locked) {
            var allDisabled = !!locked,
                removeDisabled = allDisabled || !this.stops || !this.stops.length;
            if (this.stopList) this.stopList.setDisabled(removeDisabled);
            this.$('[data-tab-action=set]').prop('disabled', allDisabled).toggleClass('disabled', allDisabled);
            this.$('[data-tab-action]').not('[data-tab-action=set]').prop('disabled', removeDisabled).toggleClass('disabled', removeDisabled);
        },

        _makeBorderStyle: function(border, visible) {
            var next = border ? new Asc.asc_CTextBorder(border) : new Asc.asc_CTextBorder();
            if (visible && this.BorderSize && this.BorderSize.ptValue > 0) {
                next.put_Value(1);
                next.put_Size(parseFloat(this.BorderSize.ptValue) * 25.4 / 72.0);
                var color;
                if (this.btnBorderColor.isAutoColor()) {
                    color = new Asc.asc_CColor();
                    color.put_auto(true);
                } else {
                    color = Common.Utils.ThemeColor.getRgbColor(this.btnBorderColor.color);
                }
                next.put_Color(color);
            } else {
                next.put_Color(new Asc.asc_CColor());
                next.put_Value(0);
            }
            return next;
        },

        reapplyVisibleBorders: function() {
            var me = this;
            if (!this._borders) return;
            var sides = ['Left', 'Top', 'Right', 'Bottom', 'Between'];
            var hasVisible = sides.some(function(s) {
                var e = me._borders['get_' + s]();
                return e && e.get_Value() === 1;
            });
            if (!hasVisible) return;
            this.applyParagraph(function(p) {
                var borders = new Asc.asc_CParagraphBorders(me._borders);
                sides.forEach(function(s) {
                    var e = borders['get_' + s]();
                    if (e && e.get_Value() === 1) borders['put_' + s](me._makeBorderStyle(e, true));
                });
                me._borders = borders;
                p.put_Borders(borders);
            });
        },

        applyBorderPreset: function(preset) {
            var me = this;
            this.applyParagraph(function(p) {
                var borders = new Asc.asc_CParagraphBorders(me._borders);
                borders.put_Left(me._makeBorderStyle(borders.get_Left(), preset.indexOf('l') > -1));
                borders.put_Top(me._makeBorderStyle(borders.get_Top(), preset.indexOf('t') > -1));
                borders.put_Right(me._makeBorderStyle(borders.get_Right(), preset.indexOf('r') > -1));
                borders.put_Bottom(me._makeBorderStyle(borders.get_Bottom(), preset.indexOf('b') > -1));
                borders.put_Between(me._makeBorderStyle(borders.get_Between(), preset.indexOf('m') > -1));
                me._borders = borders;
                p.put_Borders(borders);
            });
        },

        applyMargin: function(side, mm) {
            var me = this;
            this.applyParagraph(function(p) {
                var borders = new Asc.asc_CParagraphBorders();
                var edge = new Asc.asc_CTextBorder(me._borders ? me._borders['get_' + side]() : null);
                edge.put_Space(mm);
                borders['put_' + side](edge);
                if (side === 'Bottom') {
                    var between = new Asc.asc_CTextBorder(me._borders ? me._borders.get_Between() : null);
                    between.put_Space(mm);
                    borders.put_Between(between);
                }
                p.put_Borders(borders);
            }, false);
        },

        selectStop: function(index) {
            var stop = this.stops[index];
            if (!stop) return;
            this.stopPosition.setValue(Common.Utils.Metric.fnRecalcFromMM(stop.pos), true);
            this.stopAlign.setValue(stop.align);
            this.stopLeader.setValue(stop.leader !== undefined ? stop.leader : Asc.c_oAscTabLeader.None);
        },

        editStops: function(action) {
            if (this._locked || this._state.DisabledControls || !this.api) return;
            var index = this.stopList.getValue(), stops = this.stops.slice();
            if (action === 'set') {
                var pos = Common.Utils.Metric.fnRecalcToMM(this.stopPosition.getNumberValue());
                if (!Number.isFinite(pos)) return;
                stops = stops.filter(function(stop) { return Math.abs(stop.pos - pos) > 0.01; });
                stops.push({ pos: pos, align: this.stopAlign.getValue(), leader: this.stopLeader.getValue() });
                stops.sort(function(a, b) { return a.pos - b.pos; });
                index = stops.findIndex(function(stop) { return stop.pos === pos; });
            } else if (action === 'remove' && stops[index]) {
                stops.splice(index, 1);
            } else if (action === 'clear' && stops.length) {
                stops = [];
            } else return;
            this.renderStops(stops, index);
            this.applyParagraph(function(p) {
                var tabs = new Asc.asc_CParagraphTabs();
                stops.forEach(function(stop) { tabs.add_Tab(new Asc.asc_CParagraphTab(stop.pos, stop.align, stop.leader)); });
                p.put_Tabs(tabs);
            });
        },

        renderStops: function(stops, index) {
            var metric = Common.Utils.Metric, pairs = this.tabAlignments;
            this.stops = stops;
            this.stopList.setData(stops.map(function(stop, i) {
                var pair = pairs.find(function(item) { return item[0] === stop.align; });
                return {
                    value: i,
                    displayValue: Number(metric.fnRecalcFromMM(stop.pos).toFixed(2)) + ' ' +
                        metric.getCurrentMetricName() + (pair ? ' · ' + pair[1] : '')
                };
            }));
            this.stopList.setValue(stops.length ? (stops[index] ? index : 0) : '');
            this.selectStop(this.stopList.getValue());
            this._syncTabActionButtons(this._locked);
        },

        syncInlineControls: function(prop) {
            var me = this,
                metric = Common.Utils.Metric,
                rtl = prop.asc_getRtlDirection(),
                tabs = prop.get_Tabs(),
                stops = [];

            function setMetric(field, value) {
                field.setValue(value == null ? '' : metric.fnRecalcFromMM(value), true);
            }

            this._syncing = true;
            try {
                this.alignment.setValue(prop.get_Jc() == null ? '' : prop.get_Jc());
                this.outlineLevel.setValue(prop.get_OutlineLvl() == null ? -1 : prop.get_OutlineLvl());
                this._outlineLocked = !!prop.get_OutlineLvlStyle();
                this.outlineLevel.setDisabled(this._locked || this._outlineLocked);
                this.direction.setValue(rtl == null ? '' : Number(rtl));

                _.each(this.lineBreakControls, function(field, key) {
                    var v = prop['get_' + key]();
                    field.setValue(v == null ? 'indeterminate' : v, true);
                });

                this._borders = new Asc.asc_CParagraphBorders(prop.get_Borders());
                _.each(this.marginSpinners, function(field, side) {
                    var edge = me._borders ? me._borders['get_' + side]() : null;
                    var sp = edge && edge.get_Space();
                    setMetric(field, sp == null ? null : sp);
                });

                _.each(this.effects, function(field, key) {
                    var v = prop['get_' + key]();
                    field.setValue(v == null ? 'indeterminate' : v, true);
                });
                setMetric(this.textSpacing, prop.get_TextSpacing());
                setMetric(this.textPosition, prop.get_Position());
                this.ligatures.setValue(prop.get_Ligatures() == null ? '' : prop.get_Ligatures());

                var defTab = prop.get_DefaultTab();
                setMetric(this.defaultTab, defTab == null ? null : Number(defTab.toFixed(1)));
                for (var i = 0; tabs && i < tabs.get_Count(); i++) {
                    var stop = tabs.get_Tab(i);
                    stops.push({ pos: Number(stop.get_Pos().toFixed(1)), align: stop.get_Value(), leader: stop.get_Leader() });
                }
                if (!_.isEqual(stops, me.stops)) me.renderStops(stops);
            } finally {
                this._syncing = false;
            }
        },

        UpdateThemeColors: function() {
            if (!this.mnuColorPicker) {
                this.btnColor.setMenu();
                this.mnuColorPicker = this.btnColor.getPicker();
            }
            this.mnuColorPicker.updateColors(Common.Utils.ThemeColor.getEffectColors(), Common.Utils.ThemeColor.getStandartColors());
            if (!this.colorsBorder && this.btnBorderColor) {
                this.btnBorderColor.setMenu();
                this.colorsBorder = this.btnBorderColor.getPicker('auto');
            }
            if (this.colorsBorder) {
                this.colorsBorder.updateColors(Common.Utils.ThemeColor.getEffectColors(), Common.Utils.ThemeColor.getStandartColors());
            }
        },

        onHideMenus: function(menu, e, isFromInputControl){
            if (!isFromInputControl) this.fireEvent('editcomplete', this);
        },

        setLocked: function (locked) {
            this._locked = locked;
        },

        disableControls: function(disable) {
            if (this._state.DisabledControls!==disable) {
                this._state.DisabledControls = disable;
                _.each(this.lockedControls, function(item) {
                    item.setDisabled(disable);
                });
                if (this.outlineLevel && this._outlineLocked) this.outlineLevel.setDisabled(true);
                this._syncTabActionButtons(disable);
            }
        },

        hideTextOnlySettings: function(value) {
            if (this._state.HideTextOnlySettings !== value) {
                this._state.HideTextOnlySettings = value;
                this.TextOnlySettings.toggleClass('hidden', value==true);
            }
        },

        onEyedropperStart: function (btn) {
            this.api.asc_startEyedropper(_.bind(btn.eyedropperEnd, btn));
            this.fireEvent('eyedropper', true);
        },

        onEyedropperEnd: function () {
            this.fireEvent('eyedropper', false);
        },

        strParagraphSpacing:    'Paragraph Spacing',
        strSomeParagraphSpace:  'Don\'t add interval between paragraphs of the same style',
        strLineHeight:          'Line Spacing',
        strSpacingBefore:       'Before',
        strSpacingAfter:        'After',
        textAuto:               'Multiple',
        textAtLeast:            'At least',
        textExact:              'Exactly',
        textAdvanced:           'Show advanced settings',
        textAt:                 'At',
        txtAutoText:            'Auto',
        textBackColor:          'Background color',
        strIndent: 'Indents',
        strIndentsLeftText:     'Left',
        strIndentsRightText:    'Right',
        strIndentsSpecial: 'Special',
        textNoneSpecial: '(none)',
        textFirstLine: 'First line',
        textHanging: 'Hanging',
        strTabStops: 'Tab stops',
        textNoTabStops: 'No tab stops'
    }, DE.Views.ParagraphSettings || {}));
});