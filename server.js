require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

// Главный аккаунт администратора (только он видит всю базу пользователей)
const ADMIN_EMAIL = 'eurobilitsberi@gmail.com';

// Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static('public'));

// Сессии
app.use(session({
  secret: process.env.SESSION_SECRET || 'iot-smart-home-secret-2026',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Подключение к MySQL
const pool = mysql.createPool({
  host: process.env.MYSQLHOST || process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.MYSQLPORT || process.env.DB_PORT || 3306),
  user: process.env.MYSQLUSER || process.env.DB_USER || 'shop_user',
  password: process.env.MYSQLPASSWORD || process.env.DB_PASSWORD || 'ShopDb2026!',
  database: process.env.MYSQLDATABASE || process.env.DB_NAME || 'shop',
  allowPublicKeyRetrieval: true,
});

// Настройка почтового транспорта (SMTP)
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'https://gmail.com',
  port: Number(process.env.SMTP_PORT || 465),
  secure: Number(process.env.SMTP_PORT || 465) === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});


// Инициализация базы данных
async function initDb() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(20) DEFAULT 'user',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const [createdCol] = await pool.query("SHOW COLUMNS FROM users LIKE 'created_at'");
    if (createdCol.length === 0) {
      await pool.query("ALTER TABLE users ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
    }

    const [roleCol] = await pool.query("SHOW COLUMNS FROM users LIKE 'role'");
    if (roleCol.length === 0) {
      await pool.query("ALTER TABLE users ADD COLUMN role VARCHAR(20) DEFAULT 'user'");
    }

    // Только главный аккаунт имеет права admin, все остальные — обычные user
    await pool.query("UPDATE users SET role = 'user' WHERE email != ?", [ADMIN_EMAIL]);
    await pool.query("UPDATE users SET role = 'admin' WHERE email = ?", [ADMIN_EMAIL]);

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

    await pool.query(`
      CREATE TABLE IF NOT EXISTS password_resets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        token VARCHAR(255) NOT NULL,
        expires_at DATETIME NOT NULL
      )
    `);

    console.log('✅ Таблицы, права главного админа и сброс пароля готовы');
  } catch (err) {
    console.error('❌ Ошибка при инициализации БД:', err.message);
  }
}
initDb();

// Проверка авторизации
function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login.html');
  }
  next();
}

// Строгая проверка главного администратора
async function requireAdmin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Не авторизован' });
  }
  try {
    const [rows] = await pool.query('SELECT email, role FROM users WHERE id = ?', [req.session.userId]);
    if (rows.length === 0 || rows[0].role !== 'admin' || rows[0].email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      return res.status(403).json({ error: 'Доступ запрещён: только для главного администратора' });
    }
    next();
  } catch (err) {
    res.status(500).json({ error: 'Ошибка проверки прав' });
  }
}

// Текущий пользователь для динамической шапки
app.get('/api/me', async (req, res) => {
  if (!req.session.userId) return res.json({ authenticated: false });
  try {
    const [rows] = await pool.query('SELECT name, email, role FROM users WHERE id = ?', [req.session.userId]);
    if (rows.length === 0) return res.json({ authenticated: false });
    const isMainAdmin = rows[0].role === 'admin' && rows[0].email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    res.json({
      authenticated: true,
      userId: req.session.userId,
      userName: rows[0].name,
      role: isMainAdmin ? 'admin' : 'user'
    });
  } catch (err) {
    res.json({ authenticated: false });
  }
});

// Старые API маршруты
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
    const role = email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user';
    const hashedPassword = await bcrypt.hash(password, 10);

    const [result] = await pool.query(
      'INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)',
      [name, email, hashedPassword, role]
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
    req.session.userRole = role;
    res.redirect('/dashboard');
  } catch (err) {
    res.status(400).send('<h1>Ошибка</h1><p>Пользователь с такой почтой уже существует.</p><a href="/register.html">Назад</a>');
  }
});

// Вход в систему
app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (rows.length === 0) {
      return res.status(401).send('<h1>Ошибка</h1><p>Неверная почта или пароль.</p><a href="/login.html">Назад</a>');
    }

    const user = rows[0];
    const isHashed = user.password.startsWith('$2a$') || user.password.startsWith('$2b$');
    const isMatch = isHashed
      ? await bcrypt.compare(password, user.password)
      : password === user.password;

    if (!isMatch) {
      return res.status(401).send('<h1>Ошибка</h1><p>Неверная почта или пароль.</p><a href="/login.html">Назад</a>');
    }

    req.session.userId = user.id;
    req.session.userName = user.name;
    req.session.userRole = user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user';
    res.redirect('/dashboard');
  } catch (err) {
    res.status(500).send('Ошибка сервера');
  }
});

// Выход
app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// Запрос на сброс пароля по Email
app.post('/api/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Введите email' });

  try {
    const [users] = await pool.query('SELECT id, name FROM users WHERE email = ?', [email]);
    if (users.length > 0) {
      const token = crypto.randomBytes(32).toString('hex');
      await pool.query('DELETE FROM password_resets WHERE email = ?', [email]);
      await pool.query(
        'INSERT INTO password_resets (email, token, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE))',
        [email, token]
      );

      const baseUrl = `${req.protocol}://${req.get('host')}`;
      const resetLink = `${baseUrl}/reset.html?token=${token}`;

      if (!process.env.RESEND_API_KEY) {
        return res.status(500).json({ error: 'Ключ RESEND_API_KEY не добавлен в Railway' });
      }

      const mailRes = await fetch('https://resend.com', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: 'Умный Дом <onboarding@resend.dev>',
          to: email,
          subject: 'Сброс пароля — Умный Дом',
          html: `
            <h2>Здравствуйте, ${users[0].name}!</h2>
            <p>Вы запросили восстановление пароля на платформе «Умный Дом».</p>
            <p><a href="${resetLink}" style="display:inline-block;padding:12px 20px;background:#0284c7;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;">Сбросить пароль</a></p>
            <p>Ссылка действует 15 минут.</p>
          `
        })
      });

      if (!mailRes.ok) {
        const errData = await mailRes.json();
        throw new Error(errData.message || 'Ошибка Resend API');
      }


      res.json({ success: true, message: 'Если аккаунт с таким email существует, мы отправили на него письмо со ссылкой.' });
    } catch (err) {
      console.error('Ошибка отправки письма:', err.message);
      res.status(500).json({ error: 'Не удалось отправить письмо. Проверьте настройки SMTP.' });
    }
  });

// Установка нового пароля по токену из письма
app.post('/api/reset-password', async (req, res) => {
  const { token, newPassword } = req.body;
  if (!token || !newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT email FROM password_resets WHERE token = ? AND expires_at > NOW()',
      [token]
    );
    if (rows.length === 0) {
      return res.status(400).json({ error: 'Ссылка недействительна или её срок действия (15 минут) истёк.' });
    }

    const email = rows[0].email;
    const hashed = await bcrypt.hash(newPassword, 10);

    await pool.query('UPDATE users SET password = ? WHERE email = ?', [hashed, email]);
    await pool.query('DELETE FROM password_resets WHERE email = ?', [email]);

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка сервера при смене пароля' });
  }
});

// Личный кабинет
app.get('/dashboard', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// Закрытая админ-панель (только главный аккаунт)
app.get('/admin', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT email, role FROM users WHERE id = ?', [req.session.userId]);
    if (rows.length === 0 || rows[0].role !== 'admin' || rows[0].email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      return res.status(403).send('<h1>403 Доступ запрещён</h1><p>База данных пользователей доступна только главному администратору.</p><a href="/dashboard">Вернуться в кабинет</a>');
    }
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
  } catch (err) {
    res.status(500).send('Ошибка сервера');
  }
});

// API Админа: список пользователей
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const [users] = await pool.query(`
      SELECT u.id, u.name, u.email, u.role, u.created_at, COUNT(d.id) AS device_count
      FROM users u
      LEFT JOIN devices d ON d.user_id = u.id
      GROUP BY u.id
      ORDER BY u.id ASC
    `);
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки пользователей' });
  }
});

// API Админа: принудительный сброс пароля
app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req, res) => {
  const targetId = Number(req.params.id);
  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 4) {
    return res.status(400).json({ error: 'Пароль должен быть не короче 4 символов' });
  }
  try {
    const hashed = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashed, targetId]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Не удалось обновить пароль' });
  }
});

// API Админа: удаление аккаунта
app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.session.userId) {
    return res.status(400).json({ error: 'Нельзя удалить главный аккаунт администратора' });
  }
  try {
    await pool.query('DELETE FROM devices WHERE user_id = ?', [targetId]);
    await pool.query('DELETE FROM users WHERE id = ?', [targetId]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка при удалении аккаунта' });
  }
});

// API устройств пользователя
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

// Запуск сервера
app.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Сервер запущен на порту ${port}`);
});
