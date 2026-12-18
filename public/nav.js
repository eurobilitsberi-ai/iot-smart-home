let isUserAuthenticated = false;
let currentUserPlan = null;

function getCart() {
  try {
    return JSON.parse(localStorage.getItem('smart_home_cart')) || [];
  } catch {
    return [];
  }
}

function saveCart(cart) {
  localStorage.setItem('smart_home_cart', JSON.stringify(cart));
  renderCartUI();
}

// Добавление товара или тарифа в корзину
window.addToCart = function(item) {
  if (!isUserAuthenticated) {
    alert('Покупать тарифы и устройства могут только зарегистрированные пользователи. Пожалуйста, войдите или создайте аккаунт.');
    window.location.href = '/login.html';
    return;
  }

  let cart = getCart();

  if (item.type === 'plan') {
    // Проверка: нет ли уже активного платного тарифа на аккаунте
    if (currentUserPlan && currentUserPlan.sub_id) {
      const exp = new Date(currentUserPlan.expires_at).toLocaleDateString('ru-RU');
      alert(`У вас уже подключён тариф «${currentUserPlan.name}» до ${exp}. Повторная покупка недоступна до окончания календарного месяца.`);
      return;
    }

    // Проверка: нет ли уже тарифа в самой корзине
    if (cart.some(i => i.type === 'plan')) {
      alert('В корзине уже выбран один тариф. Нельзя добавить несколько тарифов одновременно.');
      openCartDrawer();
      return;
    }

    cart.push({ ...item, qty: 1 });
  } else {
    const existing = cart.find(i => i.type === 'product' && i.name === item.name);
    if (existing) {
      existing.qty += 1;
    } else {
      cart.push({ ...item, qty: 1 });
    }
  }

  saveCart(cart);
  openCartDrawer();
};

window.removeFromCart = function(index) {
  const cart = getCart();
  cart.splice(index, 1);
  saveCart(cart);
};

window.changeQty = function(index, delta) {
  const cart = getCart();
  if (!cart[index] || cart[index].type === 'plan') return;
  cart[index].qty += delta;
  if (cart[index].qty <= 0) cart.splice(index, 1);
  saveCart(cart);
};

function openCartDrawer() {
  document.getElementById('cart-drawer-overlay')?.classList.add('open');
}

function closeCartDrawer() {
  document.getElementById('cart-drawer-overlay')?.classList.remove('open');
}

function renderCartUI() {
  const cart = getCart();
  const totalQty = cart.reduce((sum, i) => sum + i.qty, 0);
  const totalPrice = cart.reduce((sum, i) => sum + i.price * i.qty, 0);

  const badge = document.getElementById('cart-badge');
  if (badge) {
    badge.textContent = totalQty;
    badge.style.display = totalQty > 0 ? 'inline-flex' : 'none';
  }

  const listEl = document.getElementById('cart-items-list');
  const totalEl = document.getElementById('cart-total-price');
  if (!listEl || !totalEl) return;

  if (cart.length === 0) {
    listEl.innerHTML = '<p style="color:#64748b; text-align:center; padding: 40px 0;">Корзина пока пуста</p>';
    totalEl.textContent = '0 ₽';
    return;
  }

  listEl.innerHTML = cart.map((item, idx) => `
    <div style="display:flex; justify-content:space-between; align-items:center; padding:12px 0; border-bottom:1px solid #e2e8f0; gap:10px;">
      <div>
        <div style="font-weight:600; font-size:0.95rem;">${item.name}</div>
        <div style="font-size:0.82rem; color:#64748b;">
          ${item.type === 'plan' ? '📅 Календарная подписка на 1 месяц' : `${item.price.toLocaleString('ru-RU')} ₽ / шт.`}
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        ${item.type === 'product' ? `
          <button onclick="changeQty(${idx}, -1)" style="width:26px;height:26px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;">-</button>
          <span style="font-weight:600;min-width:18px;text-align:center;">${item.qty}</span>
          <button onclick="changeQty(${idx}, 1)" style="width:26px;height:26px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;">+</button>
        ` : ''}
        <button onclick="removeFromCart(${idx})" title="Удалить" style="border:none;background:none;color:#ef4444;cursor:pointer;font-size:1.1rem;margin-left:4px;">✕</button>
      </div>
    </div>
  `).join('');

  totalEl.textContent = `${totalPrice.toLocaleString('ru-RU')} ₽`;
}

async function checkoutCart() {
  const cart = getCart();
  if (cart.length === 0) return;

  const btn = document.getElementById('checkout-btn');
  btn.disabled = true;
  btn.textContent = 'Оформляем...';

  try {
    const res = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: cart })
    });
    const data = await res.json();

    if (!res.ok) {
      alert(data.error || 'Ошибка оформления заказа');
    } else {
      localStorage.removeItem('smart_home_cart');
      renderCartUI();
      closeCartDrawer();
      alert('✅ Оплата прошла успешно! Подписка и покупки активированы в личном кабинете.');
      window.location.href = '/dashboard';
    }
  } catch (err) {
    alert('Ошибка сети при оформлении заказа');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Оплатить заказ';
  }
}

function injectCartDrawer() {
  if (document.getElementById('cart-drawer-overlay')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <style>
      #cart-drawer-overlay {
        position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55);
        backdrop-filter: blur(4px); z-index: 2000; display: none; justify-content: flex-end;
      }
      #cart-drawer-overlay.open { display: flex; }
      #cart-drawer {
        width: 100%; max-width: 400px; background: #fff; height: 100%;
        padding: 24px; display: flex; flex-direction: column;
        box-shadow: -10px 0 30px rgba(0,0,0,0.15);
      }
    </style>
    <div id="cart-drawer-overlay" onclick="if(event.target===this) closeCartDrawer()">
      <div id="cart-drawer">
        <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:16px; border-bottom:1px solid #e2e8f0;">
          <h3 style="font-size:1.25rem; font-weight:800;">🛒 Ваша корзина</h3>
          <button onclick="closeCartDrawer()" style="border:none;background:none;font-size:1.4rem;cursor:pointer;color:#64748b;">✕</button>
        </div>
        <div id="cart-items-list" style="flex-grow:1; overflow-y:auto; margin: 12px 0;"></div>
        <div style="border-top:1px solid #e2e8f0; padding-top:16px;">
          <div style="display:flex; justify-content:space-between; font-size:1.15rem; font-weight:800; margin-bottom:16px;">
            <span>Итого:</span>
            <span id="cart-total-price">0 ₽</span>
          </div>
          <button id="checkout-btn" onclick="checkoutCart()" class="btn" style="width:100%; padding:14px;">Оплатить заказ</button>
        </div>
      </div>
    </div>
  `);
}

async function updateNavbar() {
  const nav = document.querySelector('.nav-links');
  if (!nav) return;

  injectCartDrawer();

  try {
    const res = await fetch('/api/me');
    const data = await res.json();
    isUserAuthenticated = Boolean(data.authenticated);
    currentUserPlan = data.plan || null;

    if (data.authenticated) {
      nav.querySelectorAll('a[href="/login.html"], a[href="/register.html"], a[href="/dashboard"], a[href="/logout"]').forEach(el => el.remove());

      if (data.role === 'admin') {
        nav.insertAdjacentHTML('beforeend', `<a href="/admin">Админка</a>`);
      }

      nav.insertAdjacentHTML('beforeend', `
        <a href="/dashboard" class="btn">Кабинет (${data.userName})</a>
        <a href="/logout" class="btn btn-outline">Выйти</a>
      `);
    }

    // Иконка корзины справа в шапке
    nav.insertAdjacentHTML('beforeend', `
      <button onclick="isUserAuthenticated ? openCartDrawer() : (alert('Корзина доступна только авторизованным пользователям'), location.href='/login.html')"
              title="Корзина"
              style="position:relative; background:#f1f5f9; border:1px solid #e2e8f0; border-radius:10px; padding:9px 13px; cursor:pointer; font-size:1.1rem; display:inline-flex; align-items:center;">
        🛒
        <span id="cart-badge" style="display:none; position:absolute; top:-6px; right:-6px; background:#0ea5e9; color:#fff; font-size:0.72rem; font-weight:700; min-width:19px; height:19px; border-radius:999px; align-items:center; justify-content:center; padding:0 5px;">0</span>
      </button>
    `);

    renderCartUI();
  } catch (e) {
    console.error('Ошибка навигации:', e);
  }
}

document.addEventListener('DOMContentLoaded', updateNavbar);
