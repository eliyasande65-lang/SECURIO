async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

async function me() {
  try { return (await api("/api/me")).user; } catch { return null; }
}

async function renderNav() {
  const nav = document.querySelector("[data-nav]");
  if (!nav) return;
  const user = await me();
  const path = location.pathname;
  nav.innerHTML = `
    <a class="brand" href="/"><span class="brand-mark">S</span><span>SEKURIO</span></a>
    <div class="nav-links">
      <a class="${path === "/marketplace.html" ? "active" : ""} hide-mobile" href="/marketplace.html">Marketplace</a>
      ${user ? `<a class="${path === "/dashboard.html" ? "active" : ""} hide-mobile" href="/dashboard.html">Dashboard</a>
        <a class="btn secondary" href="/uploadwork.html">Upload</a>
        <button class="btn secondary" data-logout>Log out</button>` :
        `<a class="hide-small" href="/login.html">Log in</a><a class="btn" href="/register.html">Join SEKURIO</a>`}
    </div>`;
  nav.querySelector("[data-logout]")?.addEventListener("click", async () => {
    await api("/api/logout", { method: "POST" });
    location.href = "/";
  });
}

function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = value;
  return div.innerHTML;
}

function resourceCard(resource) {
  return `<article class="card">
    <span class="tag">${escapeHtml(resource.category)}</span>
    <h3><a href="/posts/post.html?id=${encodeURIComponent(resource.id)}">${escapeHtml(resource.title)}</a></h3>
    <p>${escapeHtml(resource.description)}</p>
    <div class="card-meta">
      <span>by ${escapeHtml(resource.uploader?.username || "anonymous")}</span>
      <span class="price ${resource.price ? "" : "free"}">${resource.price ? `KES ${resource.price}` : "FREE"}</span>
    </div>
  </article>`;
}

async function initMarketplace() {
  const grid = document.querySelector("[data-resource-grid]");
  if (!grid) return;
  async function load() {
    const q = document.querySelector("[name=q]")?.value || "";
    const category = document.querySelector("[name=category]")?.value || "all";
    try {
      const data = await api(`/api/resources?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`);
      grid.innerHTML = data.resources.length ? data.resources.map(resourceCard).join("") :
        `<div class="empty" style="grid-column:1/-1">No resources found. Try another search.</div>`;
    } catch (error) { grid.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
  }
  document.querySelector("[data-search]")?.addEventListener("submit", event => { event.preventDefault(); load(); });
  document.querySelector("[name=category]")?.addEventListener("change", load);
  load();
}

function getRedirectTarget() {
  const params = new URLSearchParams(location.search);
  return params.get("next") || "/dashboard.html";
}

async function initAuth() {
  const register = document.querySelector("[data-register]");
  const login = document.querySelector("[data-login]");
  if (register) register.addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(register);
    const notice = register.querySelector("[data-notice]");
    try {
      await api("/api/register", { method:"POST", body:JSON.stringify(Object.fromEntries(form)) });
      location.href = "/dashboard.html";
    } catch (error) { notice.textContent = error.message; notice.className = "notice error"; }
  });
  if (login) login.addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(login);
    const notice = login.querySelector("[data-notice]");
    try {
      await api("/api/login", { method:"POST", body:JSON.stringify(Object.fromEntries(form)) });
      location.href = getRedirectTarget();
    } catch (error) { notice.textContent = error.message; notice.className = "notice error"; }
  });
}

async function initUpload() {
  const form = document.querySelector("[data-upload]");
  if (!form) return;
  const user = await me();
  if (!user) { location.href = "/login.html?next=/uploadwork.html"; return; }
  const remaining = Math.max(0, 5 - user.freeUploads);
  const banner = document.querySelector("[data-upload-status]");
  banner.innerHTML = remaining ?
    `<div class="notice info"><strong>Contributor onboarding:</strong> Upload ${remaining} free code or text resource${remaining === 1 ? "" : "s"} to unlock paid listings.</div>` :
    `<div class="notice"><strong>Contributor unlocked:</strong> You can publish free or paid resources.</div>`;
  form.querySelector("[name=price]").disabled = remaining > 0;
  form.querySelector("[name=price]").value = "0";
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const notice = form.querySelector("[data-notice]");
    try {
      await api("/api/resources", { method:"POST", body:JSON.stringify(Object.fromEntries(new FormData(form))) });
      location.href = "/dashboard.html";
    } catch (error) { notice.textContent = error.message; notice.className = "notice error"; }
  });
}

async function initDashboard() {
  const root = document.querySelector("[data-dashboard]");
  if (!root) return;
  const user = await me();
  if (!user) { location.href = "/login.html?next=/dashboard.html"; return; }
  const data = await api("/api/dashboard");
  const remaining = Math.max(0, 5 - user.freeUploads);
  root.innerHTML = `
    <div class="section-head"><div><span class="eyebrow">Contributor workspace</span><h2>Welcome, ${escapeHtml(user.name)}</h2></div>
      <a class="btn" href="/uploadwork.html">Upload resource</a></div>
    <div class="form-grid" style="margin-bottom:24px">
      <div class="card"><span class="tag">Onboarding</span><h3>${remaining ? `${remaining} free upload${remaining === 1 ? "" : "s"} remaining` : "Paid listings unlocked"}</h3>
        <div class="progress"><span style="width:${Math.min(100,user.freeUploads/5*100)}%"></span></div>
        <p>${user.freeUploads} of 5 required free resources published</p></div>
      <div class="card"><span class="tag">Account</span><h3>@${escapeHtml(user.username)}</h3><p>${escapeHtml(user.bio || "Add a short profile bio.")}</p></div>
    </div>
    <h3>Your resources</h3>
    ${data.resources.length ? `<table class="table"><thead><tr><th>Title</th><th>Type</th><th>Price</th><th>Downloads</th></tr></thead><tbody>${data.resources.map(r => `<tr><td><a href="/posts/post.html?id=${r.id}">${escapeHtml(r.title)}</a></td><td>${escapeHtml(r.category)}</td><td>${r.price ? `KES ${r.price}` : "Free"}</td><td>${r.downloads}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">You have not published any resources yet.</div>`}`;

  const profile = document.querySelector("[data-profile]");
  if (profile) {
    profile.elements.name.value = user.name;
    profile.elements.bio.value = user.bio || "";
    profile.elements.mpesaPhone.value = user.mpesaPhone || "";
    profile.addEventListener("submit", async event => {
      event.preventDefault();
      try {
        await api("/api/profile", { method:"PUT", body:JSON.stringify(Object.fromEntries(new FormData(profile))) });
        location.reload();
      } catch (error) { alert(error.message); }
    });
  }
}

async function initPost() {
  const root = document.querySelector("[data-post]");
  if (!root) return;
  const id = new URLSearchParams(location.search).get("id");
  if (!id) { root.innerHTML = `<div class="empty">Resource not specified.</div>`; return; }
  try {
    const { resource } = await api(`/api/resources/${encodeURIComponent(id)}`);
    root.innerHTML = `
      <div class="post-layout">
        <article class="post-main"><span class="tag">${escapeHtml(resource.category)}</span>
          <h1>${escapeHtml(resource.title)}</h1><p>${escapeHtml(resource.description)}</p>
          <h3>Resource content</h3><pre id="resource-content">Hidden until access is confirmed.</pre></article>
        <aside class="side-panel"><p>Shared by <strong>@${escapeHtml(resource.uploader?.username || "anonymous")}</strong></p>
          <div class="price ${resource.price ? "" : "free"}">${resource.price ? `KES ${resource.price}` : "FREE RESOURCE"}</div>
          <button class="btn" style="width:100%;margin-top:16px" data-access>${resource.price ? "Buy with M-Pesa" : "Access for free"}</button>
          <p style="color:var(--muted);font-size12px">Use resources only in authorized labs and security assessments.</p></aside>
      </div>`;
    document.querySelector("[data-access]").addEventListener("click", async () => {
      const user = await me();
      if (!user) { location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
      try {
        const data = await api("/api/purchase", { method:"POST", body:JSON.stringify({resourceId:id}) });
        if (data.free) document.querySelector("#resource-content").textContent = data.content;
        else alert(`${data.instruction}\n\nRecord created. The seller will verify payment.`);
      } catch (error) { alert(error.message); }
    });
  } catch (error) { root.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

document.addEventListener("DOMContentLoaded", () => {
  renderNav();
  initMarketplace();
  initAuth();
  initUpload();
  initDashboard();
  initPost();
});
