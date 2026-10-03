"""Compare baseline/candidate through production resizing, thresholds, postfilters and tracking.

Scoring is food-only one-to-one matching at IoU >= .5, not mAP.
The original regression images are excluded from fine-tuning and checkpoint selection.
"""
from pathlib import Path
import argparse, copy, hashlib, html, json, sys
import cv2, yaml
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from traycer_vision.detector import Detector, _iou
from traycer_vision.capture import resize_max_side
from traycer_vision.annotate import annotate
NONFOOD={'black tray','tray','plate','bowl','cup','fork','soda can','water bottle'}


def score(dets, labels):
    food=[d for d in dets if d.cls not in NONFOOD]
    matched=set(); matches=[]; false=[]
    for d in sorted(food,key=lambda d:d.conf,reverse=True):
        candidates=[(_iou(d.bbox,[v/1000 for v in b[1:]]),i) for i,b in enumerate(labels) if b[0]==d.cls and i not in matched]
        ov,idx=max(candidates,default=(0,-1))
        if ov>=.5:
            matched.add(idx); matches.append({'truth_index':idx,'prediction':d.model_dump(),'iou':ov})
        else:false.append(d.model_dump())
    return {'tp':len(matches),'fp':len(false),'fn':len(labels)-len(matches),'matches':matches,'false_positives':false,'misses':[b[0] for i,b in enumerate(labels) if i not in matched]}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate',type=Path)
    a=parser.parse_args()
    suite=ROOT/'training/tray_food_v1'
    output=suite/'reports/comparison';output.mkdir(parents=True,exist_ok=True)
    cfg=yaml.safe_load((suite/'baseline_config.yaml').read_text())
    truths=json.loads((suite/'test_food_annotations.json').read_text())
    results={'method':truths['method'],'models':{}}
    for name,path in [('baseline',ROOT/cfg['detector']['model']),('candidate',a.candidate.resolve())]:
        c=copy.deepcopy(cfg);c['detector']['model']=str(path);c['annotate']['show_hud']=False
        detector=Detector(c); model_result={'path':str(path),'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'scenes':{}}
        for scene,labels in truths['scenes'].items():
            image_path=ROOT/'samples/synthetic_eval_2026-10-03/images'/f'{scene}.png'
            frame=resize_max_side(cv2.imread(str(image_path)),c['source']['max_side'])
            dets=detector.predict(frame)
            still=score(dets,labels)
            cv2.imwrite(str(output/f'{scene}_{name}.jpg'),annotate(frame,dets,{},cfg=c))
            detector.reset(); frames=[]
            for _ in range(8):
                tracked=detector.track(frame);frames.append([d.model_dump() for d in tracked])
            live=score(tracked,labels)
            cv2.imwrite(str(output/f'{scene}_{name}_tracked.jpg'),annotate(frame,tracked,{},cfg=c))
            model_result['scenes'][scene]={'still':still,'tracked':live,'detections':[d.model_dump() for d in dets],'tracking_frames':frames}
        for mode in ['still','tracked']:
            totals={k:sum(s[mode][k] for s in model_result['scenes'].values()) for k in ['tp','fp','fn']}
            totals['precision']=totals['tp']/max(1,totals['tp']+totals['fp'])
            totals['recall']=totals['tp']/max(1,totals['tp']+totals['fn'])
            totals['f1']=2*totals['tp']/max(1,2*totals['tp']+totals['fp']+totals['fn'])
            model_result[mode]=totals
        results['models'][name]=model_result
        print(name,model_result['still'],model_result['tracked'],flush=True)
    (output/'results.json').write_text(json.dumps(results,indent=2))
    rows=[];sections=[]
    for name,m in results['models'].items():
        for mode in ['still','tracked']:
            s=m[mode];rows.append(f'<tr><td>{name} {mode}</td><td>{s["tp"]}/28</td><td>{s["fp"]}</td><td>{s["precision"]:.0%}</td><td>{s["recall"]:.0%}</td><td>{s["f1"]:.0%}</td></tr>')
    for scene in truths['scenes']:
        panels=[]
        for name,m in results['models'].items():
            s=m['scenes'][scene]['still'];miss=html.escape(', '.join(s['misses']) or 'none')
            panels.append(f'<div><h3>{name}: {s["tp"]} correct · {s["fp"]} false · {s["fn"]} missed</h3><a href="{scene}_{name}.jpg"><img src="{scene}_{name}.jpg"></a><p>Missed: {miss}</p></div>')
        sections.append(f'<section><h2>{scene}</h2><div class="grid">'+''.join(panels)+'</div></section>')
    (output/'report.html').write_text('''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Traycer fine-tuning comparison</title><style>body{background:#101820;color:#ecf1f5;font:16px/1.6 system-ui;margin:0}main{max-width:1500px;margin:auto;padding:32px}h1{font-size:34px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}img{width:100%}section{border-top:1px solid #40505c;margin-top:30px}td,th{text-align:left;padding:10px 22px 10px 0;border-bottom:1px solid #40505c}a{color:#9fd8ff}p{max-width:1100px;color:#b7c7d4}@media(max-width:800px){.grid{grid-template-columns:1fr}}</style><main><h1>Fine-tuning: measured before and after</h1><p>October 3, 2026 · YOLO-World v2 small · 8 synthetic training scenes / 2 validation scenes / 6 regression scenes · all 33 configured labels retained</p><p>'''+html.escape(truths['method'])+'''</p><p>Both checkpoints use identical production thresholds, 1280-pixel input resizing and 960-pixel inference. Tracking repeats each image eight times, resetting between scenes. No threshold tuning on the regression set. These small synthetic results do not establish real-world accuracy.</p><table><tr><th>Model / path</th><th>Correct foods</th><th>False food boxes</th><th>Precision</th><th>Recall</th><th>F1</th></tr>'''+''.join(rows)+'''</table><p>These box-overlap metrics are stricter than the initial manual 16/28 recognition count. <a href="results.json">Full detections, matches and tracking results</a></p>'''+''.join(sections)+'</main></html>')

if __name__=='__main__':main()
