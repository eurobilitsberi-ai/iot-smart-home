const express = require('express');
const mysql = require('mysql2/promise');
const path = require('path'); // <-- Добавили для работы с путями

const app = express();
const port = process.env.PORT || 3000;

// --- НАСТРОЙКА ПОСРЕДНИКОВ (MIDDLEWARE) ---
app.use(express.urlencoded({ extended: true })); // Чтобы читать данные из HTML-форм
app.use(express.json()); // Чтобы читать JSON (на всякий случай)
app.use(express.static('public')); // <-- ГЛАВНАЯ СТРОКА: отдаем файлы из папки public

// --- ПОДКЛЮЧЕНИЕ К БАЗЕ ДАННЫХ ---
const pool = mysql.createPool(process.env.DATABASE_URL || 'mysql://root:password@localhost:3306/smart_home');

// Функция для создания таблиц при старте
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
    console.log('✅ Таблица users готова');
  } catch (err) {
    console.error('❌ Ошибка при создании таблицы:', err.message);
  }
}
initDb();

// --- МАРШРУТЫ (ROUTES) ---

// Главная страница (если файла index.html нет, отдаст это сообщение)
app.get('/', (req, res) => {
  res.send('<h1>Мой умный дом</h1><p>Сайт работает!</p><a href="/register.html">Регистрация</a>');
});

// Обработка регистрации (данные приходят из формы в register.html)
app.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  try {
    await pool.query('INSERT INTO users (name, email, password) VALUES (?, ?, ?)', [name, email, password]);
    res.send(`<h1>Успех!</h1><p>Пользователь ${name} зарегистрирован.</p><a href="/login.html">Войти</a>`);
  } catch (err) {
    res.status(400).send(`<h1>Ошибка</h1><p>Пользователь с такой почтой уже существует.</p><a href="/register.html">Назад</a>`);
  }
});

// Обработка входа (данные приходят из формы в login.html)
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

// --- ЗАПУСК СЕРВЕРА ---
app.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Сервер запущен на порту ${port}`);
});
