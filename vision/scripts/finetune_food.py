"""Fine-tune YOLO-World locally on the synthetic training split, selecting by validation only."""
from pathlib import Path
import argparse, os
os.environ.setdefault('PYTORCH_ENABLE_MPS_FALLBACK','1')
from ultralytics import YOLOWorld
ROOT=Path(__file__).resolve().parents[1]

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--data',type=Path,default=ROOT/'training/tray_food_v1/dataset.yaml')
    p.add_argument('--epochs',type=int,default=80)
    p.add_argument('--device',default='mps')
    p.add_argument('--name',default='tray_food_v1')
    p.add_argument('--model',default=str(ROOT/'yolov8s-worldv2.pt'))
    a=p.parse_args()
    model=YOLOWorld(a.model)
    model.train(data=str(a.data),epochs=a.epochs,device=a.device,imgsz=960,batch=4,nbs=8,
                workers=0,project=str(ROOT/'runs/finetune'),name=a.name,exist_ok=False,
                optimizer='AdamW',lr0=0.001,lrf=0.05,weight_decay=0.0005,freeze=10,
                warmup_epochs=3,patience=25,seed=42,deterministic=True,amp=False,
                mosaic=0.5,close_mosaic=10,mixup=0.0,degrees=15,translate=0.1,scale=0.25,
                fliplr=0.5,flipud=0.5,hsv_h=0.015,hsv_s=0.3,hsv_v=0.25,
                plots=True,save=True,save_period=-1,cache=False)
    print('BEST_CHECKPOINT',model.trainer.best,flush=True)

if __name__=='__main__':main()
