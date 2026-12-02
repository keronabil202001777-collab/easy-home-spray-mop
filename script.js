(function () {
  const ARABIC_DIGITS = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
  };

  function toWesternDigits(str) {
    return String(str || '').replace(/[٠-٩۰-۹]/g, (c) => ARABIC_DIGITS[c] || c);
  }

  function normalizeEgyptPhone(raw) {
    const digits = toWesternDigits(raw).replace(/\D/g, '');
    if (digits.startsWith('20') && digits.length >= 12) return '0' + digits.slice(2, 12);
    if (digits.startsWith('0') && digits.length >= 11) return digits.slice(0, 11);
    return digits;
  }

  function isValidEgyptPhone(raw) {
    const local = normalizeEgyptPhone(raw);
    return /^01[0125]\d{8}$/.test(local);
  }

  function getCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : '';
  }

  function cleanParam(val) {
    const v = String(val || '').trim();
    return /^(\{\{.*\}\}|__.*__)$/.test(v) ? '' : v;
  }

  function formatNameAndId(name, id) {
    if (name && id && name !== id) return `${name} (${id})`;
    return name || id || '';
  }

  function getTrackingParams() {
    const params = new URLSearchParams(window.location.search);
    const utmSource = cleanParam(params.get('utm_source'));
    const campaignName = cleanParam(params.get('campaign_name') || params.get('utm_campaign'));
    const campaignId = cleanParam(params.get('campaign_id'));
    const adsetName = cleanParam(params.get('adset_name'));
    const adsetId = cleanParam(params.get('adset_id') || params.get('adset'));
    const adName = cleanParam(params.get('ad_name') || params.get('utm_content'));
    const adId = cleanParam(params.get('ad_id'));

    const adsetLabel = formatNameAndId(adsetName, adsetId);
    const adLabel = formatNameAndId(adName, adId);
    const combinedAdset = [
      adsetLabel ? `Adset: ${adsetLabel}` : '',
      adLabel ? `Ad: ${adLabel}` : ''
    ].filter(Boolean).join(' | ');

    return {
      utm_source: utmSource,
      utm_campaign: formatNameAndId(campaignName, campaignId),
      utm_content: adLabel,
      campaign_id: campaignId,
      adset_name: adsetName,
      adset_id: adsetId,
      ad_name: adName,
      ad_id: adId,
      adset: combinedAdset,
      fbc: getCookie('_fbc'),
      fbp: getCookie('_fbp'),
      sourceUrl: window.location.href
    };
  }

  function trackFbq(eventName, data, eventID) {
    if (typeof window.fbq === 'function') {
      if (eventID) {
        window.fbq('track', eventName, data || {}, { eventID });
      } else {
        window.fbq('track', eventName, data || {});
      }
    }
  }

  // Fire ViewContent on load
  trackFbq('ViewContent', {
    content_name: 'الموب الرشّاشة (Spray Mop) - Easy Home',
    currency: 'EGP',
    value: 399
  });

  // Gallery thumbnails
  const mainImg = document.getElementById('heroMainImage');
  const thumbBtns = document.querySelectorAll('.thumb-btn');
  thumbBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const src = btn.getAttribute('data-src');
      if (mainImg && src) mainImg.src = src;
      thumbBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // FAQ accordion
  document.querySelectorAll('.faq-question').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.closest('.faq-item').classList.toggle('open');
    });
  });

  // Bundle selection
  let selectedQty = 1;
  let selectedPrice = 399;
  const bundleCards = document.querySelectorAll('.bundle-card');
  const summaryQtyLabel = document.getElementById('summaryQtyLabel');
  const summaryTotalPrice = document.getElementById('summaryTotalPrice');

  function updateBundleUI(qty, price) {
    selectedQty = qty;
    selectedPrice = price;
    if (summaryQtyLabel) {
      summaryQtyLabel.textContent = qty === 2
        ? 'قطعتين (Spray Mop) + 4 فوط مايكرو فايبر هدية'
        : 'قطعة واحدة (Spray Mop) + 2 فوطة مايكرو فايبر هدية';
    }
    if (summaryTotalPrice) {
      summaryTotalPrice.textContent = `${price} ج.م`;
    }
  }

  bundleCards.forEach((card) => {
    card.addEventListener('click', () => {
      bundleCards.forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = true;
      const qty = parseInt(card.getAttribute('data-qty') || '1', 10);
      const price = parseInt(card.getAttribute('data-price') || '399', 10);
      updateBundleUI(qty, price);
    });
  });

  // Abandoned Lead Capture (debounced)
  const nameInput = document.getElementById('customerName');
  const phoneInput = document.getElementById('customerPhone');
  const cityInput = document.getElementById('customerCity');
  const addressInput = document.getElementById('customerAddress');
  const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let abandonedTimer = null;
  let orderSubmitted = false;
  let initiatedCheckout = false;

  let lastSentSignature = '';

  function buildAbandonedPayload() {
    const phone = phoneInput ? phoneInput.value : '';
    if (!isValidEgyptPhone(phone)) return null;
    const tracking = getTrackingParams();
    return {
      name: nameInput ? nameInput.value.trim() : '',
      phone: normalizeEgyptPhone(phone),
      city: cityInput ? cityInput.value : '',
      address: addressInput ? addressInput.value.trim() : '',
      quantity: selectedQty,
      adset: tracking.adset,
      sessionId
    };
  }

  function sendAbandonedLead(useBeacon = false) {
    if (orderSubmitted) return;
    const payload = buildAbandonedPayload();
    if (!payload) return;

    const sig = `${payload.phone}|${payload.name}|${payload.city}|${payload.address}|${payload.quantity}`;
    if (sig === lastSentSignature) return;
    lastSentSignature = sig;

    const json = JSON.stringify(payload);
    if (useBeacon && navigator.sendBeacon) {
      const blob = new Blob([json], { type: 'application/json' });
      navigator.sendBeacon('/api/record-abandoned-lead', blob);
      return;
    }

    fetch('/api/record-abandoned-lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json,
      keepalive: true
    }).catch(() => {});
  }

  function scheduleAbandonedLeadCapture(delayMs = 2500) {
    if (orderSubmitted) return;
    clearTimeout(abandonedTimer);
    abandonedTimer = setTimeout(() => sendAbandonedLead(false), delayMs);
  }

  [nameInput, phoneInput, cityInput, addressInput].forEach((el) => {
    if (!el) return;
    const onFieldActivity = (isImmediate) => {
      if (!initiatedCheckout) {
        initiatedCheckout = true;
        trackFbq('InitiateCheckout', {
          currency: 'EGP',
          value: selectedPrice,
          num_items: selectedQty
        });
      }
      scheduleAbandonedLeadCapture(isImmediate ? 400 : 2500);
    };
    el.addEventListener('input', () => onFieldActivity(false));
    el.addEventListener('change', () => onFieldActivity(true));
    el.addEventListener('blur', () => onFieldActivity(true));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(abandonedTimer);
      sendAbandonedLead(true);
    }
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(abandonedTimer);
    sendAbandonedLead(true);
  });

  // Form Submission
  const orderForm = document.getElementById('orderForm');
  const formError = document.getElementById('formError');
  const submitBtn = document.getElementById('submitBtn');
  const orderSuccess = document.getElementById('orderSuccess');
  const successDetails = document.getElementById('successDetails');
  const newOrderBtn = document.getElementById('newOrderBtn');

  function showError(msg) {
    if (!formError) return;
    formError.textContent = msg;
    formError.hidden = false;
  }

  function clearError() {
    if (!formError) return;
    formError.textContent = '';
    formError.hidden = true;
  }

  if (orderForm) {
    orderForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearError();

      const name = nameInput.value.trim();
      const phone = normalizeEgyptPhone(phoneInput.value);
      const city = cityInput.value.trim();
      const address = addressInput.value.trim();

      if (name.length < 2) {
        showError('من فضلك اكتبي اسمك بالكامل.');
        nameInput.focus();
        return;
      }
      if (!isValidEgyptPhone(phone)) {
        showError('من فضلك اكتبي رقم موبايل مصري صحيح مكوّن من 11 رقم (يبدأ بـ 010 أو 011 أو 012 أو 015).');
        phoneInput.focus();
        return;
      }
      if (!city) {
        showError('من فضلك اختاري المحافظة.');
        cityInput.focus();
        return;
      }
      if (address.length < 5) {
        showError('من فضلك اكتبي العنوان بالتفصيل عشان المندوب يوصلك بسهولة.');
        addressInput.focus();
        return;
      }

      const eventId = `order_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const tracking = getTrackingParams();

      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري تسجيل طلبك...';

      try {
        const res = await fetch('/api/create-cod-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            phone,
            city,
            address,
            quantity: selectedQty,
            eventId,
            ...tracking
          })
        });
        const data = await res.json();

        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'حصلت مشكلة أثناء تسجيل الطلب.');
        }

        orderSubmitted = true;
        clearTimeout(abandonedTimer);

        trackFbq('Purchase', {
          currency: 'EGP',
          value: selectedPrice,
          content_name: 'الموب الرشّاشة (Spray Mop) - Easy Home',
          num_items: selectedQty
        }, eventId);

        orderForm.hidden = true;
        orderSuccess.hidden = false;
        successDetails.innerHTML = `
          <div>الاسم: ${name}</div>
          <div>الموبايل: ${phone}</div>
          <div>المحافظة: ${city}</div>
          <div>الكمية: ${selectedQty === 2 ? 'قطعتين + 4 فوط مايكرو فايبر هدية' : 'قطعة واحدة + 2 فوطة مايكرو فايبر هدية'} — الإجمالي: ${selectedPrice} ج.م (شحن مجاني)</div>
        `;
      } catch (err) {
        showError(err.message || 'تعذر إرسال الطلب، حاولي تاني.');
      } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check-circle"></i> <span>تأكيد الطلب الآن — الدفع عند الاستلام</span>';
      }
    });
  }

  if (newOrderBtn) {
    newOrderBtn.addEventListener('click', () => {
      orderSubmitted = false;
      orderForm.reset();
      orderForm.hidden = false;
      orderSuccess.hidden = true;
    });
  }
})();
