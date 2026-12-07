"use strict";

const paths = {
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

function details(row) {
  if (!row) return '<div class="empty">Выберите инстанс или создайте новый.</div>';
  const enabled = !["deploying", "stopping"].includes(row.status);
  const isOn = ["running", "degraded"].includes(row.status);
  const component = (key, cls, label, subtitle) => '<button class="node ' + cls + '" data-component="' + cls + '">' + icon(key) +
    '<span class="label">' + label + '</span><small>' + subtitle + '</small></button>';
  return `<div class="detail-head"><div><div class="detail-heading"><h2>${escape(row.name)}</h2>${badge(row.status)}</div>
    <small>${escape(row.slug)} · Шаблон -TO</small></div>
    <div class="detail-actions">${isOn ? '<button data-action="restart" class="secondary">Перезапуск</button>' : ''}
    <button data-action="${isOn ? "stop" : "start"}" class="secondary" ${enabled ? "" : "disabled"}>${isOn ? "Остановить" : "Запустить"}</button></div></div>
    ${row.error ? '<p class="notice">' + escape(row.error) + "</p>" : ""}
    <div class="canvas"><div class="canvas-header"><span>Компоненты инстанса</span></div>
    <div class="graph">
      <svg class="graph-lines" viewBox="0 0 300 196" preserveAspectRatio="none" aria-hidden="true">
        <path d="M150 76v44m0-31c0 24-100 5-100 32m100-32c0 24 100 5 100 32" fill="none" stroke="currentColor" stroke-width="1.4"/>
        <circle cx="150" cy="91" r="3" fill="#9befad"/>
      </svg>
      ${component("box", "app", "Приложение", "Next.js · Docker")}
      ${component("database", "db", "База данных", "PostgreSQL")}
      ${component("terminal", "prompt", "Системный промпт", row.prompt ? "Настроен" : "По умолчанию")}
      ${component("file", "rag", "RAG-файл", row.knowledge ? "Загружен" : "Не загружен")}
    </div></div>
    <div class="detail-foot"><div><small>Владелец</small>${escape(row.email)}</div><div><small>Подписка до</small>${date(row.period_end)}</div>
      <div><small>Ссылки</small>${link(row.public_url, "Студия")} &nbsp; ${link(row.login_url, "Вход")}</div></div>`;
}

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
  $("stats").innerHTML = [
    ["box", "Всего инстансов", rows.length, "Клиентские сервисы"],
    ["heart", "Работают", active, "Проверка доступности"],
    ["eye", "Посещения", total("visits"), "За последние 24 часа"],
    ["calendar", "Записи", total("bookings"), "За последние 24 часа"],
  ].map(([glyph, label, value, note]) => `<article class="stat"><div class="stat-top">${label}<span class="stat-icon">${icon(glyph)}</span></div><strong>${fmt(value)}</strong><small>${note}</small></article>`).join("");
  $("instance-layout").hidden = page !== "instances";
  $("table-panel").hidden = page === "instances";
  if (page !== "instances") {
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
    return;
  }
  $("count").textContent = rows.length;
  const filter = $("search").value.trim().toLowerCase();
  const shown = rows.filter(row => (row.name + " " + row.slug).toLowerCase().includes(filter));
  if (!shown.some(row => row.slug === selected)) selected = shown[0]?.slug;
  $("fleet-list").innerHTML = shown.map(row => `<button class="fleet-row ${row.slug === selected ? "selected" : ""}" data-slug="${escape(row.slug)}" aria-pressed="${row.slug === selected}">
    <span class="instance-mark">${icon("box")}</span><span><b>${escape(row.name)}</b><small>${escape(row.slug)}</small></span>${badge(row.status)}</button>`).join("") ||
    '<p class="empty">' + (filter ? "Ничего не найдено." : "Список пока пуст.") + "</p>";
  $("details").innerHTML = details(shown.find(row => row.slug === selected));
}

async function api(path, method = "GET", data) {
  const response = await fetch("./api/instances" + path, {
    method, headers: { Authorization: "Bearer " + token, ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({}));
    throw new Error(typeof detail === "string" ? detail : "Проверьте введённые данные");
  }
  return response.json();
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
    $("search").value = "";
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

$("fleet-list").onclick = event => {
  const button = event.target.closest("[data-slug]");
  if (button) { selected = button.dataset.slug; render(); }
};

$("details").onclick = async event => {
  const row = rows.find(item => item.slug === selected);
  const button = event.target.closest("[data-action], [data-component]");
  if (!row || !button) return;
  const { action, component } = button.dataset;
  if (action) {
    const apply = async data => {
      if (demo) saveDemo({ ...row, status: action === "stop" ? "stopped" : "running" });
      else await api("/" + row.slug + "/actions", "POST", { action, ...data });
      await refresh();
      render();
    };
    if (action === "start" && row.status === "failed" && !demo) {
      openDialog("Повторить запуск", '<label>Начальный пароль<input type="password" minlength="10" maxlength="128" name="password" autocomplete="new-password"></label><p class="help">Введите пароль, если аккаунт владельца ещё не был создан.</p>',
        "Запустить", ({ password }) => apply(password ? { password } : {}));
    } else {
      button.disabled = true;
      try { await apply({}); } catch (error) { notice(error.message); render(); }
    }
    return;
  }
  if (component === "app" || component === "db") {
    notice(component === "app" ? "Приложение Next.js, собранное из шаблона -TO." : "У этого инстанса отдельная база PostgreSQL и отдельный том Docker.");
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
$("search").oninput = render;
window.addEventListener("hashchange", render);
render();
refresh();
if (!demo) setInterval(refresh, 7000);
