"""Keeps the tests off any real database: backend/.env may point at a hosted
one, and server.py connects to whatever MONGO_URL says when it's imported."""
import os

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("APP_ENV", "development")
# The same goes for photos: never the real bucket.
os.environ["STORAGE_BACKEND"] = "local"
