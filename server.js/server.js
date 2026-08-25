require("dotenv").config();

const path = require("path");
const http = require("http");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { Server } = require("socket.io");
const db = require("./database");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || "RAUF-MESSENGER-CHANGE-THIS",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
});

app.use(sessionMiddleware);
app.use(express.static(path.join(__dirname, "public")));

function auth(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: "ابتدا وارد حساب شوید" });
  }
  next();
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    avatar: user.avatar || user.display_name[0].toUpperCase()
  };
}

const onlineUsers = new Map();

/* =========================
   REGISTER
========================= */

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "")
      .trim()
      .toLowerCase();

    const displayName = String(req.body.displayName || username).trim();
    const password = String(req.body.password || "");

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "نام کاربری باید ۳ تا ۲۴ کاراکتر انگلیسی باشد"
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        error: "رمز عبور باید حداقل ۶ کاراکتر باشد"
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = db.prepare(`
      INSERT INTO users
      (username, display_name, password_hash, avatar)
      VALUES (?, ?, ?, ?)
    `).run(
      username,
      displayName || username,
      passwordHash,
      (displayName || username)[0].toUpperCase()
    );

    req.session.userId = result.lastInsertRowid;

    const user = db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(result.lastInsertRowid);

    res.json({
      user: publicUser(user)
    });

  } catch (error) {

    if (String(error.message).includes("UNIQUE")) {
      return res.status(409).json({
        error: "این نام کاربری قبلاً ثبت شده است"
      });
    }

    console.error(error);

    res.status(500).json({
      error: "خطای داخلی سرور"
    });
  }
});

/* =========================
   LOGIN
========================= */

app.post("/api/login", async (req, res) => {

  const username = String(req.body.username || "")
    .trim()
    .toLowerCase();

  const password = String(req.body.password || "");

  const user = db
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(username);

  if (!user) {
    return res.status(401).json({
      error: "نام کاربری یا رمز عبور اشتباه است"
    });
  }

  const valid = await bcrypt.compare(
    password,
    user.password_hash
  );

  if (!valid) {
    return res.status(401).json({
      error: "نام کاربری یا رمز عبور اشتباه است"
    });
  }

  req.session.userId = user.id;

  db.prepare(`
    UPDATE users
    SET last_seen = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(user.id);

  res.json({
    user: publicUser(user)
  });
});

/* =========================
   CURRENT USER
========================= */

app.get("/api/me", auth, (req, res) => {

  const user = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(req.session.userId);

  res.json({
    user: publicUser(user)
  });
});

/* =========================
   LOGOUT
========================= */

app.post("/api/logout", auth, (req, res) => {

  const userId = req.session.userId;

  onlineUsers.delete(userId);

  req.session.destroy(() => {
    res.json({ ok: true });
  });

  io.emit("presence", {
    userId,
    online: false
  });
});

/* =========================
   SEARCH USERS
========================= */

app.get("/api/users", auth, (req, res) => {

  const query = `%${String(req.query.q || "").trim()}%`;

  const users = db.prepare(`
    SELECT
      id,
      username,
      display_name,
      avatar,
      last_seen
    FROM users
    WHERE id != ?
      AND (
        username LIKE ?
        OR display_name LIKE ?
      )
    ORDER BY display_name
    LIMIT 50
  `).all(
    req.session.userId,
    query,
    query
  );

  res.json({
    users: users.map(user => ({
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      avatar: user.avatar || user.display_name[0].toUpperCase(),
      online: onlineUsers.has(user.id),
      lastSeen: user.last_seen
    }))
  });
});

/* =========================
   MESSAGE HISTORY
========================= */

app.get("/api/messages/:userId", auth, (req, res) => {

  const me = req.session.userId;
  const other = Number(req.params.userId);

  const messages = db.prepare(`
    SELECT
      id,
      sender_id,
      receiver_id,
      body,
      created_at,
      read_at
    FROM messages
    WHERE
      (sender_id = ? AND receiver_id = ?)
      OR
      (sender_id = ? AND receiver_id = ?)
    ORDER BY id ASC
    LIMIT 500
  `).all(
    me,
    other,
    other,
    me
  );

  db.prepare(`
    UPDATE messages
    SET read_at = CURRENT_TIMESTAMP
    WHERE
      receiver_id = ?
      AND sender_id = ?
      AND read_at IS NULL
  `).run(me, other);

  res.json({
    messages
  });
});

/* =========================
   SEND MESSAGE
========================= */

app.post("/api/messages", auth, (req, res) => {

  const senderId = req.session.userId;
  const receiverId = Number(req.body.receiverId);
  const body = String(req.body.body || "").trim();

  if (!receiverId || !body) {
    return res.status(400).json({
      error: "پیام نامعتبر است"
    });
  }

  if (body.length > 4000) {
    return res.status(400).json({
      error: "پیام خیلی طولانی است"
    });
  }

  const receiver = db
    .prepare("SELECT id FROM users WHERE id = ?")
    .get(receiverId);

  if (!receiver) {
    return res.status(404).json({
      error: "کاربر پیدا نشد"
    });
  }

  const result = db.prepare(`
    INSERT INTO messages
    (sender_id, receiver_id, body)
    VALUES (?, ?, ?)
  `).run(
    senderId,
    receiverId,
    body
  );

  const message = db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .get(result.lastInsertRowid);

  io.to(`user:${receiverId}`).emit(
    "message",
    message
  );

  io.to(`user:${senderId}`).emit(
    "message",
    message
  );

  res.json({
    message
  });
});

/* =========================
   SOCKET.IO
========================= */

io.engine.use(sessionMiddleware);

io.use((socket, next) => {

  if (socket.request.session?.userId) {
    return next();
  }

  next(new Error("Unauthorized"));
});

io.on("connection", socket => {

  const userId =
    socket.request.session.userId;

  onlineUsers.set(
    userId,
    (onlineUsers.get(userId) || 0) + 1
  );

  socket.join(`user:${userId}`);

  db.prepare(`
    UPDATE users
    SET last_seen = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(userId);

  io.emit("presence", {
    userId,
    online: true
  });

  /* Typing */

  socket.on("typing", data => {

    const receiverId = Number(data.to);

    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit(
      "typing",
      {
        from: userId,
        active: Boolean(data.active)
      }
    );
  });

  /* Read receipt */

  socket.on("read", data => {

    const messageId = Number(data.messageId);

    if (!messageId) return;

    db.prepare(`
      UPDATE messages
      SET read_at = CURRENT_TIMESTAMP
      WHERE id = ?
      AND receiver_id = ?
    `).run(
      messageId,
      userId
    );

    const message = db
      .prepare(`
        SELECT sender_id
        FROM messages
        WHERE id = ?
      `)
      .get(messageId);

    if (message) {
      io.to(`user:${message.sender_id}`).emit(
        "read",
        {
          messageId
        }
      );
    }
  });

  /* Disconnect */

  socket.on("disconnect", () => {

    const count =
      (onlineUsers.get(userId) || 1) - 1;

    if (count <= 0) {

      onlineUsers.delete(userId);

      db.prepare(`
        UPDATE users
        SET last_seen = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(userId);

      io.emit("presence", {
        userId,
        online: false
      });

    } else {

      onlineUsers.set(
        userId,
        count
