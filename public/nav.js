async function updateNavbar() {
  const nav = document.querySelector('.nav-links');
  if (!nav) return;

  try {
    const res = await fetch('/api/me');
    const data = await res.json();

    if (data.authenticated) {
      // Удаляем кнопки "Вход" и "Кабинет", если они были нарисованы статически
      nav.querySelectorAll('a[href="/login.html"], a[href="/register.html"], a[href="/dashboard"], a[href="/logout"]').forEach(el => el.remove());

      nav.insertAdjacentHTML('beforeend', `
        <a href="/admin">Пользователи</a>
        <a href="/dashboard" class="btn">Кабинет (${data.userName})</a>
        <a href="/logout" class="btn btn-outline">Выйти</a>
      `);
    }
  } catch (e) {
    console.error('Ошибка проверки сессии:', e);
  }
}

document.addEventListener('DOMContentLoaded', updateNavbar);
