const state = {
  me: null,
  selectedUser: null,
  users: [],
  socket: null,
  registering: false
};

const $ = (id) => document.getElementById(id);

const authScreen = $("authScreen");
const authCard = document.querySelector(".auth-card");
const app = $("app");

const loginTab = $("loginTab");
const registerTab = $("registerTab");
const authButton = $("authButton");

const displayName = $("displayName");
const username = $("username");
const password = $("password");
const authMessage = $("authMessage");

const myAvatar = $("myAvatar");
const myName = $("myName");
const logoutButton = $("logoutButton");

const searchInput = $("searchInput");
const usersList = $("usersList");

const chatHeader = $("chatHeader");
const messages = $("messages");
const messageForm = $("messageForm");
const messageInput = $("messageInput");
const typingIndicator = $("typingIndicator");

let typingTimer = null;

/* =========================
   HELPERS
========================= */

function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showMessage(text, error = true) {
  authMessage.textContent = text;
  authMessage.style.color = error
    ? "#ff6b6b"
    : "#52d48a";
}

function formatTime(dateString) {
  const date = new Date(
    String(dateString).replace(" ", "T") + "Z"
  );

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleTimeString("fa-IR", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  let data = {};

  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    throw new Error(
      data.error || "خطایی رخ داد"
    );
  }

  return data;
}

/* =========================
   AUTH MODE
========================= */

function setAuthMode(registering) {
  state.registering = registering;

  authCard.classList.toggle(
    "registering",
    registering
  );

  loginTab.classList.toggle(
    "active",
    !registering
  );

  registerTab.classList.toggle(
    "active",
    registering
  );

  authButton.textContent =
    registering
      ? "ساخت حساب"
      : "ورود";

  password.autocomplete =
    registering
      ? "new-password"
      : "current-password";

  showMessage("", false);
}

loginTab.addEventListener("click", () => {
  setAuthMode(false);
});

registerTab.addEventListener("click", () => {
  setAuthMode(true);
});

/* =========================
   LOGIN / REGISTER
========================= */

authButton.addEventListener("click", async () => {

  const user = username.value.trim();
  const pass = password.value;

  if (!user || !pass) {
    showMessage(
      "نام کاربری و رمز عبور را وارد کنید"
    );
    return;
  }

  authButton.disabled = true;
  authButton.textContent = "لطفاً صبر کنید...";

  try {

    if (state.registering) {

      const name =
        displayName.value.trim() || user;

      const data = await api(
        "/api/register",
        {
          method: "POST",
          body: JSON.stringify({
            username: user,
            displayName: name,
            password: pass
          })
        }
      );

      state.me = data.user;

    } else {

      const data = await api(
        "/api/login",
        {
          method: "POST",
          body: JSON.stringify({
            username: user,
            password: pass
          })
        }
      );

      state.me = data.user;
    }

    showApp();

  } catch (error) {

    showMessage(error.message);

  } finally {

    authButton.disabled = false;

    authButton.textContent =
      state.registering
        ? "ساخت حساب"
        : "ورود";
  }
});

/* =========================
   SHOW APP
========================= */

function showApp() {

  authScreen.classList.add("hidden");
  app.classList.remove("hidden");

  myName.textContent =
    state.me.displayName;

  myAvatar.textContent =
    state.me.avatar ||
    state.me.displayName[0];

  connectSocket();
  loadUsers();
}

/* =========================
   CHECK SESSION
========================= */

async function checkSession() {

  try {

    const data = await api("/api/me");

    state.me = data.user;

    showApp();

  } catch {

    authScreen.classList.remove(
      "hidden"
    );

    app.classList.add("hidden");
  }
}

/* =========================
   SOCKET
========================= */

function connectSocket() {

  if (state.socket) {
    state.socket.disconnect();
  }

  state.socket = io();

  state.socket.on("connect", () => {
    console.log(
      "Connected to RAUF Messenger"
    );
  });

  state.socket.on("message", (message) => {

    if (!state.selectedUser) {
      return;
    }

    const belongsToCurrentChat =
      (
        message.sender_id ===
          state.selectedUser.id &&
        message.receiver_id ===
          state.me.id
      ) ||
      (
        message.sender_id ===
          state.me.id &&
        message.receiver_id ===
          state.selectedUser.id
      );

    if (!belongsToCurrentChat) {
      return;
    }

    addMessage(message, true);
  });

  state.socket.on(
    "presence",
    ({ userId, online }) => {

      const user = state.users.find(
        u => u.id === userId
      );

      if (!user) return;

      user.online = online;

      renderUsers();
      updateChatHeader();
    }
  );

  state.socket.on(
    "typing",
    ({ from, active }) => {

      if (
        !state.selectedUser ||
        from !== state.selectedUser.id
      ) {
        return;
      }

      typingIndicator.textContent =
        active
          ? `${state.selectedUser.displayName} در حال نوشتن است...`
          : "";
    }
  );

  state.socket.on(
    "read",
    ({ messageId }) => {

      const element =
        document.querySelector(
          `[data-message-id="${messageId}"]`
        );

      if (!element) return;

      const ticks =
        element.querySelector(".ticks");

      if (ticks) {
        ticks.textContent = "✓✓";
      }
    }
  );

  state.socket.on(
    "connect_error",
    error => {
      console.warn(
        "Socket error:",
        error.message
      );
    }
  );
}

/* =========================
   LOAD USERS
========================= */

async function loadUsers(query = "") {

  try {

    const data = await api(
      `/api/users?q=${encodeURIComponent(query)}`
    );

    state.users = data.users;

    renderUsers();

  } catch (error) {

    console.error(error);
  }
}

function renderUsers() {

  if (!state.users.length) {

    usersList.innerHTML = `
      <div style="
        padding:25px;
        text-align:center;
        color:#7890a2;
      ">
        کاربری پیدا نشد
      </div>
    `;

    return;
  }

  usersList.innerHTML =
    state.users.map(user => {

      const active =
        state.selectedUser &&
        state.selectedUser.id === user.id;

      return `
        <div
          class="user ${active ? "active" : ""}"
          data-user-id="${user.id}"
        >

          <div class="avatar">
            ${escapeHTML(user.avatar || user.displayName[0])}
          </div>

          <div class="uinfo">

            <b>
              ${escapeHTML(user.displayName)}
            </b>

            <small>
              ${
                user.online
                  ? `<span class="dot"></span> آنلاین`
                  : `@${escapeHTML(user.username)}`
              }
            </small>

          </div>

        </div>
      `;

    }).join("");

  document
    .querySelectorAll(".user")
    .forEach(element => {

      element.addEventListener(
        "click",
        () => {

          const id =
            Number(
              element.dataset.userId
            );

          const user =
            state.users.find(
              u => u.id === id
            );

          if (user) {
            openChat(user);
          }
        }
      );

    });
}

/* =========================
   SEARCH
========================= */

let searchTimer = null;

searchInput.addEventListener(
  "input",
  () => {

    clearTimeout(searchTimer);

    searchTimer = setTimeout(() => {

      loadUsers(
        searchInput.value.trim()
      );

    }, 300);
  }
);

/* =========================
   OPEN CHAT
========================= */

async function openChat(user) {

  state.selectedUser = user;

  renderUsers();

  updateChatHeader();

  messages.innerHTML = "";

  typingIndicator.textContent = "";

  app.classList.add(
    "mobile-chat"
  );

  try {

    const data = await api(
      `/api/messages/${user.id}`
    );

    messages.innerHTML = "";

    data.messages.forEach(
      message => {
        addMessage(
          message,
          false
        );
      }
    );

    scrollMessages();

  } catch (error) {

    messages.innerHTML = `
      <div style="
        text-align:center;
        color:#ff6b6b;
        padding:30px;
      ">
        ${escapeHTML(error.message)}
      </div>
    `;
  }
}

/* =========================
   CHAT HEADER
========================= */

function updateChatHeader() {

  if (!state.selectedUser) {

    chatHeader.innerHTML = `
      <div class="chat-empty">
        یک کاربر را انتخاب کنید 💬
      </div>
    `;

    return;
  }

  const user =
    state.selectedUser;

  chatHeader.innerHTML = `
    <div class="chatTitle">

      <div class="avatar">
        ${escapeHTML(
          user.avatar ||
          user.displayName[0]
        )}
      </div>

      <div>

        <strong>
          ${escapeHTML(user.displayName)}
        </strong>

        <small>
          ${
            user.online
              ? "آنلاین"
              : `@${escapeHTML(user.username)}`
          }
        </small>

      </div>

    </div>
  `;
}

/* =========================
   ADD MESSAGE
========================= */

function addMessage(
  message,
  scroll = true
) {

  const mine =
    message.sender_id ===
    state.me.id;

  const bubble =
    document.createElement("div");

  bubble.className =
    `bubble ${mine ? "me" : ""}`;

  bubble.dataset.messageId =
    message.id;

  const ticks =
    mine
      ? `
        <span class="ticks">
          ${message.read_at ? "✓✓" : "✓"}
        </span>
      `
      : "";

  bubble.innerHTML = `
    <div>
      ${escapeHTML(message.body)}
    </div>

    <div class="meta">

      ${formatTime(message.created_at)}

      ${ticks}

    </div>
  `;

  messages.appendChild(bubble);

  if (
    !mine &&
    state.socket
  ) {

    state.socket.emit(
      "read",
      {
        messageId: message.id
      }
    );
  }

  if (scroll) {
    scrollMessages();
  }
}

/* =========================
   SCROLL
========================= */

function scrollMessages() {

  requestAnimationFrame(() => {

    messages.scrollTop =
      messages.scrollHeight;

  });
}

/* =========================
   SEND MESSAGE
========================= */

messageForm.addEventListener(
  "submit",
  async event => {

    event.preventDefault();

    if (!state.selectedUser) {

      alert(
        "ابتدا یک کاربر را انتخاب کنید"
      );

      return;
    }

    const body =
      messageInput.value.trim();

    if (!body) return;

    messageInput.value = "";

    sendTyping(false);

    try {

      const data = await api(
        "/api/messages",
        {
          method: "POST",
          body: JSON.stringify({
            receiverId:
              state.selectedUser.id,
            body
          })
        }
      );

      /*
       * پیام توسط Socket.IO
       * برای فرستنده و گیرنده ارسال می‌شود.
       */

    } catch (error) {

      alert(error.message);

    }
  }
);

/* =========================
   TYPING
========================= */

function sendTyping(active) {

  if (
    !state.socket ||
    !state.selectedUser
  ) {
    return;
  }

  state.socket.emit(
    "typing",
    {
      to: state.selectedUser.id,
      active
    }
  );
}

messageInput.addEventListener(
  "input",
  () => {

    sendTyping(true);

    clearTimeout(
      typingTimer
    );

    typingTimer = setTimeout(
      () => {
        sendTyping(false);
      },
      900
    );
  }
);

/* =========================
   LOGOUT
========================= */

logoutButton.addEventListener(
  "click",
  async () => {

    try {

      await api(
        "/api/logout",
        {
          method: "POST"
        }
      );

    } catch (error) {

      console.warn(error);

    }

    if (state.socket) {
      state.socket.disconnect();
    }

    state.me = null;
    state.selectedUser = null;
    state.users = [];

    app.classList.add("hidden");
    authScreen.classList.remove(
      "hidden"
    );

    username.value = "";
    password.value = "";
    displayName.value = "";

    messages.innerHTML = "";

    setAuthMode(false);
  }
);

/* =========================
   MOBILE BACK
========================= */

chatHeader.addEventListener(
  "click",
  () => {

    if (
      window.innerWidth <= 700 &&
      state.selectedUser
    ) {

      /*
       * روی موبایل با نگه داشتن
       * چت باز می‌ماند.
       */
    }
  }
);

/* =========================
   START
========================= */

setAuthMode(false);

checkSession();
