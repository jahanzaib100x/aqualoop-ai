"""Export the live FastAPI OpenAPI schema to docs/openapi.v1.json."""

from __future__ import annotations

import json
from pathlib import Path

from app.config import Settings
from app.main import create_app

REPO_ROOT = Path(__file__).resolve().parents[2]
OUTPUT_PATH = REPO_ROOT / "docs" / "openapi.v1.json"


def export_openapi(output_path: Path = OUTPUT_PATH) -> Path:
    """Generate and write deterministic OpenAPI 3.1 JSON without needing live credentials."""
    app = create_app(Settings(_env_file=None))
    schema = app.openapi()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(schema, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return output_path


if __name__ == "__main__":
    written = export_openapi()
    print(f"Exported OpenAPI schema to {written}")
