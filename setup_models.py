from pathlib import Path
import argparse
import urllib.request
from vision import HAND_MODEL, HAND_URL, MODELS

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--speech-only", action="store_true")
    parser.add_argument("--hand-only", action="store_true")
    args = parser.parse_args()
    MODELS.mkdir(exist_ok=True)
    if not args.speech_only and not HAND_MODEL.is_file():
        print("Downloading the Google hand tracker...", flush=True)
        temp = HAND_MODEL.with_suffix(".partial")
        urllib.request.urlretrieve(HAND_URL, temp)
        if temp.stat().st_size < 100_000:
            raise RuntimeError("Incomplete hand model. Retry setup.")
        temp.replace(HAND_MODEL)
    if not args.hand_only:
        from huggingface_hub import snapshot_download
        print("Downloading the multilingual Whisper base model for offline Arabic dictation...", flush=True)
        snapshot_download("Systran/faster-whisper-base", local_dir=str(MODELS/"speech"),
                          allow_patterns=["*.json","*.txt","*.bin","*.model"])
    print("Models ready.")
if __name__ == "__main__":
    main()
