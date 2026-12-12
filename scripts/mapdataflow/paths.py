"""Resources are resolved from this installed Skill, never from the working directory."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'src'
TEMPLATES = ROOT / 'templates'
