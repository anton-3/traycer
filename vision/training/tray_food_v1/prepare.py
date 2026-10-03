"""Build train/validation dataset from manually reviewed source boxes. No test image is used."""
from pathlib import Path
import collections, hashlib, json, shutil
import cv2, yaml
ROOT=Path(__file__).resolve().parents[2]
HERE=Path(__file__).resolve().parent
snapshot=HERE/'baseline_config.yaml'
cfg=yaml.safe_load((snapshot if snapshot.exists() else ROOT/'config.yaml').read_text())
classes=cfg['detector']['classes']
annotations=json.loads((HERE/'annotations.json').read_text())
counts=collections.Counter()
seen={}
for name,boxes in annotations['scenes'].items():
 split='train' if name.startswith('train') else 'val'
 src=HERE/'source_images'/f'{name}.png'
 digest=hashlib.sha256(src.read_bytes()).hexdigest()
 assert digest not in seen, f'Duplicate scene: {name} and {seen.get(digest)}'
 seen[digest]=name
 im=cv2.imread(str(src)); h,w=im.shape[:2]
 labels=[]
 preview=im.copy()
 for cls,x1,y1,x2,y2 in boxes:
  assert 0<=x1<x2<=1000 and 0<=y1<y2<=1000
  assert cls in classes
  labels.append(f'{classes.index(cls)} {(x1+x2)/2000:.6f} {(y1+y2)/2000:.6f} {(x2-x1)/1000:.6f} {(y2-y1)/1000:.6f}')
  counts[f'{split}/{cls}']+=1
  a,b=int(x1*w/1000),int(y1*h/1000)
  color=(70,200,70) if cls in ('black tray','tray','plate','bowl','fork','cup','soda can','water bottle') else (20,160,255)
  cv2.rectangle(preview,(a,b),(int(x2*w/1000),int(y2*h/1000)),color,2)
  cv2.putText(preview,cls,(a,max(15,b-5)),cv2.FONT_HERSHEY_SIMPLEX,.6,color,2)
 for kind in ('images','labels'):(HERE/kind/split).mkdir(parents=True,exist_ok=True)
 shutil.copy2(src,HERE/'images'/split/src.name)
 (HERE/'labels'/split/f'{name}.txt').write_text('\n'.join(labels)+'\n')
 cv2.imwrite(str(HERE/'reports'/f'{name}_labels.jpg'),preview)
for src in (ROOT/'samples/synthetic_eval_2026-10-03/images').glob('*.png'):
 assert hashlib.sha256(src.read_bytes()).hexdigest() not in seen, 'Test leakage'
(HERE/'dataset.yaml').write_text(yaml.safe_dump({'path':str(HERE),'train':'images/train','val':'images/val','names':dict(enumerate(classes))},sort_keys=False))
(HERE/'counts.json').write_text(json.dumps(counts,indent=2))
if not snapshot.exists():
 snapshot.write_text(yaml.safe_dump(cfg,sort_keys=False))
print(f'{len(annotations["scenes"])} scenes, {sum(counts.values())} boxes, {len(classes)} classes; no exact-image leakage')
print('Classes without training examples:',[c for c in classes if not counts['train/'+c]])
