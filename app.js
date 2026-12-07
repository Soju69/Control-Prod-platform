"use strict";

const paths = {
  reset: '<path d="M4 11a8 8 0 1 1 2 6M4 5v6h6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5M12 12v9"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m5 9v-2a5 5 0 0 0-3-4.5"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-14 5h4"/>',
  chart: '<path d="M4 4v16h16M8 16v-3m5 3V9m5 7V6"/>',
  settings: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  heart: '<path d="M3 12h4l3-6 4 12 3-6h4"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4m8-4v4"/>',
  database: '<ellipse cx="12" cy="5.5" rx="7" ry="3"/><path d="M5 5.5v13c0 1.7 3 3 7 3s7-1.3 7-3v-13M5 12c0 1.7 3 3 7 3s7-1.3 7-3"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  file: '<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6"/>',
  arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
document.querySelectorAll("[data-icon]").forEach(node => { node.innerHTML = icon(node.dataset.icon); });

const $ = id => document.getElementById(id);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const fmt = value => value == null ? "—" : new Intl.NumberFormat("ru-RU").format(value);
const date = value => value ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "Europe/Moscow" }).format(new Date(value)) : "—";
const status = { running: "Работает", deploying: "Развёртывается", stopping: "Останавливается", stopped: "Остановлен", failed: "Ошибка", degraded: "Нет ответа" };
const pages = {
  instances: ["Инстансы", "Развёртывание и мониторинг клиентских сервисов."],
  clients: ["Клиенты", "Профили владельцев и ссылки на клиентские кабинеты."],
  subscriptions: ["Подписки", "Сроки подписок по данным клиентских инстансов."],
  metrics: ["Метрики", "Посещения страниц студий и записи за последние 24 часа."],
};
const demo = /\.github\.io$/.test(location.hostname) || new URLSearchParams(location.search).has("demo");
const storageKey = "control-prod-demo-v1";
const demoSamples = [
  ["detail-lab", "Detail Lab", "running", 486, 23, 24],
  ["forma-auto", "Forma Auto", "running", 218, 11, 12],
  ["nord-studio", "Nord Studio", "running", 142, 8, 3],
  ["atelier-one", "Atelier One", "stopped", null, null, null],
].map(([slug, name, state, visits, bookings, days]) => ({
  slug, name, status: state, visits, bookings,
  email: "owner@" + slug + ".example", period_end: days ? new Date(Date.now() + days * 86400000).toISOString() : null,
  checked_at: visits == null ? null : new Date().toISOString(), prompt: "", knowledge: "",
}));
let rows = demo ? JSON.parse(localStorage.getItem(storageKey) || "null") || demoSamples : [];
let selected = rows[0]?.slug;
let token = demo ? "" : sessionStorage.getItem("control-prod-token") || "";
let online = false;
let dialogAction;

function badge(state) {
  return '<span class="badge ' + escape(state) + '" title="' + escape(status[state]) + '">' + escape(status[state]) + "</span>";
}

function link(url, label) {
  if (!url) return "—";
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) return "—";
    return '<a href="' + escape(parsed.href) + '" target="_blank" rel="noopener noreferrer">' + escape(label) + " ↗</a>";
  } catch {
    return "—";
  }
}

function total(key) {
  const values = rows.map(row => row[key]).filter(value => value != null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

const defaultPositions = {
  app: [.43, .23], db: [.13, .57], prompt: [.53, .53], rag: [.80, .76],
};
const componentLabels = {app: "Приложение", db: "База данных", prompt: "Системный промпт", rag: "RAG-файл"};
let layouts = JSON.parse(localStorage.getItem("control-prod-layouts") || "{}");
let drag;
let suppressClick = false;
let renderedInstance;
const rowSelected = () => rows.find(row => row.slug === selected);

function details(row) {
  if (!row) return '<div class="empty canvas-empty">Выберите копию или создайте инстанс.</div>';
  const component = (key, type, subtitle) => `<button class="node ${type}" data-component="${type}" aria-label="${componentLabels[type]}">
    <span class="node-top">${icon(key)}<i class="node-light" aria-hidden="true"></i></span>
    <span class="label">${componentLabels[type]}</span><small>${subtitle}</small>
    <i class="port in" aria-hidden="true"></i><i class="port out" aria-hidden="true"></i></button>`;
  return `<header class="canvas-header"><div class="detail-heading"><h1>${escape(row.name)}</h1>${badge(row.status)}</div>
    <small>${escape(row.slug)} / Шаблон -TO</small>
    ${row.error ? '<p class="notice">' + escape(row.error) + "</p>" : ""}</header>
    <div class="graph" aria-label="Компоненты инстанса">
      <svg class="graph-lines" aria-hidden="true"><defs><linearGradient id="wire" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop stop-color="#71fa84"/><stop offset=".48" stop-color="#24402a"/><stop offset="1" stop-color="#8cf297"/>
      </linearGradient></defs>
      <path data-wire="db"/><path data-wire="prompt"/><path data-wire="rag"/></svg>
      ${component("box", "app", "Next.js · Docker")}
      ${component("database", "db", escape(row.db_label || "PostgreSQL"))}
      ${component("terminal", "prompt", row.prompt ? "Настроен" : "По умолчанию")}
      ${component("file", "rag", row.knowledge ? "Загружен" : "Не загружен")}
    </div>
    <footer class="canvas-footer">
      <span class="canvas-links">${row.public_url ? link(row.public_url, "Студия") : ""} ${row.login_url ? link(row.login_url, "Кабинет") : ""}</span>
      <button data-reset class="secondary" aria-label="Сбросить расположение плиток">${icon("reset")}<span>Сбросить расположение</span></button>
    </footer>`;
}

function redrawWires(graph) {
  const app = graph.querySelector(".node.app");
  const x = app.offsetLeft + app.offsetWidth / 2;
  const y = app.offsetTop + app.offsetHeight;
  for (const type of ["db", "prompt", "rag"]) {
    const node = graph.querySelector(".node." + type);
    const endX = node.offsetLeft + node.offsetWidth / 2;
    const endY = node.offsetTop;
    const bend = Math.max(34, Math.abs(endY - y) * .46);
    graph.querySelector('[data-wire="' + type + '"]').setAttribute("d",
      `M ${x} ${y} C ${x} ${y + bend}, ${endX} ${endY - bend}, ${endX} ${endY}`);
  }
}

function positionNodes() {
  const graph = $("details").querySelector(".graph");
  if (!graph || graph.clientWidth === 0) return;
  const compact = graph.clientWidth < 570;
  const mobile = {app: [.48, .10], db: [.06, .48], prompt: [.94, .48], rag: [.48, .88]};
  for (const node of graph.querySelectorAll(".node")) {
    const type = node.dataset.component;
    const [x, y] = layouts[selected]?.[type] || (compact ? mobile : defaultPositions)[type];
    node.style.left = (x * Math.max(0, graph.clientWidth - node.offsetWidth)) + "px";
    node.style.top = (y * Math.max(0, graph.clientHeight - node.offsetHeight)) + "px";
  }
  redrawWires(graph);
}

function moveNode(node, x, y) {
  const graph = node.closest(".graph");
  const maxX = Math.max(1, graph.clientWidth - node.offsetWidth);
  const maxY = Math.max(1, graph.clientHeight - node.offsetHeight);
  const clamp = value => Math.min(1, Math.max(0, value));
  layouts[selected] = {...layouts[selected], [node.dataset.component]: [clamp(x / maxX), clamp(y / maxY)]};
  positionNodes();
}

function saveLayout() {
  localStorage.setItem("control-prod-layouts", JSON.stringify(layouts));
}

new ResizeObserver(positionNodes).observe($("details"));
$("details").addEventListener("pointerdown", event => {
  const node = event.target.closest(".node");
  if (!node || event.button !== 0 || !event.isPrimary) return;
  suppressClick = false;
  drag = {node, pointer: event.pointerId, x: event.clientX, y: event.clientY,
    left: node.offsetLeft, top: node.offsetTop, moved: false};
});
$("details").addEventListener("pointermove", event => {
  if (drag?.pointer !== event.pointerId) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  if (!drag.moved) {
    drag.node.setPointerCapture(event.pointerId);
    drag.node.classList.add("dragging");
    drag.moved = true;
  }
  moveNode(drag.node, drag.left + dx, drag.top + dy);
});
function endDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  if (drag.moved) {
    drag.node.classList.remove("dragging");
    suppressClick = true;
    saveLayout();
  }
  drag = null;
}
window.addEventListener("pointerup", endDrag);
window.addEventListener("pointercancel", endDrag);
$("details").addEventListener("keydown", event => {
  const arrow = {ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0]}[event.key];
  const node = event.target.closest(".node");
  if (!node || !arrow) return;
  event.preventDefault();
  moveNode(node, node.offsetLeft + arrow[0] * 12, node.offsetTop + arrow[1] * 12);
  saveLayout();
});

function render() {
  const key = location.hash.slice(1);
  const page = Object.hasOwn(pages, key) ? key : "instances";
  const [title, description] = pages[page];
  $("page-title").textContent = title;
  $("breadcrumb").textContent = title;
  $("page-description").textContent = description;
  document.title = title + " · Control Prod";
  document.querySelectorAll("nav a").forEach(node => {
    node.classList.toggle("active", node.dataset.page === page);
    if (node.dataset.page === page) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
  const active = rows.filter(row => row.status === "running").length;
  $("mode").textContent = demo ? "Демо" : online ? "Подключено" : "Требуется подключение";
  $("mode").classList.toggle("online", !demo && online);
  $("create").disabled = !demo && !online;
  $("copy-control").hidden = page !== "instances";
  $("overview").hidden = page === "instances";
  $("instance-layout").hidden = page !== "instances";
  if (page === "instances") {
    if (!rowSelected()) selected = rows[0]?.slug;
    const options = rows.map(row => `<option value="${escape(row.slug)}">${escape(row.name)}</option>`).join("");
    if ($("copy").dataset.options !== options) {
      $("copy").innerHTML = options || "<option>Нет копий</option>";
      $("copy").dataset.options = options;
    }
    $("copy").disabled = !rows.length;
    if (selected) $("copy").value = selected;
    const markup = details(rowSelected());
    if (!drag && markup !== renderedInstance) {
      $("details").innerHTML = markup;
      renderedInstance = markup;
    }
    positionNodes();
    return;
  }
  $("stats").innerHTML = [
    ["box", "Всего инстансов", rows.length, "Клиентские сервисы"],
    ["heart", "Работают", active, "Проверка доступности"],
    ["eye", "Посещения", total("visits"), "За последние 24 часа"],
    ["calendar", "Записи", total("bookings"), "За последние 24 часа"],
  ].map(([glyph, label, value, note]) => `<article class="stat"><div class="stat-top">${label}<span class="stat-icon">${icon(glyph)}</span></div><strong>${fmt(value)}</strong><small>${note}</small></article>`).join("");
  {
    const headers = { clients: ["Инстанс", "Владелец", "Кабинет"], subscriptions: ["Инстанс", "Подписка до", "Состояние"], metrics: ["Инстанс", "Посещения", "Записи"] };
    $("table-panel").innerHTML = rows.length ? '<table><thead><tr>' + headers[page].map(label => '<th scope="col">' + label + "</th>").join("") +
      '</tr></thead><tbody>' + rows.map(row => {
        let values = [escape(row.email), link(row.login_url, "Вход")];
        if (page === "metrics") values = [fmt(row.visits), fmt(row.bookings)];
        if (page === "subscriptions") {
          const left = Date.parse(row.period_end) - Date.now();
          values = [date(row.period_end), !row.period_end ? "Нет данных" : left <= 0 ? "Истекла" : left < 7 * 86400000 ? "Скоро истекает" : "Активна"];
        }
        return '<tr><th scope="row">' + escape(row.name) + "</th>" + values.map(value => "<td>" + value + "</td>").join("") + "</tr>";
      }).join("") + "</tbody></table>" : '<p class="empty">Пока нет инстансов.</p>';
  }
}

async function api(path, method = "GET", data, type = "json") {
  const response = await fetch("./api/instances" + path, {
    method, headers: { Authorization: "Bearer " + token, ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({}));
    throw new Error(typeof detail === "string" ? detail : "Проверьте введённые данные");
  }
  return type === "blob" ? response.blob() : response.json();
}

function notice(message = "") {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}

async function refresh() {
  if (demo || !token) return;
  try {
    rows = await api("");
    online = true;
    notice();
  } catch (error) {
    online = false;
    notice(error.message);
    rows = [];
  }
  render();
}

function saveDemo(row) {
  rows = [row, ...rows.filter(item => item.slug !== row.slug)];
  localStorage.setItem(storageKey, JSON.stringify(rows));
  return row;
}

function openDialog(title, fields, label, action) {
  $("dialog-title").textContent = title;
  $("fields").innerHTML = fields;
  $("submit").textContent = label;
  $("dialog-error").textContent = "";
  dialogAction = action;
  $("dialog").showModal();
}

$("create").onclick = () => openDialog("Создать инстанс", `
  <label>Имя студии<input name="name" required minlength="2" maxlength="90" placeholder="Например, Detail Lab"></label>
  <label>Адрес студии<input name="slug" required pattern="[a-z0-9][a-z0-9\\-]{1,39}[a-z0-9]" placeholder="detail-lab"></label>
  <label>Email владельца<input name="email" type="email" required placeholder="owner@example.com"></label>
  <label>Начальный пароль<input name="password" type="password" required minlength="10" maxlength="128" autocomplete="new-password"></label>
  <p class="help">Сохраните начальный пароль до запуска и передайте его владельцу вместе со ссылкой на вход.</p>`,
  "Создать", async data => {
    if (demo && rows.some(row => row.slug === data.slug)) throw new Error("Этот адрес уже занят");
    const { password, ...profile } = data;
    const row = demo ? saveDemo({ ...profile, status: "running", prompt: "", knowledge: "", visits: 0, bookings: 0,
      period_end: new Date(Date.now() + 14 * 86400000).toISOString() }) : await api("", "POST", data);
    selected = row.slug;
    location.hash = "instances";
    await refresh();
  });

$("connection").onclick = () => {
  if (demo) {
    notice("Демо использует данные этого браузера. GitHub Pages открывает статическую версию панели.");
    return;
  }
  openDialog("Подключение к панели", '<label>Токен администратора<input type="password" name="token" autocomplete="off" required></label>',
    "Подключиться", async data => {
      token = data.token;
      rows = await api("");
      online = true;
      sessionStorage.setItem("control-prod-token", token);
      notice();
    });
};

function componentTools(row, component) {
  const database = component === "db";
  const busy = ["deploying", "stopping"].includes(row.status);
  const running = ["running", "degraded"].includes(row.status);
  const action = running ? "stop" : "start";
  const actionButtons = database
    ? '<button type="button" class="secondary" data-db="check">Проверить подключение</button>' +
      '<button type="button" class="secondary" data-db="backup">Скачать резервную копию</button>'
    : '<button type="button" class="secondary" data-operation="' + action + '" ' + (busy ? "disabled" : "") + '>' +
      (running ? "Остановить" : "Запустить") + '</button>' +
      (running ? '<button type="button" class="secondary" data-operation="restart">Перезапустить</button>' : "");
  openDialog(componentLabels[component], `
    <div class="tool-meta">${icon(database ? "database" : "box")}<div><b>${database ? "PostgreSQL" : "Next.js · Docker"}</b>
    <small>${escape(row.slug)}</small></div>${database ? "" : badge(row.status)}</div>
    <label>${database ? "Подпись базы на холсте" : "Название инстанса в панели"}
      <input name="${database ? "db_label" : "name"}" required minlength="${database ? 1 : 2}"
        maxlength="${database ? 60 : 90}" value="${escape(database ? row.db_label || "PostgreSQL" : row.name)}"></label>
    ${!database && row.status === "failed" ? '<label>Начальный пароль для повторного запуска<input type="password" id="retry-password" minlength="10" maxlength="128" autocomplete="new-password"></label>' : ""}
    <div class="tool-actions">${actionButtons}</div>
    <p id="tool-result" class="help" role="status"></p>`, "Сохранить", async data => {
    const key = database ? "db_label" : "name";
    const value = data[key].trim();
    if (value.length < (database ? 1 : 2)) throw new Error("Заполните название");
    if (demo) saveDemo({...row, [key]: value});
    else await api("/" + row.slug + "/settings", "PATCH", {[key]: value});
    await refresh();
  });
  $("dialog").classList.add("inspector");
  $("fields").querySelectorAll("[data-operation], [data-db]").forEach(button => {
    button.onclick = async () => {
      button.disabled = true;
      $("dialog-error").textContent = "";
      try {
        if (button.dataset.operation) {
          const operation = button.dataset.operation;
          const password = $("retry-password")?.value;
          if (demo) saveDemo({...row, status: operation === "stop" ? "stopped" : "running"});
          else await api("/" + row.slug + "/actions", "POST", {action: operation, ...(password ? {password} : {})});
          $("dialog").close();
          await refresh();
          render();
        } else if (button.dataset.db === "check") {
          const result = demo ? {size_bytes: 5767168} : await api("/" + row.slug + "/database");
          $("tool-result").textContent = (demo ? "Демо · " : "") + "Подключение работает · " +
            new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 1}).format(result.size_bytes / 1048576) + " МБ";
        } else if (demo) {
          $("tool-result").textContent = "Резервная копия доступна в подключённом инстансе.";
        } else {
          const backup = await api("/" + row.slug + "/database/backup", "GET", undefined, "blob");
          const url = URL.createObjectURL(backup);
          const anchor = Object.assign(document.createElement("a"), {href: url, download: row.slug + ".dump"});
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          $("tool-result").textContent = "Резервная копия скачана.";
        }
      } catch (error) {
        $("dialog-error").textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
  });
}

$("copy").onchange = event => {
  selected = event.target.value;
  render();
};

$("details").onclick = event => {
  if (event.target.closest("[data-reset]")) {
    delete layouts[selected];
    saveLayout();
    positionNodes();
    return;
  }
  const button = event.target.closest("[data-component]");
  const row = rowSelected();
  if (!button || !row) return;
  if (suppressClick && event.detail !== 0) {
    suppressClick = false;
    return;
  }
  const component = button.dataset.component;
  if (component === "app" || component === "db") {
    componentTools(row, component);
    return;
  }
  const editingPrompt = component === "prompt";
  const key = editingPrompt ? "prompt" : "knowledge";
  openDialog(editingPrompt ? "Системный промпт" : "RAG-файл", `
    <label>${editingPrompt ? "Инструкции" : "Текст базы знаний"}<textarea name="${key}" maxlength="${editingPrompt ? 8000 : 24000}">${escape(row[key])}</textarea></label>
    ${editingPrompt ? "" : '<label>Загрузить файл<input id="knowledge-file" type="file" accept=".txt,.md,text/plain,text/markdown"></label>'}
    <p class="help">Настройка передаётся модели при включённом LLM у шаблона.</p>`, "Сохранить", async data => {
    const configuration = { prompt: row.prompt, knowledge: row.knowledge, ...data };
    if (demo) saveDemo({ ...row, ...configuration });
    else await api("/" + row.slug + "/assistant", "PUT", configuration);
    await refresh();
  });
  $("dialog").classList.add("inspector");
  if (!editingPrompt) $("knowledge-file").onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 96000) { $("dialog-error").textContent = "Файл слишком большой"; return; }
    const value = await file.text();
    if (value.length > 24000) { $("dialog-error").textContent = "Максимум 24 000 символов"; return; }
    $("dialog-form").elements.knowledge.value = value;
    $("dialog-error").textContent = "";
  };
};

$("dialog-form").onsubmit = async event => {
  event.preventDefault();
  $("submit").disabled = true;
  try {
    await dialogAction(Object.fromEntries(new FormData(event.currentTarget).entries()));
    $("dialog").close();
    render();
  } catch (error) {
    $("dialog-error").textContent = error.message;
  } finally {
    $("submit").disabled = false;
  }
};
$("close").onclick = $("cancel").onclick = () => $("dialog").close();
$("dialog").addEventListener("close", () => $("dialog").classList.remove("inspector"));
window.addEventListener("hashchange", render);
render();
refresh();
if (!demo) setInterval(refresh, 7000);
