import json
import os
import secrets
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

TEMPLATE = "https://github.com/Soju69/-TO.git"
REVISION = "0f6ff4476448fde03f0621f3d96a24c0a096d690"
ROOT = Path(os.getenv("CONTROL_DATA", ".control")).resolve()
BASE_PORT = int(os.getenv("CONTROL_BASE_PORT", "15000"))
DOMAIN = os.getenv("CONTROL_CLIENT_DOMAIN", "")


def run(args, cwd, password=None, timeout=90, output=None):
    result = subprocess.run(
        args, cwd=cwd, input=password, text=True, stdout=output or subprocess.PIPE,
        stderr=subprocess.PIPE, timeout=timeout,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    )
    if result.returncode:
        # Application and deployment logs can contain credentials. Keep them out of the API.
        raise RuntimeError(f"Команда {args[0]} завершилась с кодом {result.returncode}")
    return result.stdout


def folder(instance):
    return ROOT / "instances" / instance["slug"]


def origin(instance):
    port = BASE_PORT + instance["id"]
    if port > 65535:
        raise RuntimeError("Закончились порты для инстансов")
    return f"https://{instance['slug']}.{DOMAIN}" if DOMAIN else f"http://localhost:{port}"


def compose(instance, *args, password=None, timeout=90, output=None):
    cwd = folder(instance)
    return run(
        ["docker", "compose", "--project-name", f"control-{instance['slug']}",
         "--env-file", "runtime.env", "-f", "stack.json", *args],
        cwd, password, timeout, output,
    )


def assistant_config(instance):
    config = folder(instance) / "assistant"
    config.mkdir(parents=True, exist_ok=True)
    target = config / "context.json"
    temporary = config / "context.tmp"
    temporary.write_text(json.dumps({
        "prompt": instance["prompt"], "knowledge": instance["knowledge"],
    }, ensure_ascii=False))
    temporary.chmod(0o644)
    temporary.replace(target)


def prepare(instance):
    cwd = folder(instance)
    cwd.mkdir(parents=True, exist_ok=True, mode=0o700)
    template = cwd / "template"
    if not template.exists():
        staging = cwd / "template-download"
        run(["git", "init", str(staging)], cwd)
        run(["git", "fetch", "--depth=1", TEMPLATE, REVISION], staging, timeout=180)
        run(["git", "checkout", "--detach", "FETCH_HEAD"], staging)
        staging.rename(template)
    assistant = template / "src/lib/assistant.ts"
    marker = "content: assistantPrompt(catalog)"
    replacement = "content: [assistantPrompt(catalog), context.prompt, context.knowledge].filter(Boolean).join('\\n\\n')"
    source = assistant.read_text()
    if marker in source:
        source = "import { readFileSync } from 'node:fs'\n" + source
        source = source.replace("  for (let attempt", """  let context: { prompt?: string; knowledge?: string } = {}
  if (process.env.CONTROL_ASSISTANT_CONTEXT)
    context = JSON.parse(readFileSync(process.env.CONTROL_ASSISTANT_CONTEXT, 'utf8'))
  for (let attempt""", 1)
        assistant.write_text(source.replace(marker, replacement, 1))
    elif replacement not in source:
        raise RuntimeError("Версия шаблона несовместима с настройкой ассистента")

    dockerfile = (template / "Dockerfile").read_text()
    install = "RUN npm ci --no-audit --no-fund"
    compile_app = "RUN npm run build"
    if install not in dockerfile or compile_app not in dockerfile:
        raise RuntimeError("В Dockerfile шаблона изменились команды сборки")
    # Prisma needs OpenSSL in the slim Node image to select its correct schema engine.
    dockerfile = dockerfile.replace(
        install,
        "RUN apt-get update --error-on=any && "
        "apt-get install -y --no-install-recommends openssl ca-certificates && "
        "rm -rf /var/lib/apt/lists/*\n" + install,
        1,
    )
    build = {"context": "./template", "dockerfile": "Dockerfile.control"}
    build_secrets = {}
    proxy_ca = os.getenv("CODEX_PROXY_CERT")
    if proxy_ca and Path(proxy_ca).is_file():
        trusted_run = (
            "RUN --mount=type=secret,id=proxy_ca,required=true "
            "NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca NODE_USE_ENV_PROXY=1 "
        )
        dockerfile = dockerfile.replace(install, trusted_run + install[4:], 1)
        dockerfile = dockerfile.replace(compile_app, trusted_run + compile_app[4:], 1)
        build["secrets"] = ["proxy_ca"]
        build_secrets["proxy_ca"] = {"file": str(Path(proxy_ca).resolve())}
    (template / "Dockerfile.control").write_text(dockerfile)

    env = cwd / "runtime.env"
    if not env.exists():
        password = secrets.token_hex(24)
        values = {
            "POSTGRES_PASSWORD": password,
            "DATABASE_URL": f"postgresql://studio:{password}@db:5432/studio",
            "RATE_SECRET": secrets.token_hex(32),
            "APP_ORIGIN": origin(instance),
            "CONTROL_ASSISTANT_CONTEXT": "/control/context.json",
        }
        for key in ("LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL"):
            if key in os.environ:
                value = os.environ[key].replace("\\", "\\\\").replace("'", "\\'")
                values[key] = f"'{value}'"
        descriptor = os.open(env, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "w") as stream:
            stream.write("".join(f"{key}={value}\n" for key, value in values.items()))
    assistant_config(instance)
    slug = instance["slug"]
    (cwd / "Caddyfile").write_text(f""":8080 {{
    log {{
        output stdout
        format filter {{
            wrap json
            fields {{
                request>headers delete
                request>remote_ip delete
                request>client_ip delete
                request>uri replace "/studio/{slug}"
                resp_headers delete
            }}
        }}
    }}
    @other not path /studio/{slug}
    log_skip @other
    reverse_proxy app:3000
}}
""")
    (cwd / "stack.json").write_text(json.dumps({
        "services": {
            "db": {
                "image": "postgres:16.11-alpine",
                "environment": {"POSTGRES_DB": "studio", "POSTGRES_USER": "studio",
                                "POSTGRES_PASSWORD": "${POSTGRES_PASSWORD:?missing}"},
                "volumes": ["studio-data:/var/lib/postgresql/data"],
                "healthcheck": {"test": ["CMD", "pg_isready", "-U", "studio"],
                                "interval": "3s", "timeout": "3s", "retries": 20},
                "restart": "unless-stopped",
            },
            "migrate": {
                "build": {**build, "target": "migrate"},
                "env_file": "runtime.env", "depends_on": {"db": {"condition": "service_healthy"}},
            },
            "app": {
                "build": {**build, "target": "runner"},
                "env_file": "runtime.env",
                "volumes": ["./assistant:/control:ro"],
                "depends_on": {"migrate": {"condition": "service_completed_successfully"}},
                "restart": "unless-stopped",
            },
            "proxy": {
                "image": "caddy:2.10.2-alpine",
                "ports": [f"127.0.0.1:{BASE_PORT + instance['id']}:8080"],
                "volumes": ["./Caddyfile:/etc/caddy/Caddyfile:ro"],
                "depends_on": {"app": {"condition": "service_healthy"}},
                "logging": {"driver": "json-file", "options": {"max-size": "20m", "max-file": "5"}},
                "restart": "unless-stopped",
            },
        },
        "volumes": {"studio-data": {}},
        "secrets": build_secrets,
    }))


def sql(instance, statement):
    return compose(instance, "exec", "-T", "db", "psql", "-v", "ON_ERROR_STOP=1",
                   "-U", "studio", "-d", "studio", "-Atc", statement, timeout=10).strip()


def launch(instance, password):
    prepare(instance)
    compose(instance, "up", "-d", "--build", "--wait", "--wait-timeout", "180", timeout=1800)
    if sql(instance, 'SELECT count(*) FROM "Owner"') == "0":
        if not password:
            raise RuntimeError("Для создания кабинета нужен начальный пароль")
        compose(instance, "run", "--rm", "-T", "--no-deps", "migrate", "npm", "run",
                "owner:provision", "--", f"--email={instance['email']}", f"--slug={instance['slug']}",
                f"--name={instance['name']}", password=password, timeout=90)


def observe(instance):
    from urllib.request import urlopen

    with urlopen(f"http://127.0.0.1:{BASE_PORT + instance['id']}/api/health", timeout=3) as response:
        if not json.load(response)["ok"]:
            raise RuntimeError("Шаблон не прошёл проверку здоровья")
    rows = json.loads(sql(instance, """
        SELECT json_build_object(
            'bookings', (SELECT count(*) FROM "Booking"
                         WHERE status IN ('PENDING','CONFIRMED','DONE')
                           AND "createdAt" >= (now() AT TIME ZONE 'UTC') - interval '24 hours'),
            'period_end', (SELECT to_char("currentPeriodEnd", 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                           FROM "Subscription" LIMIT 1))
    """))
    logs = compose(instance, "logs", "--since", "24h", "--no-log-prefix", "--no-color", "proxy", timeout=15)
    rows["visits"] = sum(
        1 for line in logs.splitlines() if line.startswith("{")
        and (entry := json.loads(line)).get("logger", "").startswith("http.log.access")
        and entry.get("request", {}).get("method") == "GET" and entry.get("status") == 200
    )
    return rows
