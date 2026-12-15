"""Loopback-only local app. Media and text are held in RAM; request bodies are never logged."""
import argparse
import io
import json
import re
import threading
import wave
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
import numpy as np
from vision import ARTIFACTS, HAND_MODEL, MODELS, ROOT, Classifier, HandTracker, features, read_image
from labels import LABELS

STATIC = ROOT/"web"
settings=json.loads((ROOT/"settings.json").read_text(encoding="utf-8"))
camera_lock=threading.Lock()
speech_lock=threading.Lock()
model=tracker=speech=None
poses={}
bundle=None

def load_bundle():
    global model,poses,bundle
    pointer=ARTIFACTS/"current.txt"
    if not pointer.is_file():
        return
    name=pointer.read_text(encoding="ascii").strip()
    if not re.fullmatch("[a-f0-9]{32}",name):
        raise ValueError("Invalid training bundle ID. Run training again.")
    directory=ARTIFACTS/name
    with np.load(directory/"classifier.npz",allow_pickle=False) as data:
        if data["labels"].tolist()!=list(LABELS.values()):
            raise ValueError("Model and class mapping differ. Re-run training.")
        model=Classifier(data["x"],data["y"],data["radii"])
    poses=json.loads((directory/"poses.json").read_text(encoding="utf-8"))
    bundle=directory

def recognize(data):
    global tracker
    if model is None:
        raise RuntimeError("Run 02_TRAIN.cmd, then restart the app.")
    with camera_lock:
        if tracker is None:
            tracker=HandTracker()
        rgb,_=read_image(data)
        points=tracker.get(rgb)
        if points is None:
            return {"present":False}
        i,score=model.predict(features(points))
        return {"present":True,"letter":list(LABELS.values())[i],"score":score}

def transcribe(data):
    global speech
    with wave.open(io.BytesIO(data),"rb") as wav:
        if (wav.getnchannels(),wav.getsampwidth(),wav.getframerate())!=(1,2,16000):
            raise ValueError("Expected mono 16 kHz 16-bit PCM WAV.")
        if wav.getnframes()>16000*95:
            raise ValueError("Use a shorter utterance.")
        pcm=np.frombuffer(wav.readframes(wav.getnframes()),dtype="<i2").astype(np.float32)/32768
    if len(pcm)<4000 or np.max(np.abs(pcm))<0.001:
        return {"text":"","accepted":False,"reason":"no_speech"}
    folder=MODELS/"speech"
    if not (folder/"model.bin").exists():
        raise RuntimeError("The Arabic speech model is missing. Run 01_SETUP.cmd.")
    with speech_lock:
        if speech is None:
            from faster_whisper import WhisperModel
            speech=WhisperModel(str(folder),device="cpu",compute_type="int8",local_files_only=True)
        segments,_=speech.transcribe(pcm,language="ar",task="transcribe",beam_size=3,
                                     condition_on_previous_text=False,vad_filter=True,
                                     vad_parameters={"min_speech_duration_ms":250,"min_silence_duration_ms":400})
        kept=[s for s in segments if s.text.strip() and s.no_speech_prob<0.55 and s.avg_logprob>-1.35]
        result=" ".join(s.text.strip() for s in kept)
        accepted=bool(re.search(r"[\u0621-\u064a]",result)) and all(s.avg_logprob>=-0.9 and s.no_speech_prob<=0.4 for s in kept)
        return {"text":result,"accepted":accepted,"reason":"ok" if accepted else ("review" if result else "no_speech")}

def save_choice(data):
    if bundle is None:
        raise RuntimeError("Train first.")
    letter,index=data["letter"],data["index"]
    with camera_lock:
        if letter not in poses or type(index) is not int or not 0<=index<len(poses[letter]["candidates"]):
            raise ValueError("Invalid pose selection.")
        updated={**poses,letter:{**poses[letter],"selected":index,"reviewed":False}}
        temp=bundle/"poses.tmp"
        temp.write_text(json.dumps(updated,ensure_ascii=False),encoding="utf-8")
        temp.replace(bundle/"poses.json")
        poses.update(updated)
    return {"saved":True}

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def send_body(self,code,mime,body):
        self.send_response(code)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; object-src 'none'; frame-ancestors 'none'")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
    def reply(self,payload,code=200):
        self.send_body(code,"application/json; charset=utf-8",json.dumps(payload,ensure_ascii=False).encode())
    def local(self):
        endpoints={f"127.0.0.1:{self.server.server_port}",f"localhost:{self.server.server_port}"}
        host=self.headers.get("Host","")
        origin=self.headers.get("Origin")
        return host in endpoints and (not origin or origin==f"http://{host}")
    def do_GET(self):
        if not self.local():
            return self.reply({"error":"Local requests only"},403)
        path=urlsplit(self.path).path
        if path=="/api/state":
            return self.reply({"settings":settings,"letters":list(LABELS.values()),"poses":poses,
                               "camera":model is not None and HAND_MODEL.exists(),"speech":(MODELS/"speech/model.bin").exists()})
        files={"/":("index.html","text/html; charset=utf-8"),"/app.js":("app.js","text/javascript"),
               "/core.js":("core.js","text/javascript"),"/hand.js":("hand.js","text/javascript"),
               "/mic.js":("mic.js","text/javascript"),"/app.css":("app.css","text/css"),
               "/worklet.js":("worklet.js","text/javascript")}
        if path not in files:
            return self.reply({"error":"Unknown route"},404)
        filename,mime=files[path]
        self.send_body(200,mime,(STATIC/filename).read_bytes())
    def do_POST(self):
        if not self.local():
            return self.reply({"error":"Local requests only"},403)
        try:
            path=urlsplit(self.path).path
            limits={"/api/camera":900_000,"/api/speech":3_100_000,"/api/pose":2048}
            if path not in limits:
                return self.reply({"error":"Unknown route"},404)
            size=int(self.headers.get("Content-Length",0))
            if not 0<size<=limits[path]:
                return self.reply({"error":"Invalid payload length"},413)
            data=self.rfile.read(size)
            if path=="/api/camera":
                result=recognize(data)
            elif path=="/api/speech":
                result=transcribe(data)
            else:
                result=save_choice(json.loads(data))
            self.reply(result)
        except (ValueError, KeyError, OSError, wave.Error, EOFError) as error:
            self.reply({"error":str(error) or "Invalid media"},400)
        except Exception as error:
            self.reply({"error":str(error) or "Local processing failed"},503)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--port",type=int,default=8765)
    p.add_argument("--no-browser",action="store_true")
    args=p.parse_args()
    load_bundle()
    with ThreadingHTTPServer(("127.0.0.1",args.port),Handler) as http:
        url=f"http://127.0.0.1:{http.server_port}"
        print("Arabic Fingerspelling:",url," | Press Ctrl+C to stop.",flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            pass
