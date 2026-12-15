"""Build a camera classifier and 3D hand-pose library from a ZIP or an extracted AASL directory."""
import argparse
import csv
import hashlib
import json
import os
import random
import sqlite3
import uuid
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

import numpy as np
from PIL import Image
from labels import BY_FOLDER, LABELS, folder_key
from vision import ARTIFACTS, Classifier, HandTracker, features, read_image

EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".jpeg"}
CLASSES = list(LABELS.values())

def locate(source, archive, overrides):
    if archive is not None:
        entries = ((info.filename, str(info.CRC), info.file_size) for info in archive.infolist() if not info.is_dir())
    else:
        def on_disk():
            for directory, _, names in os.walk(source):
                for name in names:
                    f = Path(directory)/name
                    if f.suffix.lower() in EXT:
                        st = f.stat()
                        yield f.relative_to(source).as_posix(), str(st.st_mtime_ns), st.st_size
        entries = on_disk()
    items = []
    unknown = Counter()
    for name, stamp, size in entries:
        p = PurePosixPath(name.replace("\\","/"))
        if p.suffix.lower() not in EXT or any(s.startswith(".") or s.lower()=="__macosx" for s in p.parts):
            continue
        folder = p.parent.name
        label = overrides.get(folder, BY_FOLDER.get(folder_key(folder)))
        if label not in CLASSES:
            unknown[folder or "(root)"] += 1
            continue
        items.append((name, label, f"{stamp}:{size}"))
    counts = Counter(label for _,label,_ in items)
    print("Image folders:",dict(counts), flush=True)
    if unknown:
        print("Other image folders skipped:",dict(unknown))
    missing = set(CLASSES)-set(counts)
    if missing:
        raise ValueError(f"Missing AASL classes: {sorted(missing)}. Select images_after or the original ZIP. "
                         "For renamed folders, pass --labels mapping.json (folder name to Arabic label).")
    return sorted(items)

def groups_and_split(rows, participants=None):
    # Link perceptual hashes within two bits, including links that cross label folders.
    parents = list(range(len(rows)))
    def find(i):
        while parents[i] != i:
            parents[i] = parents[parents[i]]
            i = parents[i]
        return i
    def merge(a,b):
        parents[find(a)] = find(b)
    buckets = defaultdict(list)
    hashes = []
    seen = {}
    people = {}
    for i,(path,_,sig,_) in enumerate(rows):
        if participants is not None:
            person = participants.get(path)
            if not person:
                raise ValueError(f"Participant ID missing for {path!r}. Check the manifest or omit --participants.")
            if person in people:
                merge(i,people[person])
            people[person] = i
        value = int(sig,16)
        hashes.append(value)
        if sig in seen:
            merge(i,seen[sig])
            continue
        seen[sig]=i
        # <=2 differences guarantee at least one identical chunk across three disjoint chunks.
        for shift,width in [(0,21),(21,21),(42,22)]:
            key=(shift,(value>>shift)&((1<<width)-1))
            for j in buckets[key]:
                if (value ^ hashes[j]).bit_count() <= 2:
                    merge(i,j)
            buckets[key].append(i)
    grouped=defaultdict(list)
    for i in range(len(rows)):
        grouped[find(i)].append(i)
    rng=random.Random(2026)
    ordered=list(grouped.values())
    labels=np.array([CLASSES.index(row[1]) for row in rows])
    totals=np.bincount(labels,minlength=len(CLASSES))
    desired=np.maximum(1,np.rint(totals*.2)).astype(int)
    best=None
    for _ in range(40):
        rng.shuffle(ordered)
        selected=[]
        held=np.zeros_like(totals)
        for group in ordered:
            contribution=np.bincount(labels[group],minlength=len(CLASSES))
            if np.any(totals-held-contribution < 2):
                continue
            if np.sum(np.abs(desired-held-contribution)) < np.sum(np.abs(desired-held)):
                held+=contribution
                selected.extend(group)
        if np.all(held>0):
            score=np.sum(np.abs(held-desired))
            if best is None or score < best[0]:
                best=(score,selected)
            if score==0:
                break
    if best is None:
        raise ValueError("Could not split every class into independent training and evaluation groups. "
                         "Check class folders, duplicated images and participant IDs.")
    test=np.array(sorted(best[1]))
    train=np.setdiff1d(np.arange(len(rows)),test)
    return train,test,len(ordered)

def build(rows, counts, participants=None):
    train,test,group_count=groups_and_split(rows,participants)
    x=np.stack([features(row[3]) for row in rows])
    y=np.array([CLASSES.index(row[1]) for row in rows])
    tx,ty=x[train],y[train]
    radii=[]
    poses={}
    for idx,letter in enumerate(CLASSES):
        indexes=train[ty==idx]
        block=x[indexes]
        nearest=[]
        for vector in block:
            distances=np.linalg.norm(block-vector,axis=1)
            nearest.append(float(np.partition(distances,1)[1]))
        radii.append(max(0.15,float(np.quantile(nearest,.95))*1.45))
        center=np.median(block,axis=0)
        ranking=np.argsort(np.linalg.norm(block-center,axis=1))
        # Provide alternatives from different training images for later signer review.
        alternatives=[]
        sources=set()
        for j in ranking:
            path,_,sig,pose=rows[indexes[j]]
            if sig in sources:
                continue
            sources.add(sig)
            alternatives.append({"source":path,"points":pose.round(5).tolist()})
            if len(alternatives)==5:
                break
        poses[letter]={"selected":0,"reviewed":False,"candidates":alternatives}
    clf=Classifier(tx,ty,np.array(radii))
    confusion=np.zeros((31,32),dtype=int)
    for i in test:
        pred,confidence=clf.predict(x[i])
        confusion[y[i],pred if confidence>=0.85 else 31]+=1
    report={"total_image_files":dict(counts),"detected_by_class":dict(Counter(row[1] for row in rows)),
            "split":"participant and near-duplicate grouped" if participants is not None else "near-duplicate grouped, signer identity unknown",
            "groups":group_count,"training":len(train),"held_out":len(test),"threshold":0.85,
            "held_out_accuracy_with_rejections":float(np.trace(confusion)/len(test)),
            "labels":CLASSES,"columns":[*CLASSES,"REJECT"],"confusion":confusion.tolist(),
            "live_accuracy":"not measured","avatar_review":"pending"}
    generation=uuid.uuid4().hex
    out=ARTIFACTS/generation
    out.mkdir(parents=True)
    np.savez_compressed(out/"classifier.npz",x=tx,y=ty,radii=radii,labels=np.array(CLASSES))
    for name,value in [("poses.json",poses),("report.json",report)]:
        (out/name).write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding="utf-8")
    pointer=ARTIFACTS/f".current-{generation}.tmp"
    pointer.write_text(generation,encoding="ascii")
    pointer.replace(ARTIFACTS/"current.txt")
    print(f"Saved {len(train)} training samples, {len(test)} held-out samples. "
          f"Image-held-out accuracy including rejections: {100*report['held_out_accuracy_with_rejections']:.1f}%")
    print("Report and candidate poses:",out)

def run(source,overrides,participants):
    if not source.is_dir() and not (source.is_file() and source.suffix.lower()==".zip"):
        raise ValueError("Choose the original AASL .zip or the extracted directory.")
    ARTIFACTS.mkdir(exist_ok=True)
    archive=ZipFile(source) if source.is_file() else None
    detector=None
    cache=sqlite3.connect(ARTIFACTS/"image_features_v1.sqlite")
    try:
        items=locate(source,archive,overrides)
        cache.execute("CREATE TABLE IF NOT EXISTS features (key TEXT PRIMARY KEY, sig TEXT, pose BLOB)")
        rows=[]
        misses=Counter()
        for n,(name,label,stamp) in enumerate(items,1):
            key=hashlib.sha256(f"{source.resolve()}|{name}|{stamp}".encode()).hexdigest()
            cell=cache.execute("SELECT sig,pose FROM features WHERE key=?",(key,)).fetchone()
            if cell is None:
                if detector is None:
                    detector=HandTracker()
                data=archive.read(name) if archive else (source/name).read_bytes()
                try:
                    image,sig=read_image(data)
                    pose=detector.get(image)
                except (OSError,ValueError,Image.DecompressionBombError):
                    sig,pose="",None
                cell=(sig, None if pose is None else pose.tobytes())
                cache.execute("INSERT OR REPLACE INTO features VALUES(?,?,?)",(key,*cell))
            sig,blob=cell
            if blob is not None:
                rows.append((name,label,sig,np.frombuffer(blob,dtype=np.float32).reshape(21,3)))
            else:
                misses[label]+=1
            if n%50==0 or n==len(items):
                cache.commit()
                print(f"{n}/{len(items)} processed, {len(rows)} usable hands",flush=True)
        print("Images without usable landmarks:",dict(misses))
        usable=Counter(row[1] for row in rows)
        sparse=[letter for letter in CLASSES if usable[letter]<4]
        if sparse:
            raise ValueError(f"Too few tracked hands in classes {sparse}. Check image quality and class folders.")
        build(rows,Counter(label for _,label,_ in items),participants)
    finally:
        cache.close()
        if archive:
            archive.close()
        if detector:
            detector.close()

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("dataset",nargs="?")
    p.add_argument("--labels",type=Path,help="JSON object mapping renamed folders to Arabic labels.")
    p.add_argument("--participants",type=Path,help="Optional UTF-8 CSV with image-relative path and participant columns.")
    args=p.parse_args()
    overrides=json.loads(args.labels.read_text(encoding="utf-8-sig")) if args.labels else {}
    people=None
    if args.participants:
        with args.participants.open(encoding="utf-8-sig",newline="") as f:
            people={r["path"].replace("\\","/"):r["participant"] for r in csv.DictReader(f)}
    location=(args.dataset or input("Paste your AASL ZIP or folder path: ")).strip().strip('"').strip("'")
    if not location:
        raise SystemExit("No dataset selected.")
    run(Path(location).expanduser(),overrides,people)
