from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = "https://github.com/yuhao139088/campuspulse-ai"
ROOT_FILES = {
    ".dockerignore", ".env.example", ".gitattributes", ".gitignore", "Dockerfile",
    "docker-compose.yml", "eslint.config.mjs", "next-env.d.ts", "next.config.ts",
    "package-lock.json", "package.json", "playwright.config.ts",
    "playwright.production.config.ts", "prisma.config.ts", "tsconfig.json",
    "vitest.config.mts", "tools/smoke-local-moderation.mjs",
}
REQUIRED = {".env.example", "package-lock.json", "package.json", "prisma/schema.prisma", "src/app/page.tsx"}
MATERIALS = {
    "CampusPulse-AI-作品介绍.pdf": "比赛材料/作品介绍.pdf",
    "CampusPulse-AI-技术说明.pdf": "比赛材料/技术说明.pdf",
}
EXTENSIONS = {
    "src": {".css", ".json", ".svg", ".ts", ".tsx"},
    "tests": {".json", ".ts", ".tsx"},
    "public": {".ico", ".jpg", ".png", ".svg", ".webp"},
    "data": {".csv", ".jpg", ".png", ".txt", ".xlsx"},
    "prisma": {".prisma", ".sql", ".toml"},
}


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", "-C", str(ROOT), *args])


def include(name: str) -> bool:
    path = Path(name)
    if name in ROOT_FILES:
        return True
    if any(part.startswith(".") or part in {"node_modules", "log-viewer", "workbuddy2api", "trae2api"} for part in path.parts):
        return False
    if path.name in {"server-log.ts", "server-log-policy.ts", "logs.html"}:
        return False
    return path.suffix.lower() in EXTENSIONS.get(path.parts[0], set())


def readme(revision: str) -> str:
    public = git("show", f"{revision}:README.md").decode("utf-8")
    intro, rest = public.split("## 文档", 1)
    intro = re.sub(r"\]\((docs/[^)]+)\)", rf"]({REPOSITORY}/blob/{revision}/\1)", intro)
    team = rest.split("## 团队", 1)[1]
    intro = re.sub(r"测试素材和手动验收步骤见 .*?。", "可导入的合成测试素材位于 `data/test-materials/`。", intro, count=1)
    intro = intro.replace(
        "登录凭据通过评审专属受控渠道提供，不在公开仓库、视频或公开文档中发布。",
        "密码见本包《作品介绍》封面。",
    )
    credential_file = os.environ.get("CAMPUSPULSE_REVIEW_CREDENTIAL_FILE")
    if credential_file:
        credentials = json.loads(Path(credential_file).read_text(encoding="utf-8"))
        password = credentials.get("password", "")
        if credentials.get("email") != "judge@campuspulse.ai" or not isinstance(password, str) or len(password) < 20 or not password.isprintable():
            raise SystemExit("Reviewer credential file is invalid.")
        intro = intro.replace("密码见本包《作品介绍》封面。", "仅用于评审体验。")
        delimiter = "`" * (max((len(match) for match in re.findall(r"`+", password)), default=0) + 1)
        intro = intro.replace("仅用于评审体验。", f"仅用于评审体验。\n\n评审登录密码 {delimiter} {password} {delimiter}", 1)
    return intro + f"""## 国赛评审材料

- 作品介绍与体验账号见 `比赛材料/作品介绍.pdf`。
- 系统架构、AI 技术、测试与部署见 `比赛材料/技术说明.pdf`。
- 主站业务源码基线为 [`{revision[:7]}`]({REPOSITORY}/commit/{revision})，完整开发历史见 [GitHub 仓库]({REPOSITORY}/commits/master)。
- 国赛演示视频通过赛事页面独立提交。

## 团队{team}"""


def main() -> None:
    parser = argparse.ArgumentParser(description="Package CampusPulse AI national contest source and the two submission PDFs.")
    parser.add_argument("--output", type=Path, default=ROOT.parent / f"CampusPulse-AI-国赛提交包-{date.today():%Y%m%d}.zip")
    parser.add_argument("--pdf-dir", type=Path, required=True)
    parser.add_argument("--revision", default="HEAD")
    args = parser.parse_args()
    destination = args.output.resolve()
    if destination == ROOT or ROOT in destination.parents:
        raise SystemExit("The package must be written outside the repository.")
    if destination.exists():
        raise SystemExit(f"Output already exists: {destination}")

    revision = git("rev-parse", "--verify", args.revision + "^{commit}").decode().strip()
    source_names = [
        name for name in git("ls-tree", "-r", "--name-only", "-z", revision).decode("utf-8").split("\0")
        if name and include(name)
    ]
    missing = REQUIRED - set(source_names)
    if missing:
        raise SystemExit(f"Missing source files: {', '.join(sorted(missing))}")
    for pdf in MATERIALS:
        if not (args.pdf_dir / pdf).is_file():
            raise SystemExit(f"Missing required PDF: {pdf}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(".tmp")
    with zipfile.ZipFile(temporary, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        archive.writestr("CampusPulse-AI/README.md", readme(revision))
        for name in source_names:
            archive.writestr("CampusPulse-AI/" + name, git("show", f"{revision}:{name}"))
        for pdf, name in MATERIALS.items():
            archive.write(args.pdf_dir / pdf, "CampusPulse-AI/" + name)

    with zipfile.ZipFile(temporary) as archive:
        expected = {"CampusPulse-AI/" + name for name in [*source_names, "README.md", *MATERIALS.values()]}
        if sorted(archive.namelist()) != sorted(expected) or archive.testzip():
            raise SystemExit("Package validation failed.")
    temporary.rename(destination)
    with destination.open("rb") as archive:
        digest = hashlib.file_digest(archive, "sha256").hexdigest()
    print(f"Package: {destination}\nRevision: {revision}\nFiles: {len(expected)}\nSize: {destination.stat().st_size} bytes\nSHA-256: {digest}")


if __name__ == "__main__":
    main()
