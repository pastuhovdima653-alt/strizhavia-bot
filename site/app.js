// Стриж Авиабилеты — лендинг. Минимальный JS: год в подвале и отправка формы.
(function () {
  'use strict';

  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  var BOT_URL = 'https://t.me/SakhalinTenderDesk2026Bot';

  // Endpoint формы. На Spru Pages это /f/<name>. На Cloudflare Pages /f/ не существует —
  // задайте window.SPRU_FORM_ENDPOINT (см. README репозитория), иначе показывается
  // запасной вариант со ссылкой на бота.
  function setupForm(formId, statusId, opts) {
    var form = document.getElementById(formId);
    var status = document.getElementById(statusId);
    if (!form || !status) return;

    var endpoint = window.SPRU_FORM_ENDPOINT || form.getAttribute('action') || opts.defaultEndpoint;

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
        form.innerHTML = '<h3>Готово</h3><p class="form__status ok">' + opts.success + '</p>';
        status.textContent = '';
      }).catch(function () {
        status.className = 'form__status err';
        status.textContent = opts.errorText;
        var link = document.createElement('a');
        link.href = BOT_URL;
        link.rel = 'noopener';
        link.target = '_blank';
        link.textContent = opts.linkText || ' Открыть бота';
        status.appendChild(link);
        if (btn) btn.disabled = false;
      });
    });
  }

  setupForm('join-form', 'jf-status', {
    defaultEndpoint: '/f/subscribe',
    success: 'Заявка отправлена. Мы напишем вам в Telegram или на e-mail и напомним о подписке.',
    errorText: 'Не удалось отправить форму прямо сейчас. Откройте бота — он спросит маршрут и даты сам:',
    linkText: ' Открыть бота'
  });

  setupForm('request-form', 'rf-status', {
    defaultEndpoint: '/f/request',
    success: 'Заявка отправлена, мы её рассмотрим.',
    errorText: 'Не удалось отправить заявку прямо сейчас. Напишите боту в Telegram — он передаст обращение нам:',
    linkText: ' Написать в Telegram'
  });
})();
