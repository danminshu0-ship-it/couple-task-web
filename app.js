"use strict";

(() => {
  if (!window.supabase || !window.APP_CONFIG) {
    alert("缺少 Supabase 配置。请检查 config.js。");
    return;
  }

  const supabase = window.supabase.createClient(
    window.APP_CONFIG.supabaseUrl,
    window.APP_CONFIG.supabaseAnonKey
  );

  const PROFILE_KEY = "couple_web_profile_v1";
  const CLIENT_ID_KEY = "couple_web_client_id_v1";

  const state = {
    roomCode: "",
    nickname: "",
    clientId: "",
    me: null,
    users: [],
    tasks: [],
    products: [],
    messages: [],
    ledger: [],
    orders: [],
    pollTimer: null,
    loading: false
  };

  const els = {
    connStatus: document.getElementById("connStatus"),
    joinPanel: document.getElementById("joinPanel"),
    dashboard: document.getElementById("dashboard"),
    roomCodeInput: document.getElementById("roomCodeInput"),
    nicknameInput: document.getElementById("nicknameInput"),
    joinBtn: document.getElementById("joinBtn"),
    leaveBtn: document.getElementById("leaveBtn"),
    helloText: document.getElementById("helloText"),
    roomText: document.getElementById("roomText"),
    pointsText: document.getElementById("pointsText"),
    statPublished: document.getElementById("statPublished"),
    statPending: document.getElementById("statPending"),
    statDone: document.getElementById("statDone"),
    statOrders: document.getElementById("statOrders"),
    taskForm: document.getElementById("taskForm"),
    taskTitleInput: document.getElementById("taskTitleInput"),
    taskPointsInput: document.getElementById("taskPointsInput"),
    taskDescInput: document.getElementById("taskDescInput"),
    refreshBtn: document.getElementById("refreshBtn"),
    tasksList: document.getElementById("tasksList"),
    seedBtn: document.getElementById("seedBtn"),
    productsList: document.getElementById("productsList"),
    messageForm: document.getElementById("messageForm"),
    messageInput: document.getElementById("messageInput"),
    messagesList: document.getElementById("messagesList"),
    ledgerList: document.getElementById("ledgerList"),
    toast: document.getElementById("toast")
  };

  init();

  function init() {
    bindEvents();
    state.clientId = getOrCreateClientId();

    const saved = readJSON(PROFILE_KEY);
    if (saved && saved.roomCode && saved.nickname) {
      els.roomCodeInput.value = saved.roomCode;
      els.nicknameInput.value = saved.nickname;
      void joinRoom(saved.roomCode, saved.nickname);
      return;
    }
    setStatus("请先加入房间", "pending");
  }

  function bindEvents() {
    els.joinBtn.addEventListener("click", () => {
      void joinRoom(
        String(els.roomCodeInput.value || "").trim(),
        String(els.nicknameInput.value || "").trim()
      );
    });

    els.leaveBtn.addEventListener("click", () => {
      leaveRoom();
    });

    els.refreshBtn.addEventListener("click", () => {
      void refreshAll(true);
    });

    els.taskForm.addEventListener("submit", (e) => {
      e.preventDefault();
      void createTask();
    });

    els.seedBtn.addEventListener("click", () => {
      void addDemoProducts();
    });

    els.messageForm.addEventListener("submit", (e) => {
      e.preventDefault();
      void sendMessage();
    });

    els.tasksList.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      if (!id) return;

      if (action === "submit") void submitTask(id);
      if (action === "approve") void reviewTask(id, true);
      if (action === "reject") void reviewTask(id, false);
    });

    els.productsList.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-product-id]");
      if (!btn) return;
      void exchangeProduct(btn.dataset.productId);
    });
  }

  async function joinRoom(roomCode, nickname) {
    if (!roomCode || !nickname) {
      toast("房间码和昵称都要填");
      return;
    }

    state.roomCode = roomCode.toLowerCase();
    state.nickname = nickname;

    setStatus("连接中...", "pending");

    const now = isoNow();
    const { error } = await supabase
      .from("couple_users")
      .upsert(
        {
          room_code: state.roomCode,
          client_id: state.clientId,
          nickname: state.nickname,
          updated_at: now
        },
        { onConflict: "room_code,client_id" }
      );

    if (error) {
      setStatus(`连接失败: ${error.message}`, "error");
      return;
    }

    saveJSON(PROFILE_KEY, {
      roomCode: state.roomCode,
      nickname: state.nickname
    });

    els.joinPanel.classList.add("hidden");
    els.dashboard.classList.remove("hidden");
    setStatus("已连接", "ok");

    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      void refreshAll(false);
    }, 5000);

    await refreshAll(true);
  }

  function leaveRoom() {
    state.roomCode = "";
    state.nickname = "";
    state.me = null;
    state.users = [];
    state.tasks = [];
    state.products = [];
    state.messages = [];
    state.ledger = [];
    state.orders = [];
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;

    localStorage.removeItem(PROFILE_KEY);

    els.joinPanel.classList.remove("hidden");
    els.dashboard.classList.add("hidden");
    setStatus("已退出房间", "pending");
    toast("已退出");
  }

  async function refreshAll(showToastOnError) {
    if (!state.roomCode || state.loading) return;
    state.loading = true;

    const room = state.roomCode;
    const myClientId = state.clientId;

    const [
      usersRes,
      tasksRes,
      productsRes,
      messagesRes,
      ledgerRes,
      ordersRes
    ] = await Promise.all([
      supabase
        .from("couple_users")
        .select("*")
        .eq("room_code", room)
        .order("created_at", { ascending: true }),
      supabase
        .from("tasks")
        .select("*")
        .eq("room_code", room)
        .order("created_at", { ascending: false }),
      supabase
        .from("products")
        .select("*")
        .eq("room_code", room)
        .order("created_at", { ascending: false }),
      supabase
        .from("messages")
        .select("*")
        .eq("room_code", room)
        .order("created_at", { ascending: true })
        .limit(120),
      supabase
        .from("points_ledger")
        .select("*")
        .eq("room_code", room)
        .eq("client_id", myClientId)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("orders")
        .select("*")
        .eq("room_code", room)
        .eq("buyer_client_id", myClientId)
        .order("created_at", { ascending: false })
    ]);

    const firstError =
      usersRes.error ||
      tasksRes.error ||
      productsRes.error ||
      messagesRes.error ||
      ledgerRes.error ||
      ordersRes.error;

    if (firstError) {
      setStatus(`同步失败: ${firstError.message}`, "error");
      if (showToastOnError) toast(firstError.message);
      state.loading = false;
      return;
    }

    state.users = usersRes.data || [];
    state.tasks = tasksRes.data || [];
    state.products = productsRes.data || [];
    state.messages = messagesRes.data || [];
    state.ledger = ledgerRes.data || [];
    state.orders = ordersRes.data || [];
    state.me = state.users.find((u) => u.client_id === state.clientId) || null;

    if (!state.me) {
      await joinRoom(state.roomCode, state.nickname);
      state.loading = false;
      return;
    }

    renderAll();
    setStatus("已连接", "ok");
    state.loading = false;
  }

  function renderAll() {
    renderProfile();
    renderTasks();
    renderProducts();
    renderMessages();
    renderLedger();
  }

  function renderProfile() {
    const me = state.me || { nickname: state.nickname, points: 0 };
    const tasks = state.tasks;
    const orders = state.orders;

    const published = tasks.filter((t) => t.publisher_client_id === state.clientId).length;
    const pending = tasks.filter(
      (t) => t.publisher_client_id === state.clientId && t.status === "submitted"
    ).length;
    const done = tasks.filter(
      (t) => t.assignee_client_id === state.clientId && t.status === "done"
    ).length;

    els.helloText.textContent = `${escapeHtml(me.nickname || "你")}，你好`;
    els.roomText.textContent = `房间: ${state.roomCode}`;
    els.pointsText.textContent = Number(me.points || 0);
    els.statPublished.textContent = published;
    els.statPending.textContent = pending;
    els.statDone.textContent = done;
    els.statOrders.textContent = orders.length;
  }

  function renderTasks() {
    if (!state.tasks.length) {
      els.tasksList.innerHTML = `<div class="item muted">还没有任务，先发布一个吧。</div>`;
      return;
    }

    els.tasksList.innerHTML = state.tasks
      .map((task) => {
        const isPublisher = task.publisher_client_id === state.clientId;
        const canSubmit = task.status === "open" && !isPublisher;
        const canReview = task.status === "submitted" && isPublisher;
        const assignee = state.users.find((u) => u.client_id === task.assignee_client_id);
        const assigneeName = assignee ? assignee.nickname : "-";

        return `
          <article class="item">
            <div class="row row-between">
              <h3 class="item-title">${escapeHtml(task.title)}</h3>
              <span class="badge ${escapeHtml(task.status)}">${escapeHtml(task.status)}</span>
            </div>
            <div class="item-meta">积分: ${Number(task.points || 0)}</div>
            <div class="item-meta">发布者: ${safeName(task.publisher_client_id)}</div>
            <div class="item-meta">执行者: ${escapeHtml(assigneeName)}</div>
            <div class="item-meta">说明: ${escapeHtml(task.description || "-")}</div>
            <div class="item-meta">提交备注: ${escapeHtml(task.submission_note || "-")}</div>
            <div class="item-meta">时间: ${formatTime(task.created_at)}</div>
            <div class="row" style="margin-top:8px;">
              ${canSubmit ? `<button class="btn primary" data-action="submit" data-id="${task.id}">接单并提交</button>` : ""}
              ${canReview ? `<button class="btn ok" data-action="approve" data-id="${task.id}">通过</button>` : ""}
              ${canReview ? `<button class="btn warn" data-action="reject" data-id="${task.id}">驳回</button>` : ""}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderProducts() {
    if (!state.products.length) {
      els.productsList.innerHTML = `<div class="item muted">还没有商品，可点“添加示例商品”。</div>`;
      return;
    }

    const myPoints = Number((state.me && state.me.points) || 0);
    els.productsList.innerHTML = state.products
      .map((p) => {
        const stock = Number(p.stock || 0);
        const cost = Number(p.cost_points || 0);
        const disabled = stock <= 0 || myPoints < cost;
        return `
          <article class="item">
            <div class="row row-between">
              <h3 class="item-title">${escapeHtml(p.name)}</h3>
              <span>${cost} 积分</span>
            </div>
            <div class="item-meta">库存: ${stock}</div>
            <button class="btn primary" data-product-id="${p.id}" ${disabled ? "disabled" : ""}>兑换</button>
          </article>
        `;
      })
      .join("");
  }

  function renderMessages() {
    if (!state.messages.length) {
      els.messagesList.innerHTML = `<div class="msg muted">还没有留言，发第一条吧。</div>`;
      return;
    }

    els.messagesList.innerHTML = state.messages
      .map((m) => {
        return `
          <div class="msg">
            <div class="head">
              <strong>${escapeHtml(m.nickname || safeName(m.client_id))}</strong>
              <span>${formatTime(m.created_at)}</span>
            </div>
            <div class="body">${escapeHtml(m.content)}</div>
          </div>
        `;
      })
      .join("");

    els.messagesList.scrollTop = els.messagesList.scrollHeight;
  }

  function renderLedger() {
    if (!state.ledger.length) {
      els.ledgerList.innerHTML = `<div class="item muted">暂无流水。</div>`;
      return;
    }

    els.ledgerList.innerHTML = state.ledger
      .map((row) => {
        const delta = Number(row.delta || 0);
        return `
          <article class="item">
            <div class="row row-between">
              <strong>${escapeHtml(row.reason || "-")}</strong>
              <span class="${delta >= 0 ? "ledger-positive" : "ledger-negative"}">${delta >= 0 ? "+" : ""}${delta}</span>
            </div>
            <div class="item-meta">${formatTime(row.created_at)}</div>
          </article>
        `;
      })
      .join("");
  }

  async function createTask() {
    if (!state.roomCode) return;

    const title = String(els.taskTitleInput.value || "").trim();
    const points = Number(els.taskPointsInput.value);
    const description = String(els.taskDescInput.value || "").trim();

    if (!title) {
      toast("任务标题不能为空");
      return;
    }
    if (!Number.isFinite(points) || points <= 0) {
      toast("积分必须大于 0");
      return;
    }

    const now = isoNow();
    const { error } = await supabase.from("tasks").insert({
      room_code: state.roomCode,
      title,
      description,
      points,
      status: "open",
      publisher_client_id: state.clientId,
      assignee_client_id: null,
      submission_note: "",
      created_at: now,
      updated_at: now
    });

    if (error) {
      toast(error.message);
      return;
    }

    els.taskTitleInput.value = "";
    els.taskDescInput.value = "";
    toast("任务已发布");
    await refreshAll(false);
  }

  async function submitTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (task.status !== "open") {
      toast("任务状态已变化，请刷新");
      return;
    }

    const note = window.prompt("提交备注（可空）", "") || "";
    const { error } = await supabase
      .from("tasks")
      .update({
        status: "submitted",
        assignee_client_id: state.clientId,
        submission_note: note.trim(),
        updated_at: isoNow()
      })
      .eq("id", taskId)
      .eq("status", "open");

    if (error) {
      toast(error.message);
      return;
    }
    toast("提交成功");
    await refreshAll(false);
  }

  async function reviewTask(taskId, approve) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (task.status !== "submitted") {
      toast("任务状态已变化，请刷新");
      return;
    }

    if (approve) {
      const ok = window.confirm("确认通过该任务并发放积分？");
      if (!ok) return;
      await approveTask(task);
      return;
    }

    const rejectOk = window.confirm("确认驳回该任务？");
    if (!rejectOk) return;

    const { error } = await supabase
      .from("tasks")
      .update({
        status: "open",
        assignee_client_id: null,
        submission_note: "",
        updated_at: isoNow()
      })
      .eq("id", taskId);

    if (error) {
      toast(error.message);
      return;
    }

    toast("已驳回");
    await refreshAll(false);
  }

  async function approveTask(task) {
    const assignee = state.users.find((u) => u.client_id === task.assignee_client_id);
    if (!assignee) {
      toast("未找到执行者账号");
      return;
    }

    const points = Number(task.points || 0);
    const newPoints = Number(assignee.points || 0) + points;
    const now = isoNow();

    const taskRes = await supabase
      .from("tasks")
      .update({
        status: "done",
        updated_at: now
      })
      .eq("id", task.id)
      .eq("status", "submitted");
    if (taskRes.error) {
      toast(taskRes.error.message);
      return;
    }

    const userRes = await supabase
      .from("couple_users")
      .update({
        points: newPoints,
        updated_at: now
      })
      .eq("id", assignee.id);
    if (userRes.error) {
      toast(userRes.error.message);
      return;
    }

    const ledgerRes = await supabase.from("points_ledger").insert({
      room_code: state.roomCode,
      client_id: assignee.client_id,
      delta: points,
      reason: `任务通过: ${task.title}`,
      related_task_id: task.id,
      related_order_id: null,
      created_at: now
    });
    if (ledgerRes.error) {
      toast(ledgerRes.error.message);
      return;
    }

    toast("审核通过，积分已发放");
    await refreshAll(false);
  }

  async function addDemoProducts() {
    if (!state.roomCode) return;
    if (state.products.length > 0) {
      const ok = window.confirm("当前已有商品，还要继续添加示例商品吗？");
      if (!ok) return;
    }

    const now = isoNow();
    const payload = [
      { room_code: state.roomCode, name: "奶茶一杯", cost_points: 50, stock: 20, created_at: now, updated_at: now },
      { room_code: state.roomCode, name: "电影之夜", cost_points: 120, stock: 8, created_at: now, updated_at: now },
      { room_code: state.roomCode, name: "周末出游基金", cost_points: 300, stock: 5, created_at: now, updated_at: now }
    ];

    const { error } = await supabase.from("products").insert(payload);
    if (error) {
      toast(error.message);
      return;
    }
    toast("示例商品已添加");
    await refreshAll(false);
  }

  async function exchangeProduct(productId) {
    const product = state.products.find((p) => p.id === productId);
    const me = state.me;
    if (!product || !me) return;

    const cost = Number(product.cost_points || 0);
    const stock = Number(product.stock || 0);
    const myPoints = Number(me.points || 0);

    if (stock <= 0) {
      toast("库存不足");
      return;
    }
    if (myPoints < cost) {
      toast("积分不足");
      return;
    }

    const ok = window.confirm(`确认兑换 "${product.name}"，花费 ${cost} 积分？`);
    if (!ok) return;

    const now = isoNow();
    const productRes = await supabase
      .from("products")
      .update({
        stock: stock - 1,
        updated_at: now
      })
      .eq("id", productId);
    if (productRes.error) {
      toast(productRes.error.message);
      return;
    }

    const userRes = await supabase
      .from("couple_users")
      .update({
        points: myPoints - cost,
        updated_at: now
      })
      .eq("id", me.id);
    if (userRes.error) {
      toast(userRes.error.message);
      return;
    }

    const orderRes = await supabase
      .from("orders")
      .insert({
        room_code: state.roomCode,
        buyer_client_id: state.clientId,
        product_id: product.id,
        product_name: product.name,
        quantity: 1,
        unit_cost: cost,
        total_cost: cost,
        status: "paid",
        created_at: now,
        updated_at: now
      })
      .select("id")
      .single();
    if (orderRes.error) {
      toast(orderRes.error.message);
      return;
    }

    const ledgerRes = await supabase.from("points_ledger").insert({
      room_code: state.roomCode,
      client_id: state.clientId,
      delta: -cost,
      reason: `兑换商品: ${product.name}`,
      related_task_id: null,
      related_order_id: orderRes.data.id,
      created_at: now
    });
    if (ledgerRes.error) {
      toast(ledgerRes.error.message);
      return;
    }

    toast("兑换成功");
    await refreshAll(false);
  }

  async function sendMessage() {
    const content = String(els.messageInput.value || "").trim();
    if (!content) return;

    const { error } = await supabase.from("messages").insert({
      room_code: state.roomCode,
      client_id: state.clientId,
      nickname: state.nickname,
      content,
      created_at: isoNow()
    });

    if (error) {
      toast(error.message);
      return;
    }

    els.messageInput.value = "";
    await refreshAll(false);
  }

  function safeName(clientId) {
    const hit = state.users.find((u) => u.client_id === clientId);
    return escapeHtml(hit ? hit.nickname : "未知");
  }

  function setStatus(text, type) {
    els.connStatus.textContent = text;
    els.connStatus.className = `conn ${type}`;
  }

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove("hidden");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      els.toast.classList.add("hidden");
    }, 2200);
  }

  function formatTime(input) {
    if (!input) return "-";
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return "-";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function pad2(value) {
    return value < 10 ? `0${value}` : `${value}`;
  }

  function isoNow() {
    return new Date().toISOString();
  }

  function getOrCreateClientId() {
    let id = localStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = (window.crypto && window.crypto.randomUUID)
        ? window.crypto.randomUUID()
        : `cid_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  }

  function readJSON(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_err) {
      return null;
    }
  }

  function saveJSON(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }
})();
