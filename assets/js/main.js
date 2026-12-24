/* ============================================================
   MIRAJ Recouvrement — assets/js/main.js
   Interactions accessibles, sans inline JS (CSP script-src 'self')
   ============================================================ */

'use strict';

(function () {
  const PAGE_LOADED_AT = Date.now();

  // ---------- Navigation mobile ----------
  const menuToggle = document.getElementById('menuToggle');
  const primaryNav = document.getElementById('primaryNav');

  function setMenuOpen(open) {
    if (!menuToggle || !primaryNav) return;
    primaryNav.classList.toggle('open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
    document.body.style.overflow = open ? 'hidden' : '';
  }

  if (menuToggle && primaryNav) {
    menuToggle.addEventListener('click', () => {
      setMenuOpen(!primaryNav.classList.contains('open'));
    });
    primaryNav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        if (window.innerWidth <= 960) setMenuOpen(false);
      });
    });
  }

  // Sous-menu "Expertises" (mobile)
  const servicesHasSub = document.getElementById('servicesHasSub');
  if (servicesHasSub) {
    servicesHasSub.addEventListener('click', (e) => {
      if (window.innerWidth <= 960 && e.target.closest('.has-sub') === servicesHasSub && !e.target.closest('.sub-menu a')) {
        e.preventDefault();
        servicesHasSub.classList.toggle('open');
      }
    });
  }

  // ---------- Onglets Expertises + navigation clavier + hash ----------
  const tabBtns = Array.from(document.querySelectorAll('.tab-btn'));

  function activateTab(tabName) {
    const btn = document.getElementById('tab-' + tabName);
    const panel = document.getElementById('panel-' + tabName);
    if (!btn || !panel) return;
    tabBtns.forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
      b.setAttribute('tabindex', '-1');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    btn.setAttribute('tabindex', '0');
    panel.classList.add('active');
  }

  tabBtns.forEach((btn, idx) => {
    btn.setAttribute('tabindex', btn.classList.contains('active') ? '0' : '-1');
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabBtns.length;
      if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
      if (e.key === 'Home') nextIdx = 0;
      if (e.key === 'End') nextIdx = tabBtns.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        activateTab(tabBtns[nextIdx].dataset.tab);
        tabBtns[nextIdx].focus();
      }
    });
  });

  // Liens sous-menu -> onglet correspondant
  document.querySelectorAll('[data-domain]').forEach((link) => {
    link.addEventListener('click', () => activateTab(link.dataset.domain));
  });

  // Ouverture d'onglet via hash URL (#recouvrement ou #panel-recouvrement)
  function syncTabFromHash() {
    const h = (window.location.hash || '').replace(/^#(panel-)?/, '');
    if (h && document.getElementById('tab-' + h)) activateTab(h);
  }
  window.addEventListener('hashchange', syncTabFromHash);
  syncTabFromHash();

  // ---------- FAQ accordéon : bascule dynamique des icônes + / − ----------
  document.querySelectorAll('.faq-item-v2').forEach((item) => {
    item.addEventListener('toggle', () => {
      const icon = item.querySelector('.faq-icon-circle');
      if (icon) icon.textContent = item.open ? '−' : '+';
    });
  });

  // ---------- Simulateur BFR ----------
  const mSlider = document.getElementById('montantSlider');
  const mgSlider = document.getElementById('margeSlider');
  const mVal = document.getElementById('montantVal');
  const mgVal = document.getElementById('margeVal');
  const caOutput = document.getElementById('caOutput');

  function updateSimulator() {
    if (!mSlider || !mgSlider || !caOutput) return;
    const montant = parseFloat(mSlider.value) || 0;
    const marge = parseFloat(mgSlider.value) || 1;

    if (mVal) mVal.textContent = Math.round(montant).toLocaleString('fr-FR') + ' DT';
    if (mgVal) mgVal.textContent = marge + '%';

    const ca = montant / (marge / 100);
    caOutput.innerHTML = Math.round(ca).toLocaleString('fr-FR') + ' <span>DT</span>';
  }

  if (mSlider && mgSlider) {
    mSlider.addEventListener('input', updateSimulator);
    mgSlider.addEventListener('input', updateSimulator);
    updateSimulator();
  }

  // ---------- Aging bars reveal on scroll ----------
  const bars = document.querySelectorAll('.aging-bar');
  const agingSection = document.getElementById('agingBars');
  if (agingSection && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          bars.forEach((b, i) => setTimeout(() => b.classList.add('visible'), i * 150));
          observer.disconnect();
        }
      });
    }, { threshold: 0.3 });
    observer.observe(agingSection);
  } else {
    bars.forEach((b) => b.classList.add('visible'));
  }

  // ---------- Scroll reveal (blocs) ----------
  const revealEls = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const revealObs = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          revealObs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach((el) => revealObs.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  }

  // ---------- Compteurs animés ----------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function animateCounter(el) {
    const target = parseFloat(el.dataset.target) || 0;
    const prefix = el.dataset.prefix || '';
    const suffix = el.dataset.suffix || '';
    if (reduceMotion) { el.textContent = prefix + target + suffix; return; }
    const duration = 1600;
    const start = performance.now();
    function tick(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = prefix + Math.round(target * eased) + suffix;
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  const counters = document.querySelectorAll('.counter');
  if (counters.length && 'IntersectionObserver' in window) {
    const counterObs = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) { animateCounter(entry.target); counterObs.unobserve(entry.target); }
      });
    }, { threshold: 0.6 });
    counters.forEach((c) => counterObs.observe(c));
  }

  // ---------- Helper feedback inline ----------
  function showFeedback(el, type, message, linkObj) {
    if (!el) return;
    el.className = 'form-feedback is-visible form-feedback--' + type;
    el.textContent = message;
    if (linkObj && linkObj.href && linkObj.label) {
      el.appendChild(document.createTextNode(' '));
      const a = document.createElement('a');
      a.href = linkObj.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = '';
      a.textContent = linkObj.label;
      el.appendChild(a);
    }
  }

  function clearFeedback(el) {
    if (!el) return;
    el.className = 'form-feedback';
    el.textContent = '';
  }

  // ---------- Modale téléchargement avec gestion du focus ----------
  const backdrop = document.getElementById('downloadModal');
  const modalForm = document.getElementById('modalForm');
  const modalFeedback = document.getElementById('modalFeedback');
  const modalSubmitBtn = document.getElementById('modalSubmitBtn');
  let lastTriggerEl = null;

  function openDownloadModal(guide, triggerEl) {
    if (!backdrop) return;
    lastTriggerEl = triggerEl || document.activeElement;
    const select = document.getElementById('modalGuide');
    if (select && guide) {
      for (const opt of select.options) {
        opt.selected = (opt.value === guide);
      }
    }
    clearFeedback(modalFeedback);
    backdrop.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    const firstInput = document.getElementById('modalNom');
    if (firstInput) setTimeout(() => firstInput.focus(), 60);
  }

  function closeDownloadModal() {
    if (!backdrop || !backdrop.classList.contains('is-open')) return;
    backdrop.classList.remove('is-open');
    document.body.style.overflow = '';
    if (modalForm) {
      modalForm.reset();
      modalForm.querySelectorAll('.error').forEach((el) => el.classList.remove('error'));
    }
    clearFeedback(modalFeedback);
    if (modalSubmitBtn) {
      modalSubmitBtn.textContent = 'Demander le guide ➜';
      modalSubmitBtn.classList.remove('success', 'error');
      modalSubmitBtn.disabled = false;
    }
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  // Ouvrir modale depuis les boutons [data-guide-open]
  document.querySelectorAll('[data-guide-open]').forEach((btn) => {
    btn.addEventListener('click', () => openDownloadModal(btn.dataset.guideOpen, btn));
  });

  // Fermer modale depuis [data-modal-close]
  document.querySelectorAll('[data-modal-close]').forEach((btn) => {
    btn.addEventListener('click', closeDownloadModal);
  });

  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeDownloadModal();
    });

    // Focus trap dans la modale
    backdrop.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !backdrop.classList.contains('is-open')) return;
      const focusable = Array.from(backdrop.querySelectorAll('a[href], button:not([disabled]), input:not([tabindex="-1"]), select, textarea'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
  }

  // Touche Échap (modale ou menu mobile)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (backdrop && backdrop.classList.contains('is-open')) closeDownloadModal();
      else if (primaryNav && primaryNav.classList.contains('open')) setMenuOpen(false);
    }
  });

  // ---------- Cloudflare Turnstile (chargé uniquement si configuré) ----------
  let turnstileSiteKey = '';
  let contactWidgetId = null;
  let downloadWidgetId = null;
  let turnstileScriptLoaded = false;

  function renderTurnstileWidgets() {
    if (!turnstileSiteKey || !window.turnstile) return;
    const cForm = document.getElementById('contactForm');
    if (cForm && contactWidgetId === null) {
      let slot = cForm.querySelector('.turnstile-slot');
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'turnstile-slot';
        slot.style.margin = '12px 0';
        const btn = cForm.querySelector('button[type="submit"]');
        if (btn) cForm.insertBefore(slot, btn);
        else cForm.appendChild(slot);
      }
      contactWidgetId = window.turnstile.render(slot, {
        sitekey: turnstileSiteKey,
        action: 'contact',
        theme: 'light',
      });
    }
    const mForm = document.getElementById('modalForm');
    if (mForm && downloadWidgetId === null) {
      let slot = mForm.querySelector('.turnstile-slot');
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'turnstile-slot';
        slot.style.margin = '12px 0';
        const btn = mForm.querySelector('button[type="submit"]');
        if (btn) mForm.insertBefore(slot, btn);
        else mForm.appendChild(slot);
      }
      downloadWidgetId = window.turnstile.render(slot, {
        sitekey: turnstileSiteKey,
        action: 'download',
        theme: 'light',
      });
    }
  }

  function initTurnstile(siteKey) {
    if (!siteKey || turnstileScriptLoaded) return;
    turnstileSiteKey = siteKey;
    turnstileScriptLoaded = true;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.addEventListener('load', renderTurnstileWidgets);
    document.head.appendChild(s);
  }

  function getTurnstileToken(widgetId) {
    if (!turnstileSiteKey || !window.turnstile || widgetId === null) return '';
    try { return window.turnstile.getResponse(widgetId) || ''; } catch { return ''; }
  }

  function resetTurnstile(widgetId) {
    if (window.turnstile && widgetId !== null) {
      try { window.turnstile.reset(widgetId); } catch {}
    }
  }

  // ---------- Formulaire de téléchargement → API (envoi manuel) ----------
  if (modalForm) {
    modalForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFeedback(modalFeedback);
      let valid = true;

      modalForm.querySelectorAll('[required]').forEach((field) => {
        field.classList.remove('error');
        if (field.type === 'checkbox') {
          if (!field.checked) valid = false;
        } else if (!field.value.trim()) {
          field.classList.add('error');
          valid = false;
        }
      });

      const emailField = document.getElementById('modalEmail');
      if (emailField && emailField.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailField.value)) {
        emailField.classList.add('error');
        valid = false;
      }

      if (!valid) {
        showFeedback(modalFeedback, 'error', 'Veuillez remplir tous les champs obligatoires et accepter la politique de confidentialité.');
        return;
      }

      if (modalSubmitBtn) {
        modalSubmitBtn.textContent = 'Envoi en cours…';
        modalSubmitBtn.disabled = true;
      }

      try {
        const tsToken = getTurnstileToken(downloadWidgetId);
        if (turnstileSiteKey && !tsToken) {
          throw new Error('Veuillez valider la vérification anti-robot avant d’envoyer.');
        }
        const res = await fetch('/api/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            guide:      document.getElementById('modalGuide').value,
            nom:        document.getElementById('modalNom').value,
            telephone:  document.getElementById('modalTel').value,
            fonction:   document.getElementById('modalFonction').value,
            entreprise: document.getElementById('modalEntreprise').value,
            email:      document.getElementById('modalEmail').value,
            website:    (modalForm.querySelector('[name="website"]') ? modalForm.querySelector('[name="website"]').value : ''),
            _t:         PAGE_LOADED_AT,
            ...(tsToken ? { 'cf-turnstile-response': tsToken } : {})
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Une erreur est survenue.');

        if (modalSubmitBtn) {
          modalSubmitBtn.textContent = '✓ Demande envoyée !';
          modalSubmitBtn.classList.add('success');
        }
        showFeedback(
          modalFeedback,
          'success',
          'Merci ! Votre demande est enregistrée. Notre équipe vous enverra le guide par email ou WhatsApp dans les plus brefs délais.'
        );
        setTimeout(() => closeDownloadModal(), 2800);
      } catch (err) {
        if (modalSubmitBtn) {
          modalSubmitBtn.textContent = 'Demander le guide ➜';
          modalSubmitBtn.disabled = false;
        }
        showFeedback(modalFeedback, 'error', err.message || 'Impossible d’envoyer votre demande pour le moment. Réessayez ou contactez-nous sur WhatsApp.');
      } finally {
        resetTurnstile(downloadWidgetId);
      }
    });
  }

  // ---------- Formulaire de contact → API ----------
  const contactForm = document.getElementById('contactForm');
  const contactFeedback = document.getElementById('contactFeedback');

  if (contactForm) {
    contactForm.querySelectorAll('input, textarea, select').forEach((f) => {
      f.addEventListener('input', () => f.classList.remove('error'));
    });

    contactForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFeedback(contactFeedback);

      const nom = document.getElementById('cName');
      const email = document.getElementById('cEmail');
      const message = document.getElementById('cMessage');
      const consent = document.getElementById('cConsent');

      let valid = true;
      [nom, email, message].forEach((el) => { if (el) el.classList.remove('error'); });

      if (!nom || nom.value.trim().length < 2) { if (nom) nom.classList.add('error'); valid = false; }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) { if (email) email.classList.add('error'); valid = false; }
      if (!message || message.value.trim().length < 5) { if (message) message.classList.add('error'); valid = false; }
      if (consent && !consent.checked) valid = false;

      if (!valid) {
        showFeedback(contactFeedback, 'error', 'Veuillez renseigner un nom, un email valide, un message (min. 5 caractères) et accepter la politique de confidentialité.');
        return;
      }

      const btn = contactForm.querySelector('button[type="submit"]');
      const orig = btn.innerHTML;
      btn.textContent = 'Envoi en cours…';
      btn.disabled = true;

      try {
        const tsToken = getTurnstileToken(contactWidgetId);
        if (turnstileSiteKey && !tsToken) {
          throw new Error('Veuillez valider la vérification anti-robot avant d’envoyer.');
        }
        const companyEl = document.getElementById('cCompany');
        const telEl = document.getElementById('cTel');
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nom:       nom.value,
            entreprise: companyEl ? companyEl.value : '',
            email:     email.value,
            telephone: telEl ? telEl.value : '',
            service:   document.getElementById('cSubject') ? document.getElementById('cSubject').value : '',
            message:   message.value,
            website:   (contactForm.querySelector('[name="website"]') ? contactForm.querySelector('[name="website"]').value : ''),
            _t:        PAGE_LOADED_AT,
            ...(tsToken ? { 'cf-turnstile-response': tsToken } : {})
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Une erreur est survenue lors de l’envoi.');

        showFeedback(contactFeedback, 'success', 'Votre demande a bien été transmise. Un juriste MIRAJ vous répondra sous 48h ouvrées.');
        contactForm.reset();
        btn.innerHTML = '<span>✓ Demande envoyée !</span>';
        setTimeout(() => { btn.innerHTML = orig; btn.disabled = false; }, 4000);
      } catch (err) {
        btn.innerHTML = orig;
        btn.disabled = false;
        showFeedback(contactFeedback, 'error', err.message || 'Impossible d’envoyer votre message pour le moment. Contactez-nous au +216 20 309 212.');
      } finally {
        resetTurnstile(contactWidgetId);
      }
    });
  }

  // ---------- Contenu dynamique CMS (/api/content) ----------
  function waDigits(val) {
    let n = String(val || '').replace(/[^\d]/g, '');
    if (n.indexOf('00') === 0) n = n.slice(2);
    if (n.length === 8) n = '216' + n;
    return n;
  }

  const DEFAULT_SUBTITLE_PLAIN = "Nous gérons l'intégralité de vos créances — de la relance amiable à l'exécution judiciaire. Honoraires uniquement au résultat.";

  async function loadDynamicContent() {
    try {
      const res = await fetch('/api/content');
      if (!res.ok) return;
      const content = await res.json();
      if (content.turnstile_site_key) {
        initTurnstile(content.turnstile_site_key);
      }
      for (const [key, val] of Object.entries(content)) {
        if (!val || key.startsWith('seo_') || key === 'turnstile_site_key') continue;
        document.querySelectorAll('[data-content-key="' + key + '"]').forEach((el) => {
          const href = el.getAttribute('href') || '';
          if (key === 'hero_subtitle' && String(val).trim() === DEFAULT_SUBTITLE_PLAIN) {
            return; // conserver le <strong> par défaut
          }
          if (key === 'hero_title' && el.dataset.defaultText && String(val).trim() === el.dataset.defaultText) {
            return; // conserver la mise en forme <em> par défaut
          }
          if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            el.value = val;
          } else if (el.tagName === 'A' && href.indexOf('tel:') === 0) {
            el.setAttribute('href', 'tel:' + String(val).replace(/\s+/g, ''));
            const chip = el.querySelector('.phone-chip');
            if (chip) {
              el.innerHTML = '';
              el.appendChild(chip);
              el.appendChild(document.createTextNode(' ' + val));
            } else {
              el.textContent = val;
            }
          } else if (el.tagName === 'A' && href.indexOf('mailto:') === 0) {
            el.setAttribute('href', 'mailto:' + val);
            el.textContent = val;
          } else if (el.tagName === 'A' && /^https?:\/\/wa\.me\//i.test(href)) {
            const q = href.indexOf('?') > -1 ? href.slice(href.indexOf('?')) : '';
            el.setAttribute('href', 'https://wa.me/' + waDigits(val) + q);
            const label = el.querySelector('[data-wa-label]');
            if (label) label.textContent = val;
            else if (!el.children.length) el.textContent = val;
          } else {
            el.textContent = val;
          }
        });
      }
    } catch {
      /* mode statique : on conserve le contenu HTML par défaut */
    }
  }
  loadDynamicContent();
})();
