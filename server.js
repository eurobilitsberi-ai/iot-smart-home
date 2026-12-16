require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');

const app = express();
const port = process.env.PORT || 3000;

// Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static('public'));

// Подключение к MySQL (из .env)
const pool = mysql.createPool({
  host: process.env.MYSQLHOST || process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.MYSQLPORT || process.env.DB_PORT || 3306),
  user: process.env.MYSQLUSER || process.env.DB_USER || 'root',
  password: process.env.MYSQLPASSWORD || process.env.DB_PASSWORD || '',
  database: process.env.MYSQLDATABASE || process.env.DB_NAME || 'railway',
  allowPublicKeyRetrieval: true, // <-- ДОБАВИТЬ ЭТУ СТРОКУ
});

// Создание таблиц при старте
async function initDb() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS devices (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        type VARCHAR(50),
        status VARCHAR(20) DEFAULT 'off',
        user_id INT,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    console.log('✅ Таблицы готовы');
  } catch (err) {
    console.error('❌ Ошибка при создании таблицы:', err.message);
  }
}
initDb();

// Главная
app.get('/', (req, res) => {
  res.send('<h1>Мой умный дом</h1><p>Сайт работает!</p><a href="/register.html">Регистрация</a>');
});

// Устройства
app.get('/devices', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM devices');
    res.json(rows);
  } catch (err) {
    console.error(err);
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
    console.error(err);
    res.status(500).json({ error: 'Database error' });
  }
});

// Регистрация
app.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  try {
    await pool.query('INSERT INTO users (name, email, password) VALUES (?, ?, ?)', [name, email, password]);
    res.send(`<h1>Успех!</h1><p>Пользователь ${name} зарегистрирован.</p><a href="/login.html">Войти</a>`);
  } catch (err) {
    res.status(400).send(`<h1>Ошибка</h1><p>Пользователь с такой почтой уже существует.</p><a href="/register.html">Назад</a>`);
  }
});

// Вход
app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ? AND password = ?', [email, password]);
    if (rows.length > 0) {
      const user = rows[0];
      res.send(`<h1>Добро пожаловать, ${user.name}!</h1><p>Ваша почта: ${user.email}</p>`);
    } else {
      res.status(401).send(`<h1>Ошибка</h1><p>Неверная почта или пароль.</p><a href="/login.html">Назад</a>`);
    }
  } catch (err) {
    res.status(500).send('Ошибка сервера');
  }
});

// Запуск
app.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Сервер запущен на порту ${port}`);
});