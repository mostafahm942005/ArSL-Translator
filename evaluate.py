"""Create and score the local human-evaluation worksheet for the current trained build."""
import argparse
import csv
import random
from collections import Counter
from pathlib import Path
from labels import LABELS

FIELDS=["test","person","trial","expected","observed","status"]
NAMES="سلمان عثمان عدنان نعمان رضوان صفوان مروان غفران سرحان حمدان".split()
TOTAL={"name":50,"class":310,"avatar":62,"camera_idle":10,"mic_idle":10,"repeat":1}
def create(path):
    rng=random.Random(31)
    rows=[]
    def block(test,person,items):
        items=list(items);rng.shuffle(items)
        for i,expected in enumerate(items,1):
            rows.append([test,person,i,expected,"",""])
    for i in range(1,6):
        block("name",f"P{i}",NAMES)
        block("class",f"P{i}",list(LABELS.values())*2)
    for i in range(1,3):
        block("avatar",f"R{i}",LABELS.values())
    for task in ["camera_idle","mic_idle"]:
        block(task,"operator",[""]*10)
    block("repeat","operator",["ممر"])
    with path.open("x",encoding="utf-8-sig",newline="") as f:
        w=csv.writer(f);w.writerow(FIELDS);w.writerows(rows)
    print("Worksheet created:",path)
def score(path):
    with path.open(encoding="utf-8-sig",newline="") as f: rows=list(csv.DictReader(f))
    done=Counter();right=Counter();letters=Counter();people=Counter();errors=Counter()
    for r in rows:
        task=r["test"];expected=r["expected"];answer=r["observed"]
        if r["status"].strip().lower() not in {"done","edited"}:continue
        done[task]+=1
        if answer==expected and r["status"].strip().lower()=="done":
            right[task]+=1
            if task=="class":letters[expected]+=1
            if task=="name":people[r["person"]]+=1
        elif task=="class":errors[expected,answer or "REJECTED"]+=1
    identity=[(r["test"],r["person"],r["trial"]) for r in rows]
    if len(set(identity))!=len(rows) or Counter(r["test"] for r in rows)!=Counter(TOTAL):
        raise ValueError("Worksheet trial inventory changed. Use the original template.")
    targets={"name":40,"class":295,"avatar":62,"camera_idle":10,"mic_idle":10,"repeat":1}
    for task,n in TOTAL.items():
        result="PENDING" if done[task]!=n else ("PASS" if right[task]>=targets[task] else "FAIL")
        if task=="class" and done[task]==n and min(letters[x] for x in LABELS.values())<8:result="FAIL"
        print(f"{task}: {right[task]}/{n} correct, {done[task]} recorded, {result}")
    print("Names correct by participant:",{f"P{i}":people[f"P{i}"] for i in range(1,6)})
    print("Correct out of ten for each class:",dict((x,letters[x]) for x in LABELS.values()))
    print("Class confusions:",dict(errors.most_common()))
if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=["create","score"]);p.add_argument("file",type=Path)
    args=p.parse_args()
    (create if args.action=="create" else score)(args.file)
