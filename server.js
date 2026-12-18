require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

const ADMIN_EMAIL = 'eurobilitsberi@gmail.com';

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

// ==================== ИНИЦИАЛИЗАЦИЯ БД ====================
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

    await pool.query(`
      CREATE TABLE IF NOT EXISTS logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NULL,
        action VARCHAR(100) NOT NULL,
        details TEXT,
        ip VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS plans (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        price DECIMAL(10,2) NOT NULL,
        description TEXT
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        plan_id INT NOT NULL,
        started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NULL,
        status VARCHAR(20) DEFAULT 'active',
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (plan_id) REFERENCES plans(id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS products (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        price DECIMAL(10,2) NOT NULL,
        description TEXT,
        image_url VARCHAR(255),
        stock INT DEFAULT 0
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        total DECIMAL(10,2) NOT NULL,
        status VARCHAR(20) DEFAULT 'new',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS order_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        order_id INT NOT NULL,
        product_id INT NOT NULL,
        quantity INT NOT NULL,
        price DECIMAL(10,2) NOT NULL,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id)
      )
    `);

    // Тарифы: синхронизированы с pricing.html
    const [plansCount] = await pool.query('SELECT COUNT(*) AS c FROM plans');
    if (plansCount[0].c === 0) {
      await pool.query(`
        INSERT INTO plans (name, price, description) VALUES
        ('Старт', 0.00, 'До 5 устройств, базовые функции'),
        ('Комфорт', 390.00, 'До 20 устройств, сценарии автоматизации'),
        ('Коттедж Pro', 890.00, 'Безлимитно, семейный доступ, поддержка 24/7')
      `);
    } else {
      // Если таблица уже была создана со старыми тарифами — приводим к новым
      const [oldPlans] = await pool.query(
        "SELECT COUNT(*) AS c FROM plans WHERE name IN ('Базовый','Премиум')"
      );
      if (oldPlans[0].c > 0) {
        await pool.query('DELETE FROM subscriptions');
        await pool.query('DELETE FROM plans');
        await pool.query(`
          INSERT INTO plans (name, price, description) VALUES
          ('Старт', 0.00, 'До 5 устройств, базовые функции'),
          ('Комфорт', 390.00, 'До 20 устройств, сценарии автоматизации'),
          ('Коттедж Pro', 890.00, 'Безлимитно, семейный доступ, поддержка 24/7')
        `);
        console.log('🔄 Тарифы обновлены до Старт/Комфорт/Коттедж Pro');
      }
    }

    // Товары: синхронизированы с products.html (ID 1–6)
    const [productsCount] = await pool.query('SELECT COUNT(*) AS c FROM products');
    if (productsCount[0].c === 0) {
      await pool.query(`
        INSERT INTO products (name, price, description, stock) VALUES
        ('Умная LED-лампа SmartBulb E27', 1490.00, 'Плавная регулировка яркости и цветовой температуры', 50),
        ('ИК-контроллер кондиционера AirHub', 2890.00, 'Превращает обычный кондиционер в умный', 25),
        ('Датчик движения MotionSense Pro', 2190.00, 'Фиксирует движение до 7 метров', 30),
        ('Умная Wi-Fi розетка PowerPlug', 1290.00, 'Дистанционное включение до 16 А', 40),
        ('Датчик открытия дверей и окон', 1190.00, 'Контроль дверей и окон', 35),
        ('Умная RGBW LED-лента (5 метров)', 3490.00, '16 миллионов оттенков, IP65', 15)
      `);
    } else {
      // Если товаров меньше 6 — добиваем недостающие, чтобы ID 1–6 существовали
      const [cnt] = await pool.query('SELECT COUNT(*) AS c FROM products');
      if (cnt[0].c < 6) {
        const existing = await pool.query('SELECT id FROM products');
        const existingIds = existing[0].map(r => r.id);
        const seed = [
          { id: 1, name: 'Умная LED-лампа SmartBulb E27', price: 1490.00, desc: 'Плавная регулировка яркости и цветовой температуры', stock: 50 },
          { id: 2, name: 'ИК-контроллер кондиционера AirHub', price: 2890.00, desc: 'Превращает обычный кондиционер в умный', stock: 25 },
          { id: 3, name: 'Датчик движения MotionSense Pro', price: 2190.00, desc: 'Фиксирует движение до 7 метров', stock: 30 },
          { id: 4, name: 'Умная Wi-Fi розетка PowerPlug', price: 1290.00, desc: 'Дистанционное включение до 16 А', stock: 40 },
          { id: 5, name: 'Датчик открытия дверей и окон', price: 1190.00, desc: 'Контроль дверей и окон', stock: 35 },
          { id: 6, name: 'Умная RGBW LED-лента (5 метров)', price: 3490.00, desc: '16 миллионов оттенков, IP65', stock: 15 },
        ];
        for (const p of seed) {
          if (!existingIds.includes(p.id)) {
            await pool.query(
              'INSERT INTO products (id, name, price, description, stock) VALUES (?, ?, ?, ?, ?)',
              [p.id, p.name, p.price, p.desc, p.stock]
            );
          }
        }
        console.log('➕ Дозаполнены товары до 6 позиций');
      }
    }

    console.log('✅ Таблицы, права администратора и данные готовы');
  } catch (err) {
    console.error('❌ Ошибка при инициализации БД:', err.message);
  }
}
initDb();

// ==================== ЛИМИТЫ ТАРИФОВ ====================
const PLAN_LIMITS = {
  'Старт': 5,
  'Комфорт': 20,
  'Коттедж Pro': 99999,
};

function getDeviceLimit(planName) {
  return PLAN_LIMITS[planName] || 5;
}

async function getUserActiveSubscription(userId) {
  const [rows] = await pool.query(`
    SELECT s.id, s.plan_id, s.started_at, s.expires_at, s.status,
           p.name AS plan_name, p.price AS plan_price, p.description AS plan_description
    FROM subscriptions s
    JOIN plans p ON p.id = s.plan_id
    WHERE s.user_id = ? AND s.status = 'active'
      AND (s.expires_at IS NULL OR s.expires_at > NOW())
    ORDER BY s.id DESC
    LIMIT 1
  `, [userId]);
  return rows[0] || null;
}

// ==================== АВТОПРОДЛЕНИЕ ПОДПИСОК ====================
setInterval(async () => {
  try {
    const [expired] = await pool.query(`
      SELECT s.id, s.user_id, s.plan_id
      FROM subscriptions s
      WHERE s.status = 'active' AND s.expires_at IS NOT NULL AND s.expires_at <= NOW()
    `);

    for (const sub of expired) {
      await pool.query(
        'UPDATE subscriptions SET started_at = NOW(), expires_at = DATE_ADD(NOW(), INTERVAL 1 MONTH) WHERE id = ?',
        [sub.id]
      );
      await logAction(sub.user_id, 'subscription_renewed', `sub=${sub.id}`, null);
      console.log(`🔄 Подписка #${sub.id} продлена на месяц`);
    }
  } catch (err) {
    console.error('Ошибка автопродления:', err.message);
  }
}, 60 * 1000);

// ==================== ЛОГИРОВАНИЕ ====================
async function logAction(userId, action, details, req) {
  try {
    const ip = req ? (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '') : '';
    await pool.query(
      'INSERT INTO logs (user_id, action, details, ip) VALUES (?, ?, ?, ?)',
      [userId || null, action, details || null, String(ip).slice(0, 45)]
    );
  } catch (err) {
    console.error('log error:', err.message);
  }
}

// ==================== MIDDLEWARE ====================
function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login.html');
  }
  next();
}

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

// ==================== API: ПОЛЬЗОВАТЕЛЬ ====================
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

// ==================== РЕГИСТРАЦИЯ / ВХОД ====================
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
    await logAction(userId, 'register', `email=${email}`, req);
    res.redirect('/dashboard');
  } catch (err) {
    res.status(400).send('<h1>Ошибка</h1><p>Пользователь с такой почтой уже существует.</p><a href="/register.html">Назад</a>');
  }
});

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
    await logAction(user.id, 'login', `email=${email}`, req);
    res.redirect('/dashboard');
  } catch (err) {
    res.status(500).send('Ошибка сервера');
  }
});

app.get('/logout', async (req, res) => {
  if (req.session.userId) await logAction(req.session.userId, 'logout', null, req);
  req.session.destroy(() => res.redirect('/'));
});

// ==================== ВОССТАНОВЛЕНИЕ ПАРОЛЯ ====================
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

      const mailRes = await fetch('https://api.resend.com/emails', {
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
    }

    res.json({ success: true, message: 'Если аккаунт с таким email существует, мы отправили на него письмо со ссылкой.' });
  } catch (err) {
    console.error('Ошибка отправки письма:', err.message);
    res.status(500).json({ error: 'Не удалось отправить письмо. Проверьте настройки SMTP.' });
  }
});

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

// ==================== СТРАНИЦЫ ====================
app.get('/dashboard', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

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

// ==================== АДМИНКА ====================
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

app.get('/api/admin/logs', requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT l.id, l.action, l.details, l.ip, l.created_at,
             u.name AS user_name, u.email AS user_email
      FROM logs l
      LEFT JOIN users u ON u.id = l.user_id
      ORDER BY l.id DESC
      LIMIT 100
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки логов' });
  }
});

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  try {
    const [[users]] = await pool.query('SELECT COUNT(*) AS c FROM users');
    const [[devices]] = await pool.query('SELECT COUNT(*) AS c FROM devices');
    const [[orders]] = await pool.query('SELECT COUNT(*) AS c FROM orders');
    const [[subs]] = await pool.query('SELECT COUNT(*) AS c FROM subscriptions');
    res.json({ users: users.c, devices: devices.c, orders: orders.c, subscriptions: subs.c });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка статистики' });
  }
});

app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT o.id, o.total, o.status, o.created_at, u.name AS user_name, u.email AS user_email
      FROM orders o JOIN users u ON u.id = o.user_id
      ORDER BY o.id DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки заказов' });
  }
});

app.get('/api/admin/subscriptions', requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT s.id, s.status, s.started_at, s.expires_at,
             u.name AS user_name, u.email AS user_email, p.name AS plan_name, p.price
      FROM subscriptions s
      JOIN users u ON u.id = s.user_id
      JOIN plans p ON p.id = s.plan_id
      ORDER BY s.id DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки подписок' });
  }
});

app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req, res) => {
  const targetId = Number(req.params.id);
  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 4) {
    return res.status(400).json({ error: 'Пароль должен быть не короче 4 символов' });
  }
  try {
    const hashed = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashed, targetId]);
    await logAction(req.session.userId, 'admin_reset_password', `target=${targetId}`, req);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Не удалось обновить пароль' });
  }
});

app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.session.userId) {
    return res.status(400).json({ error: 'Нельзя удалить главный аккаунт администратора' });
  }
  try {
    await pool.query('DELETE FROM devices WHERE user_id = ?', [targetId]);
    await pool.query('DELETE FROM users WHERE id = ?', [targetId]);
    await logAction(req.session.userId, 'admin_delete_user', `target=${targetId}`, req);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка при удалении аккаунта' });
  }
});

// ==================== ТАРИФЫ / ПОДПИСКИ ====================
app.get('/api/plans', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM plans ORDER BY id ASC');
  res.json(rows);
});

app.get('/api/my-subscription', requireAuth, async (req, res) => {
  try {
    const sub = await getUserActiveSubscription(req.session.userId);
    res.json({
      subscription: sub ? {
        id: sub.id,
        planId: sub.plan_id,
        planName: sub.plan_name,
        planPrice: sub.plan_price,
        planDescription: sub.plan_description,
        startedAt: sub.started_at,
        expiresAt: sub.expires_at,
      } : null
    });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки подписки' });
  }
});

app.post('/api/subscribe/:planId', requireAuth, async (req, res) => {
  const planId = Number(req.params.planId);
  if (!Number.isInteger(planId)) return res.status(400).json({ error: 'Неверный ID тарифа' });

  try {
    const [planRows] = await pool.query('SELECT * FROM plans WHERE id = ?', [planId]);
    if (planRows.length === 0) return res.status(404).json({ error: 'Тариф не найден' });

    const plan = planRows[0];

    const active = await getUserActiveSubscription(req.session.userId);
    if (active) {
      const expStr = active.expires_at
        ? new Date(active.expires_at).toLocaleDateString('ru-RU')
        : '—';
      return res.status(400).json({
        error: `У вас уже активна подписка «${active.plan_name}» до ${expStr}. Дождитесь окончания или отмените её в личном кабинете.`
      });
    }

    await pool.query(
      'INSERT INTO subscriptions (user_id, plan_id, expires_at, status) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 MONTH), ?)',
      [req.session.userId, planId, 'active']
    );
    await logAction(req.session.userId, 'subscribe', `plan=${plan.name}`, req);

    res.json({ ok: true, planName: plan.name });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Ошибка подписки' });
  }
});

app.post('/api/subscriptions/cancel', requireAuth, async (req, res) => {
  try {
    const active = await getUserActiveSubscription(req.session.userId);
    if (!active) return res.status(400).json({ error: 'Нет активной подписки' });

    await pool.query('UPDATE subscriptions SET status = ? WHERE id = ?', ['cancelled', active.id]);
    await logAction(req.session.userId, 'cancel_subscription', `sub=${active.id}`, req);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка отмены' });
  }
});

app.get('/api/my-subscriptions', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT s.id, p.name, p.price, s.started_at, s.expires_at, s.status
      FROM subscriptions s JOIN plans p ON p.id = s.plan_id
      WHERE s.user_id = ? ORDER BY s.id DESC
    `, [req.session.userId]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки подписок' });
  }
});

// ==================== ТОВАРЫ / ЗАКАЗЫ ====================
app.get('/api/products', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM products ORDER BY id ASC');
  res.json(rows);
});

app.post('/api/orders', requireAuth, async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Корзина пуста' });
  }
  try {
    let total = 0;
    const details = [];
    for (const item of items) {
      const [prod] = await pool.query('SELECT id, price FROM products WHERE id = ?', [item.product_id]);
      if (prod.length === 0) return res.status(400).json({ error: 'Товар не найден' });
      const price = Number(prod[0].price);
      total += price * item.quantity;
      details.push({ product_id: item.product_id, quantity: item.quantity, price });
    }
    const [order] = await pool.query(
      'INSERT INTO orders (user_id, total, status) VALUES (?, ?, ?)',
      [req.session.userId, total, 'new']
    );
    const orderId = order.insertId;
    for (const d of details) {
      await pool.query(
        'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)',
        [orderId, d.product_id, d.quantity, d.price]
      );
    }
    await logAction(req.session.userId, 'create_order', `order=${orderId} total=${total}`, req);
    res.json({ ok: true, orderId, total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Ошибка оформления заказа' });
  }
});

app.get('/api/my-orders', requireAuth, async (req, res) => {
  try {
    const [orders] = await pool.query(
      'SELECT id, total, status, created_at FROM orders WHERE user_id = ? ORDER BY id DESC',
      [req.session.userId]
    );
    for (const o of orders) {
      const [items] = await pool.query(`
        SELECT oi.quantity, oi.price, p.name
        FROM order_items oi JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = ?
      `, [o.id]);
      o.items = items;
    }
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки заказов' });
  }
});

// ==================== УСТРОЙСТВА ПОЛЬЗОВАТЕЛЯ ====================
app.get('/api/my-devices', requireAuth, async (req, res) => {
  try {
    const [devices] = await pool.query(
      'SELECT id, name, type, status FROM devices WHERE user_id = ? ORDER BY id DESC',
      [req.session.userId]
    );
    const sub = await getUserActiveSubscription(req.session.userId);
    const limit = getDeviceLimit(sub ? sub.plan_name : 'Старт');

    res.json({
      userName: req.session.userName,
      devices,
      subscription: sub ? {
        planName: sub.plan_name,
        planPrice: sub.plan_price,
        planDescription: sub.plan_description,
        expiresAt: sub.expires_at,
        planId: sub.plan_id,
      } : null,
      deviceLimit: limit,
      deviceCount: devices.length,
    });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка загрузки устройств' });
  }
});

app.post('/api/my-devices', requireAuth, async (req, res) => {
  const { name, type } = req.body;
  if (!name) return res.status(400).json({ error: 'Укажите название' });
  try {
    const sub = await getUserActiveSubscription(req.session.userId);
    const limit = getDeviceLimit(sub ? sub.plan_name : 'Старт');

    const [[{ c }]] = await pool.query(
      'SELECT COUNT(*) AS c FROM devices WHERE user_id = ?',
      [req.session.userId]
    );
    if (c >= limit) {
      return res.status(403).json({
        error: `Достигнут лимит устройств (${limit}) на тарифе «${sub ? sub.plan_name : 'Старт'}». Оформите подписку повыше в разделе «Тарифы».`
      });
    }

    const [result] = await pool.query(
      'INSERT INTO devices (name, type, status, user_id) VALUES (?, ?, ?, ?)',
      [name, type || 'device', 'off', req.session.userId]
    );
    await logAction(req.session.userId, 'add_device', `name=${name}`, req);
    res.json({ id: result.insertId, name, type: type || 'device', status: 'off' });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка добавления устройства' });
  }
});

app.post('/api/devices/:id/toggle', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    const [rows] = await pool.query(
      'SELECT id, status FROM devices WHERE id = ? AND user_id = ?',
      [id, req.session.userId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const newStatus = rows[0].status === 'on' ? 'off' : 'on';
    await pool.query('UPDATE devices SET status = ? WHERE id = ?', [newStatus, id]);
    await logAction(req.session.userId, 'toggle_device', `device=${id} status=${newStatus}`, req);
    res.json({ id, status: newStatus });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error' });
  }
});

app.delete('/api/my-devices/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    await pool.query('DELETE FROM devices WHERE id = ? AND user_id = ?', [id, req.session.userId]);
    await logAction(req.session.userId, 'delete_device', `device=${id}`, req);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка удаления устройства' });
  }
});

// ==================== СТАРТ СЕРВЕРА ====================
app.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Сервер запущен на порту ${port}`);
});
