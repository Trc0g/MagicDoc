"""Extend the pinned SDK at its slide transition codec and animation dispatch."""
from pathlib import Path
import sys

sdk = Path(sys.argv[1])
def replace_once(source, anchor, replacement):
    if source.count(anchor) != 1:
        raise ValueError(f"Slide SDK changed. Check integration point: {anchor}")
    return source.replace(anchor, replacement)

enums = sdk / "sdk-all-min.js"
source = enums.read_text()
start = 'c_oAscSlideTransitionTypes={"None":0,'
source = replace_once(source, start, start + '"Cube":11,')
enums.write_text(source)

bundle = sdk / "sdk-all.js"
source = bundle.read_text()
reader = 'CAscSlideTransition.prototype.parseXmlParameters=function(_type,_paramNames,_paramValues){'
source = replace_once(source, reader, reader + """
    if (_type === 'p14:prism') {
        const value = name => _paramValues[_paramNames.indexOf(name)];
        const isTrue = v => v === '1' || v === 'true';
        if (!isTrue(value('isInverted')) && !isTrue(value('isContent'))) {
            const dirs = {l: 'Param_Left', r: 'Param_Right', u: 'Param_Top', d: 'Param_Bottom'};
            this.TransitionType = c_oAscSlideTransitionTypes.Cube;
            this.TransitionOption = c_oAscSlideTransitionParams[dirs[value('dir')] || 'Param_Left'];
            return true;
        }
    }
""")
writer = 'CAscSlideTransition.prototype.fillXmlParams=function(aAttrNames,aAttrValues){'
source = replace_once(source, writer, writer + """
    if (this.TransitionType === c_oAscSlideTransitionTypes.Cube) {
        const p = c_oAscSlideTransitionParams;
        const dir = {[p.Param_Left]:'l',[p.Param_Right]:'r',[p.Param_Top]:'u',[p.Param_Bottom]:'d'};
        aAttrNames.push('dir','isContent','isInverted');
        aAttrValues.push(dir[this.TransitionOption] || 'l','0','0');
        return 'p14:prism';
    }
""")
dispatch = 'case c_oAscSlideTransitionTypes.Push:this._startPush();'
source = replace_once(source, dispatch, 'case c_oAscSlideTransitionTypes.Cube:this._startCube();break;' + dispatch)
frame = 'this._startPush=function(){'
renderer = Path(__file__).with_name("cube.js").read_text()
source = replace_once(source, frame, 'this._startCube=function(){(' + renderer +
                      ')(oThis,__nextFrame,c_oAscSlideTransitionParams)},' + frame)
bundle.write_text(source)
# V8 code cache is derived from the original source and regenerated on startup.
(sdk / "sdk-all.cache").unlink(missing_ok=True)
