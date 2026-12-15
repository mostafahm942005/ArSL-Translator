"""Engineering smoke tests. All fixtures are artificial and carry no sign-language accuracy claim."""
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave
from zipfile import ZipFile
import numpy as np
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import train
import server
from evaluate import create, score
from labels import LABELS

class ArtificialDetector:
    def get(self,rgb):
        # Identify a generated color marker and return deterministic synthetic joints.
        label=int(rgb[0,0,0])
        base=np.random.default_rng(label).normal(size=(21,3))
        jitter=np.random.default_rng(int(rgb[0,0,1])).normal(scale=.005,size=(21,3))
        return (base+jitter).astype(np.float32)
    def close(self):pass

def fixture(root):
    archive=root/'test-images.zip'
    with ZipFile(archive,'w') as out:
        for idx,folder in enumerate(LABELS):
            for repeat in range(6):
                rgb=np.random.default_rng(8+idx*300+repeat).integers(0,256,(48,48,3),dtype='uint8')
                rgb[0,0]=[idx,repeat,200]
                buf=io.BytesIO();Image.fromarray(rgb).save(buf,'PNG')
                out.writestr(f'images_after/{folder}/{repeat}.png',buf.getvalue())
        out.writestr('cover.jpg',b'ignored')
    return archive

class PipelineTests(unittest.TestCase):
    def test_train_cache_report_and_server(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);archive=fixture(root);out=root/'artifacts'
            with patch.object(train,'ARTIFACTS',out),patch.object(train,'HandTracker',ArtificialDetector),contextlib.redirect_stdout(io.StringIO()):
                train.run(archive,{},None)
                with patch.object(train,'HandTracker',side_effect=AssertionError('expected cache hit')):
                    train.run(archive,{},None)
            bundle=out/(out/'current.txt').read_text()
            report=json.loads((bundle/'report.json').read_text(encoding='utf-8'))
            self.assertEqual(report['training']+report['held_out'],186)
            self.assertEqual(len(report['confusion']),31)
            self.assertEqual(set(report['detected_by_class']),set(LABELS.values()))
            with patch.object(server,'ARTIFACTS',out),patch.object(server,'model',None),patch.object(server,'poses',{}),patch.object(server,'bundle',None),patch.object(server,'tracker',ArtificialDetector()):
                server.load_bundle()
                with ZipFile(archive) as z: sample=z.read('images_after/Meem/1.png')
                self.assertEqual(server.recognize(sample)['letter'],'م')
                self.assertEqual(len(server.poses['م']['candidates'][0]['points']),21)
                server.save_choice({'letter':'م','index':1})
                self.assertEqual(json.loads((bundle/'poses.json').read_text(encoding='utf-8'))['م']['selected'],1)
    def test_silent_wav_is_rejected_without_an_asr_model(self):
        raw=io.BytesIO()
        with wave.open(raw,'wb') as w:
            w.setparams((1,2,16000,0,'NONE','not compressed'));w.writeframes(bytes(32000))
        self.assertEqual(server.transcribe(raw.getvalue())['reason'],'no_speech')
    def test_empty_release_sheet_is_pending(self):
        with tempfile.TemporaryDirectory() as td:
            f=Path(td)/'trials.csv'
            log=io.StringIO()
            with contextlib.redirect_stdout(log):create(f);score(f)
            self.assertEqual(log.getvalue().count('PENDING'),6)
if __name__=='__main__':unittest.main()
