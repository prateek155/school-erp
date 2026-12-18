"""Download the YuNet detector and SFace recognition models into ./models."""
from face_engine import FaceEngine

if __name__ == "__main__":
    engine = FaceEngine()
    print("Downloading face models to", engine.models_dir)
    for path in engine.download_models():
        print("ready:", path)
