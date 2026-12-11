// Стриж Авиабилеты — лендинг. Минимальный JS: год в подвале и отправка формы.
(function () {
  'use strict';

  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  var form = document.getElementById('join-form');
  var status = document.getElementById('jf-status');
  if (!form || !status) return;

  var BOT_URL = 'https://t.me/SakhalinTenderDesk2026Bot';
  // Endpoint формы. На Spru Pages это /f/<name>. На Cloudflare Pages /f/ не существует —
  // задайте window.SPRU_FORM_ENDPOINT (см. README репозитория), иначе показывается
  // запасной вариант со ссылкой на бота.
  var endpoint = window.SPRU_FORM_ENDPOINT || form.getAttribute('action') || '/f/subscribe';

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = form.querySelector('button[type="submit"]');
    status.className = 'form__status';
    status.textContent = 'Отправляем…';
    if (btn) btn.disabled = true;

    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams(new FormData(form)).toString()
    }).then(function (res) {
      if (!res.ok) throw new Error('bad status ' + res.status);
      form.innerHTML = '<h3>Готово</h3><p class="form__status ok">Заявка отправлена. Мы напишем вам в Telegram или на e-mail и напомним о подписке.</p>';
      status.textContent = '';
    }).catch(function () {
      status.className = 'form__status err';
      status.textContent = 'Не удалось отправить форму прямо сейчас. Откройте бота — он спросит маршрут и даты сам:';
      var link = document.createElement('a');
      link.href = BOT_URL;
      link.rel = 'noopener';
      link.textContent = ' Открыть бота';
      status.appendChild(link);
      if (btn) btn.disabled = false;
    });
  });
})();
