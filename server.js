require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static('public'));

app.use(session({
  secret: process.env.SESSION_SECRET || 'iot-smart-home-secret-2026',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

const pool = mysql.createPool({
  host: process.env.MYSQLHOST || process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.MYSQLPORT || process.env.DB_PORT || 3306),
  user: process.env.MYSQLUSER || process.env.DB_USER || 'shop_user',
  password: process.env.MYSQLPASSWORD || process.env.DB_PASSWORD || 'ShopDb2026!',
  database: process.env.MYSQLDATABASE || process.env.DB_NAME || 'shop',
  allowPublicKeyRetrieval: true,
});

async function initDb() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    // Если таблица users была создана раньше без created_at — добавим колонку
    const [cols] = await pool.query("SHOW COLUMNS FROM users LIKE 'created_at'");
    if (cols.length === 0) {
      await pool.query("ALTER TABLE users ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS devices (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        type VARCHAR(50),
        status VARCHAR(20) DEFAULT 'off',
        user_id INT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    console.log('✅ Таблицы готовы');
  } catch (err) {
    console.error('❌ Ошибка при создании таблицы:', err.message);
  }
}
initDb();

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login.html');
  }
  next();
}

// Проверка статуса авторизации для динамической шапки сайта
app.get('/api/me', (req, res) => {
  if (req.session.userId) {
    res.json({ authenticated: true, userId: req.session.userId, userName: req.session.userName });
  } else {
    res.json({ authenticated: false });
  }
});

// Старые API маршруты для совместимости
app.get('/devices', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM devices');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/devices/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    const [rows] = await pool.query('SELECT * FROM devices WHERE id = ?', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Регистрация + 3 стартовых устройства
app.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'INSERT INTO users (name, email, password) VALUES (?, ?, ?)',
      [name, email, hashedPassword]
    );
    const userId = result.insertId;

    await pool.query(
      'INSERT INTO devices (name, type, status, user_id) VALUES ?',
      [[
        ['Умная лампа (Гостиная)', 'light', 'off', userId],
        ['Кондиционер', 'climate', 'off', userId],
        ['Датчик движения', 'sensor', 'on', userId]
      ]]
    );

    req.session.userId = userId;
    req.session.userName = name;
    res.redirect('/dashboard');
  } catch (err) {
    res.status(400).send(`<h1>Ошибка</h1><p>Пользователь с такой почтой уже существует.</p><a href="/register.html">Назад</a>`);
  }
});

// Вход
app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (rows.length === 0) {
      return res.status(401).send(`<h1>Ошибка</h1><p>Неверная почта или пароль.</p><a href="/login.html">Назад</a>`);
    }

    const user = rows[0];
    const isHashed = user.password.startsWith('$2a$') || user.password.startsWith('$2b$');
    const isMatch = isHashed
      ? await bcrypt.compare(password, user.password)
      : password === user.password;

    if (!isMatch) {
      return res.status(401).send(`<h1>Ошибка</h1><p>Неверная почта или пароль.</p><a href="/login.html">Назад</a>`);
    }

    const [existingDevices] = await pool.query('SELECT id FROM devices WHERE user_id = ?', [user.id]);
    if (existingDevices.length === 0) {
      await pool.query(
        'INSERT INTO devices (name, type, status, user_id) VALUES ?',
        [[
          ['Умная лампа (Гостиная)', 'light', 'off', user.id],
          ['Кондиционер', 'climate', 'off', user.id],
          ['Датчик движения', 'sensor', 'on', user.id]
        ]]
      );
    }

    req.session.userId = user.id;
    req.session.userName = user.name;
    res.redirect('/dashboard');
  } catch (err) {
    res.status(500).send('Ошибка сервера');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

app.get('/dashboard', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// Страница списка пользователей (админ-журнал регистраций)
app.get('/admin', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// API: получить всех зарегистрированных пользователей (без выдачи сырых паролей в открытом виде)
app.get('/api/users', requireAuth, async (req, res) => {
  try {
    const [users] = await pool.query(
      'SELECT id, name, email, password, created_at FROM users ORDER BY id DESC'
    );
    // Маскируем хэш пароля для безопасного отображения в интерфейсе, как на реальных проектах
    const safeUsers = users.map(u => ({
      id: u.id,
      name: u.name,
      email: u.email,
      passwordHashPreview: u.password.startsWith('$2')
        ? `${u.password.slice(0, 12)}... (bcrypt хэш)`
        : '•••••••• (устаревший формат)',
      created_at: u.created_at
    }));
    res.json(safeUsers);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки пользователей' });
  }
});

// API личного кабинета: устройства
app.get('/api/my-devices', requireAuth, async (req, res) => {
  const [devices] = await pool.query(
    'SELECT id, name, type, status FROM devices WHERE user_id = ? ORDER BY id DESC',
    [req.session.userId]
  );
  res.json({ userName: req.session.userName, devices });
});

app.post('/api/my-devices', requireAuth, async (req, res) => {
  const { name, type } = req.body;
  if (!name) return res.status(400).json({ error: 'Укажите название' });
  const [result] = await pool.query(
    'INSERT INTO devices (name, type, status, user_id) VALUES (?, ?, ?, ?)',
    [name, type || 'device', 'off', req.session.userId]
  );
  res.json({ id: result.insertId, name, type: type || 'device', status: 'off' });
});

app.post('/api/devices/:id/toggle', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.query('SELECT status FROM devices WHERE id = ? AND user_id = ?', [id, req.session.userId]);
  if (rows.length === 0) return res.status(404).json({ error: 'Не найдено' });

  const newStatus = rows[0].status === 'on' ? 'off' : 'on';
  await pool.query('UPDATE devices SET status = ? WHERE id = ?', [newStatus, id]);
  res.json({ id, status: newStatus });
});

app.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Сервер запущен на порту ${port}`);
});
