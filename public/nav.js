// ===== Корзина =====
function getCart() {
  try { return JSON.parse(localStorage.getItem('cart') || '[]'); }
  catch { return []; }
}

function saveCart(cart) {
  localStorage.setItem('cart', JSON.stringify(cart));
  updateCartBadge();
}

function addToCart(item) {
  const cart = getCart();
  const existing = cart.find(c => c.kind === item.kind && c.id === item.id);
  if (existing) existing.qty += 1;
  else cart.push({ ...item, qty: 1 });
  saveCart(cart);
  alert(`«${item.name}» добавлен в корзину`);
}

function updateCartBadge() {
  const badge = document.getElementById('cart-badge');
  if (!badge) return;
  const count = getCart().reduce((s, i) => s + i.qty, 0);
  badge.textContent = count;
  badge.style.display = count > 0 ? 'inline-block' : 'none';
}

// ===== Навбар =====
async function updateNavbar() {
  const nav = document.querySelector('.nav-links');
  if (!nav) return;

  // Корзина (ссылка на главную с якорем #cart)
  if (!document.getElementById('cart-link')) {
    nav.insertAdjacentHTML('beforeend', `
      <a href="/#cart" id="cart-link" style="position:relative;font-size:1.2rem;text-decoration:none;" title="Корзина">
        🛒
        <span id="cart-badge" style="
          position:absolute; top:-6px; right:-10px;
          background:#ef4444; color:#fff; font-size:0.7rem;
          padding:1px 6px; border-radius:999px; display:none;
          font-weight:700;
        ">0</span>
      </a>
    `);
  }
  updateCartBadge();

  try {
    const res = await fetch('/api/me');
    const data = await res.json();

    if (data.authenticated) {
      nav.querySelectorAll('a[href="/login.html"], a[href="/register.html"], a[href="/dashboard"], a[href="/logout"]').forEach(el => el.remove());

      nav.insertAdjacentHTML('beforeend', `
        ${data.role === 'admin' ? '<a href="/admin">Пользователи</a>' : ''}
        <a href="/dashboard" class="btn">Кабинет (${data.userName})</a>
        <a href="/logout" class="btn btn-outline">Выйти</a>
      `);
    }
  } catch (e) {
    console.error('Ошибка проверки сессии:', e);
  }
}

document.addEventListener('DOMContentLoaded', updateNavbar);
